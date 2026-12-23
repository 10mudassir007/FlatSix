import { White } from './dsp';
import { echoes } from './sounds';

/**
 * Menu music: a slow night-drive loop in A minor, played once by the browser
 * into a recording and then repeated. Every note is written out here.
 */
const SR = 32000, BEAT = 60 / 96, BAR = BEAT * 4, BARS = 24, TAIL = 3.2;
const hz = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** [bass note, chord notes] for two bars each, as MIDI numbers. */
const CHORDS: [number, number[]][] = [[33, [57, 60, 64, 71]], [29, [57, 60, 65, 67]], [36, [55, 60, 64, 71]], [31, [55, 59, 62, 69]], [33, [57, 60, 64, 71]], [29, [57, 60, 65, 72]], [38, [57, 62, 65, 69]], [28, [56, 59, 64, 68]], [33, [57, 60, 64, 71]], [29, [57, 60, 65, 67]], [36, [55, 60, 64, 71]], [31, [55, 59, 62, 69]]];
const ARP = [0, 2, 1, 3, 2, 4, 3, 1, 0, 2, 4, 3, 1, 3, 2, 5];

/** Two bars at a time: a browser keeps every note of a recording busy until the end, so one long one is slow. */
export async function renderMusic(): Promise<AudioBuffer> {
  const n = Math.round(BARS * BAR * SR), loop = new AudioBuffer({ length: n, sampleRate: SR, numberOfChannels: 2 }), verb = echoes(SR, 2.6);
  for (let b = 0; b < BARS; b += 2) {
    const part = await render(b, verb), at = Math.round(b * BAR * SR);
    for (let ch = 0; ch < 2; ch++) {
      const x = part.getChannelData(ch), y = loop.getChannelData(ch);
      // What is still ringing at the end of a part carries on under the next, and from the last into the first.
      for (let i = 0; i < x.length; i++) y[(at + i) % n]! += x[i]!;
    }
  }
  return loop;
}

function render(first: number, space: AudioBuffer) {
  const c = new OfflineAudioContext(2, Math.ceil((BAR * 2 + TAIL) * SR), SR);
  const gain = (v: number, to: AudioNode) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
  const pan = (v: number, to: AudioNode) => { const p = c.createStereoPanner(); p.pan.value = v; p.connect(to); return p; };
  const low = (f: number, q: number, to: AudioNode) => { const b = c.createBiquadFilter(); b.type = 'lowpass'; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };
  const osc = (type: OscillatorType, f: number, t0: number, t1: number, to: AudioNode, cents = 0) => { const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = cents; o.connect(to); o.start(t0); o.stop(t1); return o; };
  const out = gain(0.8, c.destination), verb = c.createConvolver();
  verb.buffer = space;
  verb.connect(gain(0.9, out));
  const send = gain(0.35, verb), duck = gain(1, out), duckSend = gain(0.5, send);
  duck.connect(duckSend);

  // Noise for the drums.
  const nb = c.createBuffer(1, SR, SR), nd = nb.getChannelData(0), w = new White(5);
  for (let i = 0; i < nd.length; i++) nd[i] = w.next();
  const noise = (t: number, secs: number, vol: number, type: BiquadFilterType, f: number, to: AudioNode) => {
    const s = c.createBufferSource(), b = c.createBiquadFilter(), g = gain(0, to);
    s.buffer = nb; b.type = type; b.frequency.value = f; b.Q.value = 0.8;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(vol * 0.001, t + secs);
    s.connect(b).connect(g); s.start(t, (t * 0.37) % 0.6, secs);
  };

  // Echo for the plucked line: a dotted eighth, bouncing side to side.
  const eL = c.createDelay(2), eR = c.createDelay(2), fb = c.createGain(), eTone = low(2100, 0.5, eR);
  eL.delayTime.value = eR.delayTime.value = BEAT * 0.75; fb.gain.value = 0.36;
  eL.connect(eTone); eR.connect(fb).connect(eL);
  eL.connect(pan(-0.6, gain(0.5, duck))); eR.connect(pan(0.6, gain(0.5, duck)));

  for (let b = first; b < first + 2; b++) {
    const t = (b - first) * BAR, [root, notes] = CHORDS[b >> 1]!, full = b >= 8, drums = b >= 4;
    if (b % 2 === 0) {
      const hold = BAR * 2;
      notes.forEach((n, i) => {
        const g = gain(0, pan((i - 1.5) * 0.42, duck)), f = low(520, 0.6, g);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.075, t + 0.7); g.gain.setValueAtTime(0.075, t + hold - 0.5); g.gain.linearRampToValueAtTime(0, t + hold + 0.9);
        f.frequency.setValueAtTime(480, t); f.frequency.linearRampToValueAtTime(full ? 1500 : 950, t + hold * 0.55); f.frequency.linearRampToValueAtTime(520, t + hold + 0.8);
        for (const d of [-7, 6]) osc('sawtooth', hz(n), t, t + hold + 1, f, d);
      });
    }
    // Bass: steady eighths with an octave lift.
    if (drums)
      for (let i = 0; i < 8; i++) {
        const at = t + i * BEAT * 0.5, n = root + (i === 3 || i === 6 ? 12 : 0), g = gain(0, duck), f = low(180, 3, g), L = BEAT * 0.46;
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.12, at + 0.008); g.gain.setTargetAtTime(0, at + L * 0.75, 0.03);
        f.frequency.setValueAtTime(full ? 900 : 520, at); f.frequency.exponentialRampToValueAtTime(150, at + L);
        osc('sawtooth', hz(n), at, at + L + 0.15, f, 4); osc('sine', hz(n), at, at + L + 0.15, gain(0.8, g));
      }
    // Plucks.
    for (let i = 0; i < 16; i++) {
      if (!full && i % 2) continue;
      const k = ARP[(i + b * 3) % 16]!, n = notes[k % 4]! + 12 * (1 + Math.floor(k / 4)), at = t + i * BEAT * 0.25, a = (i % 4 === 0 ? 0.07 : 0.048) * (full ? 1 : 0.8), g = gain(0, duck), f = low(1500 + 700 * Math.sin(b * 0.7), 1, g);
      g.connect(eL);
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(a, at + 0.004); g.gain.exponentialRampToValueAtTime(a * 0.01, at + 0.24);
      osc('triangle', hz(n), at, at + 0.3, f); osc('square', hz(n), at, at + 0.3, gain(0.18, f), 5);
    }
    if (!drums) continue;
    for (let i = 0; i < 4; i++) {
      const at = t + i * BEAT;
      if (full || i % 2 === 0) {
        const g = gain(0, out), o = osc('sine', 120, at, at + 0.32, g);
        o.frequency.setValueAtTime(130, at); o.frequency.exponentialRampToValueAtTime(43, at + 0.09);
        g.gain.setValueAtTime(0.42, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
        noise(at, 0.012, 0.16, 'highpass', 2500, out);
        // Everything else dips under the kick.
        duck.gain.setValueAtTime(0.5, at); duck.gain.linearRampToValueAtTime(1, at + BEAT * 0.55);
      }
      if (full && i % 2 === 1) { noise(at, 0.17, 0.2, 'bandpass', 1700, out); noise(at, 0.22, 0.13, 'bandpass', 1900, send); }
      noise(at + BEAT * 0.5, 0.05, 0.075, 'highpass', 7200, out);
      if (full) { noise(at + BEAT * 0.25, 0.025, 0.03, 'highpass', 8200, out); noise(at + BEAT * 0.75, 0.025, 0.036, 'highpass', 8200, out); }
    }
  }
  return c.startRendering();
}

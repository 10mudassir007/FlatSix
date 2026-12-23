import * as THREE from 'three';
import { patch } from './chunks';

const FONT = '"Archivo Variable", "Arial Black", sans-serif';
const S = 2048;
type Ctx = CanvasRenderingContext2D;
/** Corner and size in the atlas, in pixels. */
export type Slot = [x: number, y: number, w: number, h: number];

/** Eight-to-one trackside banners. */
export const BANNERS = 12;
export const banner = (i: number): Slot => [(i % 2) * 1024, Math.floor(i / 2) * 128, 1024, 128];
/** Square boards: braking distances, arrows, marshal posts. */
export const BOARD = { d150: 0, d100: 1, d50: 2, right: 3, left: 4, flag: 5, start: 6, check: 7 } as const;
export const board = (i: number): Slot => [i * 256, 768, 256, 256];
export const TITLE: Slot = [0, 1024, 2048, 160];
/** Three-to-one billboards. */
export const billboard = (i: number): Slot => [(i % 2) * 1024, 1200 + Math.floor(i / 2) * 344, 1024, 340];
export const BILLBOARDS = 4;

function text(c: Ctx, s: string, x: number, y: number, size: number, o: { weight?: number; stretch?: string; font?: string; space?: number; max?: number; align?: CanvasTextAlign } = {}) {
  (c as unknown as { fontStretch: string }).fontStretch = o.stretch ?? 'expanded';
  (c as unknown as { letterSpacing: string }).letterSpacing = `${o.space ?? 0}px`;
  c.font = `${o.weight ?? 800} ${size}px ${o.font ?? FONT}`;
  c.textAlign = o.align ?? 'center'; c.textBaseline = 'middle';
  c.fillText(s, x, y + size * 0.04, o.max);
}

/** Each sponsor draws itself into a box of any shape. */
const SPONSORS: ((c: Ctx, w: number, h: number) => void)[] = [
  (c, w, h) => { // FLATSIX
    c.fillStyle = '#121316'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#e8481c'; for (let i = 0; i < 6; i++) { c.beginPath(); c.moveTo(w * 0.06 + i * h * 0.17, h * 0.8); c.lineTo(w * 0.06 + i * h * 0.17 + h * 0.1, h * 0.8); c.lineTo(w * 0.06 + i * h * 0.17 + h * 0.32, h * 0.2); c.lineTo(w * 0.06 + i * h * 0.17 + h * 0.22, h * 0.2); c.fill(); }
    c.fillStyle = '#f4f2ec'; text(c, 'FLATSIX', w * 0.6, h / 2, h * 0.68, { weight: 850, max: w * 0.66 });
  },
  (c, w, h) => { // HELION FUEL
    c.fillStyle = '#f3b51b'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d6320f'; c.beginPath(); c.arc(w * 0.12, h * 0.5, h * 0.28, 0, 7); c.fill();
    c.strokeStyle = '#d6320f'; c.lineWidth = h * 0.05; for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; c.beginPath(); c.moveTo(w * 0.12 + Math.cos(a) * h * 0.33, h / 2 + Math.sin(a) * h * 0.33); c.lineTo(w * 0.12 + Math.cos(a) * h * 0.43, h / 2 + Math.sin(a) * h * 0.43); c.stroke(); }
    c.fillStyle = '#1c1a17'; text(c, 'HELION FUEL', w * 0.58, h / 2, h * 0.52, { max: w * 0.72 });
  },
  (c, w, h) => { // NORDVIK TYRES
    c.fillStyle = '#0d3b8c'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f5f7fa'; for (let i = 0; i < 3; i++) { c.beginPath(); const x = w * 0.05 + i * h * 0.26; c.moveTo(x, h * 0.2); c.lineTo(x + h * 0.14, h * 0.2); c.lineTo(x + h * 0.36, h * 0.5); c.lineTo(x + h * 0.14, h * 0.8); c.lineTo(x, h * 0.8); c.lineTo(x + h * 0.22, h * 0.5); c.fill(); }
    text(c, 'NORDVIK', w * 0.52, h / 2, h * 0.62, { weight: 900, stretch: 'normal', max: w * 0.5 }); text(c, 'TYRES', w * 0.88, h / 2, h * 0.3, { weight: 500, space: 4, max: w * 0.2 });
  },
  (c, w, h) => { // MARLOWE
    c.fillStyle = '#f1ede3'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#173a2f'; text(c, 'MARLOWE', w / 2, h * 0.46, h * 0.5, { font: 'Georgia, serif', weight: 400, space: h * 0.12, max: w * 0.86 });
    c.fillRect(w * 0.3, h * 0.78, w * 0.4, h * 0.02); text(c, 'CHRONOMETERS', w / 2, h * 0.87, h * 0.12, { weight: 500, space: 6 });
  },
  (c, w, h) => { // KITE AIRWAYS
    c.fillStyle = '#e9f3f8'; c.fillRect(0, 0, w, h);
    const x = w * 0.11, y = h / 2, r = h * 0.36; c.fillStyle = '#0a93c9'; c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r * 0.7, y - r * 0.1); c.lineTo(x, y + r); c.fill(); c.fillStyle = '#ef5a3c'; c.beginPath(); c.moveTo(x, y - r); c.lineTo(x - r * 0.7, y - r * 0.1); c.lineTo(x, y + r); c.fill();
    c.fillStyle = '#0d2f45'; text(c, 'Kite Airways', w * 0.58, h / 2, h * 0.56, { weight: 650, stretch: 'semi-expanded', max: w * 0.72 });
  },
  (c, w, h) => { // OSTRA COFFEE
    c.fillStyle = '#4a1f12'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f0c9a0'; c.save(); c.translate(w * 0.1, h / 2); c.rotate(0.5); c.beginPath(); c.ellipse(0, 0, h * 0.2, h * 0.34, 0, 0, 7); c.fill(); c.strokeStyle = '#4a1f12'; c.lineWidth = h * 0.05; c.beginPath(); c.moveTo(0, -h * 0.34); c.bezierCurveTo(h * 0.14, -h * 0.1, -h * 0.14, h * 0.1, 0, h * 0.34); c.stroke(); c.restore();
    text(c, 'ostra', w * 0.42, h * 0.48, h * 0.76, { weight: 900, stretch: 'normal', max: w * 0.4 }); text(c, 'COFFEE', w * 0.77, h * 0.52, h * 0.36, { weight: 400, space: 8, max: w * 0.36 });
  },
  (c, w, h) => { // TALLOW & PINE
    c.fillStyle = '#26463a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#e4d7b4'; const x = w * 0.09; for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(x, h * (0.14 + i * 0.2)); c.lineTo(x + h * (0.16 + i * 0.06), h * (0.4 + i * 0.2)); c.lineTo(x - h * (0.16 + i * 0.06), h * (0.4 + i * 0.2)); c.fill(); }
    text(c, 'TALLOW & PINE', w * 0.57, h / 2, h * 0.46, { font: 'Georgia, serif', weight: 700, space: 3, max: w * 0.76 });
  },
  (c, w, h) => { // REDLINE RADIO
    c.fillStyle = '#c0121f'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffffff'; for (let i = 0; i < 9; i++) { const k = [0.2, 0.45, 0.8, 0.5, 1, 0.6, 0.85, 0.4, 0.2][i]! * h * 0.62; c.fillRect(w * 0.04 + i * h * 0.13, (h - k) / 2, h * 0.075, k); }
    text(c, 'REDLINE', w * 0.5, h / 2, h * 0.6, { weight: 900, max: w * 0.42 }); text(c, 'RADIO', w * 0.84, h / 2, h * 0.6, { weight: 250, max: w * 0.26 });
  },
  (c, w, h) => { // PIKE HYDRAULICS
    c.fillStyle = '#e6e7e8'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ff7a00'; c.beginPath(); c.moveTo(0, 0); c.lineTo(w * 0.2, 0); c.lineTo(w * 0.14, h); c.lineTo(0, h); c.fill();
    c.fillStyle = '#17191c'; text(c, 'PIKE', w * 0.36, h / 2, h * 0.7, { weight: 900, max: w * 0.28 }); text(c, 'HYDRAULICS', w * 0.74, h / 2, h * 0.34, { weight: 550, space: 2, max: w * 0.42 });
  },
];

export interface SignAtlas {
  tex: THREE.CanvasTexture;
}

/** Shop boards for the Hyderabad road, all invented: name, small line, Urdu, background, ink. Two fit in one banner slot. */
const SHOPS: [string, string, string, string, string][] = [
  ['SINDHU TYRES', 'Puncture and wheel balancing', 'سندھو ٹائر', '#f2c21a', '#1a1a1a'], ['CHAI KHANA', 'Doodh patti, paratha', 'چائے خانہ', '#0f6b3c', '#ffffff'],
  ['Mehran Auto Parts', 'Suzuki, Toyota, Honda', 'مہران آٹو پارٹس', '#123f9c', '#ffffff'], ['ROSHNI ELECTRIC', 'Fans, wiring, solar', 'روشنی الیکٹرک', '#c0121f', '#fff3c4'],
  ['Shifa Medical Store', 'Open 24 hours', 'شفا میڈیکل اسٹور', '#ffffff', '#0b7a3b'], ['KOTRI BIRYANI', 'Karahi and tikka', 'کوٹری بریانی', '#7a1420', '#ffd34d'],
  ['Bahar General Store', 'Cold drinks, easy load', 'بہار جنرل اسٹور', '#e8e5da', '#b3201a'], ['PHULELI PAINTS', 'Colour and hardware', 'پھلیلی پینٹس', '#1b9fb8', '#ffffff'],
  ['STAR MOBILE ZONE', 'Repair and accessories', 'اسٹار موبائل', '#2a1c5c', '#7ff0ff'], ['Ajrak Cloth House', 'Ajrak, ralli, suiting', 'اجرک کلاتھ ہاؤس', '#8c1c1c', '#f7ead0'],
  ['BATTERY POINT', 'UPS and exchange', 'بیٹری پوائنٹ', '#f07818', '#141414'], ['Pakka Welding Works', 'Gates and grills', 'پکا ویلڈنگ ورکس', '#3c4247', '#f4c430'],
  ['MITHAI GHAR', 'Sweets and rabri', 'مٹھائی گھر', '#fbe3ec', '#a01450'], ['Indus Motors Workshop', 'Denting, painting', 'انڈس موٹرز', '#ffffff', '#123f9c'],
  ['HAIDER BARBER', 'Hair saloon', 'حیدر باربر', '#141414', '#f2f2ee'], ['Falooda Corner', 'Ice cream, shakes', 'فالودہ کارنر', '#19a974', '#fff8d6'],
];
export const SHOP_COUNT = SHOPS.length;
export const shopBoard = (i: number): Slot => [(i % 4) * 512, 128 + Math.floor(i / 4) * 128, 512, 128];
/** Overhead direction signs in English and Urdu. */
export const DIRECTION: [Slot, Slot] = [[0, 1889, 1024, 158], [1024, 1889, 1024, 158]];
const URDU = '"Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Urdu Typesetting", "Segoe UI", Tahoma, sans-serif';

export function makeSigns(track: string, aniso: number, sindh = false): SignAtlas {
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#202226'; c.fillRect(0, 0, S, S);
  const inside = ([x, y, w, h]: Slot, f: (c: Ctx, w: number, h: number) => void) => { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.translate(x, y); f(c, w, h); c.restore(); };
  for (let i = 0; i < BANNERS; i++) inside(banner(i), i < SPONSORS.length ? SPONSORS[i]! : i === 9 ? (k, w, h) => { // plain kerb-stripe panel
    for (let q = 0; q < 8; q++) { k.fillStyle = q % 2 ? '#e9e7e0' : '#c8280e'; k.fillRect((q * w) / 8, 0, w / 8, h); }
  } : i === 10 ? (k, w, h) => { k.fillStyle = '#e8481c'; k.fillRect(0, 0, w, h); k.fillStyle = '#fff'; text(k, track.toUpperCase(), w / 2, h / 2, h * 0.62, { weight: 850, max: w * 0.9 }); }
    : (k, w, h) => { k.fillStyle = '#14161a'; k.fillRect(0, 0, w, h); k.fillStyle = '#f4f2ec'; for (let q = 0; q < 14; q++) { k.beginPath(); const x = (q * w) / 14; k.moveTo(x, h); k.lineTo(x + w / 28, h); k.lineTo(x + w / 28 + h * 0.5, 0); k.lineTo(x + h * 0.5, 0); k.fill(); } });

  if (sindh) {
    SHOPS.forEach(([name, line, urdu, bg, ink], i) => inside(shopBoard(i), (k, w, h) => {
      k.fillStyle = bg; k.fillRect(0, 0, w, h);
      k.fillStyle = ink; k.fillRect(0, h - 7, w, 7); k.globalAlpha = 0.16; k.fillRect(w * 0.7, 0, w * 0.3, h); k.globalAlpha = 1;
      text(k, name, w * 0.355, h * 0.4, h * 0.36, { weight: 850, stretch: 'normal', max: w * 0.64 });
      text(k, line, w * 0.355, h * 0.74, h * 0.17, { weight: 550, stretch: 'normal', max: w * 0.6 });
      text(k, urdu, w * 0.85, h * 0.46, h * 0.36, { weight: 700, font: URDU, max: w * 0.27 });
    }));
    const way = (slot: Slot, a: [string, string], b: [string, string]) => inside(slot, (k, w, h) => {
      k.fillStyle = '#0a5a34'; k.fillRect(0, 0, w, h); k.strokeStyle = '#f4f4ee'; k.lineWidth = 5; k.strokeRect(7, 7, w - 14, h - 14);
      k.fillStyle = '#f7f7f2';
      [a, b].forEach(([en, ur], q) => {
        const x = q * w * 0.5;
        if (q) k.fillRect(x - 2, 16, 4, h - 32);
        k.save(); k.translate(x + w * 0.045, h * 0.5); if (q) k.rotate(Math.PI / 2 * 0.98); k.beginPath(); k.moveTo(0, -36); k.lineTo(24, -4); k.lineTo(8, -4); k.lineTo(8, 36); k.lineTo(-8, 36); k.lineTo(-8, -4); k.lineTo(-24, -4); k.fill(); k.restore();
        text(k, en, x + w * 0.285, h * 0.34, h * 0.27, { weight: 700, stretch: 'normal', max: w * 0.38 });
        text(k, ur, x + w * 0.285, h * 0.7, h * 0.27, { weight: 600, font: URDU, max: w * 0.38 });
      });
    });
    way(DIRECTION[0], ['Latifabad No. 7', 'لطیف آباد نمبر ۷'], ['Autobahn Road', 'آٹوبان روڈ']);
    way(DIRECTION[1], ['Shahbaz Flyover', 'شہباز فلائی اوور'], ['Thandi Sarak', 'ٹھنڈی سڑک']);
  }
  const num = (i: number, s: string, bars: number) => inside(board(i), (k, w, h) => {
    k.fillStyle = '#f3f2ee'; k.fillRect(0, 0, w, h); k.fillStyle = '#111214'; text(k, s, w / 2, h * 0.36, h * 0.42, { weight: 850, stretch: s.length > 2 ? 'normal' : 'expanded', max: w * 0.9 });
    k.fillStyle = '#c8200c'; for (let q = 0; q < bars; q++) { k.beginPath(); const y = h * 0.62 + q * h * 0.12; k.moveTo(0, y + h * 0.1); k.lineTo(w, y); k.lineTo(w, y + h * 0.07); k.lineTo(0, y + h * 0.17); k.fill(); }
  });
  num(0, '150', 3); num(1, '100', 2); num(2, '50', 1);
  for (const [i, dir] of [[3, 1], [4, -1]] as const) inside(board(i), (k, w, h) => {
    k.fillStyle = '#17181b'; k.fillRect(0, 0, w, h); k.fillStyle = '#f2f1ec'; k.translate(w / 2, h / 2); k.scale(dir, 1);
    for (const o of [-0.26, 0.12]) { k.beginPath(); k.moveTo(w * (o - 0.14), -h * 0.38); k.lineTo(w * (o + 0.04), -h * 0.38); k.lineTo(w * (o + 0.28), 0); k.lineTo(w * (o + 0.04), h * 0.38); k.lineTo(w * (o - 0.14), h * 0.38); k.lineTo(w * (o + 0.1), 0); k.fill(); }
  });
  inside(board(5), (k, w, h) => { k.fillStyle = '#f0a01c'; k.fillRect(0, 0, w, h); k.fillStyle = '#17181b'; text(k, 'POST', w / 2, h * 0.3, h * 0.24, {}); text(k, 'FLAT OUT', w / 2, h * 0.66, h * 0.14, {}); });
  inside(board(6), (k, w, h) => { k.fillStyle = '#e8481c'; k.fillRect(0, 0, w, h); k.fillStyle = '#fff'; text(k, 'START', w / 2, h / 2, h * 0.26, { max: w * 0.9 }); });
  inside(board(7), (k, w, h) => { for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { k.fillStyle = (x + y) % 2 ? '#f4f3ef' : '#121316'; k.fillRect((x * w) / 8, (y * h) / 8, w / 8, h / 8); } });

  inside(TITLE, (k, w, h) => {
    k.fillStyle = '#121316'; k.fillRect(0, 0, w, h);
    for (const x0 of [0, w - 320]) for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) { k.fillStyle = (x + y) % 2 ? '#f4f3ef' : '#121316'; k.fillRect(x0 + x * 40, y * 40, 40, 40); }
    k.fillStyle = '#f4f2ec'; text(k, track.toUpperCase(), w / 2, h * 0.5, h * 0.62, { weight: 850, max: w * 0.62 });
    k.fillStyle = '#e8481c'; k.fillRect(340, h - 10, w - 680, 10);
  });
  [0, 4, 1, 7].forEach((sp, i) => inside(billboard(i), (k, w, h) => {
    SPONSORS[sp]!(k, w, h);
  }));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = Math.max(4, aniso);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex };
}

/** Printed vinyl. Attribute `aGlow`: how strongly a sign is lit from within after dark. */
export function signMaterial(a: SignAtlas) {
  return patch(new THREE.MeshStandardMaterial({ map: a.tex, roughness: 0.5, side: THREE.DoubleSide }), {
    key: 'sign',
    vPars: 'attribute float aGlow; varying float vGlow;', vPos: 'vGlow = aGlow;',
    fPars: 'varying float vGlow;',
    fColor: 'diffuseColor.rgb *= 0.82; diffuseColor.rgb *= 0.86 + 0.28 * texture2D( uNoise, vWPos.xz * 0.05 + vWPos.y * 0.11 ).g;',
    // In the neon city every banner is a video wall.
    fEmissive: 'totalEmissiveRadiance += diffuseColor.rgb * ( vGlow * uNight * 1.6 + uCyber * 1.1 * ( 0.75 + 0.25 * sin( vWPos.y * 90.0 ) ) );',
    wet: 0.5, snow: 0.6,
  });
}

/** Woven wire, drawn analytically so it never shimmers: thins to a veil in the distance. */
export function fenceMaterial() {
  return patch(new THREE.MeshStandardMaterial({ color: 0x8f959b, roughness: 0.5, metalness: 0.6, side: THREE.DoubleSide, transparent: true, depthWrite: false }), {
    key: 'fence',
    vPars: 'varying vec2 vF;', vPos: 'vF = uv;',
    fPars: 'varying vec2 vF;',
    fColor: /* glsl */ `
{
	vec2 q = vec2( vF.x + vF.y, vF.x - vF.y ) / 0.085, w = fwidth( q );
	vec2 g = abs( fract( q ) - 0.5 ), l = clamp( ( g - 0.5 + 0.045 + w * 0.5 ) / max( w, 1e-4 ), 0.0, 1.0 );
	float fine = max( l.x, l.y ), far = smoothstep( 0.35, 0.9, max( w.x, w.y ) );
	float a = mix( fine, 0.17, far );
	// Horizontal cables carry the load.
	float cy = vF.y / 0.62, cw = fwidth( cy ), cg = abs( fract( cy ) - 0.5 );
	a = max( a, clamp( ( cg - 0.5 + 0.022 + cw * 0.5 ) / max( cw, 1e-4 ), 0.0, 1.0 ) * mix( 1.0, 0.5, smoothstep( 0.1, 0.4, cw ) ) );
	diffuseColor.a = a * 0.9;
	if ( diffuseColor.a < 0.01 ) discard;
}`,
  });
}

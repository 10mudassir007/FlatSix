import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const origin = 'https://flatsix-chi.vercel.app';
const circuits = [
  ['kestrel-ridge','Kestrel Ridge','A compact alpine circuit through forest, granite and a switchback climb.','alpine'],
  ['meridian','Meridian','A downtown street circuit between concrete, plazas and closely stacked blocks.','city'],
  ['costa-brava','Costa Brava','A coastal cliff road with fast sweepers, stone walls and long sea views.','coast'],
  ['serpentine-pass','Serpentine Pass','A mountain highway with stacked switchbacks and a run below a rock face.','pass'],
  ['kyle-bridges','Kyle Bridges','A highway over a sea loch with a curved bridge, tunnel and concrete-arched bridge.','loch'],
  ['redwood-highway','Redwood Highway','A forest highway between giant trees, forest shade and sunlit clearings.','redwood'],
  ['gor-road','GOR Road','A long urban road circuit based on GOR Road in Hyderabad, Pakistan.','sindh'],
];

const nav = `<nav aria-label="FLATSIX pages"><a href="/">Play</a> <a href="/how-to-play">How to play</a> <a href="/about">About</a> <a href="/credits">Credits</a></nav>`;
const baseCss = `body{margin:0;background:#0b0c0e;color:#f3f1ec;font-family:Arial,sans-serif}main{max-width:900px;margin:auto;padding:32px 20px 64px;line-height:1.6}a{color:#ff7546}nav{display:flex;flex-wrap:wrap;gap:16px;margin-bottom:28px}h1{font-size:clamp(2.2rem,8vw,4.6rem);line-height:.95}h2{margin-top:2rem}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.card{padding:16px;border:1px solid #35383d;border-radius:6px}img{display:block;max-width:100%;height:auto;border-radius:6px}.photo{margin:24px 0}.muted{color:#b9b8b3}`;

function page({title,description,path,body,schema,mainEntity}) {
  const json = JSON.stringify(schema);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="description" content="${description}"><link rel="canonical" href="${origin}${path}"><meta name="robots" content="index,follow,max-image-preview:large"><meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:url" content="${origin}${path}"><meta property="og:image" content="${origin}/og-image.jpg"><link rel="icon" href="/favicon.svg"><style>${baseCss}</style><script type="application/ld+json">${json}</script></head><body><main>${nav}${body}<footer><p><a href="/">Return to FLATSIX</a></p></footer></main></body></html>`;
}

function authorSchema(path, name, description) {
  return { '@context':'https://schema.org','@type':'WebPage','@id':`${origin}${path}`,'name':name,'description':description,'url':`${origin}${path}`,'isPartOf':{'@id':`${origin}/#website`},'author':{'@type':'Person','name':'Mudassir','sameAs':'https://github.com/10mudassir007'} };
}

const out = resolve(process.argv[2] || 'dist');
for (const [slug,name,description,theme] of circuits) {
  const path = `/circuits/${slug}`;
  const body = `<h1>${name}</h1><p class="muted">${description}</p><figure class="photo"><img src="/costa-brava-${slug==='costa-brava'?1:2}.webp" alt="FLATSIX race car and circuit scene from gameplay on ${name}" width="960" height="415"><figcaption>Gameplay footage from FLATSIX.</figcaption></figure><h2>Race here</h2><p>Choose <strong>${name}</strong> in Race, Time trial or Free drive, then select weather and a car setup from the in-game menu.</p><p><a href="/">Open FLATSIX and select ${name}</a></p><h2>More circuits</h2><div class="grid">${circuits.filter(c=>c[0]!==slug).map(c=>`<a class="card" href="/circuits/${c[0]}">${c[1]}</a>`).join('')}</div>`;
  const schema = authorSchema(path,name,description);
  schema['@type'] = 'CollectionPage';
  schema.about = { '@type':'Place','name':name,'description':description };
  schema.image = `${origin}/costa-brava-${slug==='costa-brava'?1:2}.webp`;
  mkdirSync(resolve(out, 'circuits', slug), {recursive:true});
  writeFileSync(resolve(out,'circuits',slug,'index.html'), page({title:`${name} — FLATSIX Circuit`,description:`Race ${name} in FLATSIX. ${description}`,path,body,schema}));
}

const staticPages = [
 ['/how-to-play','How to play FLATSIX','Choose a mode, circuit and weather. FLATSIX supports Race, Time trial, Free drive, keyboard, gamepad and touch.','<h1>How to play</h1><p>Choose Race, Time trial or Free drive, select a circuit and conditions, then start. Your car and records stay in this browser.</p><h2>Modes</h2><div class="grid"><div class="card"><h3>Race</h3><p>Start on a grid against up to nine computer drivers in one to twenty laps.</p></div><div class="card"><h3>Time trial</h3><p>Set the pace alone, earn medals and race your ghost from the best lap.</p></div><div class="card"><h3>Free drive</h3><p>Drive without a clock or rivals and change weather while on the road.</p></div></div><h2>Controls</h2><p><strong>Keyboard:</strong> W or Up accelerates; S or Down brakes and reverses; A/D or arrows steer; Space uses the handbrake; E/Q shift; C changes camera; R returns to the road; Esc pauses.</p><p>Gamepads and touch controls are supported. Open Settings to choose touch steering and driving assists.</p>'],
 ['/about','About FLATSIX','FLATSIX is a free 3D browser racing game with seven circuits, changing weather and browser-local records.','<h1>About FLATSIX</h1><p>FLATSIX is a free 3D racing game that runs in a modern browser. It has one car in many paint, wheel and livery combinations, seven circuits, six kinds of weather and light, and a view from the driver\'s seat.</p><p>No account or download is required. Records, car colours and settings are stored locally in the browser.</p><figure class="photo"><img src="/costa-brava-3.webp" alt="FLATSIX coast-road gameplay viewed from inside the car" width="960" height="415"></figure><p><a href="/">Play FLATSIX</a></p>'],
 ['/credits','FLATSIX credits','Credits for FLATSIX source, map data and third-party materials.','<h1>Credits</h1><p>FLATSIX is developed by Mudassir and published as an open browser game.</p><h2>Author and source</h2><p><a href="https://github.com/10mudassir007/flatsix">View the FLATSIX source code on GitHub</a>. Contact or follow the project through its GitHub profile.</p><h2>Map data</h2><p>The GOR Road circuit is based on OpenStreetMap data by <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, available under the <a href="https://opendatacommons.org/licenses/odbl/">Open Database License</a>.</p><h2>Game materials</h2><p>The one-in-many-colours FLATSIX car, seven courses and browser-generated audio are presented in the game experience.</p>'],
];
for (const [path,title,description,body] of staticPages) {
  const [slug] = path.slice(1).split('/');
  mkdirSync(resolve(out), {recursive:true});
  writeFileSync(resolve(out, `${slug}.html`), page({title,description,path,body,schema:authorSchema(path,title,description)}));
}

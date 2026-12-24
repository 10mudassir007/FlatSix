# FLATSIX

A racing game that runs in the browser. One car in many colours, seven circuits, six kinds of weather and light, and a view from the driver's seat.

## Play

You need Node 22.12 or newer.

```
npm install
npm run dev
```

Open http://localhost:5280. Sound starts after your first click or key press.

To put it online:

```
npm run build
```

Upload the `dist` folder to any static host over https. It needs no server code and works from a subfolder. Browsers refuse to run it by double-clicking `index.html`; use `npm run preview` to try a build on your own machine.

## Modes

- **Race**: you against up to 9 computer drivers, at four levels of pace.
- **Time trial**: alone against the clock, for medals, with a ghost of your best lap.
- **Free drive**: no clock and no rivals. Change the weather whenever you like.

Conditions: clear day, golden hour, night, neon city, downpour and snowfall. Grip changes with them; snow has less than half the grip of a dry day.

## Circuits

- **Kestrel Ridge**: alpine circuit
- **Meridian**: downtown street circuit
- **Costa Brava**: coastal cliff road
- **Serpentine Pass**: mountain highway with stacked switchbacks and a run below a rock face
- **Kyle Bridges**: highway over a sea loch, with a curved bridge, a tunnel and a bridge hung from concrete arches
- **Redwood Highway**: forest highway between giant trees
- **GOR Road**: Hyderabad, Pakistan, from Shahbaz Flyover to the Latifabad No. 7 underpass and back

GOR Road follows the real road's course. Its details come from satellite pictures, news photos and video. The shop names are made up.

## Help, damage and films

All of these are in Settings.

- **Driving help** adds grip and brakes for you when you are far too fast for a bend. Off, Some or Full.
- **Driving line** is painted on the road: green to keep going, yellow to ease off, red to brake. Off, Corners or Always.
- **Damage** bends the car where it is hit. On Full, a bent car also loses power and pulls to one side. Press R to go back to the track with a repaired car.
- **Race films** play before the start and at the finish. Space skips them.
- **Crash camera** shows heavy crashes in slow motion.

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Accelerate | W or ↑ | Right trigger |
| Brake, reverse | S or ↓ | Left trigger |
| Steer | A D or ← → | Left stick |
| Handbrake | Space | B |
| Shift up, down | E, Q | A, X |
| Change camera | C | Y |
| Look back | V | Left bumper |
| Back on track, repaired | R | Back |
| Headlights | L | D-pad up |
| Next weather (free drive) | N | D-pad down |
| Wipers on, off | I | |
| Hide HUD | H | |
| Skip a film | Space | |
| Pause | Esc | Start |

### On a phone or tablet

The game always fills the screen sideways, even when the phone's rotation is locked. On Android it also goes full screen. On an iPhone, use Share, then Add to Home Screen, to play without the browser's bars.

- **Steering wheel**: put a thumb anywhere on the left and slide it sideways. Settings also offers two arrows, or tilting the phone.
- **Gas and brake**: press high on a pedal for full, low for a light press. Your thumb can roll from one to the other.
- **Handbrake**: the round button above the pedals.
- **Top right**: back on track, camera and pause. Free drive adds the weather.

Settings can also make the car accelerate by itself, move the pedals to the left and turn vibration off.

Records, car colours and settings are kept in the browser you play in.

## If it runs slowly

The game picks a quality level for your graphics chip and lowers the resolution when the frame rate drops. For a further gain, choose Low in Settings. On a laptop with two graphics chips, make sure the browser uses the faster one.

## Working on it

- `src/sim`: car physics and computer drivers
- `src/world`: circuits, landscape, city and weather
- `src/gfx`: car, materials, lighting and picture effects
- `src/audio`: engine, tyres, weather and music, all generated in code
- `src/ui`: menus and HUD
- `art/car`: Blender scripts that build the car; `node scripts/pack-car.mjs` compresses the exports into `public/car`

`npm test` checks the physics, the circuits and that the computer drivers finish clean laps in every kind of weather.

## Credits

The course of GOR Road is based on map data © OpenStreetMap contributors, available under the [Open Database License](https://www.openstreetmap.org/copyright).

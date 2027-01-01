import '@fontsource-variable/archivo/wdth.css';
import './ui/style.css';
import { render } from 'preact';
import { Game } from './game/game';
import { fatal } from './game/state';
import { App } from './ui/app';
import { game } from './ui/bits';

render(<App />, document.getElementById('ui')!);
Game.boot(document.getElementById('gl') as HTMLCanvasElement).then(
  (g) => {
    game.value = g;
    void import('./audio/audio').then(({ GameAudio }) => {
      const audio = new GameAudio(g);
      g.onSound = (dt) => audio.update(dt);
      if (import.meta.env.DEV) Object.assign(window, { game: g, audio, ready: true });
    });
    if (import.meta.env.DEV) Object.assign(window, { game: g, ready: true });
  },
  (e: unknown) => {
    console.error(e);
    fatal.value = e instanceof Error ? e.message : String(e);
  },
);

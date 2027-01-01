import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  // Relative, so the built game works from any folder on a host.
  base: './',
  // Only real components: its live-reload code must stay out of files the audio thread loads.
  // Found up front, so the first page load never has to restart halfway.
  optimizeDeps: { include: ['preact', 'preact/hooks', 'preact/jsx-dev-runtime', '@preact/signals', 'three', 'three/addons/loaders/GLTFLoader.js', 'three/addons/libs/meshopt_decoder.module.js', 'three/addons/lights/SunLight.js'] },
  server: { port: 5280 },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules/@preact') || id.includes('node_modules/preact')) return 'preact';
        },
      },
    },
  },
  plugins: [
    preact({ include: /\.tsx$/ }),
    {
      name: 'flatsix-content-pages',
      closeBundle: async () => {
        const { execFile } = await import('node:child_process');
        await new Promise<void>((resolve, reject) => execFile(process.execPath, ['scripts/generate-content.mjs', 'dist'], (error) => error ? reject(error) : resolve()));
      },
    },
  ],
});

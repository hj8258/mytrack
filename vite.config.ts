import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json';

// Test builds look different from the published app, so both can be installed on one device.
export default defineConfig(({ mode }) => {
  const test = mode !== 'production' && mode !== 'test';
  const name = test ? `MyTrack ${mode}` : 'MyTrack';
  const built = test ? new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '';
  return {
    // Relative paths, so the app works from any GitHub Pages folder (e.g. /mytrack/).
    base: './',
    publicDir: test ? 'public-beta' : 'public',
    define: { __APP_VERSION__: JSON.stringify(pkg.version), __BUILD_TIME__: JSON.stringify(built) },
    plugins: [
      preact(),
      {
        name: 'test-build-page',
        transformIndexHtml: (html) => !test ? html : html
          .replace('<title>MyTrack</title>', `<meta name="robots" content="noindex" />\n    <title>${name}</title>`)
          .replace('app-title" content="MyTrack"', `app-title" content="${name}"`),
      },
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png'],
        manifest: {
          name,
          short_name: name,
          description: 'Your recurring tasks and how well you kept them.',
          start_url: './',
          scope: './',
          display: 'standalone',
          background_color: '#f6f4ef',
          theme_color: '#2f7d6d',
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: { globPatterns: ['**/*.{js,css,html,svg,png}'] },
      }),
    ],
    test: { environment: 'node' },
  };
});

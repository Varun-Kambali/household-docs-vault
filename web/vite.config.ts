import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'
import { fontPreload } from './src/build/fontPreload.ts'
import { MANIFEST, PRECACHE_GLOBS } from './src/build/pwa.ts'

// The dev server sends API calls to `make run` on this machine, so the browser sees one origin
// and the API needs no CORS setting. The built app is served by the API itself.
const API = 'http://127.0.0.1:8710'

// The tests run in one fixed zone, ahead of UTC, so a day worked out from an ISO timestamp (UTC)
// instead of the local day fails the same way on every machine and in CI. Set here, in the main
// process, before the test workers start, so they all inherit it.
process.env.TZ = 'Asia/Kolkata'

export default defineConfig({
  plugins: [
    react(),
    fontPreload(),
    // The service worker is src/sw.ts, written by hand: the plugin compiles it and fills in the
    // list of built files it keeps. No registration script is injected: updates.ts registers it
    // and decides when a new build is taken.
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifest: MANIFEST,
      manifestFilename: 'manifest.webmanifest',
      injectManifest: { globPatterns: PRECACHE_GLOBS },
    }),
  ],
  build: {
    // The app's CSP lets styles, scripts and fonts come from its own origin only, and a data: URL
    // is not that. Every built file stays a file.
    assetsInlineLimit: 0,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/v1': API, '/healthz': API },
  },
  test: {
    environment: 'jsdom',
    server: {
      deps: {
        inline: ['@panzoom/panzoom'],
      },
    },
    // The Playwright specs in e2e/ run under `npm run e2e`, not here.
    exclude: [...configDefaults.exclude, 'e2e/**'],
    restoreMocks: true,
    unstubGlobals: true,
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      // Every source file, so none can fall below the gate unseen. Each file has to reach the
      // thresholds on its own, so a well-covered file cannot cover for another. Left out: the
      // types generated from the API, the tests, the mount in main.tsx and the service worker.
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/api/schema.d.ts',
        'src/**/*.test.{ts,tsx}',
        'src/test/**',
        'src/main.tsx',
        // The worker runs in a worker, not here; what it decides is swPolicy.ts, which is covered.
        'src/sw.ts',
      ],
      reporter: ['text'],
      thresholds: { perFile: true, statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
})

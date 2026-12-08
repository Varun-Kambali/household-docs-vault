/// <reference types="node" />
// What makes Arca installable: the web app manifest and the list of files the service worker keeps.
// vite.config.ts hands both to vite-plugin-pwa (`injectManifest`); manifest.test.ts checks them.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { ManifestOptions } from 'vite-plugin-pwa'

// The status bar and the splash screen take the page's own background, so the manifest reads it
// from the tokens (light is the default; index.html carries the dark one for the system setting).
const tokens = readFileSync(join(import.meta.dirname, '..', 'styles', 'tokens.css'), 'utf8')
const light = /--color-bg:\s*(#[0-9a-fA-F]{6})\s*;/.exec(tokens)?.[1]
/* v8 ignore next -- a build-time guard: a tokens file with no background fails the build */
if (light === undefined) throw new Error('pwa: no --color-bg in styles/tokens.css')

export const MANIFEST: Partial<ManifestOptions> = {
  id: '/',
  name: 'Arca',
  short_name: 'Arca',
  description: 'Your household documents, found from a short prompt.',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  theme_color: light,
  background_color: light,
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    {
      src: '/icons/icon-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
}

// The built files the worker keeps: the shell and what it loads (not the manifest, which is always
// asked of the server). Nothing from the API is a file of
// the build, so none of these patterns can reach it (and sw.ts refuses it again, see swPolicy.ts).
export const PRECACHE_GLOBS = ['**/*.{html,js,css,woff2,svg,png,jpg}']

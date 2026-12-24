/// <reference types="node" />
// What makes Arca installable: the web app manifest and the list of files the service worker keeps.
// vite.config.ts hands both to vite-plugin-pwa (`injectManifest`); manifest.test.ts checks them.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { ManifestOptions } from 'vite-plugin-pwa'

import { SHARE_FIELD, SHARE_PATH } from '../add/share.ts'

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
  // Android lists Arca in its Share sheet for photos and PDFs. It drops any other type without a
  // word, so every kind of image is let in and Add gives the reason for one it cannot take. MIME
  // types and extensions both: apps name their files by one or the other.
  share_target: {
    action: SHARE_PATH,
    method: 'POST',
    enctype: 'multipart/form-data',
    params: {
      files: [
        {
          name: SHARE_FIELD,
          accept: [
            ...['image/*', '.jpg', '.jpeg', '.png', '.heic', '.heif', 'application/pdf', '.pdf'],
            // A recorder may call its file a video (add/pick.ts tells them apart).
            ...[
              'audio/*',
              'video/mp4',
              'video/3gpp',
              '.m4a',
              '.3gp',
              '.3gpp',
              '.mp3',
              '.aac',
              '.wav',
              '.ogg',
              '.opus',
              '.amr',
            ],
          ],
        },
      ],
    },
  },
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

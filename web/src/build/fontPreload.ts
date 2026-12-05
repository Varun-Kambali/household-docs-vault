import type { Plugin } from 'vite'

// The sans file's hashed name changes with its content, so it is found by pattern. The mono file
// shares the prefix up to "geist-", which is why the pattern spells out "latin-wght".
const SANS_FONT = /(^|\/)geist-latin-wght-normal-[\w-]+\.woff2$/

// The font is font-display: optional, so it only shows if it is ready at first paint. Without a
// preload the file is requested after the CSS is parsed, which is too late, and the first visit
// after every build keeps the system font. The preload starts the request with the HTML.
export function fontPreload(): Plugin {
  return {
    name: 'font-preload',
    transformIndexHtml(_html, ctx) {
      // No bundle in dev: the font is served from its source path and nothing is hashed.
      if (!ctx.bundle) return []
      const file = Object.keys(ctx.bundle).find((name) => SANS_FONT.test(name))
      // A renamed Fontsource file must fail the build, not ship without the preload.
      if (!file) throw new Error('font-preload: no geist-latin-wght-normal-*.woff2 in the bundle')
      return [
        {
          tag: 'link',
          attrs: {
            rel: 'preload',
            href: `/${file}`,
            as: 'font',
            type: 'font/woff2',
            // Font preloads need crossorigin even from the same origin, or the file is fetched twice.
            crossorigin: true,
          },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

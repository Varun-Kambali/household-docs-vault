import type { IndexHtmlTransformContext, IndexHtmlTransformHook } from 'vite'
import { describe, expect, it } from 'vitest'
import { fontPreload } from './fontPreload'

type OutputBundle = NonNullable<IndexHtmlTransformContext['bundle']>

function run(bundle: OutputBundle | undefined) {
  const hook = fontPreload().transformIndexHtml as IndexHtmlTransformHook
  const ctx = { path: '/index.html', filename: 'index.html', bundle } as IndexHtmlTransformContext
  return hook.call({} as never, '<html></html>', ctx)
}

function bundleOf(...names: string[]): OutputBundle {
  return Object.fromEntries(
    names.map((name) => [`assets/${name}`, { type: 'asset', fileName: `assets/${name}` }]),
  ) as unknown as OutputBundle
}

describe('fontPreload', () => {
  it('preloads the sans file and not the mono one', async () => {
    const tags = await run(
      bundleOf(
        'geist-mono-latin-wght-normal-XN7g48iV.woff2',
        'geist-latin-wght-normal-BgDaEnEv.woff2',
        'index-abc.css',
      ),
    )
    expect(tags).toEqual([
      {
        tag: 'link',
        attrs: {
          rel: 'preload',
          href: '/assets/geist-latin-wght-normal-BgDaEnEv.woff2',
          as: 'font',
          type: 'font/woff2',
          crossorigin: true,
        },
        injectTo: 'head-prepend',
      },
    ])
  })

  it('adds nothing in dev, where there is no bundle', async () => {
    expect(await run(undefined)).toEqual([])
  })

  it('fails the build when the sans file is missing', () => {
    expect(() => run(bundleOf('geist-mono-latin-wght-normal-XN7g48iV.woff2'))).toThrow(
      /geist-latin-wght-normal/,
    )
  })
})

/// <reference lib="dom" />
// Viewer zoom on a phone (scenario 16): pinch, double-tap and one-finger pan on the page image,
// zoom buttons in the inspector, touch-action switching so vertical and sideways scroll still work
// at 1x, and cited-line outlines remaining tappable while zoomed.
import type { CDPSession, Locator, Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

async function scaleOf(content: Locator): Promise<number> {
  return content.evaluate((el) => {
    const transform = getComputedStyle(el).transform
    if (transform === 'none') return 1
    const match = /^matrix\(([^,]+),/.exec(transform)
    return match ? Number(match[1]) : 1
  })
}

async function panOf(content: Locator): Promise<{ x: number; y: number }> {
  return content.evaluate((el) => {
    const transform = getComputedStyle(el).transform
    if (transform === 'none') return { x: 0, y: 0 }
    const match = /^matrix\(([^)]+)\)/.exec(transform)
    if (!match) return { x: 0, y: 0 }
    const parts = match[1]!.split(',').map((part) => Number(part.trim()))
    return { x: parts[4] ?? 0, y: parts[5] ?? 0 }
  })
}

async function settledBox(locator: Locator) {
  let prev = (await locator.boundingBox())!
  for (let i = 0; i < 20; i += 1) {
    await locator.page().waitForTimeout(50)
    const next = (await locator.boundingBox())!
    if (
      Math.abs(next.x - prev.x) < 0.5 &&
      Math.abs(next.y - prev.y) < 0.5 &&
      Math.abs(next.width - prev.width) < 0.5 &&
      Math.abs(next.height - prev.height) < 0.5
    ) {
      return next
    }
    prev = next
  }
  return prev
}

async function waitForPageReady(page: Page, url: string): Promise<void> {
  await page.goto(url)
  const img = page.locator('[data-testid="page-1"] img')
  await expect(img).toBeVisible()
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true)
}

async function touchSwipe(
  cdp: CDPSession,
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps = 10,
): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: Math.round(from.x), y: Math.round(from.y), id: 1 }],
  })
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        {
          x: Math.round(from.x + (to.x - from.x) * t),
          y: Math.round(from.y + (to.y - from.y) * t),
          id: 1,
        },
      ],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  })
}

test('double-tap zooms to 2, cited lines stay tappable, one-finger pans, and second double-tap resets', async ({
  page,
}) => {
  await waitForPageReady(page, '/doc/doc-photo?lines=0,3')
  await expect(page.locator('.outline')).toHaveCount(2)

  const layer = page.locator('.zoom-layer')
  const content = page.locator('.zoom-content')
  const zoomOut = page.getByRole('button', { name: 'Zoom out' })
  const resetZoom = page.getByRole('button', { name: 'Reset zoom' })
  const zoomIn = page.getByRole('button', { name: 'Zoom in' })

  await expect(layer).toHaveCSS('overflow', 'clip')
  await expect(layer).toHaveCSS('touch-action', 'pan-x pan-y')
  await expect(zoomOut).toBeDisabled()
  await expect(resetZoom).toBeDisabled()
  await expect(zoomIn).toBeEnabled()

  // Wait until initial scroll-into-view settles before reading outline coordinates.
  const secondOutlineBox = await settledBox(page.locator('.outline').nth(1))
  const tapX = secondOutlineBox.x + secondOutlineBox.width / 2
  const tapY = secondOutlineBox.y + secondOutlineBox.height + 16

  // Double-tap just below the lower outline's hit box so line 3 stays in view after zoom.
  await page.touchscreen.tap(tapX, tapY)
  await page.touchscreen.tap(tapX, tapY)

  await expect.poll(() => scaleOf(content)).toBeCloseTo(2, 1)
  await expect(layer).toHaveCSS('touch-action', 'none')
  await expect(zoomOut).toBeEnabled()
  await expect(resetZoom).toBeEnabled()

  // Zooming stays clipped inside the page frame with no sideways page overflow.
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('.window-main')!
    return main.scrollWidth - main.clientWidth
  })
  expect(overflow).toBeLessThanOrEqual(0)

  // Tap 8 px outside line 3's drawn mark (inside its hit box) while zoomed and before pan.
  const markBox = await settledBox(page.locator('.outline-mark').nth(1))
  const tapMarkX = markBox.x + markBox.width / 2
  const tapMarkY = markBox.y + markBox.height + 8
  const hitLine = await page.evaluate(
    ([x, y]) =>
      document.elementFromPoint(x!, y!)?.closest('.outline')?.getAttribute('data-line') ?? null,
    [tapMarkX, tapMarkY],
  )
  expect(hitLine, '8 px tap point did not land on line 3 outline').toBe('3')
  await page.touchscreen.tap(tapMarkX, tapMarkY)
  await expect.poll(() => new URL(page.url()).searchParams.get('lines')).toBe('3')
  await expect.poll(() => scaleOf(content)).toBeCloseTo(2, 1)

  // One-finger pan while zoomed moves the page.
  const beforePan = await panOf(content)
  await content.evaluate(
    (el, [x, y]) => {
      const dispatch = (target: EventTarget, type: string, cx: number, cy: number) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 11,
            pointerType: 'touch',
            button: 0,
            clientX: cx,
            clientY: cy,
          }),
        )
      dispatch(el, 'pointerdown', x!, y!)
      dispatch(document, 'pointermove', x! + 40, y! + 40)
      dispatch(document, 'pointerup', x! + 40, y! + 40)
    },
    [tapX, tapY],
  )
  await expect.poll(() => panOf(content)).not.toEqual(beforePan)

  // Pick a visible point inside .zoom-content well away from every .outline after the pan. Chromium
  // moves a touch onto a clickable element within the finger's reach (touch adjustment), so a point
  // just outside an outline's box still lands on the outline, as it would on an Android phone.
  const resetPoint = await page.evaluate(() => {
    const zoomLayer = document.querySelector('.zoom-layer')
    if (!zoomLayer) return null
    const rect = zoomLayer.getBoundingClientRect()
    const left = Math.max(rect.left + 8, 8)
    const right = Math.min(rect.right - 8, window.innerWidth - 8)
    const top = Math.max(rect.top + 8, 64)
    const bottom = Math.min(rect.bottom - 8, window.innerHeight - 80)
    const outlines = Array.from(document.querySelectorAll('.outline'), (o) =>
      o.getBoundingClientRect(),
    )
    const REACH = 32
    const cols = 8
    const rows = 10
    for (let r = 0; r < rows; r += 1) {
      const y = top + ((bottom - top) * (r + 0.5)) / rows
      for (let c = 0; c < cols; c += 1) {
        const x = left + ((right - left) * (c + 0.5)) / cols
        const el = document.elementFromPoint(x, y)
        const clear = outlines.every(
          (o) =>
            x < o.left - REACH || x > o.right + REACH || y < o.top - REACH || y > o.bottom + REACH,
        )
        if (el?.closest('.zoom-content') && !el.closest('.outline') && clear) {
          return { x, y }
        }
      }
    }
    return null
  })
  expect(
    resetPoint,
    'No point inside .zoom-content at least 32 px from every .outline for the second double tap',
  ).not.toBeNull()
  await page.touchscreen.tap(resetPoint!.x, resetPoint!.y)
  await page.touchscreen.tap(resetPoint!.x, resetPoint!.y)

  await expect.poll(() => scaleOf(content)).toBeCloseTo(1, 1)
  await expect(layer).toHaveCSS('touch-action', 'pan-x pan-y')
  await expect(zoomOut).toBeDisabled()
  await expect(resetZoom).toBeDisabled()
})

test('one-finger touch swipes scroll the viewer vertically at fit width and sideways at 100%', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'CDP touch is Chromium only')
  await waitForPageReady(page, '/doc/doc-photo')

  await page.evaluate(() => {
    document.querySelector('.window-main')!.scrollTop = 0
  })
  const layerBox = await settledBox(page.locator('.zoom-layer'))
  const viewport = page.viewportSize()!
  const swipeX = layerBox.x + layerBox.width / 2
  const startY = Math.min(layerBox.y + layerBox.height * 0.7, viewport.height - 90)

  const cdp = await page.context().newCDPSession(page)
  const scrollTopBefore = await page.evaluate(
    () => document.querySelector('.window-main')!.scrollTop,
  )
  await touchSwipe(cdp, { x: swipeX, y: startY }, { x: swipeX, y: startY - 200 })
  await expect
    .poll(() => page.evaluate(() => document.querySelector('.window-main')!.scrollTop))
    .toBeGreaterThan(scrollTopBefore)

  await page.getByRole('radio', { name: '100%' }).click()
  const img = page.locator('[data-testid="page-1"] img')
  await expect
    .poll(() =>
      img.evaluate(
        (el: HTMLImageElement) =>
          el.complete &&
          el.naturalWidth > 0 &&
          document.querySelector('.viewer-pages')!.scrollWidth >
            document.querySelector('.viewer-pages')!.clientWidth,
      ),
    )
    .toBe(true)

  await page.evaluate(() => {
    document.querySelector('.window-main')!.scrollTop = 0
  })
  const actualBox = await settledBox(page.locator('.viewer-pages'))
  const midY = Math.min(actualBox.y + actualBox.height * 0.5, viewport.height - 90)
  const scrollLeftBefore = await page.evaluate(
    () => document.querySelector('.viewer-pages')!.scrollLeft,
  )
  await touchSwipe(
    cdp,
    { x: actualBox.x + actualBox.width * 0.75, y: midY },
    { x: actualBox.x + actualBox.width * 0.2, y: midY },
  )
  await expect
    .poll(() => page.evaluate(() => document.querySelector('.viewer-pages')!.scrollLeft))
    .toBeGreaterThan(scrollLeftBefore)
})

test('pinch zooms the page image without disabling browser zoom', async ({ page }) => {
  await waitForPageReady(page, '/doc/doc-photo')
  const viewportMeta = await page.locator('meta[name="viewport"]').getAttribute('content')
  expect(viewportMeta).not.toMatch(/user-scalable\s*=\s*(no|0)/i)
  expect(viewportMeta).not.toMatch(/maximum-scale/i)

  const layer = page.locator('.zoom-layer')
  const content = page.locator('.zoom-content')
  const box = await settledBox(layer)
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2

  await content.evaluate(
    (el, [x, y]) => {
      const dispatch = (
        target: EventTarget,
        type: string,
        pointerId: number,
        px: number,
        py: number,
      ) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId,
            pointerType: 'touch',
            button: 0,
            clientX: px,
            clientY: py,
          }),
        )
      dispatch(el, 'pointerdown', 1, x! - 20, y!)
      dispatch(el, 'pointerdown', 2, x! + 20, y!)
      dispatch(document, 'pointermove', 2, x! + 140, y!)
      dispatch(document, 'pointerup', 1, x! - 20, y!)
      dispatch(document, 'pointerup', 2, x! + 140, y!)
    },
    [cx, cy],
  )

  await expect.poll(() => scaleOf(content)).toBeGreaterThan(1.3)
  await expect(layer).toHaveCSS('touch-action', 'none')
})

test('zoom buttons scale between 1 and 4 and changing page size resets zoom', async ({ page }) => {
  await waitForPageReady(page, '/doc/doc-photo')
  const content = page.locator('.zoom-content')
  const zoomOut = page.getByRole('button', { name: 'Zoom out' })
  const resetZoom = page.getByRole('button', { name: 'Reset zoom' })
  const zoomIn = page.getByRole('button', { name: 'Zoom in' })

  for (const button of [zoomOut, resetZoom, zoomIn]) {
    const rect = (await button.boundingBox())!
    expect(rect.width).toBeGreaterThanOrEqual(43.5)
    expect(rect.height).toBeGreaterThanOrEqual(43.5)
  }

  for (let i = 0; i < 6; i += 1) {
    if (await zoomIn.isDisabled()) break
    await zoomIn.click()
  }
  await expect(zoomIn).toBeDisabled()
  await expect.poll(() => scaleOf(content)).toBeCloseTo(4, 1)

  await zoomOut.click()
  await expect(zoomIn).toBeEnabled()
  await expect.poll(() => scaleOf(content)).toBeLessThan(4)

  await page.getByRole('radio', { name: '100%' }).click()
  await expect(resetZoom).toBeDisabled()
  await expect(zoomOut).toBeDisabled()
  await expect.poll(() => scaleOf(content)).toBeCloseTo(1, 1)
})

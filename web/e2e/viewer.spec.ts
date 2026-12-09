/// <reference lib="dom" />
// Viewer zoom on a phone (scenario 16): pinch, double-tap and one-finger pan on the page image,
// zoom buttons in the inspector, touch-action switching so vertical scroll still works at 1x,
// and cited-line outlines remaining tappable while zoomed.
import type { Locator, Page } from '@playwright/test'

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

async function waitForPageReady(page: Page, url: string): Promise<void> {
  await page.goto(url)
  const img = page.locator('[data-testid="page-1"] img')
  await expect(img).toBeVisible()
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true)
}

test('double-tap zooms to 2, one-finger pans, cited lines stay tappable, and second double-tap resets', async ({
  page,
}) => {
  await waitForPageReady(page, '/doc/doc-photo?lines=0,3')
  await expect(page.locator('.outline')).toHaveCount(2)

  const layer = page.locator('.zoom-layer')
  const content = page.locator('.zoom-content')
  const zoomOut = page.getByRole('button', { name: 'Zoom out' })
  const resetZoom = page.getByRole('button', { name: 'Reset zoom' })
  const zoomIn = page.getByRole('button', { name: 'Zoom in' })

  await expect(layer).toHaveCSS('touch-action', 'pan-y')
  await expect(zoomOut).toBeDisabled()
  await expect(resetZoom).toBeDisabled()
  await expect(zoomIn).toBeEnabled()

  await layer.scrollIntoViewIfNeeded()
  const box = (await layer.boundingBox())!
  const tapX = box.x + box.width * 0.65
  const tapY = box.y + box.height * 0.65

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

  // Tap a cited-line outline (8 px outside its drawn mark, inside its hit box) while zoomed.
  const mark = page.locator('.outline-mark').first()
  await mark.scrollIntoViewIfNeeded()
  const markBox = (await mark.boundingBox())!
  await page.touchscreen.tap(markBox.x + markBox.width / 2, markBox.y + markBox.height + 8)
  await expect.poll(() => new URL(page.url()).searchParams.get('lines')).toBe('0')
  await expect.poll(() => scaleOf(content)).toBeCloseTo(2, 1)

  // Second double-tap away from outlines resets to scale 1 and restores pan-y scrolling.
  await layer.scrollIntoViewIfNeeded()
  const afterBox = (await layer.boundingBox())!
  const resetX = afterBox.x + afterBox.width * 0.65
  const resetY = afterBox.y + afterBox.height * 0.65
  await page.touchscreen.tap(resetX, resetY)
  await page.touchscreen.tap(resetX, resetY)

  await expect.poll(() => scaleOf(content)).toBeCloseTo(1, 1)
  await expect(layer).toHaveCSS('touch-action', 'pan-y')
  await expect(zoomOut).toBeDisabled()
  await expect(resetZoom).toBeDisabled()
})

test('pinch zooms the page image without disabling browser zoom', async ({ page }) => {
  await waitForPageReady(page, '/doc/doc-photo')
  const viewportMeta = await page.locator('meta[name="viewport"]').getAttribute('content')
  expect(viewportMeta).not.toMatch(/user-scalable\s*=\s*(no|0)/i)
  expect(viewportMeta).not.toMatch(/maximum-scale/i)

  const layer = page.locator('.zoom-layer')
  const content = page.locator('.zoom-content')
  await layer.scrollIntoViewIfNeeded()
  const box = (await layer.boundingBox())!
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

/// <reference lib="dom" />
// A recording of a visit, on both phone presets: chosen on Add with whose visit it was, and played
// on its page. The fixture API answers; the filing itself is tested on the Mac's side.
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const SOUND = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64)])

test('a recording asks whose visit, is sent, and plays on its page', async ({ page }, testInfo) => {
  const name = `visit-${testInfo.project.name}.m4a`
  await page.goto('/add')
  const files = page.locator('input[type="file"][accept^="application/pdf"]')
  await files.setInputFiles([{ name, mimeType: 'audio/mp4', buffer: SOUND }])

  await expect(page.getByText('Ask the doctor before you record.')).toBeVisible()
  const send = page.getByRole('button', { name: 'Send' })
  // The Mac is nobody's phone, so nobody is chosen.
  await expect(send).toBeDisabled()
  const whose = page.getByRole('combobox', { name: 'Whose visit?' })
  await whose.selectOption({ index: 1 })
  for (const control of [whose, send, page.getByRole('button', { name: `Remove ${name}` })])
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await send.click()
  await expect(page.locator('.paper-row', { hasText: name })).toContainText('Filed in', {
    timeout: 10_000,
  })

  await page.goto('/doc/doc-visit')
  const player = page.locator('audio')
  await expect(player).toBeVisible()
  // Measured here and not in the unit test: WebKit keeps a minimum height of its own.
  expect((await player.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => Math.round(el.duration)))
    .toBe(1)
  await expect(page.getByRole('button', { name: 'Change person' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Download original' })).toBeVisible()
  await expect(page.locator('.viewer-pages img')).toHaveCount(0)
})

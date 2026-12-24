/// <reference lib="dom" />
// A recording of a visit, on both phone presets: chosen on Add with whose visit it was, and played
// on its page. The fixture API answers; the filing itself is tested on the Mac's side.
import { closeSync, ftruncateSync, openSync, writeSync } from 'node:fs'

import { FIXTURE_PORT } from './env.ts'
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

test.describe('a long recording on a phone', () => {
  // Not a loopback name, so that this is a phone and a paper can be held (see reach.spec.ts).
  test.use({ baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

  /** A sound file of this many MB, sparse on disk. */
  const sound = (path: string, mb: number): string => {
    const file = openSync(path, 'w')
    writeSync(file, 'ID3')
    ftruncateSync(file, mb * 1024 * 1024)
    closeSync(file)
    return path
  }

  test('over 120 MB is refused before it is held; under it is held and sent', async ({
    page,
    macAway,
    macBack,
  }, testInfo) => {
    const tag = testInfo.project.name
    const [long, fits] = [`two-hours-more-${tag}.m4a`, `just-fits-${tag}.m4a`]
    await macAway(page)
    await page.goto('/add')
    const files = page.locator('input[type="file"][accept^="application/pdf"]')

    await files.setInputFiles(sound(testInfo.outputPath(long), 121))
    await expect(
      page.getByText(
        'Recordings from a phone can be up to 120 MB, about two hours. Put a longer one in the Inbox folder.',
      ),
    ).toBeVisible()
    await expect(page.locator('.add-tray')).toHaveCount(0)
    await expect(page.locator('.paper-row')).toHaveCount(0)

    await files.setInputFiles(sound(testInfo.outputPath(fits), 119))
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.locator('.paper-row', { hasText: fits })).toContainText('Waiting')
    await macBack(page)
    await page.locator('.mac-away').getByRole('button', { name: 'Try again' }).click()
    await expect(page.locator('.paper-row', { hasText: fits })).toContainText('Filed in', {
      timeout: 20_000,
    })
  })
})

/// <reference lib="dom" />
// Wide-screen desktop checks (1440 x 900, fine pointer) for D2, D10, D12 and D14.
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })

// oxlint-disable-next-line no-empty-pattern
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop-chrome', 'runs on the desktop project only')
})

for (const theme of ['light', 'dark'] as const) {
  for (const route of ['/', '/inbox'] as const) {
    test(`nothing shows in the 8 px band above the floating toolbar on ${route} (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme })
      await page.goto(route)
      if (route === '/') {
        await expect(page.locator('.home .tk').first()).toBeVisible()
      } else {
        await expect(page.locator('.inbox-page').first()).toBeVisible()
        await expect(page.locator('.inbox-screen')).toContainText('Activity')
      }
      // Enough room that content passes well under the bar; Inbox's Activity is a timeline of
      // days, so it is shorter than Home and may not scroll a full 600 px.
      await page.waitForFunction(() => {
        const main = document.querySelector('.window-main')
        return main !== null && main.scrollHeight - main.clientHeight >= 200
      })

      const measured = await page.evaluate(async () => {
        const main = document.querySelector<HTMLElement>('.window-main')!
        main.scrollTop = Math.min(600, main.scrollHeight - main.clientHeight)
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

        const bar = document.querySelector<HTMLElement>('.toolbar')!
        const barBox = bar.getBoundingClientRect()
        const mainBox = main.getBoundingClientRect()
        const ys = [1, Math.floor(barBox.top / 2), Math.floor(barBox.top) - 1].filter(
          (y) => y >= 0 && y < barBox.top,
        )
        const rightEdge = mainBox.left + main.clientWidth - 3
        const xs = [
          mainBox.left + 2,
          barBox.left - 2,
          barBox.left + 20,
          Math.floor((barBox.left + barBox.right) / 2),
          barBox.right - 20,
          barBox.right + 2,
          rightEdge,
        ]
        const leaks: string[] = []
        for (const y of ys) {
          for (const x of xs) {
            const top = document.elementsFromPoint(x, y)[0]
            if (top?.closest('.toolbar') == null) {
              leaks.push(
                `${x},${y}:${top?.tagName.toLowerCase() ?? 'none'}.${top?.className ?? ''}`,
              )
            }
          }
        }
        const barStyle = getComputedStyle(bar)
        const bandStyle = getComputedStyle(bar, '::before')
        const bodyBg = getComputedStyle(document.body).backgroundColor
        return {
          scrollTop: main.scrollTop,
          barTop: barBox.top,
          leftGap: barBox.left - mainBox.left,
          rightGap: mainBox.left + main.clientWidth - barBox.right,
          radius: parseFloat(barStyle.borderTopLeftRadius),
          backdrop: barStyle.backdropFilter,
          barBg: barStyle.backgroundColor,
          bandBg: bandStyle.backgroundColor,
          bodyBg,
          leaks,
        }
      })

      expect(measured.scrollTop).toBeGreaterThanOrEqual(190)
      expect(measured.barTop).toBeGreaterThanOrEqual(7)
      expect(measured.leaks).toEqual([])
      expect(measured.bandBg).toBe(measured.bodyBg)
      expect(measured.leftGap).toBeGreaterThan(0)
      expect(measured.rightGap).toBeGreaterThan(0)
      expect(measured.radius).toBeGreaterThan(0)
      expect(measured.backdrop).not.toBe('none')
      expect(measured.barBg).not.toBe(measured.bodyBg)
    })
  }
}

test('Home and a person name share one baseline in NamedDot on Coming up', async ({ page }) => {
  const due = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  await page.route('**/v1/coming-up', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        reminders: [
          {
            key: 'doc-home:rent_end::a',
            rule: 'rent_end',
            document_id: 'doc-photo',
            person_ids: ['home', 'p2'],
            title: 'Renew household rent agreement',
            due,
            fire: due,
            part: null,
            calendar_link: null,
            custom: false,
          },
        ],
        count_due_now: 1,
        handled_documents: [],
      }),
    }),
  )
  await page.goto('/coming-up')
  const meta = page.locator('.reminder-meta').first()
  await expect(meta).toContainText('Home')
  await expect(meta).toContainText('Kavita')

  const diff = await meta.evaluate((el) => {
    const spans = Array.from(
      el.querySelectorAll<HTMLElement>('.own > span:not(.pd):not(.visually-hidden)'),
    )
    const home = spans.find((s) => s.textContent === 'Home')!
    const kavita = spans.find((s) => s.textContent === 'Kavita')!
    return Math.abs(home.getBoundingClientRect().top - kavita.getBoundingClientRect().top)
  })
  expect(diff).toBeLessThanOrEqual(0.5)
})

for (const link of [null, 'https://calendar.google.com/calendar/render?action=TEMPLATE'])
  test(`Coming up keeps ${link === null ? 'no room for' : 'a column for'} Add to calendar when ${link === null ? 'no row has it' : 'one row has it'}`, async ({
    page,
  }) => {
    const due = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    const row = {
      rule: 'rent_end',
      document_id: 'doc-photo',
      person_ids: ['p2'],
      due,
      fire: due,
      part: null,
      custom: false,
    }
    await page.route('**/v1/coming-up', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          reminders: [
            { ...row, key: 'a:rent_end::1', title: 'Renew rent agreement', calendar_link: link },
            { ...row, key: 'b:rent_end::1', title: 'Pay the premium', calendar_link: null },
          ],
          count_due_now: 2,
          handled_documents: [],
        }),
      }),
    )
    await page.goto('/coming-up')
    const rows = page.locator('.reminder')
    await expect(rows).toHaveCount(2)
    await expect(page.getByRole('link', { name: /Add to calendar/ })).toHaveCount(link ? 1 : 0)
    // From the end of Snooze to the end of the row's actions, on the row without the button.
    const gap = await rows.nth(1).evaluate((li) => {
      const right = (selector: string) => li.querySelector(selector)!.getBoundingClientRect().right
      return right('.reminder-actions') - right('.snooze')
    })
    // Snooze's own slot is a little wider than its button.
    if (link === null) expect(gap).toBeLessThanOrEqual(4)
    else expect(gap).toBeGreaterThan(100)
    // Done and Snooze stay under each other either way.
    const lefts = await rows.evaluateAll((all) =>
      all.map((li) => li.querySelector('.snooze')!.getBoundingClientRect().left),
    )
    expect(Math.abs(lefts[0]! - lefts[1]!)).toBeLessThanOrEqual(1)
  })

test('Checklist ticks kinds already on file with an On file note even with no saved checklist', async ({
  page,
}) => {
  await page.goto('/people/p4')
  await page.getByRole('button', { name: 'Checklist' }).click()
  const dialog = page.getByRole('dialog', { name: 'Expected papers for Suresh Rao' })
  await expect(dialog).toBeVisible()
  const health = dialog.getByRole('checkbox', { name: 'Health policy' })
  await expect(health).toBeChecked()
  await expect(health.locator('..')).toContainText('On file')
})

test('empty details pane matches the list visible height and centres its empty line', async ({
  page,
}) => {
  await page.goto('/area/insurance')
  await expect(page.getByRole('list', { name: 'Documents' })).toBeVisible()
  const pane = page.getByRole('complementary', { name: 'Details' })
  await expect(pane).toBeVisible()

  const boxes = await page.evaluate(() => {
    const listEl = document.querySelector<HTMLElement>('ul.area-rows')!
    const paneEl = document.querySelector<HTMLElement>('aside.area-pane')!
    const emptyEl = paneEl.querySelector<HTMLElement>('.pane-empty')!
    const textEl = emptyEl.querySelector<HTMLElement>('span')!
    const listBox = listEl.getBoundingClientRect()
    const paneBox = paneEl.getBoundingClientRect()
    const emptyBox = emptyEl.getBoundingClientRect()
    const textBox = textEl.getBoundingClientRect()
    const visibleListHeight =
      Math.min(listBox.bottom, window.innerHeight) - Math.max(listBox.top, 0)
    return {
      paneHeight: paneBox.height,
      visibleListHeight,
      paneCenterX: paneBox.left + paneBox.width / 2,
      paneCenterY: paneBox.top + paneBox.height / 2,
      emptyCenterX: emptyBox.left + emptyBox.width / 2,
      emptyCenterY: emptyBox.top + emptyBox.height / 2,
      textHeight: textBox.height,
      hasIcon: emptyEl.querySelector('svg.ic') !== null,
    }
  })

  expect(boxes.hasIcon).toBe(true)
  expect(boxes.textHeight).toBeLessThanOrEqual(26)
  expect(Math.abs(boxes.paneHeight - boxes.visibleListHeight)).toBeLessThanOrEqual(2)
  expect(Math.abs(boxes.emptyCenterX - boxes.paneCenterX)).toBeLessThanOrEqual(8)
  expect(Math.abs(boxes.emptyCenterY - boxes.paneCenterY)).toBeLessThanOrEqual(8)
})

test('Card details on the Mac is a centred panel the width of a password dialog', async ({
  page,
}) => {
  // The stand-in answers as the Mac by default. Picking a scenario would clear the papers other
  // tests are sending at the same time.
  await page.goto('/doc/doc-card')
  await page.getByRole('button', { name: 'Show card details' }).click()
  const sheet = page.locator('dialog.sheet[open]')
  await expect(sheet.getByLabel('Master password')).toBeVisible()
  const box = (await sheet.boundingBox())!
  const rem = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).fontSize),
  )
  expect(box.width).toBeLessThanOrEqual(32 * rem + 1)
  // Centred both ways, with room around it: not docked to the bottom edge.
  expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThanOrEqual(2)
  expect(Math.abs(box.y + box.height / 2 - 450)).toBeLessThanOrEqual(2)
  expect(900 - (box.y + box.height)).toBeGreaterThan(24)
})

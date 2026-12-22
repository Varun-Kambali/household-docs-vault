// @vitest-environment node
// The fixture is a Node server: Node's fetch, FormData and File must be the ones the test uses.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, test, vi } from 'vitest'

import { HOUSEHOLD_PASSWORD, serve } from './fixture-api.ts'

let server: Server | undefined
let dist: string | undefined

async function start(): Promise<string> {
  dist = await mkdtemp(path.join(tmpdir(), 'dist-'))
  await writeFile(path.join(dist, 'index.html'), '<!doctype html><title>Vault</title>')
  server = await serve({ port: 0, dist })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

afterEach(async () => {
  server?.close()
  server = undefined
  if (dist !== undefined) await rm(dist, { recursive: true, force: true })
})

describe('the fixture API', () => {
  test('answers the Inbox list with the recorded replies', async () => {
    const base = await start()
    const list = (await (await fetch(`${base}/v1/needs-a-look`)).json()) as { name: string }[]
    expect(list.length).toBeGreaterThan(0)
    expect(list[0]?.name).toMatch(/\.(pdf|jpg|png)$/)
  })

  test('a scenario empties the list or breaks it, then goes on to the page asked for', async () => {
    const base = await start()
    const moved = await fetch(`${base}/__scenario/empty?to=/inbox`, { redirect: 'manual' })
    expect(moved.status).toBe(302)
    expect(moved.headers.get('location')).toBe('/inbox')
    expect(await (await fetch(`${base}/v1/needs-a-look`)).json()).toEqual([])
    await fetch(`${base}/__scenario/down?to=/`, { redirect: 'manual' })
    const broken = await fetch(`${base}/v1/needs-a-look`)
    expect(broken.status).toBe(500)
    expect(((await broken.json()) as { detail: string }).detail).toMatch(/could not be read/)
  })

  test('pins are seeded by a page that stores them and then goes on to the path', async () => {
    const base = await start()
    const seeded = await fetch(`${base}/__scenario/waiting?to=/&pins=person:p3,area:insurance`, {
      redirect: 'manual',
    })
    expect(seeded.status).toBe(200)
    const page = await seeded.text()
    expect(page).toContain(
      String.raw`localStorage.setItem('arca.pins', "[{\"kind\":\"person\",\"id\":\"p3\"},{\"kind\":\"area\",\"id\":\"insurance\"}]")`,
    )
    expect(page).toContain('location.replace("/")')
  })

  test("a path with </script> in it cannot close the page's script early", async () => {
    const base = await start()
    const to = encodeURIComponent('/</script><b>x')
    const seeded = await fetch(`${base}/__scenario/waiting?to=${to}&pins=person:p3`, {
      redirect: 'manual',
    })
    const page = await seeded.text()
    expect(page.match(/<\/script>/g)).toHaveLength(1) // only the real closing tag
    expect(page).toContain(String.raw`location.replace("/\u003c/script>\u003cb>x")`)
  })

  test('pins of another kind, or with odd characters, are refused', async () => {
    const base = await start()
    for (const pins of ['doc:d1', 'person:p3;x', 'person:', "person:p'3", 'person:p3,']) {
      const refused = await fetch(
        `${base}/__scenario/waiting?to=/&pins=${encodeURIComponent(pins)}`,
        { redirect: 'manual' },
      )
      expect(refused.status).toBe(400)
    }
  })

  test('without pins the scenario still answers its 302', async () => {
    const base = await start()
    const moved = await fetch(`${base}/__scenario/waiting?to=/inbox`, { redirect: 'manual' })
    expect(moved.status).toBe(302)
  })

  test('only a path on this site can be gone to', async () => {
    const base = await start()
    const moved = await fetch(`${base}/__scenario/empty?to=//elsewhere.example`, {
      redirect: 'manual',
    })
    expect(moved.headers.get('location')).toBe('/')
  })

  test('serves the app page with the CSP for its own paths and 404 for an API path', async () => {
    const base = await start()
    const page = await fetch(`${base}/area/tax`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect((await fetch(`${base}/v1/nothing`)).status).toBe(404)
  })

  test('answers the search routes with the recorded replies', async () => {
    const base = await start()
    const ask = async (prompt: string, full: boolean) =>
      (await (
        await fetch(`${base}/v1/search`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, full }),
        })
      ).json()) as {
        rows: unknown[]
        answer: { text: string } | null
        no_answer: unknown
        reading: string
      }
    expect((await ask('policy', false)).rows.length).toBeGreaterThan(0)
    expect((await ask('policy number', true)).answer?.text).toMatch(/^P\//)
    expect((await ask('anil policy', true)).no_answer).not.toBeNull()
    await fetch(`${base}/__scenario/modeloff?to=/`, { redirect: 'manual' })
    expect((await ask('policy', true)).reading).toBe('off')
    const people = (await (await fetch(`${base}/v1/people`)).json()) as { name: string }[]
    expect(people.length).toBeGreaterThan(0)
  })

  test('serves a document, its lines and its page image, and refuses an unknown one', async () => {
    const base = await start()
    const doc = (await (await fetch(`${base}/v1/documents/doc-photo`)).json()) as {
      page_count: number
    }
    expect(doc.page_count).toBe(1)
    const lines = (await (await fetch(`${base}/v1/documents/doc-pdf/pages/0/lines`)).json()) as {
      lines: unknown[]
    }
    expect(lines.lines.length).toBeGreaterThan(0)
    const png = await fetch(`${base}/v1/documents/doc-pdf/pages/0.png?width=900`)
    expect(png.headers.get('content-type')).toBe('image/png')
    expect((await fetch(`${base}/v1/documents/nope`)).status).toBe(404)
    expect((await fetch(`${base}/v1/documents/doc-pdf/pages/9.png`)).status).toBe(404)
    const reveal = await fetch(`${base}/v1/documents/doc-pdf/reveal`, { method: 'POST' })
    expect(reveal.status).toBe(409)
  })

  test('scenarios give one file, or several that ask the same thing', async () => {
    const base = await start()
    const count = async (): Promise<number> =>
      ((await (await fetch(`${base}/v1/needs-a-look`)).json()) as unknown[]).length
    await fetch(`${base}/__scenario/one?to=/inbox`, { redirect: 'manual' })
    expect(await count()).toBe(1)
    await fetch(`${base}/__scenario/group?to=/inbox`, { redirect: 'manual' })
    const group = (await (await fetch(`${base}/v1/needs-a-look`)).json()) as {
      question: { text: string }
    }[]
    expect(group.length).toBeGreaterThan(1)
    expect(new Set(group.map((g) => g.question.text)).size).toBe(1)
  })

  test('serves the activity, the batch, the secrets status and a waiting file page', async () => {
    const base = await start()
    const log = (await (await fetch(`${base}/v1/activity?limit=20`)).json()) as { id: number }[]
    expect(log.length).toBeGreaterThan(0)
    expect(await (await fetch(`${base}/v1/activity?limit=20&before=1`)).json()).toEqual([])
    const daysPage = (await (await fetch(`${base}/v1/activity/days?limit=2`)).json()) as {
      days: { day: string; papers: number; filed: number; needs_you: number; problems: number }[]
      more: boolean
    }
    expect(daysPage.days).toHaveLength(2)
    expect(daysPage.more).toBe(true)
    const olderDays = (await (
      await fetch(`${base}/v1/activity/days?before=${daysPage.days[1]!.day}`)
    ).json()) as {
      days: { day: string; papers: number; filed: number; needs_you: number; problems: number }[]
      more: boolean
    }
    expect(olderDays.days.find((d) => d.day === '2026-11-27')).toMatchObject({
      day: '2026-11-27',
      papers: 4,
      filed: 1,
      needs_you: 3,
      problems: 0,
    })
    const dayRows = (await (await fetch(`${base}/v1/activity?day=2026-11-27`)).json()) as {
      time: string
      step: string
      detail: string
    }[]
    expect(dayRows.length).toBeGreaterThan(0)
    expect(dayRows.every((r) => r.time.startsWith('2026-11-27'))).toBe(true)
    expect(dayRows.filter((r) => r.step === 'read').every((r) => !/ in \d/.test(r.detail))).toBe(
      true,
    )
    const batch = (await (await fetch(`${base}/v1/inbox/progress`)).json()) as {
      total_in_batch: number
    }
    expect(batch.total_in_batch).toBeGreaterThan(0)
    const status = (await (await fetch(`${base}/v1/secrets/status`)).json()) as object
    expect(Object.keys(status).sort()).toEqual(['exists', 'unlocked'])
    const png = await fetch(`${base}/v1/items/4/pages/0.png?width=900`)
    expect(png.headers.get('content-type')).toBe('image/png')
  })

  test('answers what the Inbox posts, so the screen can be used without the vault', async () => {
    const base = await start()
    const post = (route: string) => fetch(`${base}${route}`, { method: 'POST', body: '{}' })
    expect((await post('/v1/needs-a-look/4/answer')).status).toBe(200)
    expect((await post('/v1/needs-a-look/answer-many')).status).toBe(200)
    expect((await post('/v1/needs-a-look/4/unlock')).status).toBe(409)
    expect((await post('/v1/secrets/create')).status).toBe(200)
    expect((await post('/v1/cards')).status).toBe(200)
  })

  test('the unsure scenario asks a question the app doubts', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/unsure?to=/inbox`, { redirect: 'manual' })
    const list = (await (await fetch(`${base}/v1/needs-a-look`)).json()) as {
      reasons: string[]
    }[]
    expect(list).toHaveLength(1)
    expect(list[0]?.reasons).toEqual(['person_unsure'])
  })

  test('the filed scenario logs a fresh filing for the file on screen, with a document to undo', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/filed?to=/inbox`, { redirect: 'manual' })
    const [item] = (await (await fetch(`${base}/v1/needs-a-look`)).json()) as { id: number }[]
    const log = (await (await fetch(`${base}/v1/activity?limit=50`)).json()) as {
      item_id: number
      step: string
      document_id: string | null
      time: string
      actions: string[]
    }[]
    const filed = log.find((entry) => entry.item_id === item?.id && entry.step === 'filed')
    expect(filed?.document_id).toBe('doc-pdf')
    expect(filed?.actions).toContain('undo')
    expect(Date.now() - Date.parse(filed?.time ?? '')).toBeLessThan(60_000)
  })

  test('the failed scenario logs a file the app could not read, with a retry', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/failed?to=/inbox`, { redirect: 'manual' })
    const log = (await (await fetch(`${base}/v1/activity?limit=50`)).json()) as {
      step: string
      actions: string[]
    }[]
    expect(log.find((entry) => entry.step === 'error')?.actions).toEqual(['retry'])
  })

  test('Coming up answers a list spread across the groups, dated from today', async () => {
    const base = await start()
    const out = (await (await fetch(`${base}/v1/coming-up`)).json()) as {
      reminders: { key: string; due: string; custom: boolean; calendar_link: string | null }[]
      count_due_now: number
    }
    const away = (due: string): number =>
      Math.round((Date.parse(due) - Date.parse(new Date().toISOString().slice(0, 10))) / 86_400_000)
    const days = out.reminders.map((r) => away(r.due))
    expect(days.some((d) => d < 0)).toBe(true)
    expect(days.some((d) => d >= 0 && d <= 6)).toBe(true)
    expect(days.some((d) => d >= 7)).toBe(true)
    expect(out.reminders.some((r) => r.custom && r.calendar_link === null)).toBe(true)
    expect(out.count_due_now).toBeGreaterThan(0)
    const settings = (await (await fetch(`${base}/v1/settings/reminders`)).json()) as {
      horizon_days: number
    }
    expect(settings.horizon_days).toBe(60)
  })

  test('the Coming up scenarios empty the list or break it', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/comingempty?to=/coming-up`, { redirect: 'manual' })
    const none = (await (await fetch(`${base}/v1/coming-up`)).json()) as {
      reminders: unknown[]
      count_due_now: number
      handled_documents: string[]
    }
    expect(none).toEqual({ reminders: [], count_due_now: 0, handled_documents: [] })
    await fetch(`${base}/__scenario/comingdown?to=/coming-up`, { redirect: 'manual' })
    expect((await fetch(`${base}/v1/coming-up`)).status).toBe(500)
  })

  test('the sixpeople scenario has six people, each with a page', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/sixpeople?to=/`, { redirect: 'manual' })
    const people = (await (await fetch(`${base}/v1/people`)).json()) as { id: string }[]
    expect(people.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])
    const page = (await (await fetch(`${base}/v1/people/p6/what-we-have`)).json()) as {
      person_id: string
      name: string
    }
    expect(page).toMatchObject({ person_id: 'p6', name: 'Arjun Rao' })
  })

  test('the remind scenario dates the area list from today and answers Remind me', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/remind?to=/area/insurance`, { redirect: 'manual' })
    const post = (body: object) =>
      fetch(`${base}/v1/search/list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const list = (await (await post({ query: { areas: ['insurance'] } })).json()) as {
      rows: { date: string }[]
    }
    const away = (due: string): number =>
      Math.round((Date.parse(due) - Date.parse(new Date().toISOString().slice(0, 10))) / 86_400_000)
    expect(list.rows.length).toBeGreaterThan(0)
    expect(list.rows.every((r) => away(r.date) >= 2 && away(r.date) <= 364)).toBe(true)
    const made = (await (
      await fetch(`${base}/v1/reminders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_id: 'doc-pdf', due: '2027-01-05' }),
      })
    ).json()) as { key: string; due: string; custom: boolean }
    expect(made).toMatchObject({ key: 'doc-pdf:custom::2027-01-05:c9', due: '2027-01-05' })
    expect(made.custom).toBe(true)
  })

  test('answers what Coming up and its settings send', async () => {
    const base = await start()
    const send = (method: string, route: string) =>
      fetch(`${base}${route}`, { method, body: method === 'DELETE' ? undefined : '{}' })
    expect((await send('POST', '/v1/reminders/k/done')).status).toBe(200)
    expect((await send('DELETE', '/v1/reminders/k/state')).status).toBe(204)
    expect((await send('DELETE', '/v1/reminders/custom/3')).status).toBe(204)
    expect((await send('PUT', '/v1/settings/reminders')).status).toBe(200)
  })

  test("the every-document list holds the papers each person's page lists", async () => {
    const base = await start()
    const every = (await (
      await fetch(`${base}/v1/search/list`, {
        method: 'POST',
        body: JSON.stringify({
          query: {
            intent: 'list',
            people: [],
            types: [],
            areas: [],
            field: null,
            role: null,
            range: null,
            place: null,
            words: '',
            unread: [],
          },
        }),
      })
    ).json()) as { rows: { people: string[] }[] }
    type Page = { groups: { rows: { document_id: string | null }[] }[] }
    for (const id of ['p1', 'p2', 'p3', 'p4', 'home']) {
      const page = (await (await fetch(`${base}/v1/people/${id}/what-we-have`)).json()) as Page
      const papers = page.groups.flatMap((g) => g.rows).filter((r) => r.document_id !== null)
      expect(every.rows.filter((r) => r.people.includes(id))).toHaveLength(papers.length)
    }
  })

  test("an area's list has as many papers as the sidebar counts for it", async () => {
    const base = await start()
    const ask = async (
      query: object,
    ): Promise<{
      rows: { area: string; people: string[]; drive_path: string; owner: string }[]
      sentence: { text: string }
    }> =>
      (await (
        await fetch(`${base}/v1/search/list`, {
          method: 'POST',
          body: JSON.stringify({
            query: {
              intent: 'list',
              people: [],
              types: [],
              areas: [],
              field: null,
              role: null,
              range: null,
              place: null,
              words: '',
              unread: [],
              ...query,
            },
          }),
        })
      ).json()) as never
    const every = await ask({})
    const areas = ['insurance', 'identity', 'rent', 'vehicle', 'medical']
    for (const area of areas) {
      const sidebar = every.rows.filter((r) => r.area === area).length
      const list = await ask({ areas: [area] })
      expect(list.rows).toHaveLength(sidebar)
      expect(list.rows.every((r) => r.area === area)).toBe(true)
    }
    expect((await ask({ areas: ['vehicle'] })).rows).toHaveLength(0)
    // An area or a kind lets a paper in, as on the server (test_a_kind_beside_an_area_...).
    const lives = await ask({ types: ['life_policy'] })
    expect(lives.rows.map((r) => r.area)).toEqual(['insurance'])
    expect(lives.sentence.text).toContain('life insurance policy')
    const both = await ask({ areas: ['insurance'], types: ['life_policy'] })
    expect(both.rows).toHaveLength(every.rows.filter((r) => r.area === 'insurance').length)
    const mine = await ask({ areas: ['insurance'], people: ['p4'] })
    expect(mine.rows.map((r) => r.owner)).toEqual(['p4'])
    expect(mine.sentence.text).toBe(
      'Showing insurance documents for Suresh Rao that are dated any time',
    )
    for (const row of every.rows)
      expect(row.drive_path).toMatch(/^My Drive\/Family Vault\/[^/]+\/[A-Z][a-z]+\//)
  })

  test('answers What we have for each person, the settings behind it and a viewer note', async () => {
    const base = await start()
    const ravi = (await (await fetch(`${base}/v1/people/p1/what-we-have`)).json()) as {
      name: string
      attention: { status: string }[]
    }
    expect(ravi.name).toBe('Ravi Kumar Rao')
    expect(ravi.attention.map((row) => row.status)).toContain('expired')
    expect(
      ((await (await fetch(`${base}/v1/people/home/what-we-have`)).json()) as { name: string })
        .name,
    ).toBe('Home')
    expect((await fetch(`${base}/v1/people/nobody/what-we-have`)).status).toBe(404)
    expect(await (await fetch(`${base}/v1/settings/summary`)).json()).toEqual({ window_days: 60 })
    const saved = await fetch(`${base}/v1/settings/checklist`, {
      method: 'PUT',
      body: JSON.stringify({ checklist: { p1: ['pan'] } }),
    })
    expect(saved.status).toBe(200)
    const note = await fetch(`${base}/v1/documents/doc-pdf/notes`, {
      method: 'PUT',
      body: JSON.stringify({ paper: 'Shelf', login: '' }),
    })
    expect(await note.json()).toEqual({ paper: 'Shelf', login: '' })
    const reveal = await fetch(`${base}/v1/people/p1/what-we-have/reveal`, { method: 'POST' })
    expect(reveal.status).toBe(409)
  })

  test('the havedown scenario refuses a person page', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/havedown?to=/`, { redirect: 'manual' })
    expect((await fetch(`${base}/v1/people/p1/what-we-have`)).status).toBe(500)
  })

  test('the signedout scenario refuses every /v1 route with the sign-in sentence until the password is posted', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/signedout?to=/`, { redirect: 'manual' })
    const refused = await fetch(`${base}/v1/needs-a-look`)
    expect(refused.status).toBe(401)
    expect(await refused.json()).toEqual({ detail: 'Sign in to use Arca.' })
    const post = (password: string) =>
      fetch(`${base}/v1/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
    const wrong = await post('not-it')
    expect(wrong.status).toBe(403)
    expect(await wrong.json()).toEqual({ detail: 'That is not the household password.' })
    expect((await post('synthetic-household-password')).status).toBe(200)
    expect((await fetch(`${base}/v1/needs-a-look`)).status).toBe(200)
    const status = (await (await fetch(`${base}/v1/session`)).json()) as { kind: string }
    expect(status.kind).toBe('tailnet')
    const devices = (await (await fetch(`${base}/v1/devices`)).json()) as { this_device: boolean }[]
    expect(devices.filter((d) => d.this_device)).toHaveLength(1)
  })

  test('the limited scenario answers a sign-in with 429 and Retry-After', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/limited?to=/`, { redirect: 'manual' })
    const answer = await fetch(`${base}/v1/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'anything' }),
    })
    expect(answer.status).toBe(429)
    expect(answer.headers.get('retry-after')).toBe('30')
  })

  test('the tailnet scenario renames and signs out a device, and the other scenarios answer as the Mac', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/tailnet?to=/`, { redirect: 'manual' })
    const renamed = await fetch(`${base}/v1/devices/d-iphone`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Spare phone' }),
    })
    expect(((await renamed.json()) as { name: string }).name).toBe('Spare phone')
    expect((await fetch(`${base}/v1/devices/d-iphone`, { method: 'DELETE' })).status).toBe(204)
    expect(((await (await fetch(`${base}/v1/devices`)).json()) as unknown[]).length).toBe(1)
    await fetch(`${base}/__scenario/waiting?to=/`, { redirect: 'manual' })
    expect(await (await fetch(`${base}/v1/session`)).json()).toEqual({
      kind: 'mac',
      device: null,
      password_set: true,
    })
  })

  test('google-calendar is off unless a gcal scenario is picked', async () => {
    const base = await start()
    const state = async () =>
      ((await (await fetch(`${base}/v1/google-calendar`)).json()) as { state: string }).state
    for (const [picked, expected] of [
      ['gcalok', 'ok'],
      ['gcalfailed', 'failed'],
      ['waiting', 'off'],
    ]) {
      await fetch(`${base}/__scenario/${picked}?to=/devices`, { redirect: 'manual' })
      expect(await state()).toBe(expected)
    }
  })

  test('serve-check answers ok in every scenario and missing in noserve', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/waiting?to=/`, { redirect: 'manual' })
    expect(await (await fetch(`${base}/v1/serve-check`)).json()).toEqual({ state: 'ok' })
    await fetch(`${base}/__scenario/noserve?to=/`, { redirect: 'manual' })
    expect(await (await fetch(`${base}/v1/serve-check`)).json()).toEqual({ state: 'missing' })
    expect(await (await fetch(`${base}/v1/session`)).json()).toEqual({
      kind: 'mac',
      device: null,
      password_set: true,
    })
    await fetch(`${base}/__scenario/waiting?to=/`, { redirect: 'manual' })
    expect(await (await fetch(`${base}/v1/serve-check`)).json()).toEqual({ state: 'ok' })
  })

  test('the reach scenarios cut /healthz, answer 503, or stub the page, and a normal one is healthy', async () => {
    const base = await start()
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
    await fetch(`${base}/__scenario/macaway?to=/`, { redirect: 'manual' })
    await expect(fetch(`${base}/healthz`)).rejects.toThrow('fetch failed')
    await fetch(`${base}/__scenario/appstopped?to=/`, { redirect: 'manual' })
    expect((await fetch(`${base}/healthz`)).status).toBe(503)
    await fetch(`${base}/__scenario/phoneoffline?to=/`, { redirect: 'manual' })
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
    expect(await (await fetch(`${base}/`)).text()).toContain('/__stub/offline.js')
    expect(await (await fetch(`${base}/__stub/offline.js`)).text()).toContain('onLine')
    await fetch(`${base}/__scenario/updateready?to=/`, { redirect: 'manual' })
    expect(await (await fetch(`${base}/`)).text()).toContain('/__stub/update.js')
    expect(await (await fetch(`${base}/__stub/update.js`)).text()).toContain('waiting')
    await fetch(`${base}/__scenario/waiting?to=/`, { redirect: 'manual' })
    expect(await (await fetch(`${base}/`)).text()).not.toContain('__stub')
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
  })

  test('a bumped service worker answers with one more line, for the browser that asked', async () => {
    const base = await start()
    await writeFile(path.join(dist!, 'sw.js'), '// worker')
    expect(await (await fetch(`${base}/sw.js`)).text()).toBe('// worker')
    const bumped = await fetch(`${base}/__sw/bump`, { method: 'POST' })
    const cookie = bumped.headers.get('set-cookie')?.split(';')[0] ?? ''
    expect(cookie).toBe('deploy=1')
    expect(await (await fetch(`${base}/sw.js`, { headers: { cookie } })).text()).toContain(
      '// deploy 1',
    )
    // Another browser, with no cookie, still sees the first build.
    expect(await (await fetch(`${base}/sw.js`)).text()).toBe('// worker')
  })

  test('the mac scenario lists only phones, each with this_device false, and macempty lists none', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/mac?to=/`, { redirect: 'manual' })
    expect(await (await fetch(`${base}/v1/session`)).json()).toEqual({
      kind: 'mac',
      device: null,
      password_set: true,
    })
    const phones = (await (await fetch(`${base}/v1/devices`)).json()) as {
      platform: string
      this_device: boolean
    }[]
    expect(phones.length).toBeGreaterThan(0)
    expect(phones.every((p) => p.platform !== 'mac' && !p.this_device)).toBe(true)
    await fetch(`${base}/__scenario/macempty?to=/`, { redirect: 'manual' })
    expect(await (await fetch(`${base}/v1/devices`)).json()).toEqual([])
    await fetch(`${base}/__scenario/mac?to=/`, { redirect: 'manual' })
    expect(
      ((await (await fetch(`${base}/v1/devices`)).json()) as unknown[]).length,
    ).toBeGreaterThan(0)
  })

  test('papers intake accepts any client_id idempotently and moves papers to filed after 2 s', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
      const base = await start()
      expect(await (await fetch(`${base}/v1/papers/recent`)).json()).toEqual([])

      const form = new FormData()
      form.append('client_id', 'any-client-id-1')
      form.append(
        'page',
        new File([new Uint8Array([1, 2, 3])], 'first-page.jpg', { type: 'image/jpeg' }),
      )
      form.append(
        'page',
        new File([new Uint8Array([4, 5, 6])], 'second-page.jpg', { type: 'image/jpeg' }),
      )

      const created = await fetch(`${base}/v1/papers`, { method: 'POST', body: form })
      expect(created.status).toBe(201)
      const first = (await created.json()) as {
        client_id: string
        item_id: number
        state: string
        title: string
        document_id: string | null
        where: string | null
      }
      expect(first).toMatchObject({
        client_id: 'any-client-id-1',
        state: 'reading',
        title: 'first-page.jpg',
        document_id: null,
        where: null,
      })

      // Resending the same client_id answers 200 with the same paper.
      const dupForm = new FormData()
      dupForm.append('client_id', 'any-client-id-1')
      dupForm.append(
        'page',
        new File([new Uint8Array([1, 2, 3])], 'first-page.jpg', { type: 'image/jpeg' }),
      )
      const resent = await fetch(`${base}/v1/papers`, { method: 'POST', body: dupForm })
      expect(resent.status).toBe(200)
      expect((await resent.json()) as { item_id: number }).toMatchObject({ item_id: first.item_id })

      const reading = (await (
        await fetch(`${base}/v1/papers?ids=any-client-id-1`)
      ).json()) as (typeof first)[]
      expect(reading).toHaveLength(1)
      expect(reading[0]?.state).toBe('reading')

      // After 2 s, status and recent report filed with where "Kiran Rao/Insurance" and a document id.
      vi.setSystemTime(new Date('2026-12-09T10:00:02Z'))
      const byIds = (await (
        await fetch(`${base}/v1/papers?ids=any-client-id-1`)
      ).json()) as (typeof first)[]
      expect(byIds[0]).toMatchObject({
        client_id: 'any-client-id-1',
        state: 'filed',
        title: 'first-page.jpg',
        where: 'Kiran Rao/Insurance',
      })
      expect(byIds[0]?.document_id).toBeTruthy()

      const recent = (await (await fetch(`${base}/v1/papers/recent`)).json()) as (typeof first)[]
      expect(recent).toHaveLength(1)
      expect(recent[0]).toMatchObject({
        client_id: 'any-client-id-1',
        state: 'filed',
        where: 'Kiran Rao/Insurance',
      })

      // addrecent scenario serves representative Recent rows for accessibility scans.
      await fetch(`${base}/__scenario/addrecent?to=/add`, { redirect: 'manual' })
      const preset = (await (await fetch(`${base}/v1/papers/recent`)).json()) as { state: string }[]
      expect(preset.map((p) => p.state)).toEqual([
        'reading',
        'filed',
        'needs-answer',
        'waiting-secrets',
        'not-read',
      ])

      await fetch(`${base}/__scenario/addrefused?to=/add`, { redirect: 'manual' })
      expect(await (await fetch(`${base}/add`)).text()).toContain('/__stub/refused.js')
      expect(await (await fetch(`${base}/__stub/refused.js`)).text()).toContain('notes.docx')

      // fail-once cookie fails the next POST /v1/papers once, then clears itself.
      await fetch(`${base}/__scenario/waiting?to=/add`, { redirect: 'manual' })
      const failOnceRes = await fetch(`${base}/__papers/fail-once?status=401`, { method: 'POST' })
      expect(failOnceRes.status).toBe(204)
      const failCookie = failOnceRes.headers.get('set-cookie')?.split(';')[0] ?? ''
      expect(failCookie).toBe('paper_fail=401')
      const formFail = new FormData()
      formFail.append('client_id', 'fail-once-id')
      formFail.append('page', new File(['p'], 'page.jpg', { type: 'image/jpeg' }))
      const failedPost = await fetch(`${base}/v1/papers`, {
        method: 'POST',
        headers: { cookie: failCookie },
        body: formFail,
      })
      expect(failedPost.status).toBe(401)
      expect(failedPost.headers.get('set-cookie')).toContain('Max-Age=0')
      const okAfter = await fetch(`${base}/v1/papers`, {
        method: 'POST',
        body: formFail,
      })
      expect(okAfter.status).toBe(201)

      // addheld cuts both /healthz and POST /v1/papers and seeds plain byte pages (no Blob).
      vi.useRealTimers()
      await fetch(`${base}/__scenario/addheld?to=/add`, { redirect: 'manual' })
      expect(await (await fetch(`${base}/add`)).text()).toContain('/__stub/held.js')
      const heldStub = await (await fetch(`${base}/__stub/held.js`)).text()
      expect(heldStub).toContain('policy-held.pdf')
      expect(heldStub).toContain('Uint8Array')
      expect(heldStub).not.toContain('new Blob')
      await expect(fetch(`${base}/healthz`)).rejects.toThrow(/./)
      await expect(fetch(`${base}/v1/papers`, { method: 'POST', body: formFail })).rejects.toThrow(
        /./,
      )

      // addsending answers /healthz 200 and holds POST /v1/papers open from the start.
      await fetch(`${base}/__scenario/addsending?to=/add`, { redirect: 'manual' })
      expect(await (await fetch(`${base}/add`)).text()).toContain('/__stub/held.js')
      expect((await fetch(`${base}/healthz`)).status).toBe(200)
      const controller = new AbortController()
      let settled = false
      const hangingPost = fetch(`${base}/v1/papers`, {
        method: 'POST',
        body: formFail,
        signal: controller.signal,
      }).finally(() => {
        settled = true
      })
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect(settled).toBe(false)
      controller.abort()
      await expect(hangingPost).rejects.toThrow(/./)
    } finally {
      vi.useRealTimers()
    }
  })

  test('doc-card reveals synthetic card details with the master password and logs on tailnet', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/tailnet?to=/`, { redirect: 'manual' })
    const doc = (await (await fetch(`${base}/v1/documents/doc-card`)).json()) as {
      doc_type: string
      description: string
    }
    expect(doc.doc_type).toBe('card_front')

    const wrong = await fetch(`${base}/v1/documents/doc-card/secret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ master_password: 'wrong' }),
    })
    expect(wrong.status).toBe(403)
    expect(await wrong.json()).toEqual({ detail: 'That is not the master password.' })

    const nonCard = await fetch(`${base}/v1/documents/doc-photo/secret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ master_password: 'synthetic-master-password' }),
    })
    expect(nonCard.status).toBe(404)

    const ok = await fetch(`${base}/v1/documents/doc-card/secret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ master_password: 'synthetic-master-password' }),
    })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('no-store')
    expect(await ok.json()).toEqual({
      number: '4111111111111111',
      expiry: '09/29',
      cvv: '737',
    })

    const devices = (await (await fetch(`${base}/v1/devices`)).json()) as {
      this_device: boolean
      reveals: { document_id: string; title: string; at: string }[]
    }[]
    const mine = devices.find((d) => d.this_device)!
    expect(mine.reveals).toHaveLength(1)
    expect(mine.reveals[0]!.title).toBe(doc.description)
  })

  test('calendar links are created, fetched as ICS, and cancelled', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/tailnet?to=/`, { redirect: 'manual' })
    const madeRes = await fetch(`${base}/v1/calendar-links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'alarm-test' }),
    })
    expect(madeRes.status).toBe(200)
    const made = (await madeRes.json()) as {
      url: string
      link: { token_hash: string; kind: string; expires_at: string | null }
    }
    expect(made.link.kind).toBe('alarm-test')
    expect(made.link.expires_at).not.toBeNull()
    const pathPart = new URL(made.url).pathname
    const calRes = await fetch(`${base}${pathPart}`)
    expect(calRes.status).toBe(200)
    expect(calRes.headers.get('content-type')).toBe('text/calendar; charset=utf-8')
    const ics = await calRes.text()
    expect(ics).toContain('X-WR-CALNAME:Arca alarm test')
    expect(ics).toContain('SUMMARY:Arca alarm test')

    expect(
      (await fetch(`${base}/v1/calendar-links/${made.link.token_hash}`, { method: 'DELETE' }))
        .status,
    ).toBe(204)
    expect((await fetch(`${base}${pathPart}`)).status).toBe(404)

    await fetch(`${base}/__scenario/deviceslinks?to=/devices`, { redirect: 'manual' })
    const earlier = (await (await fetch(`${base}/v1/calendar-links/earlier`)).json()) as {
      device_name: string
    }[]
    expect(earlier).toHaveLength(1)
    expect(earlier[0]?.device_name).toBe('Old phone')

    await fetch(`${base}/__scenario/mac?to=/devices`, { redirect: 'manual' })
    expect(
      (
        await fetch(`${base}/v1/calendar-links`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'feed' }),
        })
      ).status,
    ).toBe(409)
  })

  test('a change of kind is read, asks for what is missing, then moves the paper', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/change?to=/`, { redirect: 'manual' })
    const doc = `${base}/v1/documents/doc-photo`
    const json = async (url: string, init?: RequestInit) => {
      const reply = await fetch(url, init)
      return { status: reply.status, body: (await reply.json()) as Record<string, unknown> }
    }
    expect((await json(doc)).body['changing_to']).toBe('life_policy')
    expect((await json(`${doc}/retype`)).body).toMatchObject({
      state: 'ready',
      needs: ['end_date'],
    })
    const move = (fields: Record<string, string>) =>
      json(`${doc}/move`, {
        method: 'POST',
        body: JSON.stringify({ doc_type: 'life_policy', owner: 'p2', fields }),
      })
    expect(await move({})).toMatchObject({ status: 422, body: { field: 'end_date' } })
    expect((await move({ end_date: '2027-09-13' })).status).toBe(200)
    expect((await json(doc)).body).toMatchObject({
      doc_type: 'life_policy',
      owner: 'p2',
      changing_to: null,
    })
    expect((await json(`${doc}/retype`)).status).toBe(404)
  })

  test('the household is changed with the password, and starts afresh with each scenario', async () => {
    const base = await start()
    await fetch(`${base}/__scenario/waiting?to=/`, { redirect: 'manual' })
    const people = async () =>
      (await (await fetch(`${base}/v1/people`)).json()) as { name: string; papers: number }[]
    const send = (method: string, which: string, body: object) =>
      fetch(`${base}/v1/people${which}`, { method, body: JSON.stringify(body) })
    const password = HOUSEHOLD_PASSWORD
    expect((await send('POST', '', { name: 'Meera Rao', aliases: [] })).status).toBe(403)
    const added = await send('POST', '', { name: 'Meera Rao', aliases: [], password })
    const { id } = (await added.json()) as { id: string }
    expect((await people()).at(-1)).toMatchObject({ name: 'Meera Rao', papers: 0 })
    await send('PATCH', `/${id}`, { name: 'Meera Iyer', aliases: [], password })
    expect((await send('POST', '/p1/move-papers', { to: id, password })).status).toBe(202)
    expect((await people()).at(-1)).toMatchObject({ name: 'Meera Iyer', papers: 7 })
    expect((await send('DELETE', '/p1', { password })).status).toBe(204)
    expect(await people()).toHaveLength(4)
    expect((await send('DELETE', '/p1', { password })).status).toBe(404)
    await fetch(`${base}/__scenario/nobody?to=/`, { redirect: 'manual' })
    expect(await people()).toEqual([])
  })
})

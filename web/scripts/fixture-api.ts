// The built app (dist/) on 127.0.0.1:4173 with a stand-in for the API, for the accessibility
// check and for looking at the screens without the vault. The replies are the ones
// scripts/record_fixtures.py recorded from the synthetic dev vault; nothing here reads a real
// document or calls a model.
//
// - GET /v1/needs-a-look answers the recorded list (a locked PDF and two copies), one file, three
//   files that ask the same question, an empty list, or a refusal, by scenario.
// - GET /v1/activity, /v1/inbox/progress, /v1/secrets/status and /v1/items/<id>/pages/0.png answer
//   the recorded replies; what the Inbox posts is answered with a plain success, except Unlock,
//   which says the password did not open the file.
// - GET /healthz answers the recorded health reply.
// - POST /v1/search answers the recorded quick, answer, no-answer and model-off replies; a prompt
//   with "anil" in it is the one that gets no answer.
// - POST /v1/search/list answers the recorded lists: the area and people lists (an area with no papers, such as vehicle, is empty), the
//   list a change makes, and the list a linked address names. A list narrowed to areas or people
//   is cut from the every-document list, so it agrees with the sidebar. A full search for a prompt with
//   "expire" in it reads as a list; with "diwali" too, a list with a part it could not read.
// - GET /v1/people, /v1/documents/<doc-photo|doc-pdf>, its lines and its page image answer the
//   recorded ones; Show in folder answers that it is not on the Mac.
// - /__scenario/<waiting|one|group|empty|down|modeloff|unsure|filed|failed|sixpeople>?to=/path picks the
//   scenario, then goes on to the path. sixpeople has six people in the household (p5 and p6 are
//   Kiran's page under their own names). unsure asks one question the app doubts; filed logs a
//   filing of that file as it happens now (so "Filed in ... Undo" shows after File it); failed
//   logs a file the app could not read, with a retry. These three are built from the recorded
//   replies here, so they hold no more than those do.
// - /__scenario/<name>?to=/path&pins=person:p3,area:insurance does the same, but first answers a
//   small page that stores those pins as the app keeps them (localStorage `arca.pins`) and then
//   goes on to the path, so a scan can start from a Pinned section without clicking pins. Only the
//   kinds person and area and ids of word characters are accepted; anything else is a 400.
// - Home reads the same replies: the waiting files, the dated reminders, each person's page, the
//   activity (with two filings of today and yesterday for the Recently filed row) and the list.
// - GET /v1/coming-up answers reminders dated from today (overdue, this week, three months, one
//   added by hand) and GET /v1/settings/reminders the recorded settings; comingempty answers an
//   empty list and comingdown a refusal. Their writes get plain successes.
// - remind: the area lists are dated from today (30 days on, then 15 more a row), so Remind me
//   shows on each row, and POST /v1/reminders answers a custom reminder for that document and date.
// - GET /v1/people/<p1..p4|home>/what-we-have answers the recorded pages (Ravi: expired, running
//   out, no nominee found, a date not found and a PAN card not on file; Kavita: all on file; Kiran
//   and Suresh: nothing; Home: a rent agreement), its Show the PDF answers that it is not on the
//   Mac, and havedown refuses the pages. The checklist and the running-out window answer the
//   recorded settings, and their writes and a viewer note's write answer what was sent.
// - The session scenarios stand in for the sign-in gate (GET and POST /v1/session, /v1/devices):
//   signedout and limited answer every /v1 route but the sign-in with 401 "Sign in to use Arca."
//   until the synthetic household password is posted (limited answers that post with 429 and
//   Retry-After instead); tailnet is a phone already signed in; mac is the Mac itself, listing
//   the phones that are signed in (macempty: none); unsaid is a phone that has not said whose it
//   is, and notyours one that belongs to someone the sample papers do not, so a paper says why it
//   may not be changed. Every other scenario answers GET /v1/session as the Mac does, {kind: mac,
//   device: null}.
// - GET /v1/serve-check answers {state: ok} in every scenario; noserve answers {state: missing},
//   which shows the Mac's one-line warning that the phones cannot reach Arca.
// - The reach scenarios: GET /healthz never answers in macaway (the connection is cut, as for a Mac
//   that is asleep) and answers 503 in appstopped (the Mac is on, Arca is not). phoneoffline and
//   updateready serve the app page with one extra script (/__stub/<name>.js, from the same origin)
//   that makes the phone say it has no network (navigator.onLine is false) or gives the page a
//   service worker registration with a build waiting, so "Update ready" shows. POST /__sw/bump
//   makes /sw.js answer with one more comment line for that browser (a cookie), as a new deploy
//   would, so an end-to-end test can see a real update arrive. POST /__sw/stop makes this browser's
//   page loads answer 502 and /healthz 503 (serve with Arca stopped); POST /__sw/start undoes it.
// - Paths of the app answer with the app page and the CSP the API sends; any other /v1 path is 404.

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { answerVisits } from './fixture-visits.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const BUILT = path.resolve(here, '../dist')
const FIXTURES = path.resolve(here, '../fixtures')
export const PORT = 4173

// The same policy the API sends with the app (src/household_vault/api/web.py).
const CSP =
  "default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; " +
  "connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; " +
  "form-action 'self'"

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json',
}

type Scenario =
  | 'waiting'
  | 'one'
  | 'group'
  | 'empty'
  | 'down'
  | 'modeloff'
  | 'unsure'
  | 'filed'
  | 'failed'
  | 'undone'
  | 'comingempty'
  | 'comingdown'
  | 'havedown'
  | 'remind'
  | 'sixpeople'
  | 'signedout'
  | 'limited'
  | 'tailnet'
  | 'mac'
  | 'macempty'
  | 'noserve'
  | 'macaway'
  | 'appstopped'
  | 'phoneoffline'
  | 'updateready'
  | 'addrecent'
  | 'addrefused'
  | 'addheld'
  | 'addsending'
  | 'deviceslinks'
  | 'gcalok'
  | 'gcalfailed'
  | 'change'
  | 'nobody'
  | 'moving'
  | 'unsaid'
  | 'notyours'
const SCENARIOS: Scenario[] = [
  'waiting',
  'one',
  'group',
  'empty',
  'down',
  'modeloff',
  'unsure',
  'filed',
  'failed',
  'undone',
  'comingempty',
  'comingdown',
  'havedown',
  'remind',
  'sixpeople',
  'signedout',
  'limited',
  'tailnet',
  'mac',
  'macempty',
  'noserve',
  'macaway',
  'appstopped',
  'phoneoffline',
  'updateready',
  'addrecent',
  'addrefused',
  'addheld',
  'addsending',
  'deviceslinks',
  'gcalok',
  'gcalfailed',
  'change',
  'nobody',
  'moving',
  'unsaid',
  'notyours',
]
// Who is asking, for the session scenarios; any other scenario leaves it at 'none'.
type Session = 'none' | 'out' | 'limited' | 'tailnet' | 'mac'
const SESSION_OF: Partial<Record<Scenario, Session>> = {
  signedout: 'out',
  limited: 'limited',
  tailnet: 'tailnet',
  unsaid: 'tailnet',
  notyours: 'tailnet',
  deviceslinks: 'tailnet',
  gcalok: 'tailnet',
  gcalfailed: 'tailnet',
  mac: 'mac',
  macempty: 'mac',
}
export const HOUSEHOLD_PASSWORD = 'synthetic-household-password'
export const MASTER_PASSWORD = 'synthetic-master-password'
const SIGN_IN = 'Sign in to use Arca.'
const NOW_ISO = (): string => new Date().toISOString()
type FixtureReveal = { document_id: string; title: string; at: string }
type FixtureCalendarLink = {
  token_hash: string
  kind: 'feed' | 'alarm-test'
  created_at: string
  expires_at: string | null
  rings_at: string | null
}
type StoredCalendarLink = FixtureCalendarLink & {
  raw: string
  device_id: string
  device_name: string
  revoked: boolean
  earlier?: boolean
}
const THIS_PHONE = {
  id: 'd-this',
  name: 'Android phone',
  platform: 'android',
  this_device: true,
  person: 'p1' as string | null,
  reveals: [] as FixtureReveal[],
  calendar_links: [] as FixtureCalendarLink[],
}
const OTHER_PHONE = {
  id: 'd-iphone',
  name: 'iPhone',
  platform: 'iphone',
  this_device: false,
  person: null as string | null,
  reveals: [] as FixtureReveal[],
  calendar_links: [] as FixtureCalendarLink[],
}
// The two more people of the six-person household (the spec designs for six person slots).
const SIX_EXTRA = [
  { id: 'p5', name: 'Meera Rao', aliases: [], papers: 0, moving: 0 },
  { id: 'p6', name: 'Arjun Rao', aliases: [], papers: 0, moving: 0 },
]
const DOCS = [
  'doc-photo',
  'doc-pdf',
  'doc-card',
  'doc-visit',
  'doc-visit-plain',
  'doc-visit-failed',
  'doc-visit-odd',
  'doc-visit-again',
  'doc-visit-long',
  'doc-visit-twice',
  'doc-visit-kept',
  'doc-visit-renamed',
  'doc-visit-lines',
  'doc-visit-pair',
  'doc-visit-sixteen',
  'doc-rx',
]
// A recording of a visit: a second of silence, made here. The long name is on purpose.
const DOC_VISIT = {
  id: 'doc-visit',
  item_id: 98,
  doc_type: 'visit_recording',
  owner: 'p1',
  area: 'medical',
  rel_path: 'Ravi Kumar Rao/Medical/Recordings/2026-11-18 Visit recording.m4a',
  doc_date: '2026-11-18',
  date_source: 'document',
  description: 'Visit recording',
  fields: { patient: 'Ravi Kumar Rao', date: '2026-11-18' },
  issues: {},
  linked_people: [],
  drive_path: 'Ravi Kumar Rao/Medical/Recordings/2026-11-18 Visit recording.m4a',
  field_kinds: { patient: 'text', date: 'date' },
  field_lines: {},
  page_count: 0,
  has_secret: false,
}

// The prescription of the made-up visits (scripts/fixture-visits.ts).
const DOC_RX = {
  id: 'doc-rx',
  item_id: 97,
  doc_type: 'prescription',
  owner: 'p1',
  area: 'medical',
  rel_path: 'Ravi Kumar Rao/Medical/2026-11-18 Prescription.pdf',
  doc_date: '2026-11-18',
  date_source: 'document',
  description: 'Prescription from Dr Anita Iyer',
  fields: { patient: 'Ravi Kumar Rao', doctor: 'Dr Anita Iyer' },
  issues: {},
  linked_people: [],
  drive_path: 'Ravi Kumar Rao/Medical/2026-11-18 Prescription.pdf',
  field_kinds: { patient: 'text', doctor: 'text' },
  field_lines: {},
  page_count: 1,
  has_secret: false,
}

function silence(seconds = 1, rate = 8000): Buffer {
  const data = rate * seconds
  const wav = Buffer.alloc(44 + data, 128)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + data, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20) // plain samples
  wav.writeUInt16LE(1, 22) // one channel
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(data, 40)
  return wav
}
const DOC_CARD = {
  id: 'doc-card',
  item_id: 99,
  doc_type: 'card_front',
  owner: 'p1',
  area: 'cards',
  rel_path: 'Ravi Kumar Rao/Cards/2026-10-01 Card - Deccan Trust Bank ending 1111.jpg',
  doc_date: '2026-10-01',
  date_source: 'document',
  description: 'Card - Deccan Trust Bank ending 1111',
  fields: { bank: 'Deccan Trust Bank', holder: 'Ravi Kumar Rao', last4: '1111' },
  issues: {},
  created_at: '2026-10-01T10:00:00+05:30',
  drive_path:
    'My Drive/Family Vault/Ravi Kumar Rao/Cards/2026-10-01 Card - Deccan Trust Bank ending 1111.jpg',
  people: ['p1'],
  field_kinds: { bank: 'text', holder: 'name', last4: 'text' },
  page_count: 1,
  field_lines: {},
  has_secret: true,
}
const DAY_MS = 86_400_000
const CALENDAR = 'https://calendar.google.com/calendar/render'

// The Coming up list is dated from today, so its groups (Overdue, This week, a month each) look the
// same whenever the screen is opened. Synthetic titles, people and documents only.
function comingUp(): object {
  const day = (away: number): string =>
    new Date(Date.now() + away * DAY_MS).toISOString().slice(0, 10)
  const link = (title: string, due: string): string => {
    const next = new Date(Date.parse(due) + DAY_MS).toISOString().slice(0, 10)
    const query = new URLSearchParams({
      action: 'TEMPLATE',
      text: title,
      dates: `${due.replaceAll('-', '')}/${next.replaceAll('-', '')}`,
    })
    return `${CALENDAR}?${query.toString()}`
  }
  const make = (
    key: string,
    rule: string,
    document: string,
    people: string[],
    title: string,
    away: number,
    fire: number,
    calendar: boolean,
    custom = false,
  ): object => ({
    key,
    rule,
    document_id: document,
    person_ids: people,
    title,
    due: day(away),
    fire: day(fire),
    part: null,
    calendar_link: calendar ? link(title, day(away)) : null,
    custom,
  })
  const reminders = [
    make(
      'doc-pdf:policy_renewal::a',
      'policy_renewal',
      'doc-pdf',
      ['p1'],
      'Renew vehicle insurance policy, Tata AIG',
      -9,
      -39,
      true,
    ),
    make(
      'doc-photo:premium_due::b',
      'premium_due',
      'doc-photo',
      ['p2'],
      'Pay premium for health policy, Care Health',
      3,
      -27,
      false,
    ),
    make(
      'doc-pdf:warranty_end:Compressor:c',
      'warranty_end',
      'doc-pdf',
      ['p3', 'p4'],
      'Warranty ends for refrigerator, compressor',
      5,
      -25,
      true,
    ),
    make(
      'doc-photo:passport_expiry::d',
      'passport_expiry',
      'doc-photo',
      ['p2'],
      'Renew passport',
      21,
      -40,
      true,
    ),
    make(
      'doc-pdf:custom::e:c3',
      'custom',
      'doc-pdf',
      ['p1'],
      'Check lease deed',
      45,
      45,
      false,
      true,
    ),
    make(
      'doc-photo:rent_end::f',
      'rent_end',
      'doc-photo',
      ['p4'],
      'Rent agreement ends, Flat 4B',
      58,
      -2,
      true,
    ),
  ]
  return {
    reminders,
    count_due_now: reminders.filter((r) => (r as { fire: string }).fire <= day(0)).length,
    handled_documents: [],
  }
}

function send(
  response: ServerResponse,
  status: number,
  type: string,
  body: string | Buffer,
  headers: Record<string, string> = {},
): void {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers })
  response.end(body)
}

// Only a path on this site, never another host ("//host" is one).
function safeTarget(to: string | null): string {
  return to !== null && /^\/(?!\/)/.test(to) ? to : '/'
}

// "person:p3,area:insurance" as the pins the app stores, or null when any part is not one.
function parsePins(raw: string): { kind: string; id: string }[] | null {
  const pins = raw.split(',').map((part) => /^(person|area):(\w+)$/.exec(part))
  return pins.every((m) => m !== null) ? pins.map((m) => ({ kind: m![1]!, id: m![2]! })) : null
}

// How many deploys this browser has been told about: a cookie, so two browsers running tests at
// once each see their own build and never each other's.
function deployOf(request: IncomingMessage): number {
  return Number(/(?:^|;\s*)deploy=(\d+)/.exec(request.headers.cookie ?? '')?.[1] ?? 0)
}

// A browser told that Arca has stopped (POST /__sw/stop): the same cookie trick as deployOf.
function stoppedFor(request: IncomingMessage): boolean {
  return /(?:^|;\s*)stopped=1/.test(request.headers.cookie ?? '')
}

// A browser told to fail the next POST /v1/papers once with this status (POST /__papers/fail-once).
function paperFailOf(request: IncomingMessage): number | null {
  const match = /(?:^|;\s*)paper_fail=(\d+)/.exec(request.headers.cookie ?? '')
  return match !== null ? Number(match[1]) : null
}

// The two states a server cannot make: a phone with no network, and a build waiting in the
// service worker. Each is one same-origin script put in front of the app's own (see the header).
const STUBS: Record<string, string> = {
  offline: `Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true })`,
  update: `(() => {
  const worker = { postMessage() {}, addEventListener() {}, state: 'installed' }
  const registration = { waiting: worker, installing: null, update: async () => {}, addEventListener() {} }
  Object.defineProperty(Navigator.prototype, 'serviceWorker', {
    configurable: true,
    get: () => ({ controller: {}, register: async () => registration, addEventListener() {}, removeEventListener() {} }),
  })
})()`,
  refused: `(() => {
  const orig = HTMLInputElement.prototype.click
  HTMLInputElement.prototype.click = function () {
    if (this.type === 'file') {
      const dt = new DataTransfer()
      dt.items.add(new File(['fake'], 'notes.docx', { type: 'text/plain' }))
      this.files = dt.files
      this.dispatchEvent(new Event('change', { bubbles: true }))
      return
    }
    return orig.call(this)
  }
})()`,
  held: `(() => {
  const seed = (store) => {
    store.put({
      v: 1,
      clientId: '00000000-0000-4000-8000-000000000101',
      pages: [
        {
          name: 'policy-held.pdf',
          type: 'application/pdf',
          bytes: new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10]).buffer,
        },
      ],
      addedAt: 100,
      attempts: 1,
      lastError: 'The Mac is asleep.',
    })
    store.put({
      v: 1,
      clientId: '00000000-0000-4000-8000-000000000102',
      pages: [
        {
          name: 'receipt-held.jpg',
          type: 'image/jpeg',
          bytes: new Uint8Array([105, 109, 103]).buffer,
        },
      ],
      addedAt: 200,
      attempts: 0,
      lastError: null,
    })
  }
  const req = indexedDB.open('arca', 1)
  req.onupgradeneeded = () => {
    const db = req.result
    const store = db.objectStoreNames.contains('held')
      ? req.transaction.objectStore('held')
      : db.createObjectStore('held', { keyPath: 'clientId' })
    seed(store)
  }
  req.onsuccess = () => {
    const db = req.result
    const tx = db.transaction('held', 'readwrite')
    seed(tx.objectStore('held'))
    tx.oncomplete = () => db.close()
  }
})()`,
}

const googleCalendarFor = (
  picked: Scenario,
): { state: string; last_ok: string | null; problem: string | null } => {
  if (picked === 'gcalok') return { state: 'ok', last_ok: NOW_ISO(), problem: null }
  if (picked === 'gcalfailed')
    return { state: 'failed', last_ok: '2026-10-21T03:42:00+05:30', problem: 'wrong secret' }
  return { state: 'off', last_ok: null, problem: null }
}

export async function serve(options: { port?: number; dist?: string } = {}): Promise<Server> {
  const DIST = options.dist ?? BUILT
  const one = await readFile(path.join(FIXTURES, 'needs-a-look-one.json'), 'utf8')
  type Waiting = { id: number; reasons: string[]; question: { reason: string } }
  const unsure = (JSON.parse(one) as Waiting[]).map((item) => ({
    ...item,
    reasons: ['person_unsure'],
    question: { ...item.question, reason: 'person_unsure' },
  }))
  const oneId = (JSON.parse(one) as Waiting[])[0]?.id ?? 0
  const lists: Record<string, string> = {
    waiting: await readFile(path.join(FIXTURES, 'needs-a-look.json'), 'utf8'),
    one,
    unsure: JSON.stringify(unsure),
    filed: one,
    failed: one,
    group: await readFile(path.join(FIXTURES, 'needs-a-look-group.json'), 'utf8'),
    empty: '[]',
  }
  const health = await readFile(path.join(FIXTURES, 'healthz.json'), 'utf8')
  const refusal = JSON.stringify({ detail: 'This could not be read.' })
  let scenario: Scenario = 'waiting'
  let session: Session = 'none'
  const freshPhones = () => [
    {
      ...THIS_PHONE,
      last_used: NOW_ISO(),
      reveals: [] as FixtureReveal[],
      calendar_links: [] as FixtureCalendarLink[],
    },
    {
      ...OTHER_PHONE,
      last_used: new Date(Date.now() - 6 * DAY_MS).toISOString(),
      reveals: [] as FixtureReveal[],
      calendar_links: [] as FixtureCalendarLink[],
    },
  ]
  let phones = freshPhones()
  let calendarLinks: StoredCalendarLink[] = []
  let googleCalendar = googleCalendarFor('waiting')
  let nextLinkSeq = 0
  type PaperRecord = {
    client_id: string
    item_id: number
    title: string
    receivedAt: number
    document_id: string
    where: string
  }
  let papers: PaperRecord[] = []
  // The household as it was changed since the scenario started; null is as it was recorded.
  type Person = { id: string; name: string; aliases: string[]; papers: number; moving: number }
  let household: Person[] | null = null
  let nextPerson = 7
  // A change of kind that waits to be confirmed, and the papers that were moved, by document id.
  type Change = { doc_type: string; at: number; needs: string[] }
  let changes: Record<string, Change> = {}
  let moves: Record<string, { doc_type: string; owner: string }> = {}
  const changeOut = (change: Change) => {
    const ready = Date.now() - change.at >= 1500
    const life = change.doc_type === 'life_policy'
    return {
      state: ready ? 'ready' : 'reading',
      doc_type: change.doc_type,
      waiting: 0,
      owner: ready ? 'p1' : null,
      fields: !ready
        ? {}
        : life
          ? { insurer: 'Niva Bupa Health Insurance', policy_number: 'P/71/4217', end_date: null }
          : { issuer: 'Niva Bupa Health Insurance', document_date: '2026-09-14' },
      field_kinds: ready
        ? { insurer: 'text', policy_number: 'identifier', end_date: 'date', document_date: 'date' }
        : {},
      needs: ready ? change.needs : [],
      problem: null,
    }
  }
  let nextPaperId = 100
  const paperOut = (record: PaperRecord) => {
    const filed = Date.now() - record.receivedAt >= 2000
    return {
      client_id: record.client_id,
      item_id: record.item_id,
      state: filed ? 'filed' : 'reading',
      title: record.title,
      document_id: filed ? record.document_id : null,
      where: filed ? record.where : null,
      reason: null,
    }
  }
  const addRecentFixture = [
    {
      client_id: '00000000-0000-4000-8000-000000000001',
      item_id: 201,
      state: 'reading',
      title: 'lab-report.jpg',
      document_id: null,
      where: null,
      reason: null,
    },
    {
      client_id: '00000000-0000-4000-8000-000000000002',
      item_id: 202,
      state: 'filed',
      title: 'Health policy',
      document_id: 'doc-photo',
      where: 'Kiran Rao/Insurance',
      reason: null,
    },
    {
      client_id: '00000000-0000-4000-8000-000000000003',
      item_id: oneId,
      state: 'needs-answer',
      title: 'prescription.jpg',
      document_id: null,
      where: null,
      reason: 'Whose is it?',
    },
    {
      client_id: '00000000-0000-4000-8000-000000000004',
      item_id: 204,
      state: 'waiting-secrets',
      title: 'card-front.jpg',
      document_id: null,
      where: null,
      reason: null,
    },
    {
      client_id: '00000000-0000-4000-8000-000000000005',
      item_id: 205,
      state: 'not-read',
      title: 'blurry-scan.jpg',
      document_id: null,
      where: null,
      reason: 'Discarded.',
    },
  ]

  const recorded = async (name: string): Promise<string> =>
    readFile(path.join(FIXTURES, name), 'utf8')
  const notFile = JSON.stringify({ detail: 'That file is not available.' })

  type Body = {
    prompt?: string
    full?: boolean
    change?: unknown
    query?: {
      areas?: string[]
      people?: string[]
      types?: string[]
      unread?: string[]
      role?: string | null
      range?: unknown
      place?: string | null
      words?: string
    }
  }

  // Every document, cut down to the asked areas and people, with the query and the sentence that
  // say so (the area reply the recorder keeps is the template for the sentence's parts).
  async function narrowed(all: string, q: NonNullable<Body['query']>): Promise<string> {
    const every = JSON.parse(all) as {
      rows: { area: string; doc_type: string; people: string[] }[]
      query: object
      sentence: {
        parts: {
          slot: string
          text: string
          value: unknown
          options: { value: string; label: string }[]
        }[]
        text: string
      }
    }
    const areas = q.areas ?? []
    const types = q.types ?? []
    const people = q.people ?? []
    const names = new Map(
      (JSON.parse(await recorded('people.json')) as { id: string; name: string }[]).map((p) => [
        p.id,
        p.name,
      ]),
    )
    const rows = every.rows.filter(
      (r) =>
        // as on the server, an area or a kind lets a paper in
        ((areas.length === 0 && types.length === 0) ||
          areas.includes(r.area) ||
          types.includes(r.doc_type)) &&
        (people.length === 0 || r.people.some((id) => people.includes(id))),
    )
    const template = JSON.parse(await recorded('list-area.json')) as typeof every
    const label = (value: string): string =>
      template.sentence.parts[0]!.options.find((o) => o.value === value)?.label ?? value
    const joined = (list: string[]): string =>
      list.length < 3 ? list.join(' and ') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
    const named = [
      ...areas.map((a) => `${label(`area:${a}`)} documents`),
      ...types.map((t) => label(`type:${t}`)),
    ]
    const what = named.length > 0 ? joined(named) : 'documents'
    const who =
      people.length > 0
        ? joined(people.map((id) => names.get(id) ?? (id === 'home' ? 'the household' : id)))
        : 'everyone'
    const parts = template.sentence.parts.map((part) =>
      part.slot === 'what'
        ? { ...part, text: what }
        : part.slot === 'who'
          ? { ...part, text: who, value: people }
          : part,
    )
    return JSON.stringify({
      ...every,
      rows,
      query: q,
      sentence: { parts, text: `Showing ${what} for ${who} that are dated any time` },
    })
  }

  async function readBody(request: IncomingMessage): Promise<Body> {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Body
    } catch {
      return {}
    }
  }

  async function readMultipart(request: IncomingMessage): Promise<FormData | null> {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const headers = new Headers()
    for (const [key, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') headers.set(key, value)
      else if (Array.isArray(value)) for (const v of value) headers.append(key, v)
    }
    try {
      return await new Request(`http://127.0.0.1:${PORT}/v1/papers`, {
        method: 'POST',
        headers,
        body: Buffer.concat(chunks),
      }).formData()
    } catch {
      return null
    }
  }

  const json = (response: ServerResponse, status: number, value: unknown, more = {}): void =>
    send(response, status, TYPES['.json']!, JSON.stringify(value), more)

  // Why this phone may not change a paper, in the Mac's own words (access/who.py, api/who_may.py).
  function lockedFor(owner: unknown, what = 'paper'): string | null {
    const mine = phones[0]?.person ?? null
    if (session !== 'tailnet') return null
    if (mine === null)
      return 'Say whose phone this is first, under Signed-in devices. Nothing was changed.'
    if (owner === 'home' || owner === mine) return null
    const name = { p1: 'Ravi Kumar Rao', p2: 'Kavita Rao', p3: 'Kiran Rao' }[String(owner)]
    return `This is ${name ?? 'Suresh Rao'}'s ${what}. Only ${name ?? 'Suresh Rao'} or the Mac can change it.`
  }

  // What the sign-in gate and the device routes say. True when it answered; false leaves the path
  // to the rest of the fixture (a signed-in session behaves like no session).
  async function sessionAnswer(
    pathname: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<boolean> {
    const method = request.method ?? 'GET'
    if (method === 'POST' && pathname === '/v1/session') {
      const asked = (await readBody(request)) as { password?: string }
      if (session === 'mac')
        json(response, 200, {
          device: {
            id: 'mac',
            name: 'This Mac',
            platform: 'mac',
            last_used: NOW_ISO(),
            this_device: true,
          },
        })
      else if (session === 'limited')
        json(
          response,
          429,
          { detail: 'Too many tries. Wait a moment, then try again.' },
          {
            'Retry-After': '30',
          },
        )
      else if (asked.password !== HOUSEHOLD_PASSWORD)
        json(response, 403, { detail: 'That is not the household password.' })
      else {
        session = 'tailnet'
        json(response, 200, { kind: 'tailnet', device: phones[0] })
      }
      return true
    }
    if (session === 'out' || session === 'limited') {
      json(response, 401, { detail: SIGN_IN })
      return true
    }
    if (pathname === '/v1/session') {
      if (method === 'DELETE') {
        session = 'out'
        calendarLinks = calendarLinks.map((lnk) =>
          lnk.device_id === 'd-this' ? { ...lnk, revoked: true } : lnk,
        )
        phones = phones.map((p) => (p.id === 'd-this' ? { ...p, calendar_links: [] } : p))
        send(response, 204, 'text/plain', '')
      } else
        json(response, 200, {
          kind: session,
          password_set: true,
          device: session === 'mac' ? null : phones[0],
        })
      return true
    }
    if (pathname === '/v1/calendar-links' && method === 'POST') {
      if (session === 'mac') {
        json(response, 409, { detail: 'Make a calendar link on the phone that will use it.' })
        return true
      }
      const asked = (await readBody(request)) as { kind?: 'feed' | 'alarm-test' }
      const linkKind = asked.kind === 'alarm-test' ? 'alarm-test' : 'feed'
      const raw = `synthetic-cal-token-${++nextLinkSeq}`
      const tokenHash = createHash('sha256').update(raw).digest('hex')
      const nowMs = Date.now()
      const createdAt = new Date(nowMs).toISOString()
      const expiresAt =
        linkKind === 'alarm-test' ? new Date(nowMs + 2 * 3600_000).toISOString() : null
      const ringsAt = linkKind === 'alarm-test' ? new Date(nowMs + 15 * 60_000).toISOString() : null
      const deviceId = 'd-this'
      const deviceName = phones.find((p) => p.id === deviceId)?.name ?? 'Android phone'
      const link: FixtureCalendarLink = {
        token_hash: tokenHash,
        kind: linkKind,
        created_at: createdAt,
        expires_at: expiresAt,
        rings_at: ringsAt,
      }
      calendarLinks.unshift({
        ...link,
        raw,
        device_id: deviceId,
        device_name: deviceName,
        revoked: false,
      })
      phones = phones.map((p) =>
        p.id === deviceId ? { ...p, calendar_links: [link, ...p.calendar_links] } : p,
      )
      const host = request.headers.host ?? `127.0.0.1:${PORT}`
      json(
        response,
        200,
        { url: `https://${host}/cal/${raw}.ics`, link },
        { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
      )
      return true
    }
    if (pathname === '/v1/calendar-links/earlier' && method === 'GET') {
      const nowMs = Date.now()
      const items = calendarLinks
        .filter(
          (lnk) =>
            lnk.earlier === true &&
            !lnk.revoked &&
            (lnk.expires_at === null || Date.parse(lnk.expires_at) > nowMs),
        )
        .map(({ token_hash, kind, created_at, expires_at, rings_at, device_name }) => ({
          token_hash,
          kind,
          created_at,
          expires_at,
          rings_at,
          device_name,
        }))
      json(response, 200, items)
      return true
    }
    const calLink = /^\/v1\/calendar-links\/([0-9a-f]+)$/.exec(pathname)
    if (calLink !== null && method === 'DELETE') {
      const hash = calLink[1]!
      const found = calendarLinks.find((lnk) => lnk.token_hash === hash && !lnk.revoked)
      if (found === undefined) {
        json(response, 404, { detail: 'That calendar link is not known.' })
      } else {
        found.revoked = true
        phones = phones.map((p) => ({
          ...p,
          calendar_links: p.calendar_links.filter((lnk) => lnk.token_hash !== hash),
        }))
        send(response, 204, 'text/plain', '')
      }
      return true
    }
    const said = /^\/v1\/devices\/([\w-]+)\/person$/.exec(pathname)?.[1]
    const device = /^\/v1\/devices(?:\/([\w-]+))?$/.exec(pathname)
    if (device === null && said === undefined) return false
    const id = device?.[1]
    const listed = (): unknown[] =>
      // The Mac lists only the phones with a session, none of them this device.
      session === 'mac' ? phones.map((p) => ({ ...p, this_device: false })) : phones
    if (id === undefined && said === undefined && method === 'GET') json(response, 200, listed())
    else if (id !== undefined && phones.some((p) => p.id === id) && method === 'PATCH') {
      const { name } = (await readBody(request)) as { name?: string }
      phones = phones.map((p) => (p.id === id && name !== undefined ? { ...p, name } : p))
      json(response, 200, {
        ...phones.find((p) => p.id === id),
        this_device: id === 'd-this' && session !== 'mac',
      })
    } else if (said !== undefined && method === 'PUT') {
      const { person } = (await readBody(request)) as { person?: string }
      // As the Mac does: a phone answers for itself, and the Mac for any phone.
      if (session !== 'mac' && said !== 'd-this')
        json(response, 403, { detail: 'Say whose phone it is on that phone, or on the Mac.' })
      else {
        phones = phones.map((p) => (p.id === said ? { ...p, person: person ?? null } : p))
        json(response, 200, {
          ...phones.find((p) => p.id === said),
          this_device: said === 'd-this' && session !== 'mac',
        })
      }
    } else if (id !== undefined && method === 'DELETE') {
      if (!phones.some((p) => p.id === id))
        json(response, 404, { detail: 'That device is not known.' })
      else {
        phones = phones.filter((p) => p.id !== id)
        calendarLinks = calendarLinks.map((lnk) =>
          lnk.device_id === id ? { ...lnk, revoked: true } : lnk,
        )
        send(response, 204, 'text/plain', '')
      }
    } else json(response, 404, { detail: 'That device is not known.' })
    return true
  }

  async function answer(
    url: string,
    response: ServerResponse,
    request: IncomingMessage,
  ): Promise<void> {
    const { pathname, searchParams } = new URL(url, `http://127.0.0.1:${PORT}`)
    const picked = /^\/__scenario\/(\w+)$/.exec(pathname)?.[1] as Scenario | undefined
    if (picked !== undefined && SCENARIOS.includes(picked)) {
      const wanted = searchParams.get('pins')
      const pins = wanted === null ? undefined : parsePins(wanted)
      if (pins === null) return send(response, 400, 'text/plain', 'pins must be kind:id pairs')
      session = SESSION_OF[picked] ?? 'none'
      phones = picked === 'macempty' ? [] : freshPhones()
      if (picked === 'unsaid') phones[0]!.person = null
      if (picked === 'notyours') phones[0]!.person = 'p4'
      calendarLinks = []
      googleCalendar = googleCalendarFor(picked)
      if (picked === 'deviceslinks') {
        const feedHash = createHash('sha256').update('synthetic-seed-feed').digest('hex')
        const alarmHash = createHash('sha256').update('synthetic-seed-alarm').digest('hex')
        const earlierHash = createHash('sha256').update('synthetic-seed-earlier').digest('hex')
        const feedCreated = new Date(Date.now() - 2 * DAY_MS).toISOString()
        const alarmCreated = NOW_ISO()
        const alarmCreatedMs = Date.parse(alarmCreated)
        const alarmExpires = new Date(alarmCreatedMs + 2 * 3600_000).toISOString()
        const alarmRings = new Date(alarmCreatedMs + 15 * 60_000).toISOString()
        const earlierCreated = new Date(Date.now() - 35 * DAY_MS).toISOString()
        const feedLink: FixtureCalendarLink = {
          token_hash: feedHash,
          kind: 'feed',
          created_at: feedCreated,
          expires_at: null,
          rings_at: null,
        }
        const alarmLink: FixtureCalendarLink = {
          token_hash: alarmHash,
          kind: 'alarm-test',
          created_at: alarmCreated,
          expires_at: alarmExpires,
          rings_at: alarmRings,
        }
        phones[0]!.calendar_links = [alarmLink, feedLink]
        calendarLinks = [
          {
            ...alarmLink,
            raw: 'synthetic-seed-alarm',
            device_id: 'd-this',
            device_name: phones[0]!.name,
            revoked: false,
          },
          {
            ...feedLink,
            raw: 'synthetic-seed-feed',
            device_id: 'd-this',
            device_name: phones[0]!.name,
            revoked: false,
          },
          {
            token_hash: earlierHash,
            kind: 'feed',
            created_at: earlierCreated,
            expires_at: null,
            rings_at: null,
            raw: 'synthetic-seed-earlier',
            device_id: 'd-old',
            device_name: 'Old phone',
            revoked: false,
            earlier: true,
          },
        ]
      }
      papers = []
      moves = {}
      household = null
      changes =
        picked === 'change'
          ? { 'doc-photo': { doc_type: 'life_policy', at: 0, needs: ['end_date'] } }
          : {}
      scenario = session === 'none' ? picked : 'waiting'
      if (pins !== undefined) {
        // The pins hold only word characters, but the target is any path: `<` is written as \u003c
        // in the embedded JSON, so a `</script>` in the path cannot end the script early.
        const embed = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c')
        const page =
          `<!doctype html><title>Pins</title><script>localStorage.setItem('arca.pins', ` +
          `${embed(JSON.stringify(pins))});` +
          `location.replace(${embed(safeTarget(searchParams.get('to')))})</script>`
        return send(response, 200, TYPES['.html']!, page)
      }
      return send(response, 302, 'text/plain', '', { Location: safeTarget(searchParams.get('to')) })
    }
    if (request.method === 'POST' && pathname === '/__sw/bump') {
      const next = deployOf(request) + 1
      return send(response, 204, 'text/plain', '', { 'Set-Cookie': `deploy=${next}; Path=/` })
    }
    if (request.method === 'POST' && pathname === '/__sw/stop')
      return send(response, 204, 'text/plain', '', { 'Set-Cookie': 'stopped=1; Path=/' })
    if (request.method === 'POST' && pathname === '/__sw/start')
      return send(response, 204, 'text/plain', '', {
        'Set-Cookie': 'stopped=; Path=/; Max-Age=0',
      })
    if (request.method === 'POST' && pathname === '/__papers/fail-once') {
      const wanted = Number(
        searchParams.get('status') ??
          ((await readBody(request)) as { status?: number }).status ??
          503,
      )
      const status = [400, 401, 413, 500, 502, 503].includes(wanted) ? wanted : 503
      return send(response, 204, 'text/plain', '', {
        'Set-Cookie': `paper_fail=${status}; Path=/`,
      })
    }
    if (pathname === '/sw.js' && deployOf(request) > 0) {
      const body = await readFile(path.join(DIST, 'sw.js'), 'utf8')
      return send(response, 200, TYPES['.js']!, `${body}\n// deploy ${deployOf(request)}\n`, {
        'Cache-Control': 'no-cache',
      })
    }
    const stub = /^\/__stub\/(offline|update|refused|held)\.js$/.exec(pathname)?.[1]
    if (stub !== undefined)
      return send(response, 200, TYPES['.js']!, STUBS[stub]!, { 'Content-Security-Policy': CSP })
    if (pathname === '/healthz') {
      // The Mac asleep: the connection is cut with no answer. The Mac on, Arca stopped: 503.
      if (scenario === 'macaway' || scenario === 'addheld') return void request.socket.destroy()
      if (scenario === 'appstopped' || stoppedFor(request))
        return send(response, 503, 'text/plain', 'Service Unavailable')
      return send(response, 200, TYPES['.json']!, health)
    }
    // No session scenario: the app is on the Mac, which the real API answers with its kind alone.
    if (pathname === '/v1/session' && session === 'none' && request.method === 'GET')
      return json(response, 200, { kind: 'mac', device: null, password_set: true })
    if (pathname === '/v1/calendar-links/earlier' && session === 'none' && request.method === 'GET')
      return json(response, 200, [])
    if (pathname.startsWith('/v1/') && session !== 'none') {
      const said = await sessionAnswer(pathname, request, response)
      if (said) return
    }
    if (await answerVisits(pathname, request, response, readBody)) return
    const cal = /^\/cal\/([^/]+)\.ics$/.exec(pathname)
    if (cal !== null && (request.method === 'GET' || request.method === 'HEAD')) {
      const raw = cal[1]!
      const found = calendarLinks.find(
        (lnk) =>
          lnk.raw === raw &&
          !lnk.revoked &&
          (lnk.expires_at === null || Date.parse(lnk.expires_at) > Date.now()),
      )
      if (found === undefined) {
        const missing = JSON.stringify({ detail: 'Not found.' })
        return send(response, 404, TYPES['.json']!, request.method === 'HEAD' ? '' : missing, {
          'Content-Length': String(Buffer.byteLength(missing)),
        })
      }
      const icsStamp = (ms: number) =>
        new Date(ms)
          .toISOString()
          .replace(/[-:]/g, '')
          .replace(/\.\d{3}Z$/, 'Z')
      const madeMs = Date.parse(found.created_at)
      const uidDigest = createHash('sha256')
        .update(`uid:${found.token_hash}`)
        .digest('hex')
        .slice(0, 16)
      const icsLines =
        found.kind === 'alarm-test'
          ? [
              'BEGIN:VCALENDAR',
              'VERSION:2.0',
              'PRODID:-//Arca//Household Vault//EN',
              'CALSCALE:GREGORIAN',
              'X-WR-CALNAME:Arca alarm test',
              'BEGIN:VEVENT',
              `UID:arca-alarm-test-${uidDigest}@arca`,
              `DTSTAMP:${icsStamp(madeMs)}`,
              `DTSTART:${icsStamp(madeMs + 30 * 60_000)}`,
              `DTEND:${icsStamp(madeMs + 45 * 60_000)}`,
              'SUMMARY:Arca alarm test',
              'BEGIN:VALARM',
              'ACTION:DISPLAY',
              'TRIGGER:-PT15M',
              'DESCRIPTION:Arca alarm test',
              'END:VALARM',
              'END:VEVENT',
              'END:VCALENDAR',
            ]
          : [
              'BEGIN:VCALENDAR',
              'VERSION:2.0',
              'PRODID:-//Arca//Household Vault//EN',
              'CALSCALE:GREGORIAN',
              'X-WR-CALNAME:Arca',
              'END:VCALENDAR',
            ]
      const body = `${icsLines.join('\r\n')}\r\n`
      return send(
        response,
        200,
        'text/calendar; charset=utf-8',
        request.method === 'HEAD' ? '' : body,
        { 'Content-Length': String(Buffer.byteLength(body)) },
      )
    }
    if (pathname === '/v1/serve-check')
      return json(response, 200, { state: scenario === 'noserve' ? 'missing' : 'ok' })
    if (pathname === '/v1/google-calendar') return json(response, 200, googleCalendar)
    if (pathname === '/v1/needs-a-look') {
      if (scenario === 'down') return send(response, 500, TYPES['.json']!, refusal)
      return send(response, 200, TYPES['.json']!, lists[scenario] ?? lists.waiting!)
    }
    if (pathname === '/v1/coming-up') {
      if (scenario === 'comingdown') return send(response, 500, TYPES['.json']!, refusal)
      const none = { reminders: [], count_due_now: 0, handled_documents: [] }
      return send(
        response,
        200,
        TYPES['.json']!,
        JSON.stringify(scenario === 'comingempty' ? none : comingUp()),
      )
    }
    if (pathname === '/v1/settings/reminders') {
      if (scenario === 'comingdown') return send(response, 500, TYPES['.json']!, refusal)
      if (request.method === 'PUT') await readBody(request)
      const settings = JSON.parse(await recorded('reminder-settings.json')) as object
      return json(response, 200, { ...settings, locked: lockedFor('home') })
    }
    const person = /^\/v1\/people\/([\w-]+)\/what-we-have(\/reveal)?$/.exec(pathname)
    if (person !== null) {
      if (scenario === 'havedown') return send(response, 500, TYPES['.json']!, refusal)
      const [, who = '', reveal] = person
      if (reveal !== undefined) {
        const detail =
          'Show the PDF works only on the Mac that holds the vault. The PDF is at the path shown above.'
        return send(response, 409, TYPES['.json']!, JSON.stringify({ detail }))
      }
      // The six-person household: two more Raos, whose pages are Kiran's with their own name.
      const extra = scenario === 'sixpeople' ? SIX_EXTRA.find((p) => p.id === who) : undefined
      const found =
        extra === undefined
          ? await recorded(`what-we-have-${who}.json`).catch(() => null)
          : (await recorded('what-we-have-p3.json'))
              .replace(/"p3"/g, `"${extra.id}"`)
              .replace(/Kiran Rao/g, extra.name)
      if (found === null)
        return send(
          response,
          404,
          TYPES['.json']!,
          JSON.stringify({ detail: 'That person is not in the household.' }),
        )
      return json(response, 200, {
        ...(JSON.parse(found) as object),
        locked: lockedFor(who, 'list'),
      })
    }
    if (pathname === '/v1/settings/checklist' || pathname === '/v1/settings/summary') {
      const body = request.method === 'PUT' ? JSON.stringify(await readBody(request)) : null
      const file = pathname.endsWith('checklist')
        ? 'settings-checklist.json'
        : 'settings-summary.json'
      return send(response, 200, TYPES['.json']!, body ?? (await recorded(file)))
    }
    if (request.method === 'DELETE' && pathname.startsWith('/v1/reminders/'))
      return send(response, 204, TYPES['.json']!, '')
    type FixtureActivity = {
      id: number
      time: string
      item_id: number | null
      step: string
      outcome: string
      file: string | null
      detail: string
      actions: string[]
      document_id: string | null
    }

    const timeMs = (iso: string): number => {
      const ms = Date.parse(iso)
      return Number.isNaN(ms) ? 0 : ms
    }

    async function activityEntries(): Promise<FixtureActivity[]> {
      const log = JSON.parse(await recorded('activity.json')) as FixtureActivity[]
      const top = Math.max(...log.map((entry) => entry.id))
      const now = new Date().toISOString()
      // Two papers filed today and yesterday, so Home's Recently filed row has cards: the same
      // documents the list answers with.
      const filings: FixtureActivity[] = [
        { doc: 'doc-photo', away: 0, id: top + 10, item: oneId + 10, name: 'Health policy' },
        { doc: 'doc-pdf', away: 1, id: top + 11, item: oneId + 11, name: 'Health policy' },
      ].map((f) => ({
        id: f.id,
        time: new Date(Date.now() - f.away * DAY_MS).toISOString(),
        item_id: f.item,
        step: 'filed',
        outcome: 'filed',
        file: `Kavita Rao/Insurance/${f.name}.pdf`,
        detail: `Filed as ${f.name}`,
        actions: ['open', 'undo'],
        document_id: f.doc,
      }))
      const extra: FixtureActivity[] =
        scenario === 'filed'
          ? [
              {
                id: top + 1,
                time: now,
                item_id: oneId,
                step: 'filed',
                outcome: 'filed',
                file: 'Kavita Rao/Health/2026-09-20 Prescription.pdf',
                detail: 'Filed as Prescription',
                actions: ['open', 'undo'],
                document_id: 'doc-pdf',
              },
            ]
          : scenario === 'failed'
            ? [
                {
                  id: top + 1,
                  time: now,
                  item_id: oneId + 100,
                  step: 'error',
                  outcome: 'error',
                  file: 'Inbox/scan-unreadable.pdf',
                  detail: 'Held after an error',
                  actions: ['retry'],
                  document_id: null,
                },
              ]
            : scenario === 'undone'
              ? [
                  {
                    id: top + 1,
                    time: now,
                    item_id: oneId + 100,
                    step: 'undone',
                    outcome: 'undone',
                    file: 'Inbox/photo-of-the-wrong-page.pdf',
                    detail: 'Moved back to Inbox',
                    actions: ['retry', 'discard'],
                    document_id: null,
                  },
                ]
              : []
      return [...extra, ...filings, ...log]
        .map((entry) =>
          entry.step === 'read'
            ? { ...entry, detail: entry.detail.replace(/ in \d+(?:\.\d+)? s$/, '') }
            : entry,
        )
        .sort((a, b) => timeMs(b.time) - timeMs(a.time) || b.id - a.id)
    }

    function activityDays(
      entries: FixtureActivity[],
      before: string | null,
      limit: number,
    ): {
      days: {
        day: string
        papers: number
        events: number
        filed: number
        needs_you: number
        problems: number
      }[]
      more: boolean
    } {
      const overallLatest = new Map<number, FixtureActivity>()
      const byDay = new Map<string, FixtureActivity[]>()
      for (const entry of entries) {
        if (entry.item_id !== null && !overallLatest.has(entry.item_id)) {
          overallLatest.set(entry.item_id, entry)
        }
        const day = entry.time.slice(0, 10)
        const list = byDay.get(day)
        if (list === undefined) byDay.set(day, [entry])
        else list.push(entry)
      }
      const allDays = [...byDay.keys()]
        .filter((day) => before === null || day < before)
        .sort((a, b) => b.localeCompare(a))
      const more = allDays.length > limit
      const days = allDays.slice(0, limit).map((day) => {
        const dayEntries = byDay.get(day) ?? []
        const lastOnDay = new Map<number, FixtureActivity>()
        for (const entry of dayEntries) {
          if (entry.item_id !== null && !lastOnDay.has(entry.item_id)) {
            lastOnDay.set(entry.item_id, entry)
          }
        }
        let filed = 0
        let needsYou = 0
        let problems = 0
        for (const [itemId, last] of lastOnDay) {
          if (last.step === 'filed') filed += 1
          const current = overallLatest.get(itemId) ?? last
          const isProblem =
            current.step === 'error' ||
            current.outcome === 'read_failed' ||
            (current.actions.includes('retry') && current.step !== 'undone')
          if (isProblem) {
            problems += 1
          } else if (
            current.step === 'needs_a_look' ||
            current.step === 'waiting' ||
            current.actions.some((a) => ['answer', 'unlock', 'keep_both'].includes(a))
          ) {
            needsYou += 1
          }
        }
        return {
          day,
          papers: lastOnDay.size,
          events: dayEntries.length,
          filed,
          needs_you: needsYou,
          problems,
        }
      })
      return { days, more }
    }

    if (pathname === '/v1/activity/days') {
      const parsed = Number(searchParams.get('limit') ?? '30')
      const limit = Number.isFinite(parsed) ? Math.min(90, Math.max(1, Math.trunc(parsed))) : 30
      const before = searchParams.get('before')
      return json(response, 200, activityDays(await activityEntries(), before, limit))
    }
    if (pathname === '/v1/activity') {
      const day = searchParams.get('day')
      if (day !== null) {
        const entries = await activityEntries()
        return json(
          response,
          200,
          entries.filter((entry) => entry.time.slice(0, 10) === day).slice(0, 2000),
        )
      }
      const older = searchParams.has('before')
      if (older) return send(response, 200, TYPES['.json']!, '[]')
      return json(response, 200, await activityEntries())
    }
    if (pathname === '/v1/inbox/progress')
      return send(response, 200, TYPES['.json']!, await recorded('progress.json'))
    if (pathname === '/v1/papers' && request.method === 'POST') {
      const failStatus = paperFailOf(request)
      if (failStatus !== null) {
        const detail =
          failStatus === 401
            ? SIGN_IN
            : failStatus === 413
              ? 'That file is too large. Files can be up to 25 MB.'
              : 'Something went wrong. Nothing was changed.'
        return json(
          response,
          failStatus,
          { detail },
          { 'Set-Cookie': 'paper_fail=; Path=/; Max-Age=0' },
        )
      }
      if (scenario === 'addheld') return void request.socket.destroy()
      if (scenario === 'addsending') {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 5000)
          timer.unref()
          request.once('close', () => {
            clearTimeout(timer)
            resolve()
          })
        })
        if (response.writableEnded || request.destroyed) return
        return json(response, 503, { detail: 'Something went wrong. Nothing was changed.' })
      }
      const form = await readMultipart(request)
      if (form === null) return json(response, 400, { detail: 'Attach at least one page.' })
      const rawId = form.get('client_id')
      const clientId = typeof rawId === 'string' ? rawId.trim() : ''
      if (!clientId) return json(response, 400, { detail: 'A valid client_id is required.' })
      const pagesPicked = form.getAll('page').filter((v): v is File => v instanceof File)
      if (pagesPicked.length === 0)
        return json(response, 400, { detail: 'Attach at least one page.' })
      const existing = papers.find((p) => p.client_id === clientId)
      if (existing !== undefined) return json(response, 200, paperOut(existing))
      const record: PaperRecord = {
        client_id: clientId,
        item_id: nextPaperId++,
        title: pagesPicked[0]!.name || 'paper',
        receivedAt: Date.now(),
        document_id: 'doc-photo',
        where: 'Kiran Rao/Insurance',
      }
      papers.unshift(record)
      return json(response, 201, paperOut(record))
    }
    if (pathname === '/v1/papers' && request.method === 'GET') {
      const wanted = (searchParams.get('ids') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const byId = new Map(papers.map((p) => [p.client_id, p]))
      const list = wanted
        .map((id) => byId.get(id))
        .filter((p): p is PaperRecord => p !== undefined)
        .map(paperOut)
      return json(response, 200, list)
    }
    if (pathname === '/v1/papers/recent' && request.method === 'GET') {
      if (scenario === 'down') return send(response, 500, TYPES['.json']!, refusal)
      if (scenario === 'addrecent' && papers.length === 0) {
        return json(response, 200, addRecentFixture)
      }
      return json(response, 200, papers.slice(0, 20).map(paperOut))
    }
    if (pathname === '/v1/secrets/status')
      return send(response, 200, TYPES['.json']!, await recorded('secrets-status-none.json'))
    if (/^\/v1\/items\/\d+\/pages\/0\.png$/.test(pathname))
      return send(
        response,
        200,
        TYPES['.png']!,
        await readFile(path.join(FIXTURES, 'item-page-0.png')),
      )
    if (/^\/v1\/people(\/[\w-]+(\/move-papers)?)?$/.test(pathname)) {
      const four = JSON.parse(await recorded('people.json')) as Person[]
      const now: Person[] =
        household ??
        (scenario === 'nobody'
          ? []
          : scenario === 'sixpeople'
            ? [...four, ...SIX_EXTRA]
            : scenario === 'moving'
              ? four.map((p) => (p.id === 'p1' ? { ...p, moving: p.papers } : p))
              : four)
      if (request.method === 'GET') {
        // One paper of each person reaches its folder between two reads, as on the Mac.
        if (household !== null)
          household = now.map((p) => ({ ...p, moving: Math.max(0, p.moving - 1) }))
        return json(response, 200, now)
      }
      const asked = (await readBody(request)) as unknown as {
        password: string
        name: string
        aliases: string[]
        to: string
      }
      if (asked.password !== HOUSEHOLD_PASSWORD)
        return json(response, 403, { detail: 'That is not the household password.' })
      const who = pathname.split('/')[3]
      const found = now.find((p) => p.id === who)
      if (request.method === 'POST' && who === undefined) {
        const added = {
          id: `p${nextPerson++}`,
          name: asked.name,
          aliases: asked.aliases,
          papers: 0,
          moving: 0,
        }
        household = [...now, added]
        return json(response, 201, added)
      }
      if (found === undefined)
        return json(response, 404, { detail: 'That person is not in the household any more.' })
      if (request.method === 'PATCH') {
        const named = {
          ...found,
          name: asked.name,
          aliases: asked.aliases,
          moving: asked.name === found.name ? found.moving : found.papers,
        }
        household = now.map((p) => (p.id === who ? named : p))
        return json(response, 200, named)
      }
      if (request.method === 'POST') {
        household = now.map((p) =>
          p.id === who
            ? { ...p, papers: 0 }
            : p.id === asked.to
              ? { ...p, papers: p.papers + found.papers }
              : p,
        )
        return json(response, 202, { moving: found.papers })
      }
      household = now.filter((p) => p.id !== who)
      return send(response, 204, 'text/plain', '')
    }
    if (pathname === '/v1/search/list' && request.method === 'POST') {
      const asked = await readBody(request)
      const areas = asked.query?.areas ?? []
      // The empty query is every document: the sidebar's counts, Home's recent row and the palette
      // read it, so it holds the papers each person's page lists.
      const q = asked.query
      const every =
        q !== undefined &&
        [q.people, q.types, q.areas, q.unread].every((list) => (list ?? []).length === 0) &&
        [q.role, q.range, q.place, q.words].every((part) => part === null || part === '')
      // A list narrowed by areas, kinds and/or people only is a subset of every document, as the
      // real list is: the rows that match, with the sentence for what was asked.
      const plain =
        q !== undefined &&
        asked.change === undefined &&
        (areas.length > 0 || (q.types ?? []).length > 0 || (q.people ?? []).length > 0) &&
        (q.unread ?? []).length === 0 &&
        [q.role, q.range, q.place, q.words].every((part) => part === null || part === '')
      const file =
        asked.change !== undefined
          ? 'list-changed.json'
          : every || plain
            ? 'list-all.json'
            : 'search-list.json'
      let recordedList = await recorded(file)
      if (plain) recordedList = await narrowed(recordedList, q)
      const out = JSON.parse(recordedList) as {
        rows: { date: string | null; owner: string; locked?: string | null }[]
      }
      for (const r of out.rows) r.locked = lockedFor(r.owner)
      if (scenario !== 'remind') return json(response, 200, out)
      // Remind me needs a date to come, and a recorded date is past, so the rows are redated.
      out.rows.forEach((r, i) => {
        r.date = new Date(Date.now() + (30 + 15 * i) * DAY_MS).toISOString().slice(0, 10)
      })
      return send(response, 200, TYPES['.json']!, JSON.stringify(out))
    }
    if (pathname === '/v1/search' && request.method === 'POST') {
      const asked = await readBody(request)
      const prompt = (asked.prompt ?? '').toLowerCase()
      const file = prompt.includes('anil')
        ? 'search-no-answer.json'
        : asked.full === true && prompt.includes('expire')
          ? prompt.includes('diwali')
            ? 'search-list-unread.json'
            : 'search-list.json'
          : scenario === 'modeloff'
            ? 'search-model-off.json'
            : asked.full === true
              ? 'search-answer.json'
              : 'search-quick.json'
      return send(response, 200, TYPES['.json']!, await recorded(file))
    }
    const doc = /^\/v1\/documents\/([\w-]+)(?:\/(.*))?$/.exec(pathname)
    if (doc !== null) {
      const [, id = '', rest = ''] = doc
      if (!DOCS.includes(id)) return send(response, 404, TYPES['.json']!, notFile)
      if (rest === '') {
        if (id === 'doc-card') return json(response, 200, { ...DOC_CARD, locked: lockedFor('p1') })
        const recordedDoc = id.startsWith('doc-visit')
          ? ({ ...DOC_VISIT, id } as Record<string, unknown>)
          : id === 'doc-rx'
            ? (DOC_RX as Record<string, unknown>)
            : (JSON.parse(await recorded(`${id}.json`)) as Record<string, unknown>)
        return json(response, 200, {
          has_secret: false,
          ...recordedDoc,
          ...moves[id],
          locked: lockedFor(moves[id]?.owner ?? recordedDoc['owner']),
          changing_to: changes[id]?.doc_type ?? null,
        })
      }
      if (rest === 'file' && id.startsWith('doc-visit')) {
        // Long enough for the clips of the check screen; the player's own test hears one second.
        const sound = silence(request.headers.referer?.includes('/visits/') ? 160 : 1)
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
        const start = range === null ? 0 : Number(range[1])
        const end = range?.[2] ? Math.min(Number(range[2]), sound.length - 1) : sound.length - 1
        const part = sound.subarray(start, end + 1)
        return send(response, range === null ? 200 : 206, 'audio/wav', part, {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(part.length),
          ...(range === null ? {} : { 'Content-Range': `bytes ${start}-${end}/${sound.length}` }),
        })
      }
      if (rest === 'retype') {
        if (request.method === 'DELETE') {
          delete changes[id]
          return send(response, 204, TYPES['.json']!, '')
        }
        if (request.method === 'POST') {
          const asked = (await readBody(request)) as { doc_type?: string }
          const docType = asked.doc_type ?? 'other'
          const needs = docType === 'life_policy' ? ['end_date'] : []
          changes[id] = { doc_type: docType, at: Date.now(), needs }
          return json(response, 202, changeOut(changes[id]))
        }
        const change = changes[id]
        if (change === undefined)
          return json(response, 404, { detail: 'This paper has no change waiting.' })
        return json(response, 200, changeOut(change))
      }
      if (rest === 'move' && request.method === 'POST') {
        const asked = (await readBody(request)) as {
          doc_type: string
          owner: string
          fields?: Record<string, string>
        }
        const missing = (changes[id]?.needs ?? []).find((name) => !asked.fields?.[name])
        if (missing !== undefined)
          return json(response, 422, { detail: 'I still need the end date.', field: missing })
        delete changes[id]
        moves[id] = { doc_type: asked.doc_type, owner: asked.owner }
        return json(response, 200, { id, ...moves[id], rel_path: '' })
      }
      if (rest === 'notes') {
        if (request.method === 'PUT')
          return send(response, 200, TYPES['.json']!, JSON.stringify(await readBody(request)))
        if (id === 'doc-card' || id.startsWith('doc-visit') || id === 'doc-rx')
          return json(response, 200, { paper: '', login: '' })
        return send(response, 200, TYPES['.json']!, await recorded(`notes-${id}.json`))
      }
      if (rest === 'secret' && request.method === 'POST') {
        if (id !== 'doc-card')
          return json(response, 404, { detail: 'That document is not in the vault.' })
        const asked = (await readBody(request)) as { master_password?: string }
        if (asked.master_password !== MASTER_PASSWORD)
          return json(response, 403, { detail: 'That is not the master password.' })
        if (session === 'tailnet' && phones[0] !== undefined) {
          phones[0].reveals = [
            { document_id: id, title: DOC_CARD.description, at: NOW_ISO() },
            ...phones[0].reveals,
          ].slice(0, 20)
        }
        return json(
          response,
          200,
          { number: '4111111111111111', expiry: '09/29', cvv: '737' },
          { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
        )
      }
      if (rest === 'reveal') {
        const detail =
          'Show in folder works on the Mac itself, so the Drive path was copied instead.'
        return send(response, 409, TYPES['.json']!, JSON.stringify({ detail }))
      }
      const page = /^pages\/(\d+)(\.png|\/lines)$/.exec(rest)
      const number = page?.[1]
      const kind = page?.[2]
      // The prescription's page has no text lines here.
      if (id === 'doc-rx' && rest.endsWith('/lines'))
        return json(response, 200, { page: Number(number), lines: [] })
      const sourceId = id === 'doc-card' ? 'doc-photo' : id
      const name =
        kind === '.png' ? `${sourceId}-page-${number}.png` : `${sourceId}-lines-${number}.json`
      const found =
        page === null ? null : await readFile(path.join(FIXTURES, name)).catch(() => null)
      if (found === null) return send(response, 404, TYPES['.json']!, notFile)
      return send(response, 200, kind === '.png' ? TYPES['.png']! : TYPES['.json']!, found)
    }
    if (request.method === 'POST' && pathname === '/v1/reminders') {
      const asked = (await readBody(request)) as { document_id?: string; due?: string }
      const made = {
        key: `${asked.document_id ?? ''}:custom::${asked.due ?? ''}:c9`,
        rule: 'custom',
        document_id: asked.document_id ?? '',
        person_ids: [],
        title: 'Check document',
        due: asked.due ?? '',
        fire: asked.due ?? '',
        part: null,
        calendar_link: null,
        custom: true,
        id: 9,
        created: true,
      }
      return send(response, 200, TYPES['.json']!, JSON.stringify(made))
    }
    if (request.method === 'POST' && pathname.startsWith('/v1/')) {
      await readBody(request)
      if (pathname.endsWith('/unlock') && pathname.includes('needs-a-look')) {
        const detail = 'That password did not open the file.'
        return send(response, 409, TYPES['.json']!, JSON.stringify({ detail }))
      }
      const card = pathname === '/v1/cards'
      const reply = card ? { status: 'asked', item_id: 4 } : { id: 4, state: 'queued' }
      return send(response, 200, TYPES['.json']!, JSON.stringify(reply))
    }
    if (pathname.startsWith('/v1/'))
      return send(response, 404, TYPES['.json']!, '{"detail":"Not found."}')
    const file = path.resolve(DIST, `.${pathname}`)
    const inside = file.startsWith(`${DIST}${path.sep}`)
    const body = inside ? await readFile(file).catch(() => null) : null
    if (body !== null) {
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream'
      return send(response, 200, type, body, { 'Content-Security-Policy': CSP })
    }
    if (path.extname(pathname) !== '') return send(response, 404, 'text/plain', 'not found')
    // Arca stopped behind a running serve: a page load is answered 502 at once, as serve does.
    if (stoppedFor(request)) return send(response, 502, 'text/plain', 'Bad Gateway')
    let page = await readFile(path.join(DIST, 'index.html'), 'utf8')
    const stubbed =
      scenario === 'phoneoffline'
        ? 'offline'
        : scenario === 'updateready'
          ? 'update'
          : scenario === 'addrefused'
            ? 'refused'
            : scenario === 'addheld' || scenario === 'addsending'
              ? 'held'
              : null
    // The stub runs before the app's own module script, so the app starts in that state.
    if (stubbed !== null) {
      const tag = `<script src="/__stub/${stubbed}.js"></script>`
      page = page.includes('<head>') ? page.replace('<head>', `<head>${tag}`) : tag + page
    }
    send(response, 200, TYPES['.html']!, page, { 'Content-Security-Policy': CSP })
  }

  const server = createServer((request, response) => {
    answer(request.url ?? '/', response, request).catch((error: unknown) => {
      send(response, 500, 'text/plain', String(error))
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? PORT, '127.0.0.1', resolve)
  })
  return server
}

// Run on its own, it serves until stopped, for running pa11y-ci by hand or looking at the app.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await serve()
  console.log(`serving dist/ at http://127.0.0.1:${PORT}`)
}

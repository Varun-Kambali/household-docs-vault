// Runs Code.js against small stand-ins for Google's services: `make script-test`.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const CODE = readFileSync(new URL('./Code.js', import.meta.url), 'utf8')
const MANIFEST = JSON.parse(readFileSync(new URL('./appsscript.json', import.meta.url), 'utf8'))

function googleError(code, message) {
  return Object.assign(new Error(message), { details: { code } })
}

// A calendar that behaves as Google's does where it matters here: an id stays taken after a delete.
function google({ now = '2026-12-22T10:00:00Z', page = 100 } = {}) {
  const props = new Map()
  const calendars = new Map()
  const logs = []
  const calls = []
  let failWith = null
  const failOn = new Map()
  const check = (eventId) => {
    if (failOn.has(eventId)) throw failOn.get(eventId)
  }
  const eventsOf = (id) => {
    if (failWith) throw failWith
    const found = calendars.get(id)
    if (!found) throw googleError(404, 'Not Found')
    return found.events
  }
  const plain = (value) => JSON.parse(JSON.stringify(value))
  // Google gives times back in the calendar's zone, whatever form they were sent in.
  const inIndia = (at) => {
    if (!at?.dateTime) return at
    const local = new Date(Date.parse(at.dateTime) + 330 * 60000).toISOString().slice(0, 19)
    return { dateTime: `${local}+05:30`, timeZone: 'Asia/Kolkata' }
  }
  const listed = (e) => ({ ...plain(e), start: inIndia(e.start), end: inIndia(e.end) })
  class FixedDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]))
    }
    static now() {
      return new Date(now).getTime()
    }
  }
  const context = {
    Date: FixedDate,
    console: { log: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k) ?? null,
        setProperty: (k, v) => props.set(k, String(v)),
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => !context.locked, releaseLock() {} }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // Google returns signed bytes.
      computeDigest: (_a, text) => [...createHash('sha256').update(text, 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
      getUuid: () => randomUUID(),
      formatDate: (date, zone, _f) =>
        new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(date),
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this } }),
    },
    Calendar: {
      Calendars: {
        insert: (body) => {
          const id = `cal${calendars.size + 1}`
          calendars.set(id, { ...plain(body), events: new Map() })
          return { id }
        },
      },
      Events: {
        list: (id, options) => {
          const all = [...eventsOf(id).values()].filter(
            (e) => e.status !== 'cancelled' && (!options.privateExtendedProperty || e.extendedProperties?.private?.arca === '1'),
          )
          const from = Number(options.pageToken ?? 0)
          const next = from + page
          return { items: all.slice(from, next).map(listed), nextPageToken: next < all.length ? String(next) : undefined }
        },
        insert: (body, id) => {
          const events = eventsOf(id)
          check(body.id)
          if (events.has(body.id)) throw googleError(409, 'The requested identifier already exists.')
          events.set(body.id, { status: 'confirmed', ...plain(body) })
          calls.push(['insert', body.id])
          return plain(body)
        },
        update: (body, id, eventId) => {
          check(eventId)
          eventsOf(id).set(eventId, { status: 'confirmed', ...plain(body), id: eventId })
          calls.push(['update', eventId])
          return plain(body)
        },
        remove: (id, eventId) => {
          check(eventId)
          eventsOf(id).get(eventId).status = 'cancelled'
          calls.push(['remove', eventId])
        },
      },
    },
  }
  vm.createContext(context)
  vm.runInContext(CODE, context)
  return {
    context, props, calendars, logs, calls,
    fail: (error) => { failWith = error },
    failOn: (eventId, error) => (error ? failOn.set(eventId, error) : failOn.delete(eventId)),
    stored: (eventId) => calendars.get(props.get('CALENDAR_ID')).events.get(eventId),
    live: () => [...calendars.get(props.get('CALENDAR_ID')).events.values()].filter((e) => e.status !== 'cancelled'),
    secret() {
      logs.length = 0
      context.newSecret()
      return logs.join('\n').match(/[0-9a-f]{64}/)[0]
    },
    post: (body) => JSON.parse(context.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text),
  }
}

const id = (n) => `arca${String(n).padStart(32, '0')}`
const event = (n, over = {}) => ({ id: id(n), day: '2027-01-05', title: `Renew paper ${n}`, details: 'For Ravi', ...over })

function ready() {
  const g = google()
  g.context.setUp()
  const secret = g.secret()
  g.calls.length = 0
  return { ...g, secret, send: (events) => g.post({ v: 1, secret, events }) }
}

test('the manifest asks for one permission: calendars this script made', () => {
  assert.deepEqual(MANIFEST.oauthScopes, ['https://www.googleapis.com/auth/calendar.app.created'])
  assert.deepEqual(MANIFEST.webapp, { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' })
  assert.equal(MANIFEST.timeZone, 'Asia/Kolkata')
})

test('setUp makes one calendar and a test reminder that alerts at its own time, ten minutes ahead', () => {
  const g = google()
  g.context.setUp()
  assert.equal(g.calendars.size, 1)
  assert.equal([...g.calendars.values()][0].summary, 'Arca')
  const [made] = g.live()
  assert.equal(made.start.dateTime, '2026-12-22T10:10:00.000Z')
  assert.deepEqual(made.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] })
  assert.match(g.logs.join('\n'), /15:40/)
})

test('setUp twice keeps one calendar; it makes a new one when the person deleted the first', () => {
  const g = google()
  g.context.setUp()
  g.context.setUp()
  assert.equal(g.calendars.size, 1)
  g.calendars.clear()
  g.context.setUp()
  assert.equal(g.calendars.size, 1)
})

test('setUp says so and makes no second calendar when Google fails for another reason', () => {
  const g = google()
  g.context.setUp()
  g.fail(googleError(500, 'Backend Error'))
  assert.throws(() => g.context.setUp())
  assert.equal(g.calendars.size, 1)
})

test('an event is 09:00 to 09:15 in India with one popup at its own time, and blocks no time', () => {
  const g = ready()
  assert.deepEqual(g.send([event(1)]), { ok: true, added: 1, changed: 0, removed: 1, kept: 0 })
  const [made] = g.live()
  assert.deepEqual(made.start, { dateTime: '2027-01-05T09:00:00+05:30', timeZone: 'Asia/Kolkata' })
  assert.deepEqual(made.end, { dateTime: '2027-01-05T09:15:00+05:30', timeZone: 'Asia/Kolkata' })
  assert.deepEqual(made.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] })
  assert.equal(made.transparency, 'transparent')
  assert.equal(made.summary, 'Renew paper 1')
  assert.equal(made.description, 'For Ravi')
})

test('the calendar becomes the list: add, change, keep and remove', () => {
  const g = ready()
  g.send([event(1), event(2), event(3)])
  g.calls.length = 0
  const answer = g.send([event(1), event(2, { title: 'Changed' }), event(4)])
  assert.deepEqual(answer, { ok: true, added: 1, changed: 1, removed: 1, kept: 1 })
  assert.deepEqual(g.calls.sort(), [['insert', id(4)], ['remove', id(3)], ['update', id(2)]])
  assert.deepEqual(g.live().map((e) => e.summary).sort(), ['Changed', 'Renew paper 1', 'Renew paper 4'])
})

test('a reminder that comes back after it was removed is restored, though Google kept its id', () => {
  const g = ready()
  g.send([event(1)])
  g.send([])
  assert.equal(g.live().length, 0)
  assert.equal(g.send([event(1)]).ok, true)
  assert.deepEqual(g.live().map((e) => e.summary), ['Renew paper 1'])
})

test('a reminder changed on the phone is put back', () => {
  const g = ready()
  g.send([event(1), event(2)])
  const edits = [
    (e) => { e.start = { dateTime: '2027-01-09T09:00:00+05:30' }; e.end = { dateTime: '2027-01-09T09:15:00+05:30' } },
    (e) => { e.start = { date: '2027-01-05' }; e.end = { date: '2027-01-06' } },
    (e) => { e.reminders = { useDefault: false } },
    (e) => { e.reminders = { useDefault: true } },
    (e) => { e.reminders.overrides[0].minutes = 30 },
    (e) => { e.summary = 'Something else' },
    (e) => { delete e.description },
  ]
  for (const edit of edits) {
    edit(g.stored(id(1)))
    assert.deepEqual(g.send([event(1), event(2)]), { ok: true, added: 0, changed: 1, removed: 0, kept: 1 }, String(edit))
    const back = g.stored(id(1))
    assert.equal(back.start.dateTime, '2027-01-05T09:00:00+05:30')
    assert.deepEqual(back.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] })
    assert.equal(back.summary, 'Renew paper 1')
    assert.equal(back.description, 'For Ravi')
  }
  assert.equal(g.send([event(1), event(2)]).kept, 2)
})

test('one event Google refuses does not hold up the others', () => {
  const g = ready()
  g.send([event(1), event(2), event(3)])
  g.failOn(id(2), googleError(404, 'Not Found'))
  const next = [event(2, { title: 'Changed' }), event(3, { title: 'Changed too' }), event(4)]
  assert.deepEqual(g.send(next), { ok: false, error: 'google error' }, 'not "calendar missing": the calendar is there')
  assert.deepEqual(g.live().map((e) => e.summary).sort(), ['Changed too', 'Renew paper 2', 'Renew paper 4'])
  g.failOn(id(2), null)
  assert.deepEqual(g.send(next), { ok: true, added: 0, changed: 1, removed: 0, kept: 2 })
})

test('an event that is already gone counts as removed', () => {
  const g = ready()
  g.send([event(1), event(2)])
  g.failOn(id(1), googleError(410, 'Resource has been deleted'))
  g.failOn(id(2), googleError(404, 'Not Found'))
  assert.deepEqual(g.send([]), { ok: true, added: 0, changed: 0, removed: 2, kept: 0 })
})

test('when Google refuses everything, it stops asking after a few', () => {
  const g = ready()
  const many = Array.from({ length: 50 }, (_, n) => event(n + 1))
  let asked = 0
  g.context.Calendar.Events.insert = () => {
    asked += 1
    throw googleError(403, 'Rate Limit Exceeded')
  }
  assert.deepEqual(g.send(many), { ok: false, error: 'google error' })
  assert.equal(asked, 5)
})

test('an event the person added to the calendar is left alone', () => {
  const g = ready()
  const events = g.calendars.get(g.props.get('CALENDAR_ID')).events
  events.set('mine', { id: 'mine', summary: 'My own', status: 'confirmed' })
  g.send([])
  assert.deepEqual(g.live().map((e) => e.summary), ['My own'])
})

test('more events than one page of Google\'s list are all compared', () => {
  const g = ready()
  const many = Array.from({ length: 250 }, (_, n) => event(n + 1))
  assert.equal(g.send(many).added, 250)
  assert.deepEqual(g.send(many), { ok: true, added: 0, changed: 0, removed: 0, kept: 250 })
})

test('a wrong or missing secret changes nothing, and a new secret ends the old one', () => {
  const g = ready()
  for (const secret of ['0'.repeat(64), '', null, 7, undefined]) {
    assert.deepEqual(g.post({ v: 1, secret, events: [event(1)] }), { ok: false, error: 'wrong secret' })
  }
  assert.equal(g.calls.length, 0)
  g.context.newSecret()
  assert.deepEqual(g.send([event(1)]), { ok: false, error: 'wrong secret' })
})

test('the script keeps only a hash of the secret', () => {
  const g = ready()
  assert.ok(![...g.props.values()].some((v) => v.includes(g.secret)))
})

test('before the set-up every request is refused', () => {
  const g = google()
  assert.deepEqual(g.post({ v: 1, secret: 'x', events: [] }), { ok: false, error: 'not set up' })
})

test('one bad event refuses the whole list', () => {
  const g = ready()
  const bad = [
    event(1, { id: 'other' }), event(1, { id: `${id(1)}0` }), event(1, { day: '2027-02-30' }),
    event(1, { day: '5 Jan' }), event(1, { title: '' }), event(1, { title: 'x'.repeat(101) }),
    event(1, { details: 'x'.repeat(1501) }), event(1, { details: 5 }), null,
  ]
  for (const one of bad) assert.deepEqual(g.send([event(2), one]), { ok: false, error: 'bad request' })
  assert.deepEqual(g.send([event(1), event(1)]), { ok: false, error: 'bad request' })
  assert.deepEqual(g.send(Array.from({ length: 501 }, (_, n) => event(n))), { ok: false, error: 'bad request' })
  assert.deepEqual(g.send('all'), { ok: false, error: 'bad request' })
  assert.deepEqual(g.post('not json'), { ok: false, error: 'bad request' })
  assert.equal(g.calls.length, 0)
})

test('a deleted calendar, a busy script and a Google fault each get their own plain answer', () => {
  const g = ready()
  g.context.locked = true
  assert.deepEqual(g.send([event(1)]), { ok: false, error: 'busy' })
  g.context.locked = false
  g.fail(googleError(403, 'Rate Limit Exceeded for Renew paper 1'))
  assert.deepEqual(g.send([event(1)]), { ok: false, error: 'google error' })
  g.fail(null)
  g.calendars.clear()
  assert.deepEqual(g.send([event(1)]), { ok: false, error: 'calendar missing' })
})

test('nothing sent from the Mac is written to the log', () => {
  const g = ready()
  g.logs.length = 0
  g.send([event(1)])
  g.fail(googleError(500, 'Renew paper 1'))
  g.send([event(1), event(2)])
  assert.ok(!g.logs.join('\n').includes('Renew paper'))
  assert.ok(!g.logs.join('\n').includes(g.secret))
})

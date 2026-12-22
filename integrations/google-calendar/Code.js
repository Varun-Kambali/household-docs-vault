// Keeps a calendar called "Arca" in this Google account equal to the reminders the app sends from
// the Mac, so a phone's own calendar can notify with the Mac off. Set-up steps: README.md.
//
// The script's only permission covers calendars it made itself, so it can neither read nor change
// anything else in the account. Its address accepts requests with no Google sign-in, so every
// request has to carry the secret from `newSecret`, and only a hash of that secret is kept here.
'use strict'

const CALENDAR_NAME = 'Arca'
const TIME_ZONE = 'Asia/Kolkata'
const TEST_AFTER_MINUTES = 10
const MAX_EVENTS = 500
const MAX_TITLE = 100
const MAX_DETAILS = 1500
// After this many refusals in one run Google is refusing everything, so the rest is not tried.
const MAX_REFUSED = 5
// Part of every event's fingerprint: raise it when `eventBody` changes, so old events are rewritten.
const FORMAT = 1

// Run once from the editor. Makes the calendar and one test reminder ten minutes from now.
// Safe to run again: it keeps the calendar that is there.
function setUp() {
  const props = PropertiesService.getScriptProperties()
  let id = props.getProperty('CALENDAR_ID')
  if (id && !calendarExists(id)) id = null
  if (!id) {
    id = Calendar.Calendars.insert({ summary: CALENDAR_NAME, timeZone: TIME_ZONE }).id
    props.setProperty('CALENDAR_ID', id)
  }
  addTestReminder(id)
}

// Run from the editor to connect the Mac. Shows a new secret once; the one before it stops working.
function newSecret() {
  const secret = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '')
  PropertiesService.getScriptProperties().setProperty('SECRET_HASH', sha256(secret))
  console.log('Copy this secret into the Mac, then clear it from your clipboard: ' + secret)
}

function doPost(e) {
  return ContentService.createTextOutput(JSON.stringify(answer(e))).setMimeType(
    ContentService.MimeType.JSON,
  )
}

function answer(e) {
  const props = PropertiesService.getScriptProperties()
  const calendarId = props.getProperty('CALENDAR_ID')
  const secretHash = props.getProperty('SECRET_HASH')
  if (!calendarId || !secretHash) return refuse('not set up')
  let body
  try {
    body = JSON.parse(e.postData.contents)
  } catch (_error) {
    return refuse('bad request')
  }
  if (!body || typeof body.secret !== 'string' || sha256(body.secret) !== secretHash) {
    return refuse('wrong secret')
  }
  if (body.v !== 1 || !validList(body.events)) return refuse('bad request')

  const lock = LockService.getScriptLock()
  if (!lock.tryLock(20000)) return refuse('busy')
  try {
    return makeEqual(calendarId, body.events)
  } catch (error) {
    // The message can quote an event, so only the kind of failure leaves the script.
    return refuse(codeOf(error) === 404 ? 'calendar missing' : 'google error')
  } finally {
    lock.releaseLock()
  }
}

function refuse(error) {
  return { ok: false, error: error }
}

// Removes first, so a reminder marked done stops ringing whatever happens to the rest. One event
// Google refuses is passed over and the answer is a failure, so the Mac sends the list again.
function makeEqual(calendarId, events) {
  const there = ownEvents(calendarId)
  const wanted = new Set(events.map((event) => event.id))
  const count = { ok: true, added: 0, changed: 0, removed: 0, kept: 0 }
  let refused = 0
  const attempt = (kind, write) => {
    if (refused >= MAX_REFUSED) return
    try {
      write()
      count[kind] += 1
    } catch (_error) {
      refused += 1
    }
  }
  there.forEach((_item, id) => {
    if (!wanted.has(id)) attempt('removed', () => removeEvent(calendarId, id))
  })
  events.forEach((event) => {
    const body = eventBody(event)
    const old = there.get(event.id)
    if (old === undefined) attempt('added', () => insertOrRestore(calendarId, body))
    else if (isAsSent(old, body)) count.kept += 1
    else attempt('changed', () => Calendar.Events.update(body, calendarId, body.id))
  })
  return refused === 0 ? count : refuse('google error')
}

// The events this script made, by id. One the person added by hand is not among them.
function ownEvents(calendarId) {
  const found = new Map()
  let pageToken
  do {
    const page = Calendar.Events.list(calendarId, {
      privateExtendedProperty: 'arca=1',
      maxResults: 2500,
      pageToken: pageToken,
    })
    ;(page.items || []).forEach((item) => found.set(item.id, item))
    pageToken = page.nextPageToken
  } while (pageToken)
  return found
}

// The fingerprint says what was sent last; the rest says whether a phone has changed it since.
function isAsSent(item, body) {
  const alerts = (item.reminders && item.reminders.overrides) || []
  return (
    item.extendedProperties.private.h === body.extendedProperties.private.h &&
    item.summary === body.summary &&
    (item.description || '') === body.description &&
    sameTime(item.start, body.start) &&
    sameTime(item.end, body.end) &&
    !!item.reminders &&
    !item.reminders.useDefault &&
    alerts.length === 1 &&
    alerts[0].method === 'popup' &&
    !alerts[0].minutes
  )
}

function sameTime(one, other) {
  return Date.parse(one && one.dateTime) === Date.parse(other.dateTime)
}

function removeEvent(calendarId, id) {
  try {
    Calendar.Events.remove(calendarId, id)
  } catch (error) {
    if (codeOf(error) !== 404 && codeOf(error) !== 410) throw error // else it is gone already
  }
}

// Google keeps the id of a deleted event, so a reminder that comes back is an update, not an insert.
function insertOrRestore(calendarId, body) {
  try {
    Calendar.Events.insert(body, calendarId)
  } catch (error) {
    if (codeOf(error) !== 409) throw error
    Calendar.Events.update(body, calendarId, body.id)
  }
}

function eventBody(event) {
  return {
    id: event.id,
    status: 'confirmed',
    summary: event.title,
    description: event.details,
    start: { dateTime: event.day + 'T09:00:00+05:30', timeZone: TIME_ZONE },
    end: { dateTime: event.day + 'T09:15:00+05:30', timeZone: TIME_ZONE },
    transparency: 'transparent',
    reminders: popupAtStart(),
    extendedProperties: {
      private: {
        arca: '1',
        h: sha256(JSON.stringify([FORMAT, event.day, event.title, event.details])),
      },
    },
  }
}

function popupAtStart() {
  return { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] }
}

function addTestReminder(calendarId) {
  const start = new Date(Date.now() + TEST_AFTER_MINUTES * 60000)
  start.setSeconds(0, 0)
  const end = new Date(start.getTime() + 15 * 60000)
  Calendar.Events.insert(
    {
      id: 'arcatest' + Utilities.getUuid().replace(/-/g, ''),
      summary: 'Arca test reminder',
      description: 'If your phone alerts at the time of this event, reminders will reach it.',
      start: { dateTime: start.toISOString() },
      end: { dateTime: end.toISOString() },
      transparency: 'transparent',
      reminders: popupAtStart(),
      extendedProperties: { private: { arca: '1', h: 'test' } },
    },
    calendarId,
  )
  console.log(
    'The Arca calendar is ready. Your phone should alert at ' +
      Utilities.formatDate(start, TIME_ZONE, 'HH:mm') +
      '.',
  )
}

function calendarExists(id) {
  try {
    Calendar.Events.list(id, { maxResults: 1 })
    return true
  } catch (error) {
    if (codeOf(error) === 404) return false
    throw error
  }
}

function validList(events) {
  if (!Array.isArray(events) || events.length > MAX_EVENTS || !events.every(validEvent)) return false
  return new Set(events.map((event) => event.id)).size === events.length
}

function validEvent(event) {
  return (
    event !== null &&
    typeof event === 'object' &&
    typeof event.id === 'string' &&
    /^arca[0-9a-f]{32}$/.test(event.id) &&
    validDay(event.day) &&
    typeof event.title === 'string' &&
    event.title.length > 0 &&
    event.title.length <= MAX_TITLE &&
    typeof event.details === 'string' &&
    event.details.length <= MAX_DETAILS
  )
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const parsed = new Date(day + 'T00:00:00Z')
  return !isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day
}

function codeOf(error) {
  return error && error.details ? error.details.code : undefined
}

function sha256(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map((byte) => ((byte + 256) % 256).toString(16).padStart(2, '0'))
    .join('')
}

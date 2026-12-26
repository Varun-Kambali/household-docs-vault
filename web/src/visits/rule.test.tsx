// One rule for the check screen, walked at random. Whatever a person sent or typed is at every
// moment (a) in the visit as the Mac has it, (b) in sight on the page as not in the note yet, or
// (c) dropped by their own tap on something that says so. While anything is in (b), "Save the
// note" saves nothing. The test keeps its own record of what was sent and typed.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import served from '../../fixtures/visits.json'
import type { VisitLineOut, VisitOut } from '../api/types.ts'
import { stubApi, type Call, type Reply } from '../test/api.ts'
import { clearHeld } from './held.ts'
import { VisitPage } from './VisitPage.tsx'

const WALKS = Number(import.meta.env.VITE_RULE_WALKS ?? 30)
const FIRST = Number(import.meta.env.VITE_RULE_FIRST ?? 1)
const STEPS = 45
const SERVED = served as unknown as Record<string, VisitOut>
const VISITS = ['doc-visit', 'doc-visit-failed', 'doc-visit-kept', 'doc-visit-twice']
const NAMES = ['Telma', 'Clopidogrel', 'Ecosprin', '']
const DOSES = ['', '20']

beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(
    (() => {
      let at = 0
      return () => (at += 1000)
    })(),
  )
  Element.prototype.scrollIntoView = vi.fn<() => void>()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  URL.createObjectURL = vi.fn<() => string>(() => 'blob:page')
  URL.revokeObjectURL = vi.fn<() => void>()
})
afterEach(() => clearHeld())

function random(seed: number) {
  let at = seed * 2654435761
  const next = (): number => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const below = (n: number): number => Math.floor(next() * n)
  return { next, below, of: <T,>(list: readonly T[]): T => list[below(list.length)]! }
}
type Random = ReturnType<typeof random>

type Body = { choice: string | null; text?: string; dose?: string }
type Sent = {
  key: string
  label: string
  body: Body
  before: string[] // the added lines there were
  was: string // the line's answer when it was sent
  typedThen: Typed[] // what had been typed there by then
}
type Typed = {
  key: string
  label: string
  form: string
  name: string
  dose: string
  filled: string
}

const labelOf = (l: VisitLineOut): string =>
  l.about ?? (l.part === 'added' ? l.answer?.text : null) ?? l.paper?.name ?? l.heard?.name ?? ''
// A line that may name two medicines: an answer about one of them says nothing about the other.
const loose = (l: VisitLineOut): boolean => l.part === 'unplaced' || l.part === 'doubted'

/** The Mac, keeping one visit in memory, and the person's own record beside it. */
function world(base: VisitOut, rng: Random, log: string[], found: Set<string>) {
  let now: VisitOut = { ...structuredClone(base), id: 'doc-visit', others: [] }
  let made = 0
  let signedOut = false
  const sent = new Map<string, Sent>()
  const typed = new Map<string, Typed>()
  const fail = (what: string): void => {
    found.add(what)
    log.push(`BROKEN ${what}`)
  }
  const count = (): void => {
    made += 1
    now = {
      ...now,
      seen: `seen-${made}`,
      left: now.lines.filter((l) => l.needs && l.answer === null).length,
    }
  }
  const lineAt = (key: string) => now.lines.find((l) => l.key === key)

  const inNote = (record: Sent): boolean => {
    const { body, key } = record
    if (key === 'add' || key.startsWith('add '))
      return now.lines.some(
        (l) =>
          l.part === 'added' &&
          !record.before.includes(l.key) &&
          l.answer?.text === body.text &&
          l.answer?.choice === body.choice &&
          (body.dose === undefined && body.choice === 'stopped'
            ? true
            : (l.answer?.dose ?? '') === (body.dose ?? '')),
      )
    const line = lineAt(key)
    // Taken back: what was taken back is not there any more.
    if (body.choice === null)
      return line?.answer == null || JSON.stringify(line.answer) !== record.was
    const answer = line?.answer
    return (
      answer != null &&
      answer.choice === body.choice &&
      (body.text === undefined || answer.text === body.text) &&
      // A stop sent without a strength can come back with the row's own.
      (body.dose === undefined
        ? body.text === undefined || body.choice === 'stopped' || answer.dose === null
        : answer.dose === body.dose)
    )
  }

  // What the person's own answer, once the Mac has it, leaves nothing to say about.
  const arrived = (key: string, body: Body, form: string | null): void => {
    sent.delete(key)
    if (body.choice === null) return
    const line = lineAt(key)
    for (const [tag, t] of typed) {
      if (t.key !== key) continue
      const own =
        t.form === form && t.name.trim() === body.text && (t.dose.trim() || undefined) === body.dose
      if (own || (line !== undefined && !loose(line))) typed.delete(tag)
    }
  }

  // As the Mac does: a stop about the row's own medicine has the row's strength.
  const ownStrength = (l: VisitLineOut, body: Body): string | null => {
    const own = [undefined, l.paper?.name, l.heard?.name].includes(body.text)
    return body.choice === 'stopped' && own ? (l.paper?.dose ?? null) : null
  }

  const apply = (key: string | null, body: Body): void => {
    if (key === null) {
      made += 1
      const added: VisitLineOut = {
        ...structuredClone(SERVED['doc-visit']!.lines[0]!),
        key: `added${made}`,
        part: 'added',
        state: null,
        why: [],
        heard: null,
        paper: null,
        clips: [],
        needs: false,
        about: null,
        answer: { choice: body.choice as 'typed', text: body.text!, dose: body.dose ?? null },
        choices: [
          { choice: 'typed', name: null, dose: null },
          { choice: 'stopped', name: null, dose: null },
        ],
      }
      const at = now.lines.filter((l) => l.part === 'medicine' || l.part === 'added').length
      now = { ...now, lines: now.lines.toSpliced(at, 0, added) }
    } else {
      const gone = body.choice === null && lineAt(key)?.part === 'added'
      now = {
        ...now,
        lines: now.lines.flatMap((l) => {
          if (l.key !== key) return [l]
          if (gone) return []
          if (body.choice === null) return [{ ...l, answer: null }]
          const offered = l.choices.find(
            (c) => c.choice === body.choice && (body.dose === undefined || c.dose === body.dose),
          )
          return [
            {
              ...l,
              answer: {
                choice: body.choice as 'typed',
                text: body.text ?? offered?.name ?? null,
                dose: body.dose ?? offered?.dose ?? ownStrength(l, body),
              },
            },
          ]
        }),
      }
    }
    count()
  }

  // Which form the person was in when they sent, told by the test as it taps.
  let fromForm: string | null = null

  const handle = (call: Call): Reply | undefined => {
    if (call.path === '/v1/visits/doc-visit') return { body: now }
    const path = /^\/v1\/visits\/doc-visit\/(lines|confirm)(?:\/(.+))?$/.exec(call.path)
    if (path === null) return undefined
    if (path[1] === 'confirm') {
      const waiting = [...sent.values()].map((s) => `${s.key} ${JSON.stringify(s.body)}`)
      const held = [...typed.values()].map((t) => `${t.key} ${t.form} "${t.name}" "${t.dose}"`)
      if (waiting.length + held.length > 0) {
        log.push(`saved with ${[...waiting, ...held].join('; ')}`)
        fail('saved over something not in the note')
      }
      now = { ...now, state: 'confirmed', lines: [], left: 0, confirmed_at: null }
      return { body: now }
    }
    const key = path[2] === undefined ? null : decodeURIComponent(path[2])
    const body = call.body as Body
    const outcome = rng.of(['ok', 'ok', 'refused', 'refused', 'lost', 'signed out'] as const)
    log.push(`send ${key ?? 'new'} ${JSON.stringify(body)} from ${fromForm}: ${outcome}`)
    const fromRow = key === null && fromForm?.startsWith('line:') === true
    const tag = key ?? (fromRow ? `add ${fromForm} ${body.text}` : 'add')
    const line = key === null ? undefined : lineAt(key)
    const record: Sent = {
      key: tag,
      label: key === null ? body.text! : line === undefined ? '' : labelOf(line),
      body,
      before: now.lines.filter((l) => l.part === 'added').map((l) => l.key),
      was: JSON.stringify(line?.answer ?? null),
      typedThen: [...typed.values()].filter((t) => t.key === key),
    }
    sent.set(tag, record)
    if (outcome === 'ok' || outcome === 'lost') {
      apply(key, body)
      arrived(tag, body, fromForm)
      if (key === null && !fromRow) typed.delete('add|typed')
      if (fromRow)
        for (const [held, t] of typed)
          if (t.key === fromForm!.slice(5) && t.name.trim() === body.text) typed.delete(held)
    }
    if (outcome === 'ok') return { body: now }
    if (outcome === 'refused') return { status: 422, body: { detail: 'The Mac said no.' } }
    if (outcome === 'signed out') {
      signedOut = true
      return { status: 401, body: { detail: 'Sign in to use Arca.' } }
    }
    const gone = Promise.reject<Reply>(new TypeError('Failed to fetch'))
    gone.catch(() => undefined)
    return gone
  }

  return {
    handle,
    sent,
    typed,
    fail,
    lineAt,
    inNote,
    lines: () => now.lines,
    change: (lines: VisitLineOut[]) => {
      now = { ...now, lines }
      count()
    },
    from: (form: string | null) => {
      fromForm = form
    },
    tookSignOut: () => {
      const was = signedOut
      signedOut = false
      return was
    },
    confirmed: () => now.state === 'confirmed',
  }
}
type World = ReturnType<typeof world>

const all = <T extends Element>(selector: string, root: ParentNode = document) => [
  ...root.querySelectorAll<T>(selector),
]
const words = (el: Element): string => el.textContent?.trim() ?? ''
const byWords = (text: string, root: ParentNode = document) =>
  all<HTMLButtonElement>('button', root).find((b) => words(b) === text)
const rowEl = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`)
const addRow = () => document.querySelector<HTMLElement>('.visit-add')
const openRow = () => document.querySelector<HTMLDetailsElement>('.visit-row details[open]')
const lost = () => all<HTMLElement>('.visit-lost')

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i += 1) await act(() => new Promise<void>((done) => setTimeout(done, 0)))
}
async function tap(el: HTMLElement): Promise<void> {
  fireEvent.click(el)
  await settle()
}

/** The fields of the form that is in this part of the page, and which of the row's forms it is. */
function formIn(mac: World, row: HTMLElement) {
  const form = row.querySelector<HTMLFormElement>('.visit-form')
  if (form === null) return null
  const [name, dose] = all<HTMLInputElement>('input', form)
  const key = row.classList.contains('visit-add') ? 'add' : row.getAttribute('data-key')!
  const line = mac.lineAt(key)
  const kind =
    key === 'add'
      ? 'typed'
      : form.closest('.visit-which') !== null
        ? 'wrong'
        : name!.type === 'date'
          ? 'day'
          : dose !== undefined || line?.part === 'test'
            ? 'typed'
            : 'stopped'
  return { form, key, kind, name: name!, dose }
}

async function type(mac: World, rng: Random, log: string[], row: HTMLElement): Promise<void> {
  const form = formIn(mac, row)
  if (form === null || form.name.readOnly) return
  const { key, kind } = form
  const tag = `${key}|${kind}`
  const field = form.dose !== undefined && rng.next() < 0.4 ? form.dose : form.name
  const before = `${form.name.value}|${form.dose?.value ?? ''}`
  const value =
    field.type === 'date'
      ? rng.of(['2027-01-05', '2027-01-09', ''])
      : rng.of(field === form.name ? NAMES : DOSES)
  if (value === field.value) return
  fireEvent.change(field, { target: { value } })
  await settle()
  const line = mac.lineAt(key)
  const t: Typed = {
    key,
    label: key === 'add' ? form.name.value.trim() : line === undefined ? '' : labelOf(line),
    form: kind,
    name: form.name.value,
    dose: form.dose?.value ?? '',
    filled: mac.typed.get(tag)?.filled ?? (key === 'add' ? '|' : before),
  }
  log.push(`type ${tag} "${t.name}" "${t.dose}"`)
  if (`${t.name}|${t.dose}` === t.filled) mac.typed.delete(tag)
  else mac.typed.set(tag, t)
  // An answer for a new medicine that did not get through is what the form says now.
  if (key === 'add') mac.sent.delete('add')
}

const shows = (mac: World, row: HTMLElement, t: Typed): boolean => {
  const form = formIn(mac, row)
  const inForm =
    form !== null &&
    form.kind === t.form &&
    form.name.value === t.name &&
    (form.dose?.value ?? '') === t.dose
  return inForm || (t.name.trim() !== '' && words(row).includes(`You also typed ${t.name.trim()}`))
}

/** (b) for typed text: it can still be come to, where it was typed or in words about it. */
async function findTyped(mac: World, t: Typed): Promise<boolean> {
  const typedWords = [t.name, t.dose].join(' ').trim()
  const emptied = `You changed ${t.label} but did not use it.`
  const told = lost().some((m) => words(m).includes(typedWords || emptied))
  if (t.key === 'add') {
    const add = addRow()
    if (add === null) return told
    if (add.querySelector('.visit-form') === null) await tap(add.querySelector('button')!)
    return shows(mac, add, t) || told
  }
  const row = rowEl(t.key)
  if (row === null) return told
  const details = row.querySelector('details')
  if (details !== null && !details.open) await tap(row.querySelector('summary')!)
  const there = () => rowEl(t.key)!
  if (shows(mac, there(), t)) return true
  for (let round = 0; round < 2; round += 1) {
    const openers = all<HTMLButtonElement>('button[aria-expanded]', there()).map(words)
    const another = byWords('Another name', there())
    if (another !== undefined) openers.push('Another name')
    for (const opener of openers) {
      const button = byWords(opener, there())
      if (button === undefined) continue
      await tap(button)
      if (shows(mac, there(), t)) return true
    }
  }
  return told
}

async function check(mac: World, log: string[]): Promise<void> {
  // Sent: in the note as it was sent, or said on the page not to be.
  for (const [tag, record] of mac.sent) {
    if (!mac.inNote(record)) continue
    mac.sent.delete(tag)
    const line = mac.lineAt(tag)
    if (
      line !== undefined &&
      !loose(line) &&
      record.body.choice !== null &&
      record.was !== JSON.stringify(line.answer)
    )
      for (const [held, t] of mac.typed) if (record.typedThen.includes(t)) mac.typed.delete(held)
    // A medicine that is in the visit is in the note, whichever tap put it there.
    if (tag !== 'add' && !tag.startsWith('add ')) continue
    const from = tag === 'add' ? 'add' : tag.split(' ')[1]!.slice(5)
    for (const [held, t] of mac.typed)
      if (t.key === from && t.name.trim() === record.body.text) mac.typed.delete(held)
  }
  for (const [tag, record] of mac.sent) {
    const about = [...mac.sent.values()].filter((s) => s.label === record.label)
    const said = lost().filter((m) => words(m).includes(`for ${record.label}`))
    const add = addRow()
    const held =
      tag === 'add' &&
      add !== null &&
      add.querySelector<HTMLInputElement>('input')?.value.trim() === record.body.text
    if (said.length >= about.length || held) continue
    log.push(`sent, not in the note and not said: ${tag} ${JSON.stringify(record.body)}`)
    const line = mac.lineAt(tag)
    const again = log.findLast((l) => l.startsWith('tap '))?.startsWith('tap "Look again"')
    mac.fail(
      again
        ? 'Look again'
        : tag === 'add'
          ? 'a new medicine is out of sight'
          : line === undefined
            ? 'a sent answer on a row that is gone'
            : 'a sent answer is out of sight',
    )
    mac.sent.delete(tag)
  }
  // Typed: a key at a time, since one message stands for all the forms of a row that is gone.
  const gone = new Set<string>()
  for (const [tag, t] of mac.typed) {
    const answer = mac.lineAt(t.key)?.answer
    if (answer?.text === t.name.trim() && (answer.dose ?? '') === t.dose.trim()) {
      mac.typed.delete(tag)
      continue
    }
    const vanished = t.key !== 'add' && mac.lineAt(t.key) === undefined
    if (vanished && gone.has(t.key)) continue
    if (await findTyped(mac, t)) {
      if (vanished) gone.add(t.key)
      continue
    }
    if (vanished) {
      const others = [...mac.typed.values()].filter((o) => o.key === t.key)
      let any = false
      for (const other of others) any ||= await findTyped(mac, other)
      if (any) continue
    }
    log.push(`typed and gone: ${tag} "${t.name}" "${t.dose}"`)
    const [name, dose] = t.filled.split('|')
    mac.fail(
      (name !== '' && t.name === '') || (dose !== '' && t.dose === '')
        ? 'an emptied field is out of sight'
        : 'typed words are out of sight',
    )
    mac.typed.delete(tag)
  }
}

/** A tap, and what the person has dropped by it: only what the button says. */
async function press(mac: World, log: string[], button: HTMLElement): Promise<void> {
  const what = words(button)
  const of = button.closest<HTMLElement>('.visit-lost')?.dataset['of']
  const here = button.closest('[data-key]')?.getAttribute('data-key') ?? undefined
  const also = button.closest('.visit-also')
  const message = words(button.closest('.visit-lost, .visit-also') ?? button)
  log.push(`tap ${of ?? here ?? ''} "${what}"`)
  mac.from(
    also !== null ? `line:${here}` : button.closest('.visit-which') !== null ? 'which' : null,
  )
  const forget = (key: string, named?: string): void => {
    for (const [tag, t] of mac.typed)
      if (t.key === key && (named === undefined || named.includes(t.name))) mac.typed.delete(tag)
  }
  // An added medicine that was sent from a row has that row in its name.
  const sentOf = (key: string): string[] => {
    const [first, row] = key.split('|')
    return first === 'add' && row !== undefined
      ? [...mac.sent.keys()].filter((tag) => tag.startsWith(`add line:${row} `))
      : [key]
  }
  await tap(button)
  if (what === 'Not stopped' && here !== undefined) {
    mac.typed.delete(`${here}|stopped`)
    mac.typed.delete(`${here}|wrong`)
  }
  if (what === 'Leave it out') {
    if (also !== null) forget(here!, message)
    else if (of !== undefined) {
      for (const tag of sentOf(of)) mac.sent.delete(tag)
      forget(of)
    }
  }
  if (what !== 'Look again' || of === undefined) return
  if (of === 'add') {
    // Its form opens with the words: they are still the person's to send.
    const record = mac.sent.get('add')
    mac.sent.delete('add')
    if (record !== undefined && !mac.typed.has('add|typed')) {
      const name = record.body.text!
      const dose = record.body.dose ?? ''
      mac.typed.set('add|typed', {
        key: 'add',
        label: name,
        form: 'typed',
        name,
        dose,
        filled: '|',
      })
    }
    return
  }
  // A row was shown: that is the person's own dropping of the answer.
  const row = of.startsWith('add|') ? of.split('|')[1]! : of
  const shown = rowEl(row)
  if (openRow() === null && (shown === null || shown.querySelector('details') !== null)) return
  for (const tag of sentOf(of)) mac.sent.delete(tag)
  if (shown === null) forget(of)
}

/** A medicine added from start to end: names come back, taken or stopped. */
async function addOne(mac: World, rng: Random, log: string[]): Promise<void> {
  if (addRow() === null) return
  if (addRow()!.querySelector('form') === null) await tap(addRow()!.querySelector('button')!)
  if (addRow()?.querySelector('form') == null) return
  const form = formIn(mac, addRow()!)!
  if (form.name.readOnly) return
  if (form.name.value === '') await type(mac, rng, log, addRow()!)
  const button = rng.of(all<HTMLButtonElement>('button[type=submit]', addRow()!))
  log.push(`submit add "${words(button)}"`)
  mac.from('typed')
  await tap(button)
}

async function step(mac: World, rng: Random, log: string[]): Promise<void> {
  const open = openRow()?.closest<HTMLElement>('[data-key]') ?? null
  const add = addRow()
  if (rng.next() < 0.07) return addOne(mac, rng, log)
  const roll = rng.next()
  if (roll < 0.15) {
    const rows = all<HTMLElement>('.visit-row summary').filter((s) => s.closest('[data-key]'))
    if (rows.length > 0) await tap(rng.of(rows))
    return
  }
  if (roll < 0.5 && open !== null) {
    // A tap on something in the open row: a form, an answer, a name, a link.
    const buttons = all<HTMLButtonElement>('button', open).filter(
      (b) => !b.matches('.visit-play, [type=submit]'),
    )
    if (buttons.length > 0) await press(mac, log, rng.of(buttons))
    return
  }
  if (roll < 0.66) {
    const rows = [open, add].filter((r): r is HTMLElement => r?.querySelector('form') != null)
    if (rows.length > 0) await type(mac, rng, log, rng.of(rows))
    return
  }
  if (roll < 0.75) {
    const rows = [open, add].filter((r): r is HTMLElement => r?.querySelector('form') != null)
    if (rows.length === 0) return
    const form = formIn(mac, rng.of(rows))!
    const button = rng.of(all<HTMLButtonElement>('button[type=submit]', form.form))
    log.push(`submit ${form.key}|${form.kind} "${words(button)}"`)
    mac.from(form.kind)
    await tap(button)
    return
  }
  if (roll < 0.8) {
    if (add !== null) await tap(add.querySelector('button')!)
    return
  }
  if (roll < 0.85) {
    // The boxes to tick, and whatever is offered about something not in the note.
    const offered = [
      ...all<HTMLElement>('.visit-tick input, .visit-block button'),
      ...all<HTMLElement>('.visit-lost button, .visit-also button, .visit-row button').filter((b) =>
        /^(Look again|Leave it out|Not stopped|Add .+)$/.test(words(b)),
      ),
    ].filter((b) => words(b) !== 'Add a medicine' && !b.matches('.visit-play'))
    if (offered.length > 0) await press(mac, log, rng.of(offered))
    return
  }
  if (roll < 0.89) {
    log.push('read again')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    return
  }
  if (roll < 0.91) {
    const rows = mac.lines().filter((l) => l.choices.length > 0 && l.part !== 'added')
    if (rows.length === 0) return
    const row = rng.of(rows)
    const choice = rng.of(row.choices.filter((c) => !['typed', 'stopped'].includes(c.choice)))
    if (choice === undefined) return
    log.push(`another person answers ${row.key} ${choice.choice}`)
    const answer = { choice: choice.choice, text: choice.name, dose: choice.dose }
    mac.change(mac.lines().map((l) => (l === row ? { ...l, answer } : l)) as VisitLineOut[])
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    return
  }
  if (roll < 0.93) {
    const rows = mac.lines().filter((l) => l.part === 'medicine')
    if (rows.length === 0) return
    const row = rng.of(rows)
    const gone = rng.next() < 0.5
    log.push(`the prescription ${gone ? 'drops' : 'replaces'} ${row.key}`)
    mac.change(
      mac
        .lines()
        .flatMap((l) =>
          l !== row ? [l] : gone ? [] : [{ ...l, key: `${l.key}r`, answer: null, about: null }],
        ),
    )
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    return
  }
  const save = byWords('Save the note')
  if (save !== undefined && !save.disabled) {
    log.push('Save')
    mac.from(null)
    await tap(save)
  }
}

async function walk(seed: number) {
  const rng = random(seed)
  const log: string[] = []
  const found = new Set<string>()
  const name = VISITS[seed % VISITS.length]!
  const base = structuredClone(SERVED[name]!)
  // Every other walk has nothing left to settle, so that Save can be tried from the start.
  if (seed % 2 === 0)
    for (const l of base.lines)
      if (l.answer === null && l.choices.length > 0)
        l.answer = { choice: l.choices.at(-1)!.choice, text: null, dose: null } as never
  base.left = base.lines.filter((l) => l.needs && l.answer === null).length
  const mac = world(base, rng, log, found)
  stubApi(mac.handle)
  render(<VisitPage id="doc-visit" />)
  await settle()
  for (let at = 0; at < STEPS && found.size === 0 && !mac.confirmed(); at += 1) {
    await step(mac, rng, log)
    if (mac.tookSignOut()) {
      log.push('signs in again')
      cleanup()
      render(<VisitPage id="doc-visit" />)
      await settle()
    }
    if (!mac.confirmed()) await check(mac, log)
  }
  cleanup()
  clearHeld()
  vi.clearAllMocks()
  return { found, log, name }
}

test(
  'nothing a person sent or typed goes out of sight, and nothing is saved over it',
  { timeout: 1_800_000 },
  async () => {
    const broken = new Map<string, { seed: number; visit: string; log: string[] }>()
    let count = 0
    for (let seed = FIRST; seed < FIRST + WALKS; seed += 1) {
      const { found, log, name } = await walk(seed)
      if (found.size > 0) count += 1
      for (const what of found) {
        const had = broken.get(what)
        if (had === undefined || had.log.length > log.length)
          broken.set(what, { seed, visit: name, log })
      }
    }
    const report = [...broken]
      .map(([what, b]) => `${what} (seed ${b.seed}, ${b.visit})\n  ${b.log.join('\n  ')}`)
      .join('\n')
    expect(report, `${count} of ${WALKS} walks`).toBe('')
  },
)

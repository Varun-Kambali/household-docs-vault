// Checking a doctor's visit: the note in the order it prints, one row at a time, against what the
// prescription prints and what was said. Nothing is kept on the phone, and no word of the visit
// goes into the address or the title of the tab.
import { type MouseEvent, useCallback, useLayoutEffect, useRef, useState } from 'react'

import type { LineAnswerIn, VisitAddIn, VisitLineOut, VisitOut } from '../api/types.ts'
import { canGoBack, navigate } from '../app/location.ts'
import { hrefFor } from '../app/route.ts'
import { Icon } from '../app/icons.tsx'
import { Region } from '../app/Region.tsx'
import { Locked } from '../common/Locked.tsx'
import { usePageTitle } from '../common/usePageTitle.ts'
import { usePhone } from '../common/usePhone.ts'
import { CheckLine } from './CheckLine.tsx'
import { Checked } from './Checked.tsx'
import { PlayerContext, useClipPlayer } from './player.ts'
import {
  type About,
  addKey,
  addRound,
  alike,
  clearHeld,
  gotThrough,
  hold,
  heldNow,
  isAdd,
  isOwnRow,
  leaveOut,
  loose,
  onceFor,
  onlyName,
  refuse,
  rowKey,
  settleHeld,
  tapped,
  useHeld,
} from './held.ts'
import { DayUnknown, HearAgain, Prescription } from './Head.tsx'
import { AddMedicine, Gaps, Missing, Noise, TickRow } from './Parts.tsx'
import { PagesContext, usePageImages } from './pages.ts'
import { type Act, Told } from './Told.tsx'
import { useVisit } from './useVisit.ts'
import {
  aboutOf,
  carry,
  type Entry,
  goOn,
  hasForm,
  hasIt,
  inOrder,
  place,
  rowOf,
  saidInForm,
  waiting,
  ways,
} from './waiting.ts'
import {
  byPerson,
  checkedBy,
  leftWords,
  longDay,
  SAY,
  troubleWords,
  visitTitle,
  leftToSettle,
  cannotListen,
  saidWords,
  toCheck,
} from './words.ts'

// The row that was open when the person went to look at a prescription, to open again on the way
// back. In memory only; a key holds no word of the visit.
const returnTo = new Map<string, string>()

/** Which rows stand on the page, and what stands at them: when this changes, so does the place of
 * all that is below. */
const rowsOf = ({ state, lines }: VisitOut): string =>
  [
    state,
    ...lines.map((l) => `${l.key} ${l.choices.length > 0} ${loose(l) && l.answer !== null}`),
  ].join('\n')

function scroller(el: HTMLElement): Element {
  for (let at = el.parentElement; at !== null; at = at.parentElement) {
    const flow = getComputedStyle(at).overflowY
    if ((flow === 'auto' || flow === 'scroll') && at.scrollHeight > at.clientHeight) return at
  }
  return document.scrollingElement ?? document.documentElement
}

type Aim = {
  key: string | null
  top: number | null
  focus: boolean
  field?: boolean // the open form's first field, in the middle of the screen
  opened?: boolean // by the person: if the page then moves, only this row is free
  heading?: boolean // the top of the page, and the focus on its heading
}

// What answers, ticks, saves or opens. A tap on one of these is weighed before it is taken;
// playing a line and the way back are not.
const CONTROLS = 'button:not(.visit-play, .visit-back), a, summary, label, input[type=checkbox]'
const HELD_MS = 500
const clock = (): number => performance.now()

const rowAt = (root: HTMLElement | null, key: string) =>
  root?.querySelector<HTMLElement>(key === 'add' ? '.visit-add' : `[data-key="${key}"]`)

/** What of a row has the focus when the row itself does: its line, its box or its button. */
function lineAt(root: HTMLElement | null, key: string): HTMLElement | null | undefined {
  const row = rowAt(root, key)
  return (
    row?.querySelector<HTMLElement>('summary') ??
    row?.querySelector<HTMLElement>('input[type=checkbox]') ??
    row?.querySelector<HTMLElement>('button')
  )
}

/** Brings a row's line to where it is wanted, but never under the top bar, and high enough that
 * the answers of an open row are on the screen with it. */
function bring(root: HTMLElement | null, key: string, top: number | null, focus: boolean): boolean {
  const line = lineAt(root, key)
  if (line == null) return false
  const margin = Number.parseFloat(getComputedStyle(line).scrollMarginTop) || 0
  const { top: now } = line.getBoundingClientRect()
  const page = scroller(line)
  const answers = rowAt(root, key)?.querySelector('.visit-answers')?.getBoundingClientRect()
  const bar = Number.parseFloat(getComputedStyle(page).scrollPaddingBottom) || 0
  const room = window.innerHeight - bar - ((answers?.bottom ?? now) - now)
  const want = Math.max(margin, Math.min(top ?? margin, window.innerHeight / 3, room))
  const by = now - want
  if (by !== 0) page.scrollTop += by
  if (focus) line.focus({ preventScroll: true })
  return by !== 0
}

/** Puts the person at what waits for them, in the middle of the screen. No animation. */
function lead(to: HTMLElement | null | undefined, show = to): void {
  to?.focus({ preventScroll: true })
  show?.scrollIntoView({ block: 'center', behavior: 'instant' })
}

/** The whole page changed: shown from the top. */
function toTop(root: HTMLElement | null): void {
  const heading = root?.querySelector('h1')
  for (let at = heading?.parentElement; at != null; at = at.parentElement) at.scrollTop = 0
  heading?.focus({ preventScroll: true })
}

/** Which answer a row shows, its own or the one from before; null where it shows none, or one that
 * followed by itself. */
const markOf = ({ answer, before }: VisitLineOut): string | null => (before ?? answer)?.mark ?? null

function isUnheard(line: VisitLineOut): boolean {
  return line.part === 'doubted' && !line.needs && line.choices.length === 0
}

function Sheet({
  title,
  count,
  children,
}: {
  title: string
  count?: string
  children: React.ReactNode
}) {
  return (
    <section className="group visit-sheet" aria-label={title}>
      <div className="group-head">
        <h2>{title}</h2>
        {count !== undefined && <span className="visit-count">{count}</span>}
      </div>
      {children}
    </section>
  )
}

/** What the head of a card says: the rows without an answer, or, where something on a settled one
 * holds Save, all that are open. `waits` are the rows of what waits; `more` is a row that is no
 * line. */
function countWords(
  lines: VisitLineOut[],
  of: boolean,
  waits: string[],
  more?: string,
): string | undefined {
  const left = lines.filter((l) => l.needs && l.answer === null).map((l) => l.key)
  const rows = [...lines.map((l) => l.key), ...(more === undefined ? [] : [more])]
  const again = rows.filter((key) => waits.includes(key) && !left.includes(key))
  if (again.length > 0) return toCheck(left.length + again.length)
  if (lines.length === 0) return undefined
  if (left.length === 0) return SAY.settled
  return leftToSettle(left.length, of ? lines.length : null)
}

/** Ticks are no questions: this card only says what holds Save. */
const ticksWait = (lines: VisitLineOut[], waits: string[]): string | undefined =>
  lines.some((l) => waits.includes(l.key)) ? countWords(lines, false, waits) : undefined

export function VisitPage({ id }: { id: string }) {
  const { visit, error, reload, send, busy, problems, clearProblem } = useVisit(id)
  const { audio, events, player, stop, failed } = useClipPlayer()
  const pages = usePageImages()
  const phone = usePhone()
  const [openKey, setOpenKey] = useState<string | null>(() => returnTo.get(id) ?? null)
  // A row to bring to where the eye is, once the page has been drawn again.
  const aim = useRef<Aim | null>(openKey === null ? null : { key: openKey, top: null, focus: true })
  const [, setAimed] = useState(0)
  const holds = useHeld(id)
  // The form for a new medicine that a tap has opened. Once it has added one it is another.
  const [addOpen, setAddOpen] = useState<number | null>(null)
  // The row whose form says what was typed or tapped in it and not sent.
  const [unfinished, setUnfinished] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const save = useRef<HTMLButtonElement>(null)
  const openNow = useRef(openKey)
  const nowHeld = useRef<Entry[]>([])
  // Since the page last moved something by itself; `free` is a row the person opened.
  const fresh = useRef<{ free: string | null; until: number } | null>(null)
  const moved = useCallback((free: string | null = null) => {
    fresh.current = { free, until: clock() + HELD_MS }
  }, [])
  // An answer that was not saved is brought to where the person looks, when it appears.
  const shown = useCallback(
    (message: HTMLElement | null) => {
      if (message === null) return
      moved()
      message.scrollIntoView({ block: 'center', behavior: 'instant' })
    },
    [moved],
  )
  useLayoutEffect(() => {
    openNow.current = openKey
  })

  usePageTitle(SAY.visit)

  // Sound belongs to the row it was started from: a row that changes takes it away.
  const lastOpen = useRef(openKey)
  useLayoutEffect(() => {
    if (lastOpen.current === openKey) return
    lastOpen.current = openKey
    stop()
    for (const sound of root.current?.querySelectorAll('audio') ?? []) sound.pause()
  })

  const ready = visit !== null
  useLayoutEffect(() => {
    const to = aim.current
    if (to === null || !ready) return
    aim.current = null
    returnTo.delete(id)
    if (to.heading) toTop(root.current)
    else if (to.key === null) save.current?.focus()
    else if (to.field) {
      // A question with names to tap has no field.
      const row = rowAt(root.current, to.key)
      const field = row?.querySelector<HTMLElement>('.visit-form input, .visit-which button')
      lead(field ?? lineAt(root.current, to.key))
    } else if (bring(root.current, to.key, to.top, to.focus) && to.opened) moved(to.key)
  })

  const read = useRef<{ visit: VisitOut; busy: string[] } | null>(null)
  useLayoutEffect(() => {
    if (visit === null || (read.current?.visit === visit && read.current.busy === busy)) return
    const before = read.current?.visit ?? null
    const back = before === visit ? read.current?.busy : undefined
    read.current = { visit, busy }
    // The reply was lost and the Mac has it after all: there is nothing left to say about it.
    const over = settleHeld(visit, busy, back)
    for (const key of over) clearProblem(key)
    // Whoever changed it: with other rows, something else is under the finger.
    if (before !== null && (over.length > 0 || rowsOf(before) !== rowsOf(visit))) moved()
  })

  const aimAt = useCallback((to: Aim) => {
    aim.current = to
    setAimed((n) => n + 1)
  }, [])

  const toggle = useCallback(
    (key: string, open: boolean, summary: HTMLElement) => {
      // A form that nothing waits in closes with its row.
      const was = openNow.current
      if (was !== null && !nowHeld.current.some((entry) => rowKey(entry.key) === was))
        hold(id, was, null)
      setOpenKey(open ? key : null)
      if (open) aimAt({ key, top: summary.getBoundingClientRect().top, focus: false, opened: true })
    },
    [aimAt, id],
  )

  /** From a row that is done with to the next one, whose line comes to where the eye is. */
  function goOnTo(next: string | null, from: string): void {
    const top = rowAt(root.current, from)?.getBoundingClientRect().top ?? null
    moved()
    setOpenKey(next)
    aimAt({ key: next, top, focus: true })
  }

  async function answer(line: VisitLineOut, body: LineAnswerIn): Promise<void> {
    // A refused stop is not over by another tap, only by an answer that gets through.
    const open = heldNow(id, line.key)
    if (open?.sent) goOn(visit!, line.key)
    // Other words stand where the refused stop would, or the question of another stop: on a line of
    // two medicines, and where it has no words itself, it waits by itself.
    const rest = heldNow(id, line.key)?.sent
    if (rest?.body.choice === 'stopped' && (rest.body.text == null || loose(line))) {
      const text = rest.body.text ?? onlyName(aboutOf(line))
      const its = { ...rest.body, text }
      const held = { ...aboutOf(line), sent: { ...rest, body: its, words: saidWords(line, its) } }
      if (text !== undefined) hold(id, addKey(line.key, 'stopped', text), held)
    }
    const before = { ...heldNow(id, line.key), form: open?.form }
    const takenBack = line.part === 'added' ? SAY.takeOut : SAY.takeBack
    const words = body.choice === null ? takenBack : saidWords(line, body)
    const sent = { body, words, on: visit!, was: line.answer, had: [], drafts: before.drafts }
    hold(id, line.key, { ...before, ...aboutOf(line), sent })
    setUnfinished(null)
    const found = await send(
      line.key,
      {
        method: 'PUT',
        path: `/lines/${encodeURIComponent(line.key)}`,
        body: {
          ...body,
          shown: markOf(line),
          // The last question is answered for the lines that stood beside it, folded or not.
          ...(line.part === 'last' &&
            body.choice !== null && { at: line.clips.map((c) => c.number) }),
        },
      },
      () => refuse(id, line.key),
    )
    if (found !== null) gotThrough(id, line.key, line)
    // Taking an answer back and ticking leave the page where it is.
    if (found === null || body.choice === null || line.part === 'reason') return
    if (line.part === 'finding') return
    // The person may have opened another row in the meantime: that one stays.
    if (openNow.current !== null && openNow.current !== line.key) return
    const rows = inOrder(found.lines)
    const at = rows.findIndex((l) => l.key === line.key)
    const next = [...rows.slice(at + 1), ...rows.slice(0, Math.max(at, 0))].find(
      (l) => l.needs && l.answer === null,
    )
    goOnTo(next?.key ?? null, line.key)
  }

  /** Sends a new medicine, and keeps it as sent until the visit has it. */
  async function addMedicine(key: string, body: VisitAddIn, about: About): Promise<void> {
    const choice = body.choice === 'stopped' ? SAY.stopped : SAY.takingIt
    const words = [choice, body.dose].filter(Boolean).join(', ')
    const there = visit!.lines.filter((l) => l.part === 'added').map((l) => l.key)
    const { once, had } = onceFor(id, key, there)
    const row = visit!.lines.find((l) => l.key === rowKey(key))
    hold(id, key, {
      ...heldNow(id, key),
      ...(key === 'add' && tapped(body)),
      ...about,
      sent: { body, words, on: visit!, was: null, had, once },
    })
    setUnfinished(null)
    const found = await send(
      key,
      { method: 'POST', path: '/lines', body: { ...body, once } },
      () => {
        refuse(id, key)
        clearProblem(key) // no line was answered: what was not saved is said in full
      },
    )
    if (found === null) return
    gotThrough(id, key, row)
    // The last question is still open where the person came from it: what it reads back is new.
    const asks = found.lines.find((l) => l.part === 'last')?.key
    if (key === 'add' && asks !== undefined && openNow.current === asks) goOnTo(asks, key)
  }

  // A second tap of a double tap, or one that meant what was just here, does nothing.
  // A click made by a key has no count and is always taken.
  const weigh = (event: MouseEvent<HTMLElement>): void => {
    const control = (event.target as Element).closest(CONTROLS)
    if (control === null || event.detail === 0) return
    const now = fresh.current
    const row = control.closest('[data-key]')?.getAttribute('data-key') ?? null
    const early = now !== null && clock() < now.until && (row === null || row !== now.free)
    if (event.detail === 1 && !early) return
    event.preventDefault()
    event.stopPropagation()
  }

  const entries = visit === null ? [] : waiting(visit, holds, busy)
  const waits = entries.filter((entry) => !entry.flying)
  useLayoutEffect(() => {
    nowHeld.current = entries.filter(({ kind }) => kind !== 'nowhere')
  })

  /** Where an entry is said: on its row, else beside Save. */
  const messageOf = ({ id: of }: Entry, kind: string): HTMLElement | undefined =>
    [...root.current!.querySelectorAll<HTMLElement>(kind)].find((el) => el.dataset['id'] === of)

  /** Opens the row an entry leads to, with its form or its question. */
  function look(entry: Entry, open = false, to = ways(visit!, entry).look): void {
    const { key, kind, form, held } = entry
    if (to === undefined) return
    if (kind === 'nowhere') return openAt(to)
    clearProblem(key) // what the Mac said of it is read by now
    moved()
    const elsewhere = to !== rowKey(key)
    if (elsewhere)
      carry(
        visit!,
        entry,
        visit!.lines.find((l) => l.key === to)!,
      )
    else if (kind === 'sent') goOn(visit!, key)
    // Its words are said at the row, which has no form for them.
    else if (key !== 'add' && form === 'typed' && !hasForm(visit!.lines.find((l) => l.key === to)!))
      return openAt(to)
    else {
      // Said at its line already, with what can be done about it.
      const beside = messageOf(entry, '.visit-also')
      if (!open && held.form === undefined && beside !== undefined)
        return lead(beside.querySelector('button'), beside)
      hold(id, key, { ...held, form })
    }
    const field = kind !== 'sent' || to === 'add' || (elsewhere && heldNow(id, to) !== undefined)
    setUnfinished(field ? to : null)
    if (to !== 'add') setOpenKey(to)
    aimAt({ key: to, top: null, focus: true, field })
  }

  /** Opens a row as it is, or the form for a new medicine. */
  function openAt(key: string): void {
    moved()
    setUnfinished(null)
    if (key !== 'add') setOpenKey(key)
    aimAt({ key, top: null, focus: true, field: key === 'add' })
  }

  /** From the last question to a row, or to the form for a new medicine: to the words that wait
   * there, if there are any. */
  function lookAt(key: string): void {
    const entry = waits.find((e) => e.key === key && (e.kind === 'typed' || e.kind === 'stop'))
    if (entry !== undefined && ways(visit!, entry).look === key) look(entry)
    else openAt(key)
    if (key === 'add') setAddOpen(addRound(id))
  }

  /** Puts the person at an entry: in its form, or at what is said about it. */
  function goTo(entry: Entry): void {
    if (entry.kind !== 'sent' && ways(visit!, entry).look === rowKey(entry.key)) return look(entry)
    const message = messageOf(entry, '.visit-lost')
    moved()
    lead(message?.querySelector('button'), message)
  }

  const act: Act = (entry, way) => {
    const { key, form, held } = entry
    if (way === 'look' || way === 'open') return look(entry, way === 'open')
    if (way === 'again') {
      const line = visit!.lines.find((l) => l.key === key)!
      return void answer(line, held.sent!.body)
    }
    // Not a second time: the person is shown what the form for a new medicine sent. What it says by
    // now stands in place of that, once a visit that was read since does not have it.
    const first = entries.find(({ key: of }) => of === 'add')
    const gone = first?.held.sent
    if (way !== 'leave' && gone && alike(gone.body.text, way.text))
      if (first.kind === 'sent' || gone.on === visit) return goTo(first)
    // Where its row is gone, what is sent takes the place of what was held.
    if (way === 'leave' || place(visit!, key) === undefined) leaveOut(id, key, form)
    if (way === 'leave') return clearProblem(key)
    const from = addKey(
      rowKey(key),
      form ?? (way.choice === 'stopped' ? 'stopped' : 'typed'),
      way.text,
    )
    void addMedicine(from, way, { label: way.text, names: [] })
  }

  // Where the focus is. When that goes from the page, the focus goes to the line of its row, else
  // to what waits beside Save, else to Save; never to the page itself.
  const focused = useRef<{ el: Element; row: string | null } | null>(null)
  useLayoutEffect(() => {
    const was = focused.current
    if (was === null || was.el.isConnected || !ready) return
    focused.current = null
    const at = root.current!
    const next = [
      was.row === null ? null : lineAt(at, was.row),
      at.querySelector<HTMLElement>('.visit-waits button'),
      save.current,
      lineAt(at, 'add'),
      at.querySelector<HTMLElement>('h1'),
    ]
    for (const to of next) {
      if (document.activeElement !== document.body) return
      to?.focus({ preventScroll: true })
    }
  })

  const noteFor = (key: string): string | undefined => {
    const form = holds[key]?.form
    const entry = waits.find((e) => unfinished === key && e.key === key && e.form === form)
    return entry && saidInForm(entry)
  }
  // While these are compared anew, the rows are about to be replaced.
  const moving = ['prescription', 'day', 'confirm', 'again'].some((tag) => busy.includes(tag))

  const adding = busy.some(isAdd)

  // After a change to the whole page the person is shown what changed, from its top.
  const fromTheTop = (done: VisitOut | null): void => {
    if (done === null) return
    moved()
    aimAt({ key: null, top: null, focus: true, heading: true })
  }

  // What a line's own "Add" sent, on its way or not seen in the visit.
  const fromLines = entries.filter((e) => e.kind === 'sent' && isAdd(e.key) && e.key !== 'add')
  function add(body: VisitAddIn): void {
    const held = { ...heldNow(id, 'add')!, ...tapped(body) }
    // Not a second time: the person is shown the first, and what was tapped here is kept.
    const first = fromLines.find((entry) => alike(entry.held.sent!.body.text, body.text))
    if (first !== undefined) {
      hold(id, 'add', held)
      return goTo(first)
    }
    // This form only adds: a row that is there is answered at the row, where its answer is seen.
    const { form } = held
    const typed: Entry = { id: `add ${form}`, key: 'add', kind: 'typed', form, held, flying: false }
    // What had no reply is sent again as it was: it can be there, and the Mac knows it by its code.
    const { sent } = held
    const isSame = (['choice', 'text', 'dose'] as const).every((of) => sent?.body[of] === body[of])
    const isAgain = isSame && !sent?.refused
    const to = isAgain ? 'add' : ways(visit!, typed).look
    const own = to === 'add' ? undefined : to
    const row = own === undefined ? rowOf(visit!, body) : undefined
    if (own === undefined && row === undefined)
      return void addMedicine('add', body, { label: body.text, names: [] })
    hold(id, 'add', held)
    // The row says it already. What was sent and not seen in the visit is said there all the same.
    const isSent = alike(held.sent?.body.text, body.text)
    if (row !== undefined && !isSent && hasIt(row, body)) {
      leaveOut(id, 'add', held.form)
      return openAt(row.key)
    }
    look(typed, false, own ?? row!.key)
  }

  const locked = visit?.locked != null
  const back = () => {
    if (canGoBack()) window.history.back()
    else navigate(hrefFor({ name: 'doc', id, page: 0, lines: null }))
  }
  const hearAgain = () => {
    stop()
    void send('again', { method: 'POST', path: '/hear-again' }).then(
      (done) => done !== null && clearHeld(id),
    )
  }
  const title = visit === null ? SAY.visit : visitTitle(visit.person_name)

  const row = (line: VisitLineOut, of: VisitOut) => (
    <CheckLine
      key={line.key}
      line={line}
      visit={of}
      open={openKey === line.key}
      busy={moving || busy.includes(line.key)}
      problem={problems[line.key]}
      held={holds[line.key]}
      unfinished={noteFor(line.key)}
      onToggle={(open, summary) => toggle(line.key, open, summary)}
      onAnswer={(body) => void answer(line, body)}
      onLeave={() => returnTo.set(id, line.key)}
      onLook={lookAt}
      onMoved={moved}
      told={toldAt(line.key)}
      waits={entries.filter(({ key }) => key === line.key)}
      wait={moving}
      adding={adding}
      onAct={act}
    />
  )

  const tell = (entry: Entry, loud: boolean, name?: string) => (
    <Told
      key={`${entry.id} ${loud}`}
      id={name}
      visit={visit!}
      entry={entry}
      wait={moving}
      adding={adding}
      shown={loud ? shown : undefined}
      onAct={act}
    />
  )
  // An answer that was sent is said on its row too, while that takes one.
  const onRow = ({ key, kind }: Entry): boolean =>
    kind === 'sent' && place(visit!, key) !== undefined
  const toldAt = (at: string) =>
    waits.filter((entry) => rowKey(entry.key) === at && onRow(entry)).map((e) => tell(e, true))
  // Everything that waits, beside Save. Loud where no row says it or shows it.
  const beside = waits.length > 0 && (
    <div className="visit-waits">
      {waits.map((entry, at) =>
        tell(entry, place(visit!, entry.key) === undefined, `visit-waits-${at}`),
      )}
    </div>
  )
  const described = [
    ...(visit !== null && visit.left > 0 ? ['visit-left'] : []),
    ...waits.map((_, at) => `visit-waits-${at}`),
  ]

  function lines(found: VisitOut) {
    const of = (...parts: VisitLineOut['part'][]) =>
      found.lines.filter((l) => parts.includes(l.part))
    const missing = of('missing')
    const medicines = of('medicine', 'added')
    const unplaced = of('unplaced', 'doubted')
    const asked = unplaced.filter((l) => !isUnheard(l))
    const tests = of('test')
    const next = of('next_visit')
    const notes = of('reason', 'finding')
    const last = of('last')
    const failedPart = (...names: string[]) => names.some((n) => found.failed.includes(n))
    const open = [...waits.map((entry) => rowKey(entry.key)), ...found.nowhere]
    const couldNot = <p className="visit-note">{SAY.couldNotReadPart}</p>
    return (
      <>
        <Sheet
          title={SAY.medicines}
          count={
            missing.length > 0 && medicines.length === 0
              ? SAY.notAllRead
              : countWords([...missing, ...medicines], true, open, 'add')
          }
        >
          {/* The missing row says it, where there is one. */}
          {failedPart('medicines', 'names') && missing.length === 0 && (
            <p className="visit-note">{SAY.mayBeMissing}</p>
          )}
          <ul>
            {missing.map((line) => (
              <Missing
                key={line.key}
                line={line}
                visit={found}
                busy={moving || busy.includes(line.key)}
                problem={problems[line.key]}
                onAnswer={(body) => void answer(line, body)}
                onPlayWhole={stop}
                told={toldAt(line.key)}
              />
            ))}
            {medicines.map((line) => row(line, found))}
            {!locked && (
              <AddMedicine
                key={addRound(id)}
                opened={addOpen === addRound(id)}
                onOpen={(on) => setAddOpen(on ? addRound(id) : null)}
                onMoved={moved}
                visit={id}
                told={toldAt('add')}
                held={holds.add}
                unfinished={noteFor('add')}
                busy={
                  moving ||
                  busy.includes('add') ||
                  found.lines.some((l) => busy.includes(l.key) && isOwnRow(holds.add, l)) ||
                  fromLines.some((e) => e.flying)
                }
                problem={problems.add}
                onAdd={add}
              />
            )}
          </ul>
        </Sheet>
        {unplaced.length > 0 && (
          <Sheet title={SAY.unplaced} count={countWords(asked, false, open)}>
            <ul>
              {asked.map((line) => row(line, found))}
              <Noise visit={id} lines={unplaced.filter(isUnheard)} onShut={stop} />
            </ul>
          </Sheet>
        )}
        {(tests.length > 0 || failedPart('tests')) && (
          <Sheet title={SAY.tests} count={countWords(tests, false, open)}>
            {failedPart('tests') && couldNot}
            <ul>{tests.map((line) => row(line, found))}</ul>
          </Sheet>
        )}
        {(next.length > 0 || failedPart('next_visit')) && (
          <Sheet title={SAY.nextVisit} count={countWords(next, false, open)}>
            {failedPart('next_visit') && couldNot}
            <ul>{next.map((line) => row(line, found))}</ul>
          </Sheet>
        )}
        {(notes.length > 0 || failedPart('reason', 'findings')) && (
          <>
            <Sheet title={SAY.why} count={ticksWait(notes, open)}>
              {failedPart('reason', 'findings') && couldNot}
              <ul>
                {notes.map((line) => (
                  <TickRow
                    key={line.key}
                    line={line}
                    locked={locked}
                    busy={moving || busy.includes(line.key)}
                    sending={busy.includes(line.key)}
                    problem={problems[line.key]}
                    onAnswer={(body) => void answer(line, body)}
                    told={toldAt(line.key)}
                  />
                ))}
              </ul>
            </Sheet>
            {notes.length > 0 && <p className="hint">{SAY.ticked}</p>}
          </>
        )}
        {last.length > 0 && (
          <Sheet title={SAY.beforeYouSave} count={countWords(last, false, open)}>
            <ul>{last.map((line) => row(line, found))}</ul>
          </Sheet>
        )}
      </>
    )
  }

  return (
    <PagesContext value={pages}>
      <PlayerContext value={player}>
        {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
        <div
          className="visit"
          ref={root}
          onClickCapture={weigh}
          onFocusCapture={({ target: el }) => {
            const at = el.closest('[data-key], .visit-add')
            focused.current = { el, row: at && (at.getAttribute('data-key') ?? 'add') }
          }}
          onBlurCapture={() => {
            focused.current = null
          }}
        >
          {!phone && (
            <button type="button" className="visit-back" onClick={back}>
              <Icon name="back" />
              <span>{SAY.back}</span>
            </button>
          )}
          <h1 tabIndex={-1}>{title}</h1>
          <Region
            state={visit !== null ? 'full' : error !== null ? 'error' : 'loading'}
            what="the visit"
            error={error?.words}
          >
            {visit !== null && (
              <>
                <p className="visit-meta">
                  {visit.day_known
                    ? longDay(visit.day, true)
                    : `${SAY.arrived} ${longDay(visit.day, true)}`}
                </p>
                {visit.locked !== null && <Locked why={visit.locked} />}
                {/* The Mac's own sentence: how much of all that follows can be trusted. */}
                {visit.mostly_unheard_words !== null && (
                  <p className="visit-note">{visit.mostly_unheard_words}</p>
                )}
                {(visit.state === 'waiting' ||
                  visit.state === 'hearing' ||
                  visit.state === 'drafting') && (
                  <output className="visit-status">
                    {cannotListen(visit)
                      ? troubleWords(visit.trouble)
                      : visit.state === 'hearing'
                        ? SAY.listening
                        : visit.state === 'drafting'
                          ? SAY.writing
                          : SAY.waiting}
                  </output>
                )}
                {visit.state === 'no_visit' && <p className="visit-status">{SAY.noVisitHere}</p>}
                {visit.state === 'failed' && (
                  <p className="visit-status">{troubleWords(visit.trouble)}</p>
                )}
                {!visit.day_known && (visit.state === 'to_check' || visit.state === 'failed') && (
                  <DayUnknown
                    visit={visit}
                    busy={moving}
                    problem={problems.day}
                    onSet={(day) =>
                      void send('day', { method: 'PUT', path: '/day', body: { day } })
                    }
                  />
                )}
                {(visit.state === 'to_check' || visit.state === 'confirmed') && (
                  <Prescription
                    visit={visit}
                    busy={moving}
                    problem={problems.prescription}
                    onPick={(body) =>
                      void send('prescription', {
                        method: 'PUT',
                        path: '/prescription',
                        body,
                      }).then(fromTheTop)
                    }
                    onLeave={() => openKey !== null && returnTo.set(id, openKey)}
                  />
                )}
                {visit.noisy && <p className="visit-note">{SAY.noisy}</p>}
                {failed && (
                  <p className="region-error" role="alert">
                    {SAY.noSound}
                  </p>
                )}
                {moving && <output className="visit-working">{SAY.saving}</output>}
                {visit.state !== 'to_check' && beside}
                {visit.state === 'to_check' && lines(visit)}
                {visit.state === 'confirmed' && <Checked visit={visit} onShut={stop} />}
                <Gaps gaps={visit.gaps} onShut={stop} />
                {visit.state === 'confirmed' && visit.confirmed_at !== null && (
                  <p className="visit-status">
                    {checkedBy(visit.confirmed_by, visit.confirmed_at)}
                  </p>
                )}
                {visit.state === 'to_check' && locked && beside}
                {visit.state === 'to_check' && !locked && (
                  <div className="visit-end">
                    <button
                      ref={save}
                      type="button"
                      className="button button-primary"
                      disabled={visit.left > 0 || busy.length > 0}
                      // It waits, and a tap on it goes to what it waits for.
                      aria-disabled={waits.length > 0 || undefined}
                      aria-describedby={described.join(' ') || undefined}
                      onClick={() => {
                        stop()
                        if (waits.length > 0) return goTo(waits[0]!)
                        void send('confirm', {
                          method: 'POST',
                          path: '/confirm',
                          body: { seen: visit.seen },
                        }).then((done) => {
                          if (done !== null) clearHeld(id)
                          fromTheTop(done)
                        })
                      }}
                    >
                      {SAY.save}
                    </button>
                    {visit.left > 0 && (
                      <p id="visit-left" className="visit-left">
                        {leftWords(visit)}
                      </p>
                    )}
                    {beside}
                    {problems.confirm !== undefined && (
                      <p className="region-error visit-refused" role="alert">
                        <Icon name="alert" />
                        {problems.confirm}
                      </p>
                    )}
                  </div>
                )}
                {(visit.state === 'to_check' || visit.state === 'failed') && !locked && (
                  <div className="visit-again">
                    <HearAgain
                      answers={
                        visit.lines.filter((l) => l.answer !== null && byPerson(l, visit)).length
                      }
                      busy={moving}
                      onConfirm={hearAgain}
                    />
                    {problems.again !== undefined && (
                      <p className="region-error" role="alert">
                        {problems.again}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </Region>
          {error !== null && !error.gone && visit === null && (
            <button type="button" className="b s" onClick={reload}>
              {SAY.tryAgain}
            </button>
          )}
          {/* What is said in it is written beside each play button. */}
          {/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
          <audio
            ref={audio}
            preload="none"
            src={`/v1/documents/${encodeURIComponent(id)}/file`}
            {...events}
          />
        </div>
      </PlayerContext>
    </PagesContext>
  )
}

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
  addRound,
  addKey,
  clearHeld,
  draftText,
  formWords,
  gotThrough,
  type Held,
  isAdd,
  isStop,
  rowKey,
  stopAsked,
  heldNow,
  hold,
  settleHeld,
  changedForm,
  typedText,
  useHeld,
} from './held.ts'
import { DayUnknown, HearAgain, Prescription } from './Head.tsx'
import { AddMedicine, Gaps, Missing, Noise, TickRow } from './Parts.tsx'
import { PagesContext, usePageImages } from './pages.ts'
import { useVisit } from './useVisit.ts'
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
  didNotUse,
  changedAndGone,
  changedNotSent,
  notSaved,
  medicineOf,
  saidWords,
} from './words.ts'

// The row that was open when the person went to look at a prescription, to open again on the way
// back. In memory only; a key holds no word of the visit.
const returnTo = new Map<string, string>()

/** The rows of the accordion and what stands among them, in the order the page shows them. */
function inOrder(lines: VisitLineOut[]): VisitLineOut[] {
  const of = (...parts: VisitLineOut['part'][]) => lines.filter((l) => parts.includes(l.part))
  return [
    ...of('missing'),
    ...of('medicine', 'added'),
    ...of('unplaced', 'doubted'),
    ...of('test'),
    ...of('next_visit'),
  ]
}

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

/** Brings a row's line to where it is wanted, but never under the top bar, and high enough to
 * leave room for what opens below it. */
function bring(root: HTMLElement | null, key: string, top: number | null, focus: boolean): boolean {
  const row = root?.querySelector<HTMLElement>(`[data-key="${key}"]`)
  const line =
    row?.querySelector<HTMLElement>('summary') ?? row?.querySelector<HTMLElement>('button')
  if (line == null) return false
  const margin = Number.parseFloat(getComputedStyle(line).scrollMarginTop) || 0
  const want = Math.max(margin, Math.min(top ?? margin, window.innerHeight / 3))
  const by = line.getBoundingClientRect().top - want
  if (by !== 0) scroller(line).scrollTop += by
  if (focus) line.focus({ preventScroll: true })
  return by !== 0
}

/** The whole page changed: shown from the top. */
function toTop(root: HTMLElement | null): void {
  const heading = root?.querySelector('h1')
  for (let at = heading?.parentElement; at != null; at = at.parentElement) at.scrollTop = 0
  heading?.focus({ preventScroll: true })
}

/** Puts the person at a form that waits for them. No animation. */
function toField(root: HTMLElement | null, key: string): void {
  const row = key === 'add' ? '.visit-add' : `[data-key="${key}"]`
  // A question with names to tap has no field.
  const field = root?.querySelector<HTMLElement>(
    `${row} .visit-form input, ${row} .visit-which button`,
  )
  field?.focus({ preventScroll: true })
  field?.scrollIntoView({ block: 'center', behavior: 'instant' })
}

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

function countWords(lines: VisitLineOut[], of: boolean): string | undefined {
  const asked = lines.filter((l) => l.needs)
  const left = asked.filter((l) => l.answer === null).length
  if (lines.length === 0) return undefined
  if (left === 0) return SAY.settled
  return leftToSettle(left, of ? lines.length : null)
}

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
  // The form Save found with something typed and not sent.
  const [unfinished, setUnfinished] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const save = useRef<HTMLButtonElement>(null)
  const openNow = useRef(openKey)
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
    else if (to.field) toField(root.current, to.key)
    else if (bring(root.current, to.key, to.top, to.focus) && to.opened) moved(to.key)
  })

  const read = useRef<VisitOut | null>(null)
  useLayoutEffect(() => {
    if (visit === null || read.current === visit) return
    read.current = visit
    // The reply was lost and the Mac has it after all: there is nothing left to say about it.
    for (const key of settleHeld(id, visit.lines, busy)) clearProblem(key)
  })

  const aimAt = useCallback((to: Aim) => {
    aim.current = to
    setAimed((n) => n + 1)
  }, [])

  const toggle = useCallback(
    (key: string, open: boolean, summary: HTMLElement) => {
      // A form nothing was typed in closes with its row.
      const was = openNow.current
      const held = was === null ? undefined : heldNow(id, was)
      const line = read.current?.lines.find((l) => l.key === was)
      const asked = held !== undefined && line !== undefined && stopAsked(held, line)
      if (
        !asked &&
        held !== undefined &&
        held.sent === undefined &&
        changedForm(held) === undefined
      )
        hold(id, was!, null)
      setOpenKey(open ? key : null)
      if (open) aimAt({ key, top: summary.getBoundingClientRect().top, focus: false, opened: true })
    },
    [aimAt, id],
  )

  async function answer(line: VisitLineOut, body: LineAnswerIn): Promise<void> {
    const before = heldNow(id, line.key)
    const names = [line.paper?.name, line.heard?.name].filter((n): n is string => n != null)
    const takenBack = line.part === 'added' ? SAY.takeOut : SAY.takeBack
    const words = body.choice === null ? takenBack : saidWords(line, body)
    const sent = { body, words, was: line.answer, had: [], drafts: before?.drafts }
    hold(id, line.key, { ...before, label: medicineOf(line), names, sent })
    setUnfinished(null)
    const found = await send(line.key, {
      method: 'PUT',
      path: `/lines/${encodeURIComponent(line.key)}`,
      body,
    })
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
    const row = root.current?.querySelector<HTMLElement>(`[data-key="${line.key}"]`)
    const top = row?.getBoundingClientRect().top ?? null
    moved()
    setOpenKey(next?.key ?? null)
    aimAt({ key: next?.key ?? null, top, focus: true })
  }

  /** Sends a new medicine, and keeps it as sent until the visit has it. */
  async function addMedicine(
    key: string,
    body: VisitAddIn,
    held: Pick<Held, 'label' | 'names'>,
  ): Promise<VisitOut | null> {
    const words = body.choice === 'stopped' ? SAY.stopped : SAY.takingIt
    const had = visit!.lines.filter((l) => l.part === 'added').map((l) => l.key)
    hold(id, key, { ...heldNow(id, key), ...held, sent: { body, words, was: null, had } })
    setUnfinished(null)
    const done = await send(key, { method: 'POST', path: '/lines', body })
    if (done !== null)
      gotThrough(
        id,
        key,
        visit!.lines.find((l) => l.key === rowKey(key)),
      )
    return done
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

  const present = (key: string): boolean =>
    key === 'add' || visit!.lines.some((l) => l.key === rowKey(key))

  // What a person sent that is not in the visit, and what they typed on a row that is not there.
  const lost =
    visit === null
      ? []
      : Object.entries(holds).filter(
          ([key, held]) =>
            !busy.includes(key) &&
            (held.sent !== undefined || (!present(key) && changedForm(held) !== undefined)),
        )

  /** The row a lost answer is looked at on: its own, or the one that took its place. */
  function takes(key: string, held: Held): VisitLineOut | undefined {
    const same = (name: string | undefined): boolean =>
      name !== undefined && held.names.some((n) => n.toLowerCase() === name.toLowerCase())
    const rows = inOrder(visit!.lines)
    return (
      rows.find((l) => l.key === rowKey(key)) ??
      rows.find(
        (l) =>
          l.needs && l.answer === null && (same(l.paper?.name ?? undefined) || same(l.heard?.name)),
      ) ??
      rows.find((l) => same(l.paper?.name ?? undefined) || same(l.heard?.name))
    )
  }

  function lookAgain(key: string, held: Held): void {
    // A new medicine goes back into its form, to be sent again.
    if (key === 'add') {
      hold(id, key, { ...held, sent: undefined })
      moved()
      aimAt({ key, top: null, focus: false, field: true })
      return
    }
    const took = takes(key, held)
    // On its own row what stands in the forms stays; on another row it has no place.
    hold(id, key, took?.key === key ? { ...held, sent: undefined } : null)
    moved()
    if (took === undefined) return
    setOpenKey(took.key)
    aimAt({ key: took.key, top: null, focus: true })
  }

  /** Puts the person at the first answer that was not saved. */
  function toLost(): void {
    const message = root.current?.querySelector<HTMLElement>('.visit-lost')
    moved()
    message?.querySelector('button')?.focus({ preventScroll: true })
    message?.scrollIntoView({ block: 'center', behavior: 'instant' })
  }

  const asks = (key: string, held: Held): boolean => {
    const line = visit!.lines.find((l) => l.key === key)
    return line !== undefined && stopAsked(held, line)
  }

  /** Whether something typed or tapped was not sent; if so, the first on the page is shown. */
  function leftUnsaid(): boolean {
    // A new medicine's form stands after the medicines.
    const rows = inOrder(visit!.lines)
    const after = rows.findLastIndex((l) => ['missing', 'medicine', 'added'].includes(l.part)) + 1
    const keys = rows.map((l) => l.key).toSpliced(after, 0, 'add')
    const key = keys.find((at) => {
      const held = holds[at]
      return held !== undefined && (changedForm(held) !== undefined || asks(at, held))
    })
    if (key === undefined) return false
    const held = holds[key]!
    const line = visit!.lines.find((l) => l.key === key)
    const asked = asks(key, held)
    // Said beside its row already, with what can be done about it.
    const beside = root.current?.querySelector<HTMLElement>(`[data-key="${key}"] .visit-also`)
    if (!asked && held.form === undefined && line !== undefined && beside != null) {
      moved()
      beside.querySelector('button')?.focus({ preventScroll: true })
      beside.scrollIntoView({ block: 'center', behavior: 'instant' })
      return true
    }
    hold(id, key, asked ? held : { ...held, form: changedForm(held) })
    setUnfinished(key)
    if (key !== 'add') setOpenKey(key)
    moved()
    aimAt({ key, top: null, focus: false, field: true })
    return true
  }
  const notUsed = (key: string): string | undefined => {
    const held = holds[key]
    if (unfinished !== key || held === undefined) return undefined
    if (asks(key, held)) return SAY.tappedStopped
    if (changedForm(held) === undefined) return undefined
    const text = typedText(held)
    return text === '' ? SAY.changedNotUsed : didNotUse(text, key === 'add')
  }
  // While these are compared anew, the rows are about to be replaced.
  const moving = ['prescription', 'day', 'confirm', 'again'].some((tag) => busy.includes(tag))

  // After a change to the whole page the person is shown what changed, from its top.
  const fromTheTop = (done: VisitOut | null): void => {
    if (done === null) return
    moved()
    aimAt({ key: null, top: null, focus: true, heading: true })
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
      unfinished={notUsed(line.key)}
      onToggle={(open, summary) => toggle(line.key, open, summary)}
      onAnswer={(body) => void answer(line, body)}
      onLeave={() => returnTo.set(id, line.key)}
      onMoved={moved}
      told={toldAt(line.key)}
      adding={busy.filter((tag) => rowKey(tag) === line.key).map((tag) => tag.split('|')[2]!)}
      onAlso={(form, draft) => {
        const [name, dose] = [draft.name!.trim(), draft.dose?.trim()]
        const choice = isStop(form) ? 'stopped' : 'typed'
        const body = { choice, text: name, ...(dose && { dose }) } as VisitAddIn
        const names = [line.paper?.name, line.heard?.name].filter((n): n is string => n != null)
        void addMedicine(addKey(line.key, form, name), body, { label: name, names })
      }}
    />
  )

  const lostWords = (key: string, held: Held): string => {
    const gone = !isAdd(key) && !present(key)
    const text = formWords(held)
    if (held.sent === undefined)
      return text === '' ? changedAndGone(held.label) : notSaved(held.label, text, gone)
    const said = notSaved(held.label, held.sent.words, gone)
    // On a row that is gone, what else was typed there has no other place to be seen.
    const others = Object.values(held.drafts ?? {})
      .map(draftText)
      .filter((other) => gone && other !== '' && other !== held.sent!.body.text)
    const more = others.map((other) => didNotUse(other, false))
    // A field that was only emptied has no words to say.
    if (gone && changedForm(held) !== undefined && typedText(held) === '')
      more.push(changedNotSent(held.label))
    return [said, ...more].join(' ')
  }
  const told = ([key, held]: [string, Held]) => (
    <div
      key={`${key} ${lostWords(key, held)}`}
      data-of={key}
      ref={shown}
      className="visit-note visit-lost"
      role="alert"
    >
      <p>{lostWords(key, held)}</p>
      <button type="button" className="b s" onClick={() => lookAgain(key, held)}>
        {key === 'add' || takes(key, held) !== undefined ? SAY.lookAgain : SAY.leaveOut}
      </button>
    </div>
  )
  // On its row while the page shows one; else above the lists.
  const onRow = (key: string): boolean => visit?.state === 'to_check' && present(key)
  const toldAt = (at: string) => lost.filter(([key]) => rowKey(key) === at && onRow(key)).map(told)
  const lostLines = lost.filter(([key]) => !onRow(key)).map(told)

  function lines(found: VisitOut) {
    const of = (...parts: VisitLineOut['part'][]) =>
      found.lines.filter((l) => parts.includes(l.part))
    const missing = of('missing')
    const medicines = of('medicine', 'added')
    const loose = of('unplaced', 'doubted')
    const asked = loose.filter((l) => !isUnheard(l))
    const tests = of('test')
    const next = of('next_visit')
    const notes = of('reason', 'finding')
    const failedPart = (...names: string[]) => names.some((n) => found.failed.includes(n))
    const couldNot = <p className="visit-note">{SAY.couldNotReadPart}</p>
    return (
      <>
        <Sheet
          title={SAY.medicines}
          count={
            missing.length > 0 && medicines.length === 0
              ? SAY.notAllRead
              : countWords([...missing, ...medicines], true)
          }
        >
          {lostLines}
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
                onOpen={() => moved()}
                visit={id}
                told={toldAt('add')}
                held={holds.add}
                unfinished={notUsed('add')}
                busy={moving || busy.includes('add')}
                problem={problems.add}
                onAdd={(body) => addMedicine('add', body, { label: body.text, names: [] })}
              />
            )}
          </ul>
        </Sheet>
        {loose.length > 0 && (
          <Sheet title={SAY.unplaced} count={countWords(asked, false)}>
            <ul>
              {asked.map((line) => row(line, found))}
              <Noise lines={loose.filter(isUnheard)} onShut={stop} />
            </ul>
          </Sheet>
        )}
        {(tests.length > 0 || failedPart('tests')) && (
          <Sheet title={SAY.tests} count={countWords(tests, false)}>
            {failedPart('tests') && couldNot}
            <ul>{tests.map((line) => row(line, found))}</ul>
          </Sheet>
        )}
        {(next.length > 0 || failedPart('next_visit')) && (
          <Sheet title={SAY.nextVisit} count={countWords(next, false)}>
            {failedPart('next_visit') && couldNot}
            <ul>{next.map((line) => row(line, found))}</ul>
          </Sheet>
        )}
        {(notes.length > 0 || failedPart('reason', 'findings')) && (
          <>
            <Sheet title={SAY.why}>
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
      </>
    )
  }

  return (
    <PagesContext value={pages}>
      <PlayerContext value={player}>
        {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
        <div className="visit" ref={root} onClickCapture={weigh}>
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
                {visit.state !== 'to_check' && lostLines}
                {visit.state === 'to_check' && lines(visit)}
                {visit.state === 'confirmed' && <Checked visit={visit} onShut={stop} />}
                <Gaps gaps={visit.gaps} onShut={stop} />
                {visit.state === 'confirmed' && visit.confirmed_at !== null && (
                  <p className="visit-status">
                    {checkedBy(visit.confirmed_by, visit.confirmed_at)}
                  </p>
                )}
                {visit.state === 'to_check' && !locked && (
                  <div className="visit-end">
                    <button
                      ref={save}
                      type="button"
                      className="button button-primary"
                      disabled={visit.left > 0 || busy.length > 0}
                      // It waits, and a tap on it goes to what it waits for.
                      aria-disabled={lost.length > 0 || undefined}
                      aria-describedby={
                        visit.left > 0 || lost.length > 0 ? 'visit-left' : undefined
                      }
                      onClick={() => {
                        stop()
                        if (lost.length > 0) return toLost()
                        if (leftUnsaid()) return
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
                    {(visit.left > 0 || lost.length > 0) && (
                      <div id="visit-left" className="visit-left">
                        {lost.length > 0 ? (
                          lost.map(([key, held]) => <p key={key}>{lostWords(key, held)}</p>)
                        ) : (
                          <p>{leftWords(visit)}</p>
                        )}
                      </div>
                    )}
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

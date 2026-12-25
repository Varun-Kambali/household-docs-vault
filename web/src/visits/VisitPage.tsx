// Checking a doctor's visit: the note in the order it prints, one row at a time, against what the
// prescription prints and what was said. Nothing is kept on the phone, and no word of the visit
// goes into the address or the title of the tab.
import { type MouseEvent, useCallback, useLayoutEffect, useRef, useState } from 'react'

import type { LineAnswerIn, VisitLineOut, VisitOut } from '../api/types.ts'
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

type Aim = { key: string | null; top: number | null; focus: boolean }

// What puts something in the note. A tap on one of these is weighed before it is taken.
const ANSWERS =
  '.visit-answers button, .visit-form button[type=submit], .visit-tick label, .visit-tick input, [data-answer], .visit-end .button-primary'
const HELD_MS = 500
const clock = (): number => performance.now()

/** Brings a row's line to where it is wanted, but never under the top bar, and high enough to
 * leave room for what opens below it. */
function bring(root: HTMLElement | null, key: string, top: number | null, focus: boolean): void {
  const row = root?.querySelector<HTMLElement>(`[data-key="${key}"]`)
  const line =
    row?.querySelector<HTMLElement>('summary') ?? row?.querySelector<HTMLElement>('button')
  if (line == null) return
  const margin = Number.parseFloat(getComputedStyle(line).scrollMarginTop) || 0
  const want = Math.max(margin, Math.min(top ?? margin, window.innerHeight / 3))
  const by = line.getBoundingClientRect().top - want
  if (by !== 0) scroller(line).scrollTop += by
  if (focus) line.focus({ preventScroll: true })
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
  const { visit, error, reload, send, busy, problems } = useVisit(id)
  const { audio, events, player, stop, failed } = useClipPlayer()
  const pages = usePageImages()
  const phone = usePhone()
  const [openKey, setOpenKey] = useState<string | null>(() => returnTo.get(id) ?? null)
  // A row to bring to where the eye is, once the page has been drawn again.
  const aim = useRef<Aim | null>(openKey === null ? null : { key: openKey, top: null, focus: true })
  const [, setAimed] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const save = useRef<HTMLButtonElement>(null)
  const openNow = useRef(openKey)
  // The row the page has just opened by itself; its buttons are where the last ones were.
  const held = useRef<{ key: string | null; until: number } | null>(null)
  useLayoutEffect(() => {
    openNow.current = openKey
  })

  usePageTitle(SAY.visit)

  const ready = visit !== null
  useLayoutEffect(() => {
    const to = aim.current
    if (to === null || !ready) return
    aim.current = null
    returnTo.delete(id)
    if (to.key === null) save.current?.focus()
    else bring(root.current, to.key, to.top, to.focus)
  })

  const aimAt = useCallback((to: Aim) => {
    aim.current = to
    setAimed((n) => n + 1)
  }, [])

  const toggle = useCallback(
    (key: string, open: boolean, summary: HTMLElement) => {
      setOpenKey(open ? key : null)
      if (open) aimAt({ key, top: summary.getBoundingClientRect().top, focus: false })
    },
    [aimAt],
  )

  async function answer(line: VisitLineOut, body: LineAnswerIn): Promise<void> {
    const found = await send(line.key, {
      method: 'PUT',
      path: `/lines/${encodeURIComponent(line.key)}`,
      body,
    })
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
    held.current = { key: next?.key ?? null, until: clock() + HELD_MS }
    setOpenKey(next?.key ?? null)
    aimAt({ key: next?.key ?? null, top, focus: true })
  }

  // A second tap of a double tap, or one that meant the row that was just here, answers nothing.
  // A click made by a key has no count and is always taken.
  const weigh = (event: MouseEvent<HTMLElement>): void => {
    const control = (event.target as Element).closest(ANSWERS)
    if (control === null || event.detail === 0) return
    const now = held.current
    const early =
      now !== null &&
      clock() < now.until &&
      (control.closest('[data-key]')?.getAttribute('data-key') ?? null) === now.key
    if (event.detail === 1 && !early) return
    event.preventDefault()
    event.stopPropagation()
  }

  const locked = visit?.locked != null
  const back = () => {
    if (canGoBack()) window.history.back()
    else navigate(hrefFor({ name: 'doc', id, page: 0, lines: null }))
  }
  const hearAgain = () => {
    stop()
    void send('again', { method: 'POST', path: '/hear-again' })
  }
  const title = visit === null ? SAY.visit : visitTitle(visit.person_name)

  const row = (line: VisitLineOut, of: VisitOut) => (
    <CheckLine
      key={line.key}
      line={line}
      visit={of}
      open={openKey === line.key}
      busy={busy.includes(line.key)}
      problem={problems[line.key]}
      onToggle={(open, summary) => toggle(line.key, open, summary)}
      onAnswer={(body) => void answer(line, body)}
      onLeave={() => returnTo.set(id, line.key)}
    />
  )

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
        <Sheet title={SAY.medicines} count={countWords([...missing, ...medicines], true)}>
          {failedPart('medicines', 'names') && <p className="visit-note">{SAY.mayBeMissing}</p>}
          <ul>
            {missing.map((line) => (
              <Missing
                key={line.key}
                line={line}
                visit={found}
                busy={busy.includes(line.key)}
                problem={problems[line.key]}
                onAnswer={(body) => void answer(line, body)}
                onPlayWhole={stop}
              />
            ))}
            {medicines.map((line) => row(line, found))}
            {!locked && (
              <AddMedicine
                busy={busy.includes('add')}
                problem={problems.add}
                onAdd={(body) => send('add', { method: 'POST', path: '/lines', body })}
              />
            )}
          </ul>
        </Sheet>
        {loose.length > 0 && (
          <Sheet title={SAY.unplaced} count={countWords(asked, false)}>
            <ul>
              {asked.map((line) => row(line, found))}
              <Noise lines={loose.filter(isUnheard)} />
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
                    busy={busy.includes(line.key)}
                    problem={problems[line.key]}
                    onAnswer={(body) => void answer(line, body)}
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
                <p className="visit-meta">{longDay(visit.day, true)}</p>
                {visit.locked !== null && <Locked why={visit.locked} />}
                {(visit.state === 'waiting' ||
                  visit.state === 'hearing' ||
                  visit.state === 'drafting') && (
                  <output className="visit-status">
                    {visit.state === 'hearing'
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
                    busy={busy.includes('day')}
                    problem={problems.day}
                    onSet={(day) =>
                      void send('day', { method: 'PUT', path: '/day', body: { day } })
                    }
                  />
                )}
                {(visit.state === 'to_check' || visit.state === 'confirmed') && (
                  <Prescription
                    visit={visit}
                    busy={busy.includes('prescription')}
                    problem={problems.prescription}
                    onPick={(body) =>
                      void send('prescription', { method: 'PUT', path: '/prescription', body })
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
                {visit.state === 'to_check' && lines(visit)}
                {visit.state === 'confirmed' && <Checked visit={visit} />}
                <Gaps gaps={visit.gaps} />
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
                      aria-describedby={visit.left > 0 ? 'visit-left' : undefined}
                      onClick={() => {
                        stop()
                        void send('confirm', {
                          method: 'POST',
                          path: '/confirm',
                          body: { seen: visit.seen },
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
                    {problems.confirm !== undefined && (
                      <p className="region-error" role="alert">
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
                      busy={busy.includes('again')}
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

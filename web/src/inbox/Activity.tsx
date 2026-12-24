// The Inbox Activity timeline: newest day first, each day a point on a vertical line that opens
// into one row per paper. Earlier steps on the same paper collapse under the row's sentence.
import { useEffect, useId, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import type { ActivityDayOut, ActivityOut } from '../api/types.ts'
import { Icon } from '../app/icons.tsx'
import { navigate } from '../app/location.ts'
import { Region } from '../app/Region.tsx'
import { hrefFor } from '../app/route.ts'
import { StatusIcon } from '../common/StatusIcon.tsx'
import { useArriveAt } from '../common/useArriveAt.ts'
import { useToday } from '../common/useToday.ts'
import { DiscardConfirm } from './DiscardConfirm.tsx'
import { byWords, formatClock, formatTimelineDay, stepLabel, stepStatus } from './steps.ts'
import { useActivity, type DayEntries } from './useActivity.ts'

const ANSWERS = ['answer', 'unlock', 'keep_both']

// What came of a button, said in the row it was tapped in: the top of the list is often off screen.
type Note = { at: string; refused: boolean; words: string }
const rowKey = (day: string, itemId: number): string => `${day}:${itemId}`
const UNDONE = 'Undone. It is back in the Inbox: see the newest day above.'

type PaperGroup = {
  key: string
  last: ActivityOut
  said?: ActivityOut // a hearing's line, newer than `last`
  earlier: ActivityOut[]
}

export function Activity({
  version,
  arrive = false,
  onChanged,
  onShow,
}: {
  version: number
  // The address asked for this part of the page.
  arrive?: boolean
  onChanged: () => void
  // Show a file that still waits for an answer in the list above.
  onShow: (itemId: number) => void
}) {
  const today = useToday()
  const { days, error, hasMore, openDays, dayEntries, toggleDay, more } = useActivity(version)
  const title = useArriveAt<HTMLHeadingElement>(arrive, days !== null || error !== null)
  const [note, setNote] = useState<Note | null>(null)
  const [pending, setPending] = useState<ReadonlySet<number>>(() => new Set())
  const inFlight = useRef(new Set<number>())

  async function post(day: string, itemId: number, path: string, body?: unknown): Promise<void> {
    if (inFlight.current.has(itemId)) return
    inFlight.current.add(itemId)
    setPending(new Set(inFlight.current))
    setNote(null)
    try {
      await api(path, {
        method: 'POST',
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
      if (path.endsWith('/undo'))
        setNote({ at: rowKey(day, itemId), refused: false, words: UNDONE })
      onChanged()
    } catch (reason) {
      setNote({ at: rowKey(day, itemId), refused: true, words: (reason as Error).message })
    } finally {
      inFlight.current.delete(itemId)
      setPending(new Set(inFlight.current))
    }
  }

  const state =
    error !== null && days === null
      ? 'error'
      : days === null
        ? 'loading'
        : days.length === 0
          ? 'empty'
          : 'full'

  return (
    <section aria-labelledby="activity-title" className="inbox-section">
      <h2 id="activity-title" ref={title} tabIndex={-1}>
        Activity
      </h2>
      {days !== null && error !== null && (
        <p className="region-error" role="alert">
          {error}
        </p>
      )}
      <Region
        state={state}
        what="the activity"
        empty="Nothing has happened yet."
        error={error ?? undefined}
      >
        <div className="activity-timeline">
          {(days ?? []).map((day) => (
            <DaySection
              key={day.day}
              day={day}
              today={today}
              open={openDays.has(day.day)}
              data={dayEntries.get(day.day)}
              onToggle={() => toggleDay(day.day)}
              pending={pending}
              note={note}
              post={(itemId, path, body) => post(day.day, itemId, path, body)}
              onShow={onShow}
            />
          ))}
        </div>
        {hasMore && (
          <p className="actions">
            <button type="button" className="button" onClick={more}>
              Show older days
            </button>
          </p>
        )}
      </Region>
    </section>
  )
}

function DaySection({
  day,
  today,
  open,
  data,
  onToggle,
  pending,
  note,
  post,
  onShow,
}: {
  day: ActivityDayOut
  today: string
  open: boolean
  data: DayEntries | undefined
  onToggle: () => void
  pending: ReadonlySet<number>
  note: Note | null
  post: (itemId: number, path: string, body?: unknown) => Promise<void>
  onShow: (itemId: number) => void
}) {
  const label = formatTimelineDay(day.day, today)
  const panelId = `activity-day-${day.day}`
  const pointState = day.problems > 0 ? 'problem' : day.needs_you > 0 ? 'answer' : 'settled'

  const entries = data?.entries ?? null
  const dayError = data?.error ?? null
  const regionState =
    dayError !== null && entries === null
      ? 'error'
      : entries === null
        ? 'loading'
        : entries.length === 0
          ? 'empty'
          : 'full'

  return (
    <div className="timeline-day" data-day={day.day}>
      <span className="timeline-point" data-state={pointState} aria-hidden="true" />
      <h3 className="timeline-day-head">
        <button
          type="button"
          className="timeline-day-button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span className="timeline-day-main">
            <span className="timeline-day-label">{label}</span>
            <span className="timeline-day-counts">
              {day.papers > 0 && (
                <span className="timeline-count-papers">
                  {day.papers === 1 ? '1 paper' : `${day.papers} papers`}
                </span>
              )}
              {day.needs_you > 0 && (
                <span className="timeline-count-answer">
                  {day.needs_you === 1 ? '1 needs you' : `${day.needs_you} need you`}
                </span>
              )}
              {day.problems > 0 && (
                <span className="timeline-count-problem">
                  {day.problems === 1 ? '1 problem' : `${day.problems} problems`}
                </span>
              )}
            </span>
          </span>
          <span className="timeline-day-chev" aria-hidden="true">
            <Icon name="chev" />
          </span>
        </button>
      </h3>
      {open && (
        <div id={panelId} className="timeline-day-panel">
          <Region
            state={regionState}
            what="this day's activity"
            empty="Nothing happened on this day."
            error={dayError ?? undefined}
          >
            <ul className="activity-papers" aria-label={`Papers on ${label}`}>
              {groupPapers(entries ?? []).map((group) => (
                <PaperRow
                  key={group.key}
                  group={group}
                  pending={pending}
                  note={note}
                  day={day.day}
                  post={post}
                  onShow={onShow}
                />
              ))}
            </ul>
          </Region>
        </div>
      )}
    </div>
  )
}

function timeMs(iso: string): number {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? 0 : ms
}

function groupPapers(entries: ActivityOut[]): PaperGroup[] {
  const ordered = [...entries].sort((a, b) => timeMs(b.time) - timeMs(a.time) || b.id - a.id)
  const groups: PaperGroup[] = []
  const byItem = new Map<number, PaperGroup>()
  for (const entry of ordered) {
    if (entry.item_id === null) {
      groups.push({ key: `event-${entry.id}`, last: entry, earlier: [] })
      continue
    }
    const existing = byItem.get(entry.item_id)
    if (existing !== undefined) {
      existing.earlier.push(entry)
    } else {
      const group: PaperGroup = { key: `item-${entry.item_id}`, last: entry, earlier: [] }
      byItem.set(entry.item_id, group)
      groups.push(group)
    }
  }
  return groups.map(paperLineFirst)
}

// A hearing is said about a paper and moves nothing, so the row's mark and buttons stay with the
// paper's own line and only its sentence is the hearing's.
function paperLineFirst(group: PaperGroup): PaperGroup {
  if (group.last.step !== 'heard') return group
  const own = group.earlier.find((e) => e.step !== 'heard')
  if (own === undefined) return group
  return { ...group, last: own, said: group.last } // `own` stays among the earlier steps
}

function PaperRow({
  group,
  day,
  pending,
  note,
  post,
  onShow,
}: {
  group: PaperGroup
  day: string
  pending: ReadonlySet<number>
  note: Note | null
  post: (itemId: number, path: string, body?: unknown) => Promise<void>
  onShow: (itemId: number) => void
}) {
  const [stepsOpen, setStepsOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const discardRef = useRef<HTMLButtonElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const kept = useRef(false)
  const stepsId = useId()
  const { last, earlier } = group
  const told = group.said ?? last
  const { actions, item_id: itemId, document_id: documentId } = last
  const open = actions.includes('open') && itemId !== null
  const doc = documentId ?? null
  const status = stepStatus(last.step, last.undone_later, last.outcome)
  const by = byWords(told)
  const busy = itemId !== null && pending.has(itemId)
  const asks = actions.some((a) => ANSWERS.includes(a))
  const undone = last.step === 'undone'
  const mine = note !== null && itemId !== null && note.at === rowKey(day, itemId) ? note : null

  useEffect(() => {
    if (confirming || !kept.current) return
    kept.current = false
    discardRef.current?.focus()
  }, [confirming])

  return (
    <li className="activity-paper">
      <div className="activity-paper-meta">
        <time className="activity-time" dateTime={told.time}>
          {formatClock(told.time)}
        </time>
        <span className="tag activity-status" data-status={status.tone}>
          <StatusIcon name={status.icon} />
          {status.label}
        </span>
      </div>
      <div className="activity-detail" ref={detailRef} tabIndex={-1}>
        <span className="activity-sentence">{told.detail || status.label}</span>
        {by !== null && <span className="activity-by hint">{by}</span>}
        {last.file !== null && <span className="activity-file hint">{last.file}</span>}
        {earlier.length > 0 && (
          <div className="activity-earlier">
            <button
              type="button"
              className="link-button activity-steps-toggle"
              aria-expanded={stepsOpen}
              aria-controls={stepsId}
              onClick={() => setStepsOpen((was) => !was)}
            >
              {earlier.length === 1 ? '1 earlier step' : `${earlier.length} earlier steps`}
            </button>
            {stepsOpen && (
              <ul id={stepsId} className="activity-steps">
                {earlier.map((step) => (
                  <li key={step.id} className="activity-step-item">
                    <time className="activity-step-time" dateTime={step.time}>
                      {formatClock(step.time)}
                    </time>
                    <span className="activity-step-sentence">
                      {step.detail || stepLabel(step.step)}
                      {byWords(step) !== null && (
                        <span className="activity-by hint">{byWords(step)}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <div className="activity-actions">
        {open &&
          (doc !== null ? (
            <a
              className="b s"
              href={hrefFor({ name: 'doc', id: doc, page: 0, lines: null })}
              onClick={(event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return
                event.preventDefault()
                navigate(hrefFor({ name: 'doc', id: doc, page: 0, lines: null }))
              }}
            >
              Open
            </a>
          ) : (
            <button type="button" className="b s" onClick={() => onShow(itemId)}>
              Open
            </button>
          ))}
        {itemId !== null && asks && (
          <button type="button" className="b p" onClick={() => onShow(itemId)}>
            Answer
          </button>
        )}
        {itemId !== null && actions.includes('undo') && (last.step === 'filed' || doc !== null) && (
          <button
            type="button"
            className="b s"
            aria-disabled={busy ? 'true' : undefined}
            onClick={() => {
              if (busy) return
              void post(
                itemId,
                doc !== null ? `/v1/documents/${doc}/undo` : `/v1/needs-a-look/${itemId}/undo`,
              )
            }}
          >
            Undo
          </button>
        )}
        {itemId !== null && actions.includes('retry') && (
          <button
            type="button"
            className="b s"
            aria-disabled={busy ? 'true' : undefined}
            onClick={() => {
              if (busy) return
              void post(itemId, `/v1/items/${itemId}/retry`)
            }}
          >
            {undone ? 'File it again' : 'Retry'}
          </button>
        )}
        {/* A paper that asks something is thrown away from its question, where its page shows. */}
        {itemId !== null && !asks && actions.includes('discard') && !confirming && (
          <button
            type="button"
            className="b s"
            ref={discardRef}
            aria-disabled={busy ? 'true' : undefined}
            onClick={() => {
              if (!busy) setConfirming(true)
            }}
          >
            Discard
          </button>
        )}
      </div>
      {mine?.refused === true && (
        <p className="region-error activity-note" role="alert">
          {mine.words}
        </p>
      )}
      {/* Today's row turns into "Undone" itself; one from an earlier day stays "Filed". */}
      {mine?.refused === false && !undone && (
        <output className="activity-note hint">{mine.words}</output>
      )}
      {itemId !== null && confirming && (
        <DiscardConfirm
          inDrive={last.file !== null}
          busy={busy}
          onDiscard={() => {
            detailRef.current?.focus()
            setConfirming(false)
            void post(itemId, `/v1/needs-a-look/${itemId}/answer`, {
              kind: 'discard',
              value: 'discard',
              confirm: true,
            })
          }}
          onKeep={() => {
            kept.current = true
            setConfirming(false)
          }}
        />
      )}
    </li>
  )
}

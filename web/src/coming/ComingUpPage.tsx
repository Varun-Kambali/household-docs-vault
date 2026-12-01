// Coming up: what has to be renewed or checked soon, soonest first, under Overdue, This week and
// a heading for each month. Each row can be marked done, snoozed or put in the calendar. An acted
// row leaves the list at once, and one line in a reserved slot under the count says what happened,
// with Undo, for ten seconds. Several actions keep a small stack: the slot shows the latest, and
// Cmd+Z undoes the latest.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import type { ReminderOut } from '../api/types.ts'
import { Region } from '../app/Region.tsx'
import { formatDate } from '../common/format.ts'
import { usePeople } from '../common/usePeople.ts'
import { groupReminders, todayIso } from './dates.ts'
import { LeadSettings } from './LeadSettings.tsx'
import { ReminderRow, type Kind, type Note } from './ReminderRow.tsx'
import { useComingUp } from './useComingUp.ts'

const KEY_ID = /:c(\d+)$/
const SHOWN_MS = 10_000

let noteCounter = 0

// Where the focus goes once the page has drawn: a row (found by a test on the reminder), the
// first row, or the heading. `after` is the read the wish was made against: a row that is not
// there yet (an Undo waiting on its reload) is waited for until a newer read arrives.
type Want =
  | { kind: 'row'; match: (r: ReminderOut) => boolean; after: unknown }
  | { kind: 'first' }
  | { kind: 'heading' }

export function ComingUpPage({ onChanged }: { onChanged: () => void }) {
  const { read, error, reload } = useComingUp()
  const people = usePeople()
  const [notes, setNotes] = useState<Note[]>([])
  // Rows that were acted on, until the next read of the list says what is there.
  const [hiddenAt, setHidden] = useState<{ read: unknown; keys: ReadonlySet<string> }>({
    read: null,
    keys: new Set(),
  })
  const hidden = hiddenAt.read === read ? hiddenAt.keys : new Set<string>()
  const [refusal, setRefusal] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const today = todayIso()

  // What the callbacks below need to see as it is now, not as it was when they were made.
  const readRef = useRef(read)
  const notesRef = useRef(notes)
  const flat = useRef<ReminderOut[]>([])
  const inFlight = useRef(new Set<string>())
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const want = useRef<Want | null>(null)
  const slot = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const hide = useCallback((key: string) => {
    setHidden((have) => {
      const keys = new Set(have.read === readRef.current ? have.keys : [])
      keys.add(key)
      return { read: readRef.current, keys }
    })
  }, [])
  const unhide = useCallback((key: string) => {
    setHidden((have) => {
      const keys = new Set(have.keys)
      keys.delete(key)
      return { read: have.read, keys }
    })
  }, [])

  // One action or undo at a time for each key: a second click, key press or Cmd+Z while the
  // first is on its way is ignored, so it cannot show an error after a success.
  const guard = useCallback(async (key: string, work: () => Promise<void>): Promise<void> => {
    if (inFlight.current.has(key)) return
    inFlight.current.add(key)
    setPending(new Set(inFlight.current))
    try {
      await work()
    } finally {
      inFlight.current.delete(key)
      setPending(new Set(inFlight.current))
    }
  }, [])

  const expire = useCallback((id: number) => {
    timers.current.delete(id)
    const only = notesRef.current.length === 1 && notesRef.current[0]?.id === id
    if (only && slot.current?.contains(document.activeElement)) want.current = { kind: 'first' }
    setNotes((have) => have.filter((n) => n.id !== id))
  }, [])

  const act = useCallback(
    (kind: Kind, r: ReminderOut, until?: string): Promise<void> =>
      guard(r.key, async () => {
        setRefusal(null)
        try {
          if (kind === 'done')
            await api(`/v1/reminders/${encodeURIComponent(r.key)}/done`, { method: 'POST' })
          else if (kind === 'snoozed')
            await api(`/v1/reminders/${encodeURIComponent(r.key)}/snooze`, {
              method: 'POST',
              body: JSON.stringify({ until }),
            })
          else
            await api(`/v1/reminders/custom/${KEY_ID.exec(r.key)?.[1] ?? ''}`, { method: 'DELETE' })
        } catch (reason) {
          setRefusal((reason as Error).message)
          return
        }
        const text =
          kind === 'done'
            ? `Marked done: ${r.title}`
            : kind === 'removed'
              ? `Removed: ${r.title}`
              : `Snoozed to ${formatDate(until)}: ${r.title}`
        noteCounter += 1
        const note: Note = { id: noteCounter, kind, r, text }
        // The focus goes to the row after this one, else the one before, else the heading.
        const at = flat.current.findIndex((x) => x.key === r.key)
        const near = flat.current[at + 1] ?? flat.current[at - 1]
        want.current =
          near === undefined
            ? { kind: 'heading' }
            : { kind: 'row', match: (x) => x.key === near.key, after: undefined }
        hide(r.key)
        setNotes((have) => [...have.filter((n) => n.r.key !== r.key), note])
        timers.current.set(
          note.id,
          setTimeout(() => expire(note.id), SHOWN_MS),
        )
        onChanged()
      }),
    [guard, hide, expire, onChanged],
  )

  const undo = useCallback(
    (note: Note): Promise<void> =>
      guard(`undo:${note.id}`, async () => {
        setRefusal(null)
        try {
          if (note.kind === 'removed')
            await api('/v1/reminders', {
              method: 'POST',
              body: JSON.stringify({ document_id: note.r.document_id, due: note.r.due }),
            })
          else
            await api(`/v1/reminders/${encodeURIComponent(note.r.key)}/state`, {
              method: 'DELETE',
            })
        } catch (reason) {
          setRefusal((reason as Error).message)
          return
        }
        clearTimeout(timers.current.get(note.id))
        timers.current.delete(note.id)
        // The restored row gets the focus. A reminder you added comes back under a new key, so it
        // is found by its document and date once the list has been read again.
        want.current = {
          kind: 'row',
          match:
            note.kind === 'removed'
              ? (x) => x.custom && x.document_id === note.r.document_id && x.due === note.r.due
              : (x) => x.key === note.r.key,
          after: readRef.current,
        }
        if (note.kind !== 'removed') unhide(note.r.key)
        setNotes((have) => have.filter((n) => n.id !== note.id))
        reload()
        onChanged()
      }),
    [guard, unhide, reload, onChanged],
  )

  useEffect(() => {
    const held = timers.current
    return () => {
      for (const timer of held.values()) clearTimeout(timer)
    }
  }, [])

  const shown = read?.list.reminders.filter((r) => !hidden.has(r.key)) ?? []
  const groups = groupReminders(shown, today)
  // Rows whose reminder time has come, counted from what is on screen so an action changes it.
  const needNow = shown.filter((r) => r.fire <= today).length
  const state =
    read === null ? (error !== null ? 'error' : 'loading') : shown.length === 0 ? 'empty' : 'full'

  // Move the focus where the last action wanted it, as soon as the page has drawn.
  useLayoutEffect(() => {
    readRef.current = read
    notesRef.current = notes
    flat.current = groups.flatMap((g) => g.items)
    const wish = want.current
    if (wish === null) return
    const headingEl = () => heading.current
    const titleOf = (key: string | undefined) =>
      [...document.querySelectorAll<HTMLElement>('[data-reminder-row]')]
        .find((row) => row.dataset.reminderRow === key)
        ?.querySelector<HTMLElement>('.reminder-title')
    let target: HTMLElement | null | undefined
    if (wish.kind === 'heading') target = headingEl()
    else if (wish.kind === 'first') target = titleOf(flat.current[0]?.key) ?? headingEl()
    else {
      target = titleOf(flat.current.find(wish.match)?.key)
      if (target === undefined && wish.after !== undefined && wish.after !== read)
        target = headingEl()
      else if (target === undefined && wish.after === undefined) target = headingEl()
    }
    if (target === undefined) return
    want.current = null
    target?.focus()
  })

  // The keyboard: Cmd+Z undoes the last action while its line shows; on a row (focus on its title
  // or one of its actions) the arrows move between rows, D marks it done (removes one you added)
  // and S opens its Snooze menu. Enter on a title is the link itself.
  const last = notes[notes.length - 1]
  // The listener is attached once and calls the latest handler, which is set as the page commits,
  // so a key pressed straight after a render never meets a handler from an earlier one.
  const handler = useRef<(event: KeyboardEvent) => void>(() => undefined)
  useLayoutEffect(() => {
    handler.current = function onKey(event: KeyboardEvent): void {
      const on = event.target instanceof HTMLElement ? event.target : null
      if (
        on !== null &&
        (['INPUT', 'SELECT', 'TEXTAREA'].includes(on.tagName) || on.closest('dialog') !== null)
      )
        return
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() !== 'z' || last === undefined) return
        event.preventDefault()
        void undo(last)
        return
      }
      if (event.altKey || on === null || on.closest('.snooze-menu') !== null) return
      const row = on.closest<HTMLElement>('[data-reminder-row]')
      if (row === null) return
      const key = row.dataset.reminderRow
      const r = shown.find((x) => x.key === key)
      if (r === undefined) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const titles = [...document.querySelectorAll<HTMLElement>('.reminder-title')]
        const at = titles.findIndex((title) => row.contains(title))
        const next = Math.max(
          0,
          Math.min(titles.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)),
        )
        event.preventDefault()
        titles[next]?.focus()
      } else if (event.key.toLowerCase() === 'd') {
        event.preventDefault()
        void act(r.custom ? 'removed' : 'done', r)
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault()
        row.querySelector<HTMLElement>('.snooze > button')?.click()
      }
    }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => handler.current(event)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // The ref is stable, so this runs once.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [])

  return (
    <>
      <h1 tabIndex={-1} ref={heading}>
        Coming up
      </h1>
      {(read !== null || error !== null) && (
        <p className="coming-lead">
          {read !== null && (
            <>
              {shown.length} in the next {read.horizon} days
              {needNow > 0 && needNow < shown.length && (
                <>
                  , {needNow} {needNow === 1 ? 'needs' : 'need'} you now
                </>
              )}
            </>
          )}
          <button type="button" className="link-button" onClick={() => setSettings(true)}>
            Change
          </button>
        </p>
      )}
      <div className="coming-slot" ref={slot}>
        <output className="coming-note">
          {refusal === null && last !== undefined && (
            <>
              <span>{last.text}</span>
              <button type="button" className="link-button" onClick={() => void undo(last)}>
                Undo
              </button>
            </>
          )}
        </output>
        {refusal !== null && (
          <p className="region-error coming-refusal" role="alert">
            {refusal}
          </p>
        )}
      </div>
      {read !== null && error !== null && (
        <p className="region-error coming-refusal" role="alert">
          {error}
        </p>
      )}
      <div className="coming">
        <Region
          state={state}
          what="reminders"
          empty={`Nothing to deal with in the next ${read?.horizon ?? 60} days.`}
          error={error ?? undefined}
        >
          {groups.map((group) => (
            <section key={group.id} className="coming-group" aria-labelledby={`g-${group.id}`}>
              <h2 id={`g-${group.id}`}>{group.heading}</h2>
              <ul className="reminder-rows">
                {group.items.map((r) => (
                  <ReminderRow
                    key={r.key}
                    r={r}
                    today={today}
                    names={r.person_ids.map((id) => people.get(id)).filter((n) => n !== undefined)}
                    busy={pending.has(r.key)}
                    onAct={(kind, row, until) => void act(kind, row, until)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </Region>
        {error !== null && (
          <button type="button" className="button coming-retry" onClick={reload}>
            Try again
          </button>
        )}
      </div>
      <LeadSettings
        open={settings}
        onClose={() => setSettings(false)}
        onSaved={() => {
          reload()
          onChanged()
        }}
      />
    </>
  )
}

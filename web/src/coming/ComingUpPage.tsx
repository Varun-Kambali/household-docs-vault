// Coming up: what has to be renewed or checked soon, soonest first, under Overdue, This week and
// a heading for each month. Each row can be marked done, snoozed or put in the calendar. An acted
// row leaves the list at once, and one line in a reserved slot under the count says what happened,
// with Undo, for ten seconds. Several actions keep a small stack: the slot shows the latest, and
// Cmd+Z undoes the latest.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import type { ReminderOut } from '../api/types.ts'
import { Icon } from '../app/icons.tsx'
import { PhoneThemeSwitch } from '../app/PhoneThemeSwitch.tsx'
import { Region } from '../app/Region.tsx'
import { RemindersSwitch } from '../app/RemindersSwitch.tsx'
import { formatDate } from '../common/format.ts'
import { StatusIcon } from '../common/StatusIcon.tsx'
import { usePhone } from '../common/usePhone.ts'
import { usePersonMarks } from '../common/personColour.ts'
import { useToday } from '../common/useToday.ts'
import { groupReminders } from './dates.ts'
import { LeadSettings } from './LeadSettings.tsx'
import { ReminderRow, type Kind, type Note } from './ReminderRow.tsx'
import { ReminderSheet } from './ReminderSheet.tsx'
import { useComingUp } from './useComingUp.ts'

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
  const people = usePersonMarks()
  const [notes, setNotes] = useState<Note[]>([])
  // Rows that were acted on, until the next read of the list says what is there.
  const [hiddenAt, setHidden] = useState<{ read: unknown; keys: ReadonlySet<string> }>({
    read: null,
    keys: new Set(),
  })
  const hidden = hiddenAt.read === read ? hiddenAt.keys : new Set<string>()
  const [refusal, setRefusal] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  // The key of the reminder the phone's one actions sheet is open for, and whether a tap opened it.
  const [actionsState, setActionsState] = useState<{ key: string; fromTap: boolean } | null>(null)
  const lastTapKey = useRef<string | null>(null)
  const openActions = useCallback((key: string, fromTap: boolean) => {
    lastTapKey.current = fromTap ? key : null
    setActionsState({ key, fromTap })
  }, [])
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const today = useToday()
  const phone = usePhone()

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
          // Remove on a reminder you added is a done mark on its key, like Done: the row stays in
          // the store, so Undo can bring the very same reminder back, even once its date has passed.
          if (kind === 'done' || kind === 'removed')
            await api(`/v1/reminders/${encodeURIComponent(r.key)}/done`, { method: 'POST' })
          else
            await api(`/v1/reminders/${encodeURIComponent(r.key)}/snooze`, {
              method: 'POST',
              body: JSON.stringify({ until }),
            })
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
          await api(`/v1/reminders/${encodeURIComponent(note.r.key)}/state`, {
            method: 'DELETE',
          })
        } catch (reason) {
          setRefusal((reason as Error).message)
          return
        }
        clearTimeout(timers.current.get(note.id))
        timers.current.delete(note.id)
        // The restored row gets the focus, found by its key once the list has been read again.
        want.current = { kind: 'row', match: (x) => x.key === note.r.key, after: readRef.current }
        unhide(note.r.key)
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
  // Looked up in the current list each render: a reminder that has left it has no sheet.
  const actionsFor =
    actionsState === null ? null : (shown.find((r) => r.key === actionsState.key) ?? null)
  if (read !== null && actionsState !== null && actionsFor === null) setActionsState(null)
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
        ?.querySelector<HTMLElement>(phone ? '.reminder-more' : '.reminder-title')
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
  // and S opens its Snooze menu on the Mac, or its actions sheet on a phone. Enter on a title is the link itself.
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
        if (r.locked != null) openActions(r.key, false)
        else void act(r.custom ? 'removed' : 'done', r)
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault()
        // On the Mac the row's Snooze button opens its menu; on a phone S opens the actions sheet.
        if (phone || r.locked != null) openActions(r.key, false)
        else row.querySelector<HTMLElement>('.snooze > button')?.click()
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
    <div className="coming-page">
      <div className="page-head">
        <h1 tabIndex={-1} ref={heading}>
          Coming up
        </h1>
        <PhoneThemeSwitch />
      </div>
      {(read !== null || error !== null) && (
        <div className="coming-lead">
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
          <button type="button" className="b s" onClick={() => setSettings(true)}>
            <Icon name="sliders" />
            <span>Change</span>
          </button>
        </div>
      )}
      <RemindersSwitch />
      <div className="coming-slot" ref={slot}>
        <output className="coming-note">
          {refusal === null && last !== undefined && (
            <>
              <span>{last.text}</span>
              <button type="button" className="b s" onClick={() => void undo(last)}>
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
          state={state === 'empty' ? 'full' : state}
          what="reminders"
          error={error ?? undefined}
        >
          {shown.length === 0 ? (
            <section className="group coming-empty" aria-labelledby="coming-empty-title">
              <div className="group-head">
                <span className="group-tile" data-status="done" aria-hidden="true">
                  <Icon name="cal" />
                </span>
                <h2 id="coming-empty-title">Nothing due</h2>
                <span className="group-count">0</span>
              </div>
              <div className="group-rows">
                <p className="region-empty">
                  Nothing to deal with in the next {read?.horizon ?? 60} days. Add your own from the
                  Remind me link on a list.
                </p>
              </div>
            </section>
          ) : (
            groups.map((group) => (
              <section
                key={group.id}
                className="group coming-group"
                aria-labelledby={`g-${group.id}`}
              >
                <div className="group-head">
                  <span
                    className="group-tile"
                    data-status={group.id === 'overdue' ? 'expired' : 'due'}
                    aria-hidden="true"
                  >
                    {group.id === 'overdue' ? <StatusIcon name="circle-x" /> : <Icon name="cal" />}
                  </span>
                  <h2 id={`g-${group.id}`}>{group.heading}</h2>
                  <span className="group-count">{group.items.length}</span>
                </div>
                <div className="group-rows">
                  <ul className="reminder-rows">
                    {group.items.map((r) => (
                      <ReminderRow
                        key={r.key}
                        r={r}
                        today={today}
                        owners={r.person_ids
                          .map((id) => people.get(id))
                          .filter((m) => m !== undefined)}
                        busy={pending.has(r.key)}
                        onAct={(kind, row, until) => void act(kind, row, until)}
                        onActions={(row) => openActions(row.key, true)}
                      />
                    ))}
                  </ul>
                </div>
              </section>
            ))
          )}
        </Region>
        {error !== null && (
          <button type="button" className="button coming-retry" onClick={reload}>
            Try again
          </button>
        )}
      </div>
      <ReminderSheet
        r={actionsFor}
        today={today}
        busy={actionsFor !== null && pending.has(actionsFor.key)}
        onAct={(kind, row, until) => void act(kind, row, until)}
        onClose={() => setActionsState(null)}
        opener={
          actionsState?.fromTap
            ? () => {
                const key = lastTapKey.current
                if (key === null) return null
                return (
                  Array.from(document.querySelectorAll<HTMLElement>('[data-reminder-row]'))
                    .find((row) => row.dataset.reminderRow === key)
                    ?.querySelector<HTMLElement>('.reminder-more') ?? null
                )
              }
            : undefined
        }
      />
      <LeadSettings
        open={settings}
        onClose={() => setSettings(false)}
        onSaved={() => {
          reload()
          onChanged()
        }}
      />
    </div>
  )
}

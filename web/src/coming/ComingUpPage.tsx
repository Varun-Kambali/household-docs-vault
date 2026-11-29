// Coming up: what has to be renewed or checked soon, soonest first, under Overdue, This week and
// a heading for each month. Each row can be marked done, snoozed or put in the calendar. Acting on
// a row never makes it vanish: it keeps its place with one line saying what happened and Undo for
// ten seconds, and only then leaves the list.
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

let noteCounter = 0

export function ComingUpPage({ onChanged }: { onChanged: () => void }) {
  const { read, error, reload } = useComingUp()
  const people = usePeople()
  const [notes, setNotes] = useState<Note[]>([])
  // Rows whose line has run out, until the next read of the list says what is there.
  const [goneAt, setGone] = useState<{ read: unknown; keys: ReadonlySet<string> }>({
    read: null,
    keys: new Set(),
  })
  const gone = goneAt.read === read ? goneAt.keys : new Set<string>()
  const [refusal, setRefusal] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const today = todayIso()

  const hide = useCallback(
    (key: string) =>
      setGone((have) => ({
        read,
        keys: new Set(have.read === read ? have.keys : []).add(key),
      })),
    [read],
  )

  const act = useCallback(
    async (kind: Kind, r: ReminderOut, until?: string): Promise<void> => {
      setRefusal(null)
      const title = r.title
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
          ? `Marked done: ${title}`
          : kind === 'removed'
            ? `Removed: ${title}`
            : `Snoozed to ${formatDate(until)}: ${title}`
      noteCounter += 1
      const note: Note = { id: noteCounter, kind, r, text }
      setNotes((have) => [...have.filter((n) => n.r.key !== r.key), note])
      onChanged()
    },
    [onChanged],
  )

  const undo = useCallback(
    async (note: Note): Promise<void> => {
      setRefusal(null)
      try {
        if (note.kind === 'removed') {
          await api('/v1/reminders', {
            method: 'POST',
            body: JSON.stringify({ document_id: note.r.document_id, due: note.r.due }),
          })
          hide(note.r.key)
          reload()
        } else {
          await api(`/v1/reminders/${encodeURIComponent(note.r.key)}/state`, { method: 'DELETE' })
        }
      } catch (reason) {
        setRefusal((reason as Error).message)
        return
      }
      setNotes((have) => have.filter((n) => n.id !== note.id))
      onChanged()
    },
    [onChanged, reload, hide],
  )

  const expire = useCallback(
    (note: Note) => {
      setNotes((have) => have.filter((n) => n.id !== note.id))
      hide(note.r.key)
    },
    [hide],
  )

  const shown = read?.list.reminders.filter((r) => !gone.has(r.key)) ?? []
  const groups = groupReminders(shown, today)
  const state =
    read === null ? (error !== null ? 'error' : 'loading') : shown.length === 0 ? 'empty' : 'full'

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
      } else if (notes.every((n) => n.r.key !== r.key)) {
        if (event.key === 'd') {
          event.preventDefault()
          void act(r.custom ? 'removed' : 'done', r)
        } else if (event.key === 's') {
          event.preventDefault()
          row.querySelector<HTMLElement>('.snooze > button')?.click()
        }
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
      <h1 tabIndex={-1}>Coming up</h1>
      {read !== null && (
        <p className="coming-lead">
          {shown.length} in the next {read.horizon} days
          <button type="button" className="link-button" onClick={() => setSettings(true)}>
            Change
          </button>
        </p>
      )}
      {refusal !== null && (
        <p className="region-error coming-refusal" role="alert">
          {refusal}
        </p>
      )}
      {read !== null && error !== null && (
        <p className="region-error coming-refusal" role="alert">
          {error}
        </p>
      )}
      <div className="coming">
        <Region
          state={state}
          what="reminders"
          empty={`Nothing due in the next ${read?.horizon ?? 60} days.`}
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
                    note={notes.find((n) => n.r.key === r.key)}
                    onAct={(kind, row, until) => void act(kind, row, until)}
                    onUndo={(note) => void undo(note)}
                    onExpire={expire}
                  />
                ))}
              </ul>
            </section>
          ))}
        </Region>
        {state === 'error' && (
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

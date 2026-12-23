// Where the paper original is kept, and where the login is: two short notes on a document, edited
// here and nowhere else (D-020), so a note has one place to change. A note saves when the field
// loses focus or on Enter, and "Saved" shows for a moment. A card number is refused by the API; its
// sentence shows beside the field, and the field keeps what was typed so nothing is lost.
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { NotesOut } from '../api/types.ts'

const MAX = 200
const NEAR = 20 // the count of characters left shows once this few remain
const SAVED_MS = 2500
const LOGIN_HINT = 'Say where it is kept, such as your password manager. Never type the password.'

type Field = 'paper' | 'login'
const LABELS: Record<Field, string> = {
  paper: 'Where the paper is',
  login: 'Where the login is',
}

export function NotesEditor({
  documentId,
  readOnly = false,
}: {
  documentId: string
  readOnly?: boolean // someone else's paper: the notes are there to read
}) {
  return <Editor key={documentId} documentId={documentId} readOnly={readOnly} />
}

function Editor({ documentId, readOnly }: { documentId: string; readOnly: boolean }) {
  const [draft, setDraft] = useState<NotesOut | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refusals, setRefusals] = useState<Partial<Record<Field, string>>>({})
  const [flash, setFlash] = useState(false)
  const [round, setRound] = useState(0)
  // What the API holds as far as this editor knows: the last read or successful save. A save
  // sends the changed field and, for the other, this value, never text that is unsaved or refused.
  const saved = useRef<NotesOut | null>(null)
  const latest = useRef<NotesOut | null>(null)
  // The text each field was last refused with: it is not sent again until the text changes.
  const refused = useRef<Partial<Record<Field, string>>>({})
  // Saves run one after another, so an earlier one can never finish after a later one.
  const queue = useRef<Promise<void>>(Promise.resolve())
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const id = useId()

  useEffect(() => {
    const controller = new AbortController()
    api<NotesOut>(`/v1/documents/${encodeURIComponent(documentId)}/notes`, {
      signal: controller.signal,
    })
      .then((notes) => {
        saved.current = notes
        latest.current = notes
        setError(null)
        setDraft(notes)
      })
      .catch((reason: unknown) => {
        if (!isAbort(reason)) setError((reason as Error).message)
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [documentId, round])

  useEffect(() => () => clearTimeout(timer.current), [])

  const run = useCallback(
    async (field: Field): Promise<void> => {
      const have = saved.current
      const value = latest.current?.[field]
      if (have === null || value === undefined || value === have[field]) return
      if (refused.current[field] === value) return
      const body = { ...have, [field]: value }
      setRefusals((now) => ({ ...now, [field]: undefined }))
      try {
        await api<NotesOut>(`/v1/documents/${encodeURIComponent(documentId)}/notes`, {
          method: 'PUT',
          body: JSON.stringify(body),
        })
        saved.current = body
        refused.current[field] = undefined
        setFlash(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setFlash(false), SAVED_MS)
      } catch (reason) {
        // Only the text still in the field was refused; if it moved on, a newer save speaks.
        if (latest.current?.[field] !== value) return
        refused.current[field] = value
        setFlash(false)
        setRefusals((now) => ({ ...now, [field]: (reason as Error).message }))
      }
    },
    [documentId],
  )

  const save = useCallback(
    (field: Field): Promise<void> => {
      queue.current = queue.current.then(() => run(field))
      return queue.current
    },
    [run],
  )

  function change(field: Field, value: string): void {
    if (draft === null) return
    const next = { ...draft, [field]: value }
    latest.current = next
    setDraft(next)
    if (refusals[field] !== undefined && value !== refused.current[field]) {
      setRefusals((now) => ({ ...now, [field]: undefined }))
    }
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>, field: Field): void {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    void save(field)
  }

  if (error !== null) {
    return (
      <div className="notes">
        <p className="region-error" role="alert">
          {error}
        </p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setError(null)
            setRound((n) => n + 1)
          }}
        >
          Try again
        </button>
      </div>
    )
  }
  if (draft === null) return <p className="hint notes">Loading the notes</p>
  if (readOnly)
    return (
      <dl className="notes notes-read">
        {(['paper', 'login'] as const).map((field) => (
          <div className="notes-field" key={field}>
            <dt>{LABELS[field]}</dt>
            <dd>{draft[field] === '' ? 'No note yet' : draft[field]}</dd>
          </div>
        ))}
      </dl>
    )

  return (
    <fieldset className="notes">
      <legend className="visually-hidden">Where it is kept</legend>
      {(['paper', 'login'] as const).map((field) => {
        const left = MAX - draft[field].length
        const near = left <= NEAR
        const refusal = refusals[field]
        const isRefused = refusal !== undefined
        const describedBy = [
          field === 'login' ? `${id}-login-hint` : null,
          near ? `${id}-${field}-left` : null,
          isRefused ? `${id}-${field}-refused` : null,
        ]
          .filter((part) => part !== null)
          .join(' ')
        return (
          <div className="notes-field" key={field}>
            <label htmlFor={`${id}-${field}`}>{LABELS[field]}</label>
            <input
              id={`${id}-${field}`}
              type="text"
              className="prompt"
              maxLength={MAX}
              value={draft[field]}
              aria-invalid={isRefused || undefined}
              aria-describedby={describedBy === '' ? undefined : describedBy}
              onChange={(event) => change(field, event.target.value)}
              onKeyDown={(event) => onKey(event, field)}
              onBlur={() => void save(field)}
            />
            {field === 'login' && (
              <p className="hint notes-hint" id={`${id}-login-hint`}>
                {LOGIN_HINT}
              </p>
            )}
            {near && (
              <p className="hint notes-left" id={`${id}-${field}-left`}>
                {left} {left === 1 ? 'character' : 'characters'} left
              </p>
            )}
            {isRefused && (
              <p className="region-error" role="alert" id={`${id}-${field}-refused`}>
                {refusal}
              </p>
            )}
          </div>
        )
      })}
      <p className="hint">Each box saves by itself when you leave it.</p>
      <output className="notes-saved">{flash ? 'Saved' : ''}</output>
    </fieldset>
  )
}

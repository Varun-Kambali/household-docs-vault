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

type Field = 'paper' | 'login'
const LABELS: Record<Field, string> = {
  paper: 'Where the paper is',
  login: 'Where the login is',
}
const same = (a: NotesOut, b: NotesOut) => a.paper === b.paper && a.login === b.login

export function NotesEditor({ documentId }: { documentId: string }) {
  return <Editor key={documentId} documentId={documentId} />
}

function Editor({ documentId }: { documentId: string }) {
  const [draft, setDraft] = useState<NotesOut | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<{ field: Field; text: string } | null>(null)
  const [flash, setFlash] = useState(false)
  const [round, setRound] = useState(0)
  // What the API holds, or has been sent and not yet refused: the next save sends only a change.
  const sent = useRef<NotesOut | null>(null)
  const latest = useRef<NotesOut | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const id = useId()

  useEffect(() => {
    const controller = new AbortController()
    api<NotesOut>(`/v1/documents/${encodeURIComponent(documentId)}/notes`, {
      signal: controller.signal,
    })
      .then((notes) => {
        sent.current = notes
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

  const save = useCallback(
    async (field: Field): Promise<void> => {
      const next = latest.current
      const before = sent.current
      if (next === null || before === null || same(next, before)) return
      sent.current = next
      setRefusal(null)
      try {
        await api<NotesOut>(`/v1/documents/${encodeURIComponent(documentId)}/notes`, {
          method: 'PUT',
          body: JSON.stringify(next),
        })
        setFlash(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setFlash(false), SAVED_MS)
      } catch (reason) {
        sent.current = before
        setFlash(false)
        setRefusal({ field, text: (reason as Error).message })
      }
    },
    [documentId],
  )

  function change(field: Field, value: string): void {
    if (draft === null) return
    const next = { ...draft, [field]: value }
    latest.current = next
    setDraft(next)
    if (refusal?.field === field) setRefusal(null)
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

  return (
    <fieldset className="notes">
      <legend className="visually-hidden">Where it is kept</legend>
      {(['paper', 'login'] as const).map((field) => {
        const left = MAX - draft[field].length
        const near = left <= NEAR
        const refused = refusal?.field === field
        const describedBy = [
          near ? `${id}-${field}-left` : null,
          refused ? `${id}-${field}-refused` : null,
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
              aria-invalid={refused || undefined}
              aria-describedby={describedBy === '' ? undefined : describedBy}
              onChange={(event) => change(field, event.target.value)}
              onKeyDown={(event) => onKey(event, field)}
              onBlur={() => void save(field)}
            />
            {near && (
              <p className="hint notes-left" id={`${id}-${field}-left`}>
                {left} {left === 1 ? 'character' : 'characters'} left
              </p>
            )}
            {refused && (
              <p className="region-error" role="alert" id={`${id}-${field}-refused`}>
                {refusal.text}
              </p>
            )}
          </div>
        )
      })}
      <output className="notes-saved">{flash ? 'Saved' : ''}</output>
    </fieldset>
  )
}

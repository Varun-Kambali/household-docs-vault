// "Edit checklist": the kinds of paper this person (or Home) should have on file, as checkbox rows
// grouped by area, and how many days ahead counts as "running out" for every page. Saving writes
// both settings and asks the page to read itself again once the checklist is saved. The PDF follows at the next filing or
// the nightly run, and the dialog says so.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { ChecklistOut, SummarySettingsIO } from '../api/types.ts'
import { AREAS } from '../app/areas.ts'
import { Region } from '../app/Region.tsx'
import { Dialog } from '../common/Dialog.tsx'
import { Locked } from '../common/Locked.tsx'
import { typeLabel } from '../common/labels.ts'
import { TYPES_BY_AREA } from '../common/typeAreas.ts'

const BAD_WINDOW = 'Running out can look ahead between 7 and 365 days.'
const EMPTY_ON_FILE: ReadonlySet<string> = new Set()

type Read = { checklist: Record<string, string[]>; days: string }

export function ChecklistDialog({
  open,
  personId,
  personName,
  onFile = EMPTY_ON_FILE,
  locked = null,
  onClose,
  onSaved,
}: {
  open: boolean
  personId: string
  personName: string
  onFile?: ReadonlySet<string>
  locked?: string | null // why this phone may not change it; it can still be read
  onClose: () => void
  onSaved: () => void
}) {
  return (
    <Dialog open={open} title={`Expected papers for ${personName}`} onClose={onClose}>
      <Form
        personId={personId}
        onFile={onFile}
        locked={locked}
        onClose={onClose}
        onSaved={onSaved}
      />
    </Dialog>
  )
}

function Form({
  personId,
  onFile,
  locked,
  onClose,
  onSaved,
}: {
  personId: string
  onFile: ReadonlySet<string>
  locked: string | null
  onClose: () => void
  onSaved: () => void
}) {
  const baseId = useId()
  const [read, setRead] = useState<Read | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [days, setDays] = useState('60')
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [round, setRound] = useState(0)
  const onFileRef = useRef(onFile)
  const editedRef = useRef(false)

  useEffect(() => {
    onFileRef.current = onFile
  }, [onFile])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    editedRef.current = false
    Promise.all([
      api<ChecklistOut>('/v1/settings/checklist', { signal }),
      api<SummarySettingsIO>('/v1/settings/summary', { signal }),
    ])
      .then(([list, window]) => {
        setError(null)
        setRead({ checklist: list.checklist, days: String(window.window_days) })
        setTicked(new Set([...(list.checklist[personId] ?? []), ...onFileRef.current]))
        setDays(String(window.window_days))
      })
      .catch((reason: unknown) => {
        if (!isAbort(reason)) setError((reason as Error).message)
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [personId, round])

  // If the person's summary finishes loading after the checklist read arrived, include its kinds
  // while the user has not toggled anything yet.
  useEffect(() => {
    if (read === null || editedRef.current || onFile.size === 0) return
    setTicked((have) => {
      let missing = false
      for (const kind of onFile) {
        if (!have.has(kind)) {
          missing = true
          break
        }
      }
      if (!missing) return have
      return new Set([...have, ...onFile])
    })
  }, [read, onFile])

  function toggle(kind: string): void {
    editedRef.current = true
    setProblem(null)
    setTicked((have) => {
      const next = new Set(have)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (read === null || busy) return
    const window = Number(days)
    if (days.trim() === '' || !Number.isInteger(window) || window < 7 || window > 365) {
      setProblem(BAD_WINDOW)
      return
    }
    // The types go out in the vault's own order, and the other people's lists are sent back as
    // they were: the API replaces the whole map.
    const mine = Object.values(TYPES_BY_AREA)
      .flat()
      .filter((kind) => ticked.has(kind))
    setBusy(true)
    setProblem(null)
    const checklist = { ...read.checklist, [personId]: mine }
    try {
      await api<ChecklistOut>('/v1/settings/checklist', {
        method: 'PUT',
        body: JSON.stringify({ checklist }),
      })
    } catch (reason) {
      setProblem((reason as Error).message)
      setBusy(false)
      return
    }
    // The checklist is saved from here on: the page reads itself again whatever happens next, and a
    // second try starts from what was saved.
    setRead({ ...read, checklist })
    onSaved()
    try {
      await api<SummarySettingsIO>('/v1/settings/summary', {
        method: 'PUT',
        body: JSON.stringify({ window_days: window }),
      })
      onClose()
    } catch (reason) {
      setProblem(
        `The checklist was saved, but the running-out window was not: ${(reason as Error).message}`,
      )
      setBusy(false)
    }
  }

  const state = error !== null ? 'error' : read === null ? 'loading' : 'full'
  return (
    <>
      <Region state={state} what="the checklist" error={error ?? undefined}>
        {read !== null && (
          <form
            className="dialog-form check-form"
            onSubmit={(event) => void save(event)}
            noValidate
          >
            <div className="check-areas">
              {AREAS.map((area) => (
                <fieldset key={area.id} className="check-area">
                  <legend>{area.label}</legend>
                  {(TYPES_BY_AREA[area.id] ?? []).map((kind) => {
                    const has = onFile.has(kind)
                    const label = typeLabel(kind)
                    const noteId = `${baseId}-${kind}`
                    return (
                      <label key={kind} className="check-row">
                        <input
                          type="checkbox"
                          checked={ticked.has(kind)}
                          aria-label={label}
                          aria-describedby={has ? noteId : undefined}
                          disabled={locked !== null}
                          onChange={() => toggle(kind)}
                        />
                        <span>{label}</span>
                        {has && (
                          <span id={noteId} className="hint check-note">
                            On file
                          </span>
                        )}
                      </label>
                    )
                  })}
                </fieldset>
              ))}
            </div>
            <label className="field-row">
              <span>
                Count a paper as running out this many days before its date (for everyone)
              </span>
              <input
                type="number"
                className="lead-number"
                inputMode="numeric"
                min={7}
                max={365}
                value={days}
                disabled={locked !== null}
                onChange={(event) => {
                  setProblem(null)
                  setDays(event.target.value)
                }}
              />
            </label>
            <p className="hint">The PDF updates at the next filing or tonight.</p>
            {problem !== null && (
              <p className="region-error" role="alert">
                {problem}
              </p>
            )}
            {locked !== null && <Locked why={locked} />}
            <div className="actions">
              {locked === null && (
                <button type="submit" className="button button-primary" disabled={busy}>
                  {busy ? 'Saving' : 'Save'}
                </button>
              )}
              <button type="button" className="button" onClick={onClose}>
                {locked === null ? 'Cancel' : 'Close'}
              </button>
            </div>
          </form>
        )}
      </Region>
      {state === 'error' && (
        <div className="actions">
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
      )}
    </>
  )
}

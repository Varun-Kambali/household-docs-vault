// "Edit checklist": the kinds of paper this person (or Home) should have on file, as checkbox rows
// grouped by area, and how many days ahead counts as "running out" for every page. Saving writes
// both settings and asks the page to read itself again once the checklist is saved. The PDF follows at the next filing or
// the nightly run, and the dialog says so.
import { useEffect, useState, type FormEvent } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { ChecklistOut, SummarySettingsIO } from '../api/types.ts'
import { AREAS } from '../app/areas.ts'
import { Region } from '../app/Region.tsx'
import { Dialog } from '../common/Dialog.tsx'
import { typeLabel } from '../common/labels.ts'
import { TYPES_BY_AREA } from '../common/typeAreas.ts'

const BAD_WINDOW = 'Running out can look ahead between 7 and 365 days.'

type Read = { checklist: Record<string, string[]>; days: string }

export function ChecklistDialog({
  open,
  personId,
  personName,
  onClose,
  onSaved,
}: {
  open: boolean
  personId: string
  personName: string
  onClose: () => void
  onSaved: () => void
}) {
  return (
    <Dialog open={open} title={`Expected papers for ${personName}`} onClose={onClose}>
      <Form personId={personId} onClose={onClose} onSaved={onSaved} />
    </Dialog>
  )
}

function Form({
  personId,
  onClose,
  onSaved,
}: {
  personId: string
  onClose: () => void
  onSaved: () => void
}) {
  const [read, setRead] = useState<Read | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [days, setDays] = useState('60')
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [round, setRound] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    Promise.all([
      api<ChecklistOut>('/v1/settings/checklist', { signal }),
      api<SummarySettingsIO>('/v1/settings/summary', { signal }),
    ])
      .then(([list, window]) => {
        setError(null)
        setRead({ checklist: list.checklist, days: String(window.window_days) })
        setTicked(new Set(list.checklist[personId] ?? []))
        setDays(String(window.window_days))
      })
      .catch((reason: unknown) => {
        if (!isAbort(reason)) setError((reason as Error).message)
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [personId, round])

  function toggle(kind: string): void {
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
            <label className="field-row">
              <span>Count a paper as running out this many days before its date</span>
              <input
                type="number"
                className="lead-number"
                inputMode="numeric"
                min={7}
                max={365}
                aria-label="Days before a date that count as running out"
                value={days}
                onChange={(event) => {
                  setProblem(null)
                  setDays(event.target.value)
                }}
              />
            </label>
            <div className="check-areas">
              {AREAS.map((area) => (
                <fieldset key={area.id} className="check-area">
                  <legend>{area.label}</legend>
                  {(TYPES_BY_AREA[area.id] ?? []).map((kind) => (
                    <label key={kind} className="check-row">
                      <input
                        type="checkbox"
                        checked={ticked.has(kind)}
                        onChange={() => toggle(kind)}
                      />
                      <span>{typeLabel(kind)}</span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
            <p className="hint">The PDF updates at the next filing or tonight.</p>
            {problem !== null && (
              <p className="region-error" role="alert">
                {problem}
              </p>
            )}
            <div className="actions">
              <button type="submit" className="button button-primary" disabled={busy}>
                {busy ? 'Saving' : 'Save'}
              </button>
              <button type="button" className="button" onClick={onClose}>
                Cancel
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

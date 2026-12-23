// "Change" on Coming up: how far ahead the list looks, and how long before a due date each kind of
// reminder first shows ("60 days before", "9 months before"). Every rule is sent on Save, because
// the API replaces the whole map. The dialog's contents exist only while it is open.
import { useEffect, useState, type FormEvent } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { LeadIn, ReminderSettingsOut } from '../api/types.ts'
import { Region } from '../app/Region.tsx'
import { Dialog } from '../common/Dialog.tsx'
import { Locked } from '../common/Locked.tsx'

const RULE_LABELS: Record<string, string> = {
  policy_renewal: 'Insurance policy renewal',
  premium_due: 'Insurance premium',
  warranty_end: 'Warranty ending',
  period_end: 'Extended warranty or service plan ending',
  passport_expiry: 'Passport',
  licence_rc_puc: 'Licence, registration, pollution certificate or FASTag',
  rent_end: 'Rent agreement ending',
  card_expiry: 'Card expiring',
  card_payment_due: 'Card payment',
  next_checkup: 'Next checkup',
}

const MAX_LEADS = 6 // the API's limit per rule
const LIMITS = { days: 400, months: 24 }
const BAD_NUMBERS =
  'Check the numbers: the list can look ahead between 7 and 365 days, a reminder can come up to 400 days or 24 months before.'

type Unit = 'days' | 'months'
type Row = { n: string; unit: Unit }

const label = (rule: string) => RULE_LABELS[rule] ?? rule.replaceAll('_', ' ')

function toRow(lead: LeadIn): Row {
  return lead.months != null
    ? { n: String(lead.months), unit: 'months' }
    : { n: String(lead.days ?? 0), unit: 'days' }
}

export function LeadSettings({
  open,
  onClose,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
}) {
  return (
    <Dialog open={open} title="Reminder times" onClose={onClose}>
      <Form onClose={onClose} onSaved={onSaved} />
    </Dialog>
  )
}

function Form({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [read, setRead] = useState<{ rules: Record<string, Row[]>; horizon: string } | null>(null)
  const [locked, setLocked] = useState<string | null>(null) // why this phone may only read them
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [round, setRound] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    api<ReminderSettingsOut>('/v1/settings/reminders', { signal: controller.signal })
      .then((s) => {
        setError(null)
        setLocked(s.locked ?? null)
        setRead({
          horizon: String(s.horizon_days),
          rules: Object.fromEntries(
            Object.entries(s.leads).map(([rule, leads]) => [rule, leads.map(toRow)]),
          ),
        })
      })
      .catch((reason: unknown) => {
        if (!isAbort(reason)) setError((reason as Error).message)
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [round])

  function change(rule: string, rows: Row[]): void {
    setProblem(null)
    setRead((was) => (was === null ? was : { ...was, rules: { ...was.rules, [rule]: rows } }))
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (read === null) return
    const horizon = Number(read.horizon)
    const leads: Record<string, LeadIn[]> = {}
    for (const [rule, rows] of Object.entries(read.rules)) {
      const out: LeadIn[] = []
      for (const row of rows) {
        const n = Number(row.n)
        if (row.n.trim() === '' || !Number.isInteger(n) || n < 0 || n > LIMITS[row.unit]) {
          setProblem(BAD_NUMBERS)
          return
        }
        out.push(row.unit === 'days' ? { days: n } : { months: n })
      }
      leads[rule] = out
    }
    if (!Number.isInteger(horizon) || horizon < 7 || horizon > 365) {
      setProblem(BAD_NUMBERS)
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      await api<ReminderSettingsOut>('/v1/settings/reminders', {
        method: 'PUT',
        body: JSON.stringify({ leads, horizon_days: horizon }),
      })
      onSaved()
      onClose()
    } catch (reason) {
      setProblem((reason as Error).message)
      setBusy(false)
    }
  }

  const state = error !== null ? 'error' : read === null ? 'loading' : 'full'
  return (
    <>
      <Region state={state} what="the reminder times" error={error ?? undefined}>
        {read !== null && (
          <form className="dialog-form lead-form" onSubmit={(event) => void save(event)} noValidate>
            {locked !== null && <Locked why={locked} />}
            <label className="field-row">
              <span>Show reminders for the next</span>
              <span className="lead-line">
                <input
                  type="number"
                  className="lead-number"
                  inputMode="numeric"
                  min={7}
                  max={365}
                  aria-label="Show reminders for the next"
                  value={read.horizon}
                  disabled={locked !== null}
                  onChange={(event) => {
                    setProblem(null)
                    setRead({ ...read, horizon: event.target.value })
                  }}
                />
                <span>days</span>
              </span>
            </label>
            {Object.entries(read.rules).map(([rule, rows]) => (
              <fieldset key={rule} className="lead-rule" disabled={locked !== null}>
                <legend>{label(rule)}</legend>
                {rows.map((row, at) => (
                  <div key={at} className="lead-line">
                    <span className="lead-controls">
                      <input
                        type="number"
                        className="lead-number"
                        inputMode="numeric"
                        min={0}
                        aria-label={`${label(rule)}, reminder ${at + 1}: number`}
                        value={row.n}
                        onChange={(event) =>
                          change(
                            rule,
                            rows.map((x, i) => (i === at ? { ...x, n: event.target.value } : x)),
                          )
                        }
                      />
                      <select
                        className="sentence-select"
                        aria-label={`${label(rule)}, reminder ${at + 1}: unit`}
                        value={row.unit}
                        onChange={(event) =>
                          change(
                            rule,
                            rows.map((x, i) =>
                              i === at ? { ...x, unit: event.target.value as Unit } : x,
                            ),
                          )
                        }
                      >
                        <option value="days">days before</option>
                        <option value="months">months before</option>
                      </select>
                      {locked === null && (
                        <button
                          type="button"
                          className="b s"
                          disabled={rows.length === 1}
                          aria-describedby={rows.length === 1 ? `${rule}-keep` : undefined}
                          aria-label={`Remove reminder ${at + 1} of ${label(rule)}`}
                          onClick={() =>
                            change(
                              rule,
                              rows.filter((_, i) => i !== at),
                            )
                          }
                        >
                          Remove
                        </button>
                      )}
                    </span>
                    {locked === null && rows.length === 1 && (
                      <span className="lead-why" id={`${rule}-keep`}>
                        Keep at least one
                      </span>
                    )}
                  </div>
                ))}
                {locked === null && rows.length < MAX_LEADS && (
                  <button
                    type="button"
                    className="b s lead-add"
                    aria-label={`Add a reminder to ${label(rule)}`}
                    onClick={() => {
                      const last = rows[rows.length - 1]
                      const next =
                        last?.unit === 'months'
                          ? { n: '1', unit: 'months' as Unit }
                          : { n: '30', unit: 'days' as Unit }
                      change(rule, [...rows, next])
                    }}
                  >
                    Add a reminder
                  </button>
                )}
              </fieldset>
            ))}
            {problem !== null && (
              <p className="region-error" role="alert">
                {problem}
              </p>
            )}
            <div className="actions">
              {locked === null && (
                <button type="submit" className="button button-primary" disabled={busy}>
                  Save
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

// Sheet for revealing a card's number, expiry and CVV. Asks for the master password every time,
// clears the password field after every try, and clears the revealed values at 30 s, on hide, or
// on close.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { Icon } from '../app/icons.tsx'
import { Sheet } from '../common/Sheet.tsx'
import { StatusIcon } from '../common/StatusIcon.tsx'
import {
  REVEAL_TEXT,
  compactCardNumber,
  groupCardNumber,
  useSecretReveal,
} from './useSecretReveal.ts'

export function RevealSheet({
  documentId,
  open,
  onClose,
  opener,
}: {
  documentId: string
  open: boolean
  onClose: () => void
  opener?: () => HTMLElement | null
}) {
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const reveal = useSecretReveal(documentId, () => {
    setPassword('')
    setShown(false)
  })
  const field = useRef<HTMLInputElement>(null)
  const valuesGroup = useRef<HTMLDivElement>(null)
  const inputId = useId()
  const problemId = useId()

  // Keyed on whether the hidden note is showing, not on the note itself: a Copy changes the note,
  // and focus must stay on the Copy button the person just pressed.
  const hiddenNote = reveal.statusNote === REVEAL_TEXT.hiddenStatus
  useEffect(() => {
    if (!open) return
    if (reveal.secret !== null) {
      valuesGroup.current?.focus()
    } else if (hiddenNote) {
      field.current?.focus()
    }
  }, [open, reveal.secret, hiddenNote])

  function handleClose(): void {
    reveal.reset()
    setPassword('')
    setShown(false)
    onClose()
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (reveal.busy || reveal.waiting) return
    const typed = password
    setPassword('')
    const ok = await reveal.submit(typed)
    if (ok) {
      setShown(false)
    } else {
      field.current?.focus()
    }
  }

  return (
    <Sheet open={open} title={REVEAL_TEXT.title} onClose={handleClose} opener={opener}>
      <div className="card-secret-sheet">
        {reveal.secret === null ? (
          <form className="card-secret-form" onSubmit={(event) => void submit(event)}>
            {/* Password managers index by username; keep this separate from "Arca household". */}
            <input
              className="visually-hidden"
              type="text"
              name="username"
              autoComplete="username"
              value={REVEAL_TEXT.secretsUsername}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
            />
            <div className="field-row">
              <label htmlFor={inputId}>{REVEAL_TEXT.passwordLabel}</label>
              <div className="card-secret-control">
                <input
                  id={inputId}
                  ref={field}
                  className="prompt"
                  type={shown ? 'text' : 'password'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  name="password"
                  autoComplete="current-password"
                  enterKeyHint="go"
                  spellCheck={false}
                  required
                  data-autofocus=""
                  aria-invalid={reveal.problem !== null && !reveal.waiting}
                  aria-describedby={reveal.problem === null ? undefined : problemId}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  className="button card-secret-toggle"
                  aria-label={REVEAL_TEXT.showPassword}
                  aria-pressed={shown}
                  onClick={() => setShown((was) => !was)}
                >
                  <Icon name={shown ? 'eyeOff' : 'eye'} />
                </button>
              </div>
            </div>
            <div id={problemId} role="alert" className="card-secret-problem">
              {reveal.problem !== null && (
                <>
                  <StatusIcon name="circle-x" />
                  {reveal.problem}
                </>
              )}
            </div>
            <button
              className="button button-primary card-secret-submit"
              type="submit"
              disabled={reveal.busy || reveal.waiting}
            >
              {REVEAL_TEXT.submit}
            </button>
          </form>
        ) : (
          <div className="card-secret-details" ref={valuesGroup} tabIndex={-1}>
            <dl className="card-secret-fields">
              <div className="card-secret-row">
                <dt>{REVEAL_TEXT.numberLabel}</dt>
                <dd className="card-secret-dd">
                  <span className="card-secret-value card-secret-number">
                    {groupCardNumber(reveal.secret.number)}
                  </span>
                  <button
                    type="button"
                    className="button card-secret-copy"
                    aria-label={`Copy ${REVEAL_TEXT.numberLabel.toLowerCase()}`}
                    onClick={() => void reveal.copyValue(compactCardNumber(reveal.secret!.number))}
                  >
                    {REVEAL_TEXT.copy}
                  </button>
                </dd>
              </div>
              <div className="card-secret-row">
                <dt>{REVEAL_TEXT.expiryLabel}</dt>
                <dd className="card-secret-dd">
                  <span className="card-secret-value">
                    {reveal.secret.expiry !== '' ? reveal.secret.expiry : REVEAL_TEXT.notStored}
                  </span>
                  {reveal.secret.expiry !== '' && (
                    <button
                      type="button"
                      className="button card-secret-copy"
                      aria-label={`Copy ${REVEAL_TEXT.expiryLabel.toLowerCase()}`}
                      onClick={() => void reveal.copyValue(reveal.secret!.expiry)}
                    >
                      {REVEAL_TEXT.copy}
                    </button>
                  )}
                </dd>
              </div>
              <div className="card-secret-row">
                <dt>{REVEAL_TEXT.cvvLabel}</dt>
                <dd className="card-secret-dd">
                  <span className="card-secret-value">
                    {(reveal.secret.cvv ?? '') !== '' ? reveal.secret.cvv : REVEAL_TEXT.notStored}
                  </span>
                  {(reveal.secret.cvv ?? '') !== '' && (
                    <button
                      type="button"
                      className="button card-secret-copy"
                      aria-label={`Copy ${REVEAL_TEXT.cvvLabel}`}
                      onClick={() => void reveal.copyValue(reveal.secret!.cvv!)}
                    >
                      {REVEAL_TEXT.copy}
                    </button>
                  )}
                </dd>
              </div>
            </dl>
            <p className="card-secret-countdown">{REVEAL_TEXT.hiddenIn(reveal.secondsLeft)}</p>
          </div>
        )}
        {reveal.copyError !== null && (
          <p className="region-error card-secret-copied" role="alert">
            {reveal.copyError}
          </p>
        )}
        <output className="hint card-secret-status">{reveal.statusNote}</output>
      </div>
    </Sheet>
  )
}

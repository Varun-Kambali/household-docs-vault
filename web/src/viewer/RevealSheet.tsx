// Sheet for revealing a card's number, expiry and CVV. Asks for the master password every time,
// clears the password field after every try, and clears the revealed values at 30 s or on close.
import { useId, useRef, useState, type FormEvent } from 'react'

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
}: {
  documentId: string
  open: boolean
  onClose: () => void
}) {
  const reveal = useSecretReveal(documentId)
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const problemId = useId()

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
    <Sheet open={open} title={REVEAL_TEXT.title} onClose={handleClose}>
      {reveal.secret === null ? (
        <form className="reveal-form" onSubmit={(event) => void submit(event)}>
          <div className="field-row">
            <label htmlFor={inputId}>{REVEAL_TEXT.passwordLabel}</label>
            <div className="reveal-control">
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
                className="button reveal-toggle"
                aria-label={REVEAL_TEXT.showPassword}
                aria-pressed={shown}
                onClick={() => setShown((was) => !was)}
              >
                <Icon name={shown ? 'eyeOff' : 'eye'} />
              </button>
            </div>
          </div>
          <div id={problemId} role="alert" className="reveal-problem">
            {reveal.problem !== null && (
              <>
                <StatusIcon name="circle-x" />
                {reveal.problem}
              </>
            )}
          </div>
          <button
            className="button button-primary reveal-submit"
            type="submit"
            disabled={reveal.busy || reveal.waiting}
          >
            {REVEAL_TEXT.submit}
          </button>
        </form>
      ) : (
        <div className="reveal-details">
          <dl className="reveal-fields">
            <div className="reveal-row">
              <div className="reveal-value-group">
                <dt>{REVEAL_TEXT.numberLabel}</dt>
                <dd className="reveal-value reveal-number">
                  {groupCardNumber(reveal.secret.number)}
                </dd>
              </div>
              <button
                type="button"
                className="button reveal-copy"
                aria-label={`Copy ${REVEAL_TEXT.numberLabel.toLowerCase()}`}
                onClick={() => void reveal.copyValue(compactCardNumber(reveal.secret!.number))}
              >
                {REVEAL_TEXT.copy}
              </button>
            </div>
            <div className="reveal-row">
              <div className="reveal-value-group">
                <dt>{REVEAL_TEXT.expiryLabel}</dt>
                <dd className="reveal-value">
                  {reveal.secret.expiry !== '' ? reveal.secret.expiry : REVEAL_TEXT.notStored}
                </dd>
              </div>
              {reveal.secret.expiry !== '' && (
                <button
                  type="button"
                  className="button reveal-copy"
                  aria-label={`Copy ${REVEAL_TEXT.expiryLabel.toLowerCase()}`}
                  onClick={() => void reveal.copyValue(reveal.secret!.expiry)}
                >
                  {REVEAL_TEXT.copy}
                </button>
              )}
            </div>
            <div className="reveal-row">
              <div className="reveal-value-group">
                <dt>{REVEAL_TEXT.cvvLabel}</dt>
                <dd className="reveal-value">
                  {(reveal.secret.cvv ?? '') !== '' ? reveal.secret.cvv : REVEAL_TEXT.notStored}
                </dd>
              </div>
              {(reveal.secret.cvv ?? '') !== '' && (
                <button
                  type="button"
                  className="button reveal-copy"
                  aria-label={`Copy ${REVEAL_TEXT.cvvLabel}`}
                  onClick={() => void reveal.copyValue(reveal.secret!.cvv!)}
                >
                  {REVEAL_TEXT.copy}
                </button>
              )}
            </div>
          </dl>
          <p className="reveal-countdown">{REVEAL_TEXT.hiddenIn(reveal.secondsLeft)}</p>
          {reveal.copiedNote !== null && (
            <p
              className={reveal.copyError ? 'region-error reveal-copied' : 'hint reveal-copied'}
              role={reveal.copyError ? 'alert' : 'status'}
            >
              {reveal.copiedNote}
            </p>
          )}
        </div>
      )}
    </Sheet>
  )
}

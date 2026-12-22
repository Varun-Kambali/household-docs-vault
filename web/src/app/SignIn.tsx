// The sign-in screen: the Arca mark, one password field and one button, centred. It shows only
// what the API says when something is wrong (a wrong password, too many tries, no password set),
// and says nothing about the password itself: no hint (NIST, D-034). After "Too many tries" the
// button waits out the seconds the API asked for. The field keeps what was typed after a failure,
// so a slip is fixed, not retyped.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { ApiError } from '../api/client.ts'
import { StatusIcon } from '../common/StatusIcon.tsx'
import { usePageTitle } from '../common/usePageTitle.ts'
import { Icon } from './icons.tsx'
import { Mark } from './Mark.tsx'
import { signIn } from './useSession.ts'

// The value the password manager files the household password under.
const HOUSEHOLD_NAME = 'Arca household'

export function SignIn({
  onSignedIn,
  ended = false,
}: {
  onSignedIn: () => void
  // The session stopped by itself, so the screen says why it is here.
  ended?: boolean
}) {
  usePageTitle('Sign in')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [shown, setShown] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const inputId = useId()
  const problemId = useId()
  const gone = useRef(false)

  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      clearTimeout(wait.current)
    }
  }, [])

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (busy || waiting || password === '') return
    setBusy(true)
    setProblem(null)
    try {
      await signIn(password)
      onSignedIn()
    } catch (error) {
      if (gone.current) return
      const sentence = error instanceof ApiError ? error.message : 'Something went wrong.'
      setProblem(sentence)
      if (error instanceof ApiError && error.status === 429) {
        setWaiting(true)
        wait.current = setTimeout(() => setWaiting(false), (error.retryAfter ?? 1) * 1000)
      }
      field.current?.focus()
    } finally {
      if (!gone.current) setBusy(false)
    }
  }

  return (
    <main className="signin" id="main">
      <form className="signin-form" onSubmit={submit}>
        <div className="signin-brand">
          <Mark size={56} animate />
          <span className="wordmark">Arca</span>
        </div>
        <h1>Sign in</h1>
        {ended && (
          <p className="signin-ended">Your sign-in ended. Sign in to carry on where you were.</p>
        )}
        {/* For the browser's password manager only: one fixed, non-secret name, so the shared
            household password is saved and filled. Out of the tab order and the accessibility
            tree, and never sent: only the password goes to the API. */}
        <input
          className="visually-hidden"
          type="text"
          name="username"
          autoComplete="username"
          value={HOUSEHOLD_NAME}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
        />
        <div className="field-row">
          <label htmlFor={inputId}>Household password</label>
          <div className="signin-control">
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
              aria-invalid={problem !== null && !waiting}
              aria-describedby={problem === null ? undefined : problemId}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              type="button"
              className="button signin-reveal"
              aria-label="Show password"
              aria-pressed={shown}
              onClick={() => setShown((was) => !was)}
            >
              <Icon name={shown ? 'eyeOff' : 'eye'} />
            </button>
          </div>
        </div>
        <div id={problemId} role="alert" className="signin-problem">
          {problem !== null && (
            <>
              <StatusIcon name="circle-x" />
              {problem}
            </>
          )}
        </div>
        <button className="button button-primary" type="submit" disabled={busy || waiting}>
          Sign in
        </button>
      </form>
    </main>
  )
}

// The sign-in screen: the Arca mark, one password field and one button, centred. It shows only
// what the API says when something is wrong (a wrong password, too many tries, no password set),
// and says nothing about the password itself: no hint (NIST, D-034). After "Too many tries" the
// button waits out the seconds the API asked for. The field keeps what was typed after a failure,
// so a slip is fixed, not retyped.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { ApiError } from '../api/client.ts'
import { HOUSEHOLD_LOGIN, PasswordBox } from '../common/PasswordBox.tsx'
import { StatusIcon } from '../common/StatusIcon.tsx'
import { usePageTitle } from '../common/usePageTitle.ts'
import { Mark } from './Mark.tsx'
import { signIn } from './useSession.ts'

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
  const field = useRef<HTMLInputElement>(null)
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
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
        <PasswordBox
          label="Household password"
          login={HOUSEHOLD_LOGIN}
          value={password}
          onChange={setPassword}
          field={field}
          invalid={problem !== null && !waiting}
          describedBy={problem === null ? undefined : problemId}
        />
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

// The box for a password that Arca checks: masked, with a button that shows it, and kept by the
// browser's password manager under a name of its own, so the household password and the secrets
// password never overwrite each other. Used by the sign-in screen, the card details sheet and the
// household's forms.
import { useId, useState, type Ref } from 'react'

import { Icon } from '../app/icons.tsx'

// The value the password manager files the household password under.
export const HOUSEHOLD_LOGIN = 'Arca household'

export function PasswordBox({
  label,
  login,
  value,
  onChange,
  field,
  invalid = false,
  describedBy,
  first = false,
}: {
  label: string
  login: string
  value: string
  onChange: (value: string) => void
  field?: Ref<HTMLInputElement>
  invalid?: boolean
  describedBy?: string
  // The first thing a dialog or a sheet puts the focus on.
  first?: boolean
}) {
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <>
      {/* For the password manager only: one fixed, non-secret name. Out of the tab order and the
          accessibility tree, and never sent. */}
      <input
        className="visually-hidden"
        type="text"
        name="username"
        autoComplete="username"
        value={login}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
      />
      <div className="field-row">
        <label htmlFor={id}>{label}</label>
        <div className="password-box">
          <input
            id={id}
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
            data-autofocus={first ? '' : undefined}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
          <button
            type="button"
            className="button password-shown"
            aria-label="Show password"
            aria-pressed={shown}
            onClick={() => setShown((was) => !was)}
          >
            <Icon name={shown ? 'eyeOff' : 'eye'} />
          </button>
        </div>
      </div>
    </>
  )
}

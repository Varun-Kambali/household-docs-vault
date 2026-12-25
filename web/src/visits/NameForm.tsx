// A medicine's name, and its strength, typed by the person.
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'

import { SAY } from './words.ts'

export function NameForm({
  name: first = '',
  dose: firstDose = '',
  strength = true,
  busy,
  submit,
  onUse,
  children,
}: {
  name?: string
  dose?: string
  strength?: boolean
  busy: boolean
  // The buttons, each with the answer it gives; one "Use this" without.
  submit?: { value: string; label: string }[]
  onUse: (name: string, dose: string | null, button: string) => void
  children?: ReactNode
}) {
  const [name, setName] = useState(first)
  const [dose, setDose] = useState(firstDose)
  const id = useId()
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => box.current?.focus(), [])

  function send(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (busy || name.trim() === '') return
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    onUse(name.trim(), strength && dose.trim() !== '' ? dose.trim() : null, button?.value ?? '')
  }

  return (
    <form className="visit-form" onSubmit={send}>
      <p className="visit-field">
        <label htmlFor={`${id}-name`}>{SAY.name}</label>
        <input
          ref={box}
          id={`${id}-name`}
          value={name}
          required
          maxLength={80}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </p>
      {strength && (
        <p className="visit-field">
          <label htmlFor={`${id}-dose`}>{SAY.strength}</label>
          <input
            id={`${id}-dose`}
            value={dose}
            maxLength={40}
            autoComplete="off"
            onChange={(event) => setDose(event.target.value)}
          />
        </p>
      )}
      {(submit ?? [{ value: '', label: SAY.thisOne }]).map((button) => (
        <button
          key={button.label}
          type="submit"
          className="b s"
          value={button.value}
          aria-disabled={busy || undefined}
        >
          {button.label}
        </button>
      ))}
      {children}
    </form>
  )
}

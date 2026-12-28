// A medicine's name, and its strength, typed by the person.
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'

import { SAY } from './words.ts'

export function NameForm({
  name: first = '',
  dose: firstDose = '',
  strength = true,
  busy,
  submit,
  note,
  onUse,
  onType,
}: {
  name?: string
  dose?: string
  strength?: boolean
  busy: boolean
  // The buttons, each with the answer it gives; one "Use this" without.
  submit?: { value: string; label: string }[]
  // What is said about this form, under its fields.
  note?: string
  onUse: (name: string, dose: string | null, button: string) => void
  // Told what is in the fields as the person types.
  onType?: (name: string, dose: string) => void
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

  // With two answers to give, the keyboard's Enter (Go on a phone) may not choose one.
  const noEnter = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && (submit?.length ?? 0) > 1) event.preventDefault()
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
          readOnly={busy}
          onKeyDown={noEnter}
          maxLength={80}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value)
            onType?.(event.target.value, dose)
          }}
        />
      </p>
      {strength && (
        <p className="visit-field">
          <label htmlFor={`${id}-dose`}>{SAY.strength}</label>
          <input
            id={`${id}-dose`}
            value={dose}
            maxLength={40}
            readOnly={busy}
            onKeyDown={noEnter}
            autoComplete="off"
            onChange={(event) => {
              setDose(event.target.value)
              onType?.(name, event.target.value)
            }}
          />
        </p>
      )}
      {note !== undefined && (
        <p className="region-error visit-said" role="alert">
          {note}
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
    </form>
  )
}

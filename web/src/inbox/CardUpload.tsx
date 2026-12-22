// Upload a card: the front photo, an optional back photo and the master password, posted as the
// form the API takes. The reply says only filed or waiting: the number and the CVV go to
// Secrets.kdbx and never come back to a screen. The password is emptied as it is sent.
import { useId, useState, type FormEvent } from 'react'

import { api } from '../api/client.ts'
import type { CardOut } from '../api/types.ts'
import { isMacHost } from '../app/macHost.ts'
import { Dialog } from '../common/Dialog.tsx'
import { PasswordField } from './PasswordField.tsx'

export function CardUpload({
  open,
  onClose,
  onDone,
  host = window.location.hostname,
}: {
  open: boolean
  onClose: () => void
  onDone: () => void
  host?: string
}) {
  return (
    <Dialog open={open} title="Upload a card" onClose={onClose}>
      <CardForm onClose={onClose} onDone={onDone} onMac={isMacHost(host)} />
    </Dialog>
  )
}

function CardFileRow({
  id,
  label,
  file,
  onPick,
}: {
  id: string
  label: string
  file: File | null
  onPick: (file: File | null) => void
}) {
  return (
    <div className="field-row">
      <div className="card-file-choice">
        <label htmlFor={id} className="button">
          {label}
        </label>
        <input
          id={id}
          className="visually-hidden"
          type="file"
          accept="image/jpeg,image/png,image/heic"
          aria-describedby={`${id}-name`}
          onChange={(event) => onPick(event.target.files?.[0] ?? null)}
        />
        <span id={`${id}-name`} className="card-file-name">
          {file?.name ?? 'No photo chosen'}
        </span>
      </div>
    </div>
  )
}

function CardForm({
  onClose,
  onDone,
  onMac,
}: {
  onClose: () => void
  onDone: () => void
  onMac: boolean
}) {
  const [front, setFront] = useState<File | null>(null)
  const [back, setBack] = useState<File | null>(null)
  const [master, setMaster] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Changing the key empties the two file boxes, which a page cannot do any other way.
  const [round, setRound] = useState(0)
  const frontId = useId()
  const backId = useId()

  // A new choice answers the last complaint, so it does not stay under the new photo.
  function pick(set: (file: File | null) => void): (file: File | null) => void {
    return (file) => {
      set(file)
      setProblem(null)
    }
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (front === null) return setProblem('Choose the front of the card.')
    if (master === '') return setProblem('Type the master password.')
    const form = new FormData()
    form.append('front', front)
    if (back !== null) form.append('back', back)
    form.append('master_password', master)
    setBusy(true)
    setProblem(null)
    setMaster('')
    try {
      const card = await api<CardOut>('/v1/cards', { method: 'POST', body: form })
      setResult(
        card.status === 'filed'
          ? 'Filed. The card number is kept in Secrets.kdbx.'
          : 'Waiting. The card needs an answer in the list on this page, or a clearer photo.',
      )
      setFront(null)
      setBack(null)
      setRound((n) => n + 1)
      onDone()
    } catch (reason) {
      setProblem((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="dialog-form">
      <p>
        The photos are read on {onMac ? 'this' : 'the'} Mac. The master password opens the secrets
        file, where the card number and security code are kept. They are never shown here.
      </p>
      <CardFileRow
        key={`front-${round}`}
        id={frontId}
        label="Front of the card"
        file={front}
        onPick={pick(setFront)}
      />
      <CardFileRow
        key={`back-${round}`}
        id={backId}
        label="Back of the card (optional)"
        file={back}
        onPick={pick(setBack)}
      />
      <PasswordField label="Master password" value={master} onChange={setMaster} />
      {problem !== null && (
        <p className="region-error" role="alert">
          {problem}
        </p>
      )}
      {result !== null && <output className="dialog-result">{result}</output>}
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          Upload the card
        </button>
        <button type="button" className="button" onClick={onClose}>
          {result === null ? 'Cancel' : 'Done'}
        </button>
      </div>
    </form>
  )
}

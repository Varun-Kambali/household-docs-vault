// The one question before a paper is thrown away, wherever it was asked from. It says what goes
// with it: a paper in Drive stays in Drive's trash for 30 days, a paper sent from the app has no
// other copy. The focus comes here when it opens, so the words are read before the buttons.
import { useEffect, useRef } from 'react'

const ONLY_COPY =
  'This deletes the only copy of the file (Drive keeps it in its trash for 30 days). Discard it?'
// A paper sent from the app waits on the Mac, not in Drive, until it is filed.
const ONLY_COPY_HERE =
  'This deletes the only copy of this paper, and it cannot be brought back. Discard it?'

export function DiscardConfirm({
  inDrive,
  busy,
  onDiscard,
  onKeep,
}: {
  inDrive: boolean
  busy: boolean
  onDiscard: () => void
  onKeep: () => void
}) {
  const box = useRef<HTMLFieldSetElement>(null)
  useEffect(() => box.current?.focus(), [])
  return (
    <fieldset className="confirm" ref={box} tabIndex={-1}>
      <legend className="visually-hidden">Discard this paper?</legend>
      <p>{inDrive ? ONLY_COPY : ONLY_COPY_HERE}</p>
      <div className="actions">
        <button type="button" className="button button-danger" disabled={busy} onClick={onDiscard}>
          Yes, discard it
        </button>
        <button type="button" className="button" onClick={onKeep}>
          Keep it
        </button>
      </div>
    </fieldset>
  )
}

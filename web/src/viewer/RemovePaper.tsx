// The way to take a filed paper out of Arca, from its own page: a button and the sheet that asks
// first. The file goes to Drive's trash, so a paper removed by mistake can still be brought back.
import { useRef, useState } from 'react'

import { ApiError, api } from '../api/client.ts'
import { Sheet } from '../common/Sheet.tsx'

// Arca looks for papers in Inbox only, so a file that is restored to its old folder is not seen.
const REMOVED =
  "Removed. To get it back within 30 days, restore the file from Drive's trash and move it to " +
  'the Inbox folder there. Its notes and your own reminders do not come back.'
const ALREADY = 'This paper was already removed.'

export function RemovePaper({
  id,
  card,
  onRemoved,
}: {
  id: string
  card: boolean
  onRemoved: (words: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const sending = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)

  async function remove(): Promise<void> {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setProblem(null)
    try {
      await api(`/v1/documents/${encodeURIComponent(id)}/remove`, {
        method: 'POST',
        body: JSON.stringify({ confirm: true }),
      })
      setOpen(false)
      onRemoved(REMOVED)
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 404) {
        setOpen(false)
        onRemoved(ALREADY)
      } else setProblem((reason as Error).message)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  // Once asked, the Mac removes it whatever this sheet does, so it stays until the answer is here.
  function close(): void {
    if (!sending.current) setOpen(false)
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="button remove-trigger"
        onClick={() => {
          setProblem(null)
          setOpen(true)
        }}
      >
        Remove this paper
      </button>
      <Sheet open={open} title="Remove this paper?" onClose={close} opener={() => trigger.current}>
        <div className="remove-paper">
          <p>
            The file goes to Drive&apos;s trash, where it stays for 30 days. Arca forgets the
            paper&apos;s details, its notes and its reminders.
          </p>
          {card && (
            <p>
              The card&apos;s number stays in the secrets file. Delete it there if the card is
              closed.
            </p>
          )}
          {problem !== null && (
            <p className="region-error" role="alert">
              {problem}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="button button-danger"
              aria-disabled={busy || undefined}
              onClick={() => void remove()}
            >
              {busy ? 'Removing' : 'Yes, remove it'}
            </button>
            <button
              type="button"
              className="button"
              data-autofocus
              aria-disabled={busy || undefined}
              onClick={close}
            >
              Keep it
            </button>
          </div>
        </div>
      </Sheet>
    </>
  )
}

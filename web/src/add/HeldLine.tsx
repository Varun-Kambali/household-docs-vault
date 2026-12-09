// Papers waiting on this phone: renders the held count badge on the Add icon in the bottom bar
// with the "1 paper waiting" / "N papers waiting" aria-label, or nothing when none wait.
import { heldWaiting } from './heldStore.ts'

export function HeldLine({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span className="bar-count" role="note" aria-label={heldWaiting(count)}>
      <span aria-hidden="true">{count}</span>
    </span>
  )
}

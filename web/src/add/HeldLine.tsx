// Papers waiting on this phone: renders the held count badge on the Add icon in the bottom bar
// with the "1 paper waiting" / "N papers waiting" wording, or nothing when none wait.
import { heldWaiting } from './heldStore.ts'

export function HeldLine({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span className="bar-count">
      <span aria-hidden="true">{count}</span>
      <span className="visually-hidden">{heldWaiting(count)}</span>
    </span>
  )
}

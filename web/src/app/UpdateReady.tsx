// One line when a newer build of the app is waiting. The person taps Reload when it suits them.
import { useUpdateReady } from './updates.ts'

export function UpdateReady() {
  const { ready, apply } = useUpdateReady()
  if (!ready) return null
  return (
    <output className="reach-line update-ready">
      <span>Update ready</span>
      <button type="button" className="button" onClick={apply}>
        Reload
      </button>
    </output>
  )
}

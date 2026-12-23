import { sendHeld } from '../add/sender.ts'

/** Wait for a send that a test started and did not wait for. It reads a paper's bytes before it
 * posts, so it can outlive its test and send the next one's papers. */
export async function senderIdle(): Promise<void> {
  // A run of our own takes its turn behind any other, and finds the Mac away.
  await sendHeld(
    async () => 'retry',
    async () => 'mac-away',
  )
}

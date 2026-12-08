// One line when the phone cannot get an answer from the Mac, and why. The three sentences are
// fixed in design-system/household-docs-vault/pages/phone.md. Filed papers are in Drive, so they are safe whatever
// the Mac is doing; papers a phone is still holding go when the Mac is back.
import { Icon, type IconName } from './icons.tsx'
import { isMacHost } from './macHost.ts'
import type { Reach } from './reach.ts'

function waiting(count: number): string {
  return count === 1
    ? '1 paper is waiting on this phone'
    : `${count} papers are waiting on this phone`
}

export function MacAway({
  reach,
  heldCount,
  retry,
  host = window.location.hostname,
}: {
  reach: Reach
  heldCount: number
  retry: () => void
  host?: string
}) {
  // The line is for a phone that cannot reach the Mac; on the Mac itself it would read wrongly.
  if (reach === 'ok' || isMacHost(host)) return null
  const held = heldCount > 0
  let icon: IconName
  let text: string
  if (reach === 'phone-offline') {
    icon = 'phone'
    text = `This phone has no connection.${held ? ` ${waiting(heldCount)} and will go when it is back.` : ''}`
  } else if (reach === 'mac-away') {
    icon = 'clock'
    text = `The Mac is asleep or out of reach.${held ? ` ${waiting(heldCount)} and will go when it is back.` : ''} Filed papers are still in Drive.`
  } else {
    icon = 'x'
    text = `The Mac is on, but Arca is not running on it.${held ? ` ${waiting(heldCount)}.` : ''} It has to be started there.`
  }
  return (
    <output className="reach-line mac-away">
      <Icon name={icon} />
      <span>{text}</span>
      <button type="button" className="button" onClick={retry}>
        Try again
      </button>
    </output>
  )
}

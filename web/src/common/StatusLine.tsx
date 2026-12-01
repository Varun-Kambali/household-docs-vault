// A status as icon plus words, never colour alone (design-system pages/coming-up.md, Status
// words). Coming up and What we have both draw it here, so the two pages say the same thing.
import { StatusIcon, type IconName } from './StatusIcon.tsx'

export type StatusKind = 'expired' | 'running' | 'missing' | 'on-file' | 'renewed' | 'no-nominee'

const ICONS: Record<StatusKind, IconName> = {
  expired: 'circle-x',
  running: 'clock',
  missing: 'circle-dashed',
  'on-file': 'circle-check',
  renewed: 'refresh-ccw',
  'no-nominee': 'user-round-x',
}

export function StatusLine({ kind, text }: { kind: StatusKind; text: string }) {
  return (
    <span className={`status status-${kind}`}>
      <StatusIcon name={ICONS[kind]} />
      {text}
    </span>
  )
}

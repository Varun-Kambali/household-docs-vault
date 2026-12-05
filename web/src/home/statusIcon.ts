import type { IconName } from '../app/icons.tsx'
import type { Column } from './board.ts'

// Each column's icon, on its tickets' status line and in its heading's chip.
export const STATUS_ICON: Record<Column | 'open', IconName> = {
  open: 'doc',
  answer: 'help',
  due: 'clock',
  expired: 'x',
  missing: 'dash',
}

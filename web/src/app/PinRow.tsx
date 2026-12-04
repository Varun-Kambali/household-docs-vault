// A sidebar row with its pin button. The button is a sibling of the row's link, never inside it,
// so nothing interactive is nested. It shows on hover or focus of the row, and stays in view on a
// touch screen. Its name is "Pin <name>" or "Unpin <name>"; the state is in the name, so the
// button is not also a toggle.
import type { ReactNode } from 'react'

import { Icon } from './icons.tsx'
import { type Pin, pinKey } from './usePins.ts'

// Where a pin button sits: in its own row (People, Areas) or in the Pinned section.
export type PinPlace = 'list' | 'pinned'

export type PinControl = {
  isPinned: (pin: Pin) => boolean
  toggle: (pin: Pin, from: PinPlace) => void
}

export function PinRow({
  pin,
  name,
  control,
  from = 'list',
  current,
  className = '',
  children,
}: {
  pin: Pin
  // What the button names: the first name, the area's label, or "Home papers".
  name: string
  control: PinControl
  from?: PinPlace
  current: boolean
  className?: string
  children: ReactNode
}) {
  const pinned = control.isPinned(pin)
  return (
    <div className={`pin-row ${className}`.trim()} data-glide="" data-current={current}>
      {children}
      <button
        type="button"
        className="pin"
        aria-label={`${pinned ? 'Unpin' : 'Pin'} ${name}`}
        data-pinned={pinned}
        data-pin={pinKey(pin)}
        data-from={from}
        onClick={() => control.toggle(pin, from)}
      >
        <Icon name="pin" />
      </button>
    </div>
  )
}

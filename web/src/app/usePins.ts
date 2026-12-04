// What the user pinned to the top of the sidebar: people (Home papers is the person "home") and
// areas, in the order they were pinned. It is a preference of this browser, kept in localStorage
// and not in the vault. If the browser will not store it (private mode, a full quota) the pins
// last for the session and the sidebar works as before.
import { useCallback, useMemo, useState } from 'react'

import { isAreaId } from './areas.ts'

export type Pin = { kind: 'person' | 'area'; id: string }

const KEY = 'arca.pins'

// One string for a pin, for a key or an attribute.
export const pinKey = (pin: Pin) => `${pin.kind}:${pin.id}`

const same = (a: Pin, b: Pin) => a.kind === b.kind && a.id === b.id

function isPin(value: unknown): value is Pin {
  if (typeof value !== 'object' || value === null) return false
  const { kind, id } = value as Record<string, unknown>
  return (kind === 'person' || kind === 'area') && typeof id === 'string' && id !== ''
}

function load(): Pin[] {
  try {
    const stored: unknown = JSON.parse(globalThis.localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(stored)) return []
    const found: Pin[] = []
    for (const item of stored) {
      if (isPin(item) && !found.some((pin) => same(pin, item)))
        found.push({ kind: item.kind, id: item.id })
    }
    return found
  } catch {
    return []
  }
}

function save(pins: Pin[]): void {
  try {
    globalThis.localStorage.setItem(KEY, JSON.stringify(pins))
  } catch {
    // Storage is off or full: the pins stay in memory for this session.
  }
}

// An area has to be one of the twelve. A person is any id until `known` says otherwise, so the
// pins are not lost while the household is still being read.
const anyone = (pin: Pin) => pin.kind !== 'area' || isAreaId(pin.id)

// `known` says which pins still point at something. A pin it refuses is left out of `pins` (and
// stays in storage, so a household that is slow to load does not lose them).
export function usePins(known: (pin: Pin) => boolean = anyone): {
  pins: Pin[]
  toggle: (pin: Pin) => void
  isPinned: (pin: Pin) => boolean
} {
  const [stored, setStored] = useState(load)
  const pins = useMemo(() => stored.filter(known), [stored, known])
  const toggle = useCallback((pin: Pin) => {
    setStored((was) => {
      const next = was.some((p) => same(p, pin))
        ? was.filter((p) => !same(p, pin))
        : [...was, { kind: pin.kind, id: pin.id }]
      save(next)
      return next
    })
  }, [])
  const isPinned = useCallback((pin: Pin) => pins.some((p) => same(p, pin)), [pins])
  return { pins, toggle, isPinned }
}

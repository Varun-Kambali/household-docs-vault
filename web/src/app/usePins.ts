// What the user pinned to the top of the sidebar: people (Home papers is the person "home") and
// areas, in the order they were pinned. It is a preference of this browser, kept in localStorage
// and not in the vault. If the browser will not store it (private mode, a full quota) the pins
// last for the session and the sidebar works as before.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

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
// stays in storage, so a household that is slow to load does not lose them). Once `ready` says the
// household has been read, the refused pins are dropped from storage too.
export function usePins(
  known: (pin: Pin) => boolean = anyone,
  ready = false,
): {
  pins: Pin[]
  toggle: (pin: Pin) => void
  isPinned: (pin: Pin) => boolean
} {
  const [stored, setStored] = useState(load)
  // The latest list, so a change is worked out and saved in the handler and the updater stays pure.
  const latest = useRef(stored)
  const pins = useMemo(() => stored.filter(known), [stored, known])
  const change = useCallback((next: Pin[]) => {
    latest.current = next
    save(next)
    setStored(next)
  }, [])
  const toggle = useCallback(
    (pin: Pin) => {
      const was = latest.current
      change(
        was.some((p) => same(p, pin))
          ? was.filter((p) => !same(p, pin))
          : [...was, { kind: pin.kind, id: pin.id }],
      )
    },
    [change],
  )
  useEffect(() => {
    if (!ready) return
    const kept = latest.current.filter(known)
    if (kept.length !== latest.current.length) change(kept)
  }, [ready, known, change])
  const isPinned = useCallback((pin: Pin) => pins.some((p) => same(p, pin)), [pins])
  return { pins, toggle, isPinned }
}

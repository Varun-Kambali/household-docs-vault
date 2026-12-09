// Run before every test file (vite.config.ts).
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

import { resetHeldStore } from '../add/heldStore.ts'
import { resetTrayStore } from '../add/trayStore.ts'

// Node's structuredClone strips jsdom's Blob polyfill to `{}` inside fake-indexeddb; preserve
// immutable Blob/File instances across structuredClone in tests so IDB round-trips keep Blobs.
const nativeStructuredClone = globalThis.structuredClone
if (!(nativeStructuredClone(new Blob(['x'])) instanceof Blob)) {
  const cloneWithBlobs = (value: unknown, blobs: Map<string, Blob>): unknown => {
    if (value instanceof Blob) {
      const token = `__jsdom_blob_${blobs.size}__`
      blobs.set(token, value)
      return token
    }
    if (Array.isArray(value)) return value.map((item) => cloneWithBlobs(item, blobs))
    if (
      value !== null &&
      typeof value === 'object' &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value)) out[k] = cloneWithBlobs(v, blobs)
      return out
    }
    return value
  }
  const restoreBlobs = (value: unknown, blobs: Map<string, Blob>): unknown => {
    if (typeof value === 'string' && blobs.has(value)) return blobs.get(value)
    if (Array.isArray(value)) return value.map((item) => restoreBlobs(item, blobs))
    if (
      value !== null &&
      typeof value === 'object' &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value)) out[k] = restoreBlobs(v, blobs)
      return out
    }
    return value
  }
  globalThis.structuredClone = ((value: unknown, options?: StructuredSerializeOptions) => {
    const blobs = new Map<string, Blob>()
    const prepared = cloneWithBlobs(value, blobs)
    const cloned = nativeStructuredClone(prepared, options)
    return blobs.size > 0 ? restoreBlobs(cloned, blobs) : cloned
  }) as typeof structuredClone
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  resetHeldStore()
  resetTrayStore()
})

// Vitest has no global afterEach unless asked, so Testing Library cannot clean up by itself.
afterEach(() => {
  cleanup()
  resetHeldStore()
  resetTrayStore()
})

// React's act() warns unless the test says it is running in a test environment.
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

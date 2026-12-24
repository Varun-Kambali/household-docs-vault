// Run before every test file (vite.config.ts).
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

import { resetHeldStore } from '../add/heldStore.ts'
import { resetSharedStore } from '../add/sharedStore.ts'
import { resetTrayStore } from '../add/trayStore.ts'

// Tell React it runs under a test runner, so updates outside act() are reported.
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  resetHeldStore()
  resetSharedStore()
  resetTrayStore()
})

// Vitest has no global afterEach unless asked, so Testing Library cannot clean up by itself.
afterEach(() => {
  cleanup()
  resetHeldStore()
  resetSharedStore()
  resetTrayStore()
})

// Run before every test file (vite.config.ts).
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

import { resetHeldStore } from '../add/heldStore.ts'
import { resetTrayStore } from '../add/trayStore.ts'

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

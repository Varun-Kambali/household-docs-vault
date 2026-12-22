// Show in folder on the Mac; on a phone, which can never open the Mac's Finder, the button copies
// the Drive path inside the tap itself (tester finding ctx-5): Safari refuses a copy that waits for
// a network answer first.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { revealLabel, useReveal } from './useReveal.ts'

const PATH = 'My Drive/Family Vault/Ravi/Identity/Passport.pdf'
let written: string[]
let fetchMock: ReturnType<typeof vi.fn<(url: string) => Promise<Response>>>

beforeEach(() => {
  written = []
  fetchMock = vi.fn<(url: string) => Promise<Response>>(() =>
    Promise.resolve(new Response(null, { status: 204 })),
  )
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('navigator', {
    ...window.navigator,
    clipboard: {
      writeText: (text: string) => {
        written.push(text)
        return Promise.resolve()
      },
    },
  })
})
afterEach(() => vi.unstubAllGlobals())

test('the button says what it does where it is', () => {
  expect(revealLabel('127.0.0.1')).toBe('Show in folder')
  expect(revealLabel('arca.example.ts.net')).toBe('Copy Drive path')
})

test('on a phone, the path is copied at once and the Mac is not asked', async () => {
  const { result } = renderHook(() => useReveal('arca.example.ts.net'))
  await act(async () => result.current.reveal('doc-a', PATH))
  expect(written).toEqual([PATH])
  expect(fetchMock).not.toHaveBeenCalled()
  expect(result.current.state).toEqual({ kind: 'ok', text: 'Drive path copied' })
})

test('on a phone with no clipboard, the path is shown to copy by hand', async () => {
  vi.stubGlobal('navigator', {
    ...window.navigator,
    clipboard: { writeText: () => Promise.reject(new Error('NotAllowedError')) },
  })
  const { result } = renderHook(() => useReveal('arca.example.ts.net'))
  await act(async () => result.current.reveal('doc-a', PATH))
  expect(result.current.state).toEqual({
    kind: 'error',
    text: `Copy this Drive path yourself: ${PATH}`,
  })
})

test('on the Mac, it still asks the Mac to open the folder', async () => {
  const { result } = renderHook(() => useReveal('127.0.0.1'))
  await act(async () => result.current.reveal('doc-a', PATH))
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(result.current.state).toEqual({ kind: 'ok', text: 'Opened the folder.' })
})

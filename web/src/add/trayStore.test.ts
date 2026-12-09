import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import {
  addSendRefusal,
  clearTray,
  paperLabel,
  pickFilesToTray,
  removeTrayEntry,
  resetTrayStore,
  useTrayState,
} from './trayStore.ts'

function file(name: string, type = 'image/jpeg'): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type })
}

beforeEach(() => resetTrayStore())
afterEach(() => resetTrayStore())

describe('trayStore', () => {
  test('stores picked papers in memory and updates subscribers', () => {
    const { result } = renderHook(() => useTrayState())
    expect(result.current.tray).toEqual([])

    act(() => {
      pickFilesToTray([file('a.jpg'), file('bad.docx', 'text/plain')])
    })
    expect(result.current.tray).toHaveLength(1)
    expect(result.current.refused).toHaveLength(1)
    expect(result.current.refused[0]!.name).toBe('bad.docx')

    const entryId = result.current.tray[0]!.entries[0]!.id
    act(() => {
      removeTrayEntry(entryId)
    })
    expect(result.current.tray).toEqual([])
  })

  test('keeps server refusals across picks and clears on clearTray', () => {
    const { result } = renderHook(() => useTrayState())
    act(() => {
      addSendRefusal({ name: 'old.pdf', reason: 'Too large.', paperClientId: 'c1' })
      pickFilesToTray([file('next.jpg')])
    })
    expect(result.current.refused).toHaveLength(1)
    act(() => clearTray())
    expect(result.current.tray).toEqual([])
  })

  test('paperLabel formats single and multi-page names', () => {
    expect(paperLabel([])).toBe('paper')
    expect(paperLabel(['only.jpg'])).toBe('only.jpg')
    expect(paperLabel(['first.jpg', 'second.jpg', 'third.jpg'])).toBe('first.jpg and 2 more')
  })
})

import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  addSendRefusal,
  choosePerson,
  clearTray,
  paperLabel,
  pickFilesToTray,
  removeTrayEntry,
  resetTrayStore,
  setTray,
  takeShared,
  useTrayState,
} from './trayStore.ts'
import { MAX_UPLOAD_BYTES, TOO_LARGE, UNSUPPORTED_PICK } from './pick.ts'
import { keepShared, sharedFiles } from './sharedStore.ts'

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

describe('files shared from another app', () => {
  const kept = async () => (await sharedFiles()).map((row) => row.name)
  const inTray = (papers: { entries: { file: File }[] }[]) =>
    papers.map((paper) => paper.entries.map((entry) => entry.file.name))

  test('go into the tray as a pick would, and stay on the phone until they leave it', async () => {
    const { result } = renderHook(() => useTrayState())
    await keepShared([file('one.jpg'), file('two.jpg'), file('bill.pdf', 'application/pdf')])
    await act(takeShared)
    expect(inTray(result.current.tray)).toEqual([['one.jpg', 'two.jpg'], ['bill.pdf']])
    expect(await kept()).toEqual(['one.jpg', 'two.jpg', 'bill.pdf'])

    act(() => removeTrayEntry(result.current.tray[0]!.entries[0]!.id))
    await waitFor(async () => expect(await kept()).toEqual(['two.jpg', 'bill.pdf']))
    // The first paper is held and the second could not be: only the first may go.
    act(() => setTray(result.current.tray.slice(1)))
    await waitFor(async () => expect(await kept()).toEqual(['bill.pdf']))
    act(() => clearTray())
    await waitFor(async () => expect(await kept()).toEqual([]))
  })

  test('a second share, which opens the page anew, finds the first one still there as a paper of its own', async () => {
    await keepShared([file('one.jpg')])
    await act(takeShared)
    // The page is replaced: its memory is gone, and what it had not sent is not.
    const rows = await sharedFiles()
    vi.resetModules()
    const fresh = await import('./trayStore.ts')
    expect(rows).toHaveLength(1)
    await keepShared([file('two.jpg')])
    const { result } = renderHook(() => fresh.useTrayState())
    await act(fresh.takeShared)
    expect(inTray(result.current.tray)).toEqual([['one.jpg'], ['two.jpg']])
  })

  test('the person chosen for a shared recording is still chosen after a second share', async () => {
    const recording = (name: string) => file(name, 'audio/mp4')
    await keepShared([recording('first.m4a')])
    const { result } = renderHook(() => useTrayState())
    await act(takeShared)
    act(() => choosePerson(result.current.tray[0]!.clientId, 'p2'))
    await waitFor(async () => expect((await sharedFiles())[0]?.person).toBe('p2'))
    // The page is replaced: what was only in memory is gone.
    vi.resetModules()
    const fresh = await import('./trayStore.ts')
    await keepShared([recording('second.m4a')])
    const next = renderHook(() => fresh.useTrayState())
    await act(fresh.takeShared)
    expect(next.result.current.tray.map((paper) => paper.person)).toEqual(['p2', undefined])
  })

  test('a shared video is told what it is before how large it is', async () => {
    const clip = file('clip.mp4', 'video/mp4')
    Object.defineProperty(clip, 'size', { value: 30 * 1024 * 1024 })
    await keepShared([clip])
    const { result } = renderHook(() => useTrayState())
    await act(takeShared)
    expect(result.current.refused).toEqual([{ name: 'clip.mp4', reason: UNSUPPORTED_PICK }])
  })

  test('two shares never become one paper, and a page added after them joins the last', async () => {
    const { result } = renderHook(() => useTrayState())
    act(() => pickFilesToTray([file('taken-in-add.jpg')]))
    await keepShared([file('ravi-1.jpg'), file('ravi-2.jpg')])
    await keepShared([file('kavita.jpg')])
    await act(takeShared)
    const papers = [['taken-in-add.jpg'], ['ravi-1.jpg', 'ravi-2.jpg'], ['kavita.jpg']]
    expect(inTray(result.current.tray)).toEqual(papers)
    const ids = result.current.tray.map((paper) => paper.clientId)
    expect(new Set(ids).size).toBe(3)

    act(() => pickFilesToTray([file('kavita-back.jpg')]))
    papers[2]!.push('kavita-back.jpg')
    expect(inTray(result.current.tray)).toEqual(papers)
    expect(result.current.tray.slice(0, 2).map((paper) => paper.clientId)).toEqual(ids.slice(0, 2))
  })

  test('are taken once, however often Add opens', async () => {
    const { result } = renderHook(() => useTrayState())
    await keepShared([file('one.jpg'), file('notes.webp', 'image/webp')])
    await act(async () => {
      await Promise.all([takeShared(), takeShared()])
    })
    await act(takeShared)
    expect(inTray(result.current.tray)).toEqual([['one.jpg']])
    expect(result.current.refused).toEqual([{ name: 'notes.webp', reason: UNSUPPORTED_PICK }])
  })

  test('one that cannot be added is refused with its reason and not kept', async () => {
    const { result } = renderHook(() => useTrayState())
    const big = file('film.jpg')
    Object.defineProperty(big, 'size', { value: MAX_UPLOAD_BYTES + 1 })
    await keepShared([big, file('notes.webp', 'image/webp')])
    await act(takeShared)
    expect(result.current.tray).toEqual([])
    expect(result.current.refused).toEqual([
      { name: 'film.jpg', reason: TOO_LARGE },
      { name: 'notes.webp', reason: UNSUPPORTED_PICK },
    ])
    await waitFor(async () => expect(await kept()).toEqual([]))
  })

  test('a shared recording over what a phone can hold is refused and not kept', async () => {
    const { result } = renderHook(() => useTrayState())
    const long = file('visit.m4a', 'audio/mp4')
    Object.defineProperty(long, 'size', { value: 121 * 1024 * 1024 })
    await keepShared([long])
    await act(takeShared)
    expect(result.current.tray).toEqual([])
    expect(result.current.refused).toEqual([
      {
        name: 'visit.m4a',
        reason:
          'Recordings from a phone can be up to 120 MB, about two hours. Put a longer one in the Inbox folder.',
      },
    ])
    await waitFor(async () => expect(await kept()).toEqual([]))
  })
})

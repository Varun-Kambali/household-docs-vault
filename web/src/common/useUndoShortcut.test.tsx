import { renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useUndoShortcut } from './useUndoShortcut.ts'

afterEach(() => {
  document.body.innerHTML = ''
})

function press(target: Element, init: KeyboardEventInit = { key: 'z', metaKey: true }): boolean {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

test('Cmd+Z and Ctrl+Z undo, and the default is stopped only when something was undone', () => {
  const undo = vi.fn<() => boolean>().mockReturnValueOnce(true).mockReturnValue(false)
  renderHook(() => useUndoShortcut(undo))
  expect(press(document.body)).toBe(true)
  expect(press(document.body, { key: 'Z', ctrlKey: true })).toBe(false)
  expect(undo).toHaveBeenCalledTimes(2)
})

test('other keys, and Z without a modifier, do nothing', () => {
  const undo = vi.fn<() => boolean>().mockReturnValue(true)
  renderHook(() => useUndoShortcut(undo))
  press(document.body, { key: 'z' })
  press(document.body, { key: 'y', metaKey: true })
  expect(undo).not.toHaveBeenCalled()
})

test('a field and editable text keep the key for their own undo', () => {
  const undo = vi.fn<() => boolean>().mockReturnValue(true)
  renderHook(() => useUndoShortcut(undo))
  document.body.innerHTML = `<input id="a"><textarea id="b"></textarea><select id="c"></select>
    <div contenteditable="true"><span id="d"></span></div>`
  for (const id of ['a', 'b', 'c', 'd']) press(document.getElementById(id)!)
  expect(undo).not.toHaveBeenCalled()
})

test('the listener goes when the screen does', () => {
  const undo = vi.fn<() => boolean>()
  const { unmount } = renderHook(() => useUndoShortcut(undo))
  unmount()
  press(document.body)
  expect(undo).not.toHaveBeenCalled()
})

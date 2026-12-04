import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'

import { useView } from './useView.ts'

beforeEach(() => window.localStorage.clear())

test('starts as the list and keeps a choice for the area', () => {
  const first = renderHook(() => useView('rent'))
  expect(first.result.current[0]).toBe('list')
  act(() => first.result.current[1]('grid'))
  expect(first.result.current[0]).toBe('grid')
  expect(window.localStorage.getItem('arca.view.rent')).toBe('grid')
  first.unmount()
  expect(renderHook(() => useView('rent')).result.current[0]).toBe('grid')
  expect(renderHook(() => useView('tax')).result.current[0]).toBe('list')
})

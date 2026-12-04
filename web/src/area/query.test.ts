import { expect, test } from 'vitest'

import { row } from '../test/api.ts'
import { fieldLabel, rangeOf, rowTitle, sortRows, whenOf } from './query.ts'

test('each When is a range from today: this year, last year, older', () => {
  expect(rangeOf('any', '2026-11-20')).toEqual({ from: null, to: null })
  expect(rangeOf('this-year', '2026-11-20')).toEqual({ from: '2026-01-01', to: null })
  expect(rangeOf('last-year', '2026-11-20')).toEqual({ from: '2025-01-01', to: '2025-12-31' })
  expect(rangeOf('older', '2026-11-20')).toEqual({ from: null, to: '2024-12-31' })
})

test('a range is read back as its choice, and another range is none', () => {
  for (const id of ['any', 'this-year', 'last-year', 'older'] as const) {
    expect(whenOf(rangeOf(id, '2026-11-20'), '2026-11-20')).toBe(id)
  }
  expect(whenOf({ from: '2026-03-03', to: null }, '2026-11-20')).toBeNull()
  // The same range is another choice a year on.
  expect(whenOf({ from: '2026-01-01', to: null }, '2027-02-01')).toBeNull()
})

test('a paper is named by its kind and its first plain-text detail', () => {
  expect(rowTitle(row())).toBe('Health policy, Care Health')
  expect(rowTitle(row({ key_fields: {}, field_kinds: {} }))).toBe('Health policy')
})

test('the order: dates, with an undated paper last either way, and ties by name', () => {
  const a = row({ document_id: 'a', date: '2026-01-01', key_fields: { insurer: 'B' } })
  const b = row({ document_id: 'b', date: '2026-01-01', key_fields: { insurer: 'A' } })
  const c = row({ document_id: 'c', date: '2025-01-01' })
  const none = row({ document_id: 'z', date: null })
  const ids = (sort: 'newest' | 'oldest' | 'name') =>
    sortRows([none, c, a, b], sort).map((r) => r.document_id)
  expect(ids('newest')).toEqual(['b', 'a', 'c', 'z'])
  expect(ids('oldest')).toEqual(['c', 'b', 'a', 'z'])
  expect(ids('name')).toEqual(['b', 'a', 'c', 'z'])
  // The same name and date fall to the id, so the order never shuffles.
  const twin = row({ document_id: 'a2', date: '2026-01-01', key_fields: { insurer: 'B' } })
  expect(sortRows([twin, a], 'newest').map((r) => r.document_id)).toEqual(['a', 'a2'])
  expect(sortRows([a, twin], 'newest').map((r) => r.document_id)).toEqual(['a', 'a2'])
})

test('a stored field is named in words', () => {
  expect(fieldLabel('policy_number')).toBe('Policy number')
  expect(fieldLabel('mystery_thing')).toBe('Mystery thing')
})

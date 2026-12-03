import { expect, test } from 'vitest'

import { PASSPORT, summaryRow } from '../test/api.ts'
import { paperWords, titleOf } from './paperWords.ts'

const TODAY = '2026-11-20'

test('a dated status says when; an undated one says it plainly', () => {
  expect(paperWords(PASSPORT, TODAY)).toBe('Expired on 1 Oct 2026')
  expect(paperWords({ ...PASSPORT, due: null }, TODAY)).toBe('Expired')
  expect(paperWords({ ...PASSPORT, status: 'running out', due: '2026-12-15' }, TODAY)).toBe(
    'Runs out in 25 days',
  )
  expect(paperWords({ ...PASSPORT, status: 'running out', due: null }, TODAY)).toBe('Runs out soon')
  expect(paperWords(summaryRow({ status: 'renewed' }), TODAY)).toBe('Renewed')
  expect(paperWords(summaryRow(), TODAY)).toBe('On file')
})

test('the kind starts a title with a capital', () => {
  expect(titleOf(summaryRow({ type_label: 'health insurance policy' }))).toBe(
    'Health insurance policy',
  )
})

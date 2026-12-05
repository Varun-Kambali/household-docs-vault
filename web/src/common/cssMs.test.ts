import { afterEach, expect, test } from 'vitest'

import { cssMs } from './cssMs.ts'

afterEach(() => document.documentElement.style.removeProperty('--dur-test'))

test.each([
  ['180ms', 180],
  ['0.5s', 500],
  [' 240ms ', 240],
  ['', 99],
  ['fast', 99],
])('reads %j from the token', (value, expected) => {
  document.documentElement.style.setProperty('--dur-test', value)
  expect(cssMs('--dur-test', 99)).toBe(expected)
})

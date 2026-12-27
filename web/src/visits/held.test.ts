import { expect, test } from 'vitest'

import { isAbout } from './held.ts'

test.each([
  ['Pan', true],
  ['pan 40 mg / 80 mg', true],
  ['Pan forty', true],
  ['Pan a hundred', true],
  ['Pan half', true],
  ['Pan D 40 mg', false],
  ['Pan d 40 mg', false],
  ['Pan dsr forty', false],
  ['Pan forte 40 mg', false],
  ['Pantop 40 mg', false],
])('a line called "%s" is about Pan: %s', (about, is) => {
  expect(isAbout(about, 'Pan')).toBe(is)
})

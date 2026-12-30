import { expect, test } from 'vitest'

import { figures } from './strength.ts'

test.each([
  ['40 mg', '40'],
  ['500MG', '500'],
  ['650 milligrams', '650'],
  ['0.5 g', '0.5g'],
  ['forty', '40'],
  ['Forty mg', '40'],
  ['forty-five', '45'],
  ['six fifty', '650'],
  ['one twenty five', '125'],
  ['one hundred and fifty', '150'],
  ['five hundred milligrams', '500'],
  ['hundred', '100'],
  ['one thousand', '1000'],
  ['twenty five hundred', '2500'],
  ['point five', '0.5'],
  ['twelve point two five', '12.25'],
  ['forty by five', '40/5'],
  ['40 by 12.5', '40/12.5'],
  // No one number: it stays as it is.
  ['five five', 'fivefive'],
  ['ten five', 'tenfive'],
  ['twenty twenty', 'twentytwenty'],
  ['two point', 'twopoint'],
  ['half', 'half'],
  ['', ''],
])('the strength "%s" is compared as "%s"', (dose, as) => {
  expect(figures(dose)).toBe(as)
})

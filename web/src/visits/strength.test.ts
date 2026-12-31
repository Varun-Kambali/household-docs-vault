import { expect, test } from 'vitest'

import { sameStrength } from './strength.ts'

test.each([
  // In words and in figures.
  ['40', 'forty'],
  ['40 mg', 'Forty milligrams'],
  ['45', 'forty-five'],
  ['650', 'six fifty'],
  ['125', 'one twenty five'],
  ['150', 'one hundred and fifty'],
  ['100 mg', 'hundred'],
  ['1000', 'one thousand'],
  ['2500', 'twenty five hundred'],
  ['0.5 mg', 'point five'],
  ['12.25', 'twelve point two five'],
  ['2.5 mg', 'two and a half'],
  ['40/5', 'forty by five'],
  ['40/12.5', '40 by 12.5'],
  ['40/12.5', 'forty twelve point five'],
  // A unit that is missing is no difference.
  ['40 mg', '40'],
  ['50 mcg', '50'],
  ['60000 IU', '60000'],
  ['60,000 IU', '60000 units'],
  ['5 ml', '5'],
  ['0.05 %', '0.05'],
  ['40 mg/12.5 mg', '40/12.5'],
  ['40/12.5 mg', '40 mg + 12.5 mg'],
  ['500 mg tablet', '500'],
  // Weights by their size.
  ['1 g', '1000 mg'],
  ['0.5 gm', '500MG'],
  ['50 mcg', '0.05 mg'],
  ['50 µg', '50 micrograms'],
  // No strength in numbers: only the same words.
  ['60k', '60K'],
  ['half', 'half'],
])('"%s" and "%s" are one strength', (a, b) => {
  expect(sameStrength(a, b)).toBe(true)
  expect(sameStrength(b, a)).toBe(true)
})

test.each([
  ['40', '80'],
  ['40', 'four'],
  ['40 mg', '40 mcg'],
  ['1 g', '1 mg'],
  ['5 mg', '5 ml'],
  ['60000 IU', '60000 mg'],
  ['60k', '60000'],
  ['60k', '60'],
  ['1 g', '1000'],
  ['40', '40/12.5'],
  ['40/5', '40/12.5'],
  ['5 5', 'ten'],
  ['two point', '2'],
  ['half', '0.5'],
  ['', '40'],
])('"%s" and "%s" are two', (a, b) => {
  expect(sameStrength(a, b)).toBe(false)
  expect(sameStrength(b, a)).toBe(false)
})

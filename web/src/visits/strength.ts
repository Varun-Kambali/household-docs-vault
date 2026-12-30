// A strength is compared by its numbers, wherever it is from: it is printed or typed in figures, and
// a recording can have it in words.
const SMALL =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'
const VALUES = new Map([
  ...SMALL.split(' ').map((word, n) => [word, n] as const),
  ...TENS.split(' ').map((word, n) => [word, (n + 2) * 10] as const),
])
const SIZES = new Map([
  ['hundred', 100],
  ['thousand', 1000],
])

/** A whole number said in words, or null when they are not one number: "one twenty five" is 125,
 * "six fifty" 650, and "five five" nobody knows. */
function whole(words: string[]): number | null {
  let all = 0
  for (const word of words.filter((w) => w !== 'and')) {
    const size = SIZES.get(word)
    const value = VALUES.get(word)
    if (size !== undefined && all < 100) all = (all || 1) * size
    else if (value === undefined) return null
    else if (all > 0 && all < 10 && value > 9) all = all * 100 + value
    else if (all % 100 === 0 || (value < 10 && all % 100 > 10 && all % 10 === 0)) all += value
    else return null
  }
  return all
}

function number(text: string): string {
  const asWritten = text.replaceAll(' ', '')
  const words = text.split(/[\s-]+/).filter(Boolean)
  const at = words.indexOf('point')
  const before = whole(at < 0 ? words : words.slice(0, at))
  if (words.length === 0 || before === null) return asWritten
  if (at < 0) return String(before)
  const after = words.slice(at + 1).map((word) => VALUES.get(word) ?? 10)
  return after.length > 0 && after.every((n) => n < 10) ? `${before}.${after.join('')}` : asWritten
}

/** "40 mg" printed, "40" typed and "forty" heard are one, and so are "40/5" and "forty by five". */
export function figures(dose: string): string {
  const bare = dose.toLowerCase().replace(/\s*(mg|milligrams?)$/, '')
  return bare
    .split(/\/|\bby\b|\bslash\b/)
    .map(number)
    .join('/')
}

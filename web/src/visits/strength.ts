// Two strengths are compared by their numbers and units, as the Mac compares them: one is printed
// or typed in figures, and a recording can have it in words.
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
const UNITS = new Map(
  Object.entries({
    mg: 'mg milligram milligrams',
    mcg: 'mcg microgram micrograms \u00b5g \u03bcg',
    g: 'g gm gram grams',
    ml: 'ml millilitre millilitres milliliter milliliters',
    units: 'iu unit units',
    percent: '% percent',
  }).flatMap(([unit, words]) => words.split(' ').map((word) => [word, unit] as const)),
)
const IN_MG = new Map([
  ['mg', 1],
  ['mcg', 0.001],
  ['g', 1000],
])
const PARTS = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+|\p{L}+|%/gu
const JOINS = new Set(['by', 'slash', 'plus']) // "forty by five" is "40/5"
const SOLIDS = new Set(['tab', 'tablet', 'cap', 'capsule'])

type Amount = { value: number; unit?: string }

/** A number in words and how many words it takes: none, for any other word. */
type Said = [value: number, words: number]

const valueAt = (parts: string[], at: number): number | undefined => VALUES.get(parts[at] ?? '')

function belowHundred(parts: string[], at: number): Said {
  const first = valueAt(parts, at)
  if (first === undefined) return [0, 0]
  const next = first < 20 ? 0 : (valueAt(parts, at + 1) ?? 0)
  return next > 0 && next < 10 ? [first + next, 2] : [first, 1]
}

/** "One hundred and fifty" is 150, "six fifty" 650, "twelve point five" 12.5. */
function inWords(parts: string[], at: number): Said {
  let [value, words] = belowHundred(parts, at)
  const size = SIZES.get(parts[at + words] ?? '')
  if (size !== undefined && (words === 0 || value > 0)) {
    value = (value || 1) * size
    words += 1
    const and = parts[at + words] === 'and' ? 1 : 0
    const [rest, more] = belowHundred(parts, at + words + and)
    if (more > 0) [value, words] = [value + rest, words + and + more]
  } else if (value > 0 && value < 10) {
    const [rest, more] = belowHundred(parts, at + words)
    if (rest > 9) [value, words] = [value * 100 + rest, words + more]
  }
  const after = parts.slice(at + words, at + words + 3).join(' ')
  if (after === 'and a half' && words > 0) return [value + 0.5, words + 3]
  if (!after.startsWith('point')) return [value, words]
  let digits = ''
  for (let next = at + words + 1; (valueAt(parts, next) ?? 10) < 10; next += 1)
    digits += valueAt(parts, next)
  return digits === '' ? [value, words] : [Number(`${value}.${digits}`), words + 1 + digits.length]
}

/** The numbers of a strength with their units, or null when there is anything else in it. */
function read(dose: string): Amount[] | null {
  const parts = dose.toLowerCase().match(PARTS) ?? []
  const out: Amount[] = []
  for (let at = 0; at < parts.length; at += 1) {
    const part = parts[at]!
    const last = out.at(-1)
    const unit = UNITS.get(part)
    const [value, words] = inWords(parts, at)
    if (/\d/.test(part)) out.push({ value: Number(part.replaceAll(',', '')) })
    else if (words > 0) {
      out.push({ value })
      at += words - 1
    } else if (unit !== undefined && last !== undefined && last.unit === undefined) last.unit = unit
    else if (SOLIDS.has(part) && last !== undefined && last.value > 10 && at === parts.length - 1)
      return out
    else if (!JOINS.has(part)) return null
  }
  return out.length > 0 ? out : null
}

function isAmount(a: Amount, b: Amount): boolean {
  if (a.unit === undefined || b.unit === undefined) return a.value === b.value
  const [x, y] = [IN_MG.get(a.unit), IN_MG.get(b.unit)]
  if (x === undefined || y === undefined) return a.unit === b.unit && a.value === b.value
  // Without the last digits, where 0.07 g is not quite 70 mg.
  return (a.value * x).toPrecision(12) === (b.value * y).toPrecision(12)
}

/** "40 mg" printed, "40" typed and "forty" heard are one strength: a unit that is missing on one
 * side is no difference. */
export function sameStrength(a: string, b: string): boolean {
  if (a.toLowerCase() === b.toLowerCase()) return true
  const [x, y] = [read(a), read(b)]
  if (x === null || y === null || x.length !== y.length) return false
  return x.every((one, at) => isAmount(one, y[at]!))
}

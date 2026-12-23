// One colour per person: the six slots of the design (tokens --color-person-N), given in household
// order and cycling after six. A person's mark carries the slot, the name to print and the initial.
// The household owner "home" (papers of the whole household) has no slot and no colour.
import { useMemo } from 'react'

import { usePeopleList } from './usePeopleList.ts'

export const HOME_ID = 'home'
const SLOTS = 6

export type PersonMark = {
  id: string
  name: string // the full name: headers and accessible names
  short: string // dots, titles and the sidebar
  initial: string
  slot: number | null // 1 to 6, or null for home
}

export function personSlot(index: number): number {
  return (index % SLOTS) + 1
}

// The first word of each name, or the whole name when two people share that first word.
export function shortNames(names: string[]): string[] {
  const firsts = names.map((name) => name.trim().split(/\s+/)[0] ?? name)
  const count = new Map<string, number>()
  for (const first of firsts) {
    const key = first.toLowerCase()
    count.set(key, (count.get(key) ?? 0) + 1)
  }
  return names.map((name, i) =>
    (count.get(firsts[i]!.toLowerCase()) ?? 0) > 1 ? name : firsts[i]!,
  )
}

const HOME_MARK: PersonMark = { id: HOME_ID, name: 'Home', short: 'Home', initial: 'H', slot: null }

// The first letter of each name. Where two people share it, two: the first two letters of the first
// name, or the first letters of the first and last name when the first names start alike too. Ramesh
// and Rakesh Rao share even those: they get the first letter that tells them apart, Rm and Rk.
export function initials(names: string[]): string[] {
  const up = (text: string): string => text.charAt(0).toUpperCase()
  const words = names.map((name) => name.trim().split(/\s+/))
  const one = words.map((w) => up(w[0] ?? ''))
  const two = words.map((w) => one[words.indexOf(w)]! + (w[0] ?? '').charAt(1).toLowerCase())
  const alone = (list: string[], i: number): boolean =>
    list.filter((text) => text === list[i]).length === 1
  const ends = words.map((w, i) => (w.length === 1 ? two[i]! : one[i]! + up(w[w.length - 1]!)))
  const settled = words.map((_, i) => {
    if (alone(one, i)) return one[i]!
    if (alone(two, i)) return two[i]!
    const rivals = ends.filter((end, j) => end === ends[i] && !alone(one, j) && !alone(two, j))
    return words[i]!.length > 1 && rivals.length === 1 ? ends[i]! : null
  })
  const taken = new Set(settled)
  return words.map((w, i) => {
    if (settled[i] !== null) return settled[i]!
    const alike = words.filter((_, j) => j !== i && settled[j] === null && two[j] === two[i])
    for (const [at, letter] of [...(w[0] ?? '').toLowerCase()].entries()) {
      const face = one[i]! + letter
      const own = alike.every((other) => [...(other[0] ?? '').toLowerCase()][at] !== letter)
      const theirs = taken.has(face) || (face !== two[i] && two.includes(face)) // Kiran's "Ki"
      if (at < 2 || !own || theirs || !/\p{L}/u.test(letter)) continue
      taken.add(face)
      return face
    }
    return ends[i]!
  })
}

export function marksOf(
  people: ReadonlyArray<{ id: string; name: string }>,
): Map<string, PersonMark> {
  const shorts = shortNames(people.map((p) => p.name))
  const letters = initials(people.map((p) => p.name))
  const marks = new Map<string, PersonMark>()
  people.forEach((p, i) => {
    marks.set(p.id, {
      id: p.id,
      name: p.name,
      short: shorts[i]!,
      initial: letters[i]!,
      slot: personSlot(i),
    })
  })
  marks.set(HOME_ID, HOME_MARK)
  return marks
}

// The marks by id, read once with the household's people. Until they are read, or if they cannot
// be, only home is known, so a row shows no names rather than ids.
export function usePersonMarks(): ReadonlyMap<string, PersonMark> {
  const { people } = usePeopleList()
  return useMemo(
    () => marksOf(Array.isArray(people) ? people.filter((p) => typeof p?.name === 'string') : []),
    [people],
  )
}

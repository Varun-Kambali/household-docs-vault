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

export function marksOf(
  people: ReadonlyArray<{ id: string; name: string }>,
): Map<string, PersonMark> {
  const shorts = shortNames(people.map((p) => p.name))
  const marks = new Map<string, PersonMark>()
  people.forEach((p, i) => {
    marks.set(p.id, {
      id: p.id,
      name: p.name,
      short: shorts[i]!,
      initial: p.name.trim().charAt(0).toUpperCase(),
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

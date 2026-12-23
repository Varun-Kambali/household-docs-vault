import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { PEOPLE, stubApi } from '../test/api.ts'
import {
  HOME_ID,
  initials,
  marksOf,
  personSlot,
  shortNames,
  usePersonMarks,
} from './personColour.ts'

describe('person colours', () => {
  test('short names are first names unless two people share one', () => {
    expect(shortNames(['Ravi Kumar Rao', 'Kavita Rao'])).toEqual(['Ravi', 'Kavita'])
    expect(shortNames(['Ravi Rao', 'Ravi Shah'])).toEqual(['Ravi Rao', 'Ravi Shah'])
    expect(shortNames(['Ravi Rao', 'ravi Shah', 'Kavita Rao'])).toEqual([
      'Ravi Rao',
      'ravi Shah',
      'Kavita',
    ])
  })

  test('slots follow household order and cycle after six', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(personSlot)).toEqual([1, 2, 3, 4, 5, 6, 1])
  })

  test('marks carry slot, initial and short name, and the household owner has no slot', () => {
    const marks = marksOf([
      { id: 'p1', name: 'Ravi Kumar Rao' },
      { id: 'p2', name: 'Kavita Rao' },
    ])
    expect(marks.get('p2')).toEqual({
      id: 'p2',
      name: 'Kavita Rao',
      short: 'Kavita',
      initial: 'K',
      slot: 2,
    })
    expect(marks.get(HOME_ID)).toEqual({
      id: 'home',
      name: 'Home',
      short: 'Home',
      initial: 'H',
      slot: null,
    })
  })

  test.each([
    // Sisters and brothers often start alike and share a surname.
    [
      ['Ramesh Rao', 'Rakesh Rao', 'Rajesh Rao'],
      ['Rm', 'Rk', 'Rj'],
    ],
    [
      ['Kavita Rao', 'Kavya Rao', 'Kiran Rao'],
      ['Kt', 'Ky', 'Ki'],
    ],
    [
      ['Arjun', 'Arun'],
      ['Aj', 'Au'],
    ],
    // Two pairs whose first and last letters are the same as the other pair's.
    [
      ['Kavita Rao', 'Kavya Shah', 'Kiran Rao', 'Kishan Shah'],
      ['Kt', 'Ky', 'Kr', 'Ks'],
    ],
    [
      ['Ram Rao', 'Rama Rao'],
      ['RR', 'Ra'],
    ],
    // One is the start of the other: there is no letter of its own to show.
    [
      ['Ram', 'Rama'],
      ['Ra', 'Ra'],
    ],
    // They differ only in a vowel sign, which cannot stand alone in a circle.
    [
      ['सीता', 'सीतू'],
      ['सी', 'सी'],
    ],
  ])('names that start alike, %j, show the first letter that tells them apart', (names, faces) => {
    expect(initials(names)).toEqual(faces)
  })

  test('two people with one initial get two letters each, so a face is not only a colour', () => {
    const marks = marksOf([
      { id: 'p1', name: 'Ravi Kumar Rao' },
      { id: 'p2', name: 'Kavita Rao' },
      { id: 'p3', name: 'kiran Rao' },
      { id: 'p4', name: 'Kiran Shah' },
    ])
    expect([...marks.values()].map((m) => m.initial)).toEqual(['R', 'Ka', 'KR', 'KS', 'H'])
  })

  test('usePersonMarks reads the people once and adds home', async () => {
    const api = stubApi(() => ({ body: PEOPLE }))
    const { result } = renderHook(() => usePersonMarks())
    await waitFor(() => expect(result.current.get('p1')?.short).toBe('Ravi'))
    expect(result.current.get('home')?.slot).toBeNull()
    expect(api.calls.filter((call) => call.path === '/v1/people')).toHaveLength(1)
  })

  test('with no list yet, only home is known', () => {
    stubApi(() => 'hang')
    const { result } = renderHook(() => usePersonMarks())
    expect([...result.current.keys()]).toEqual(['home'])
  })
})

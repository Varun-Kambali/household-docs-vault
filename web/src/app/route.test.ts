import { describe, expect, test } from 'vitest'

import { AREAS } from './areas.ts'
import { hrefFor, parseRoute } from './route.ts'

describe('parseRoute', () => {
  test('/ is search and ?q= holds the prompt', () => {
    expect(parseRoute('/', '')).toEqual({ name: 'search', q: '' })
    expect(parseRoute('/', '?q=kavita%27s%20policy')).toEqual({
      name: 'search',
      q: "kavita's policy",
    })
  })

  test('the viewer takes an id, a page and lines', () => {
    expect(parseRoute('/doc/12', '?page=2&lines=3-5')).toEqual({
      name: 'doc',
      id: '12',
      page: 2,
      lines: '3-5',
    })
    expect(parseRoute('/doc/12', '')).toEqual({ name: 'doc', id: '12', page: 0, lines: null })
  })

  test('a page that is not a number counts as the first', () => {
    expect(parseRoute('/doc/12', '?page=abc')).toMatchObject({ page: 0 })
    expect(parseRoute('/doc/12', '?page=-4')).toMatchObject({ page: 0 })
  })

  test('inbox and each area are routes, and anything else is not found', () => {
    expect(parseRoute('/inbox', '')).toEqual({ name: 'inbox' })
    expect(parseRoute('/inbox/', '')).toEqual({ name: 'inbox' })
    expect(parseRoute('/coming-up', '')).toEqual({ name: 'coming' })
    expect(parseRoute('/coming-up/', '')).toEqual({ name: 'coming' })
    expect(parseRoute('/area/tax', '')).toEqual({ name: 'area', area: 'tax' })
    expect(parseRoute('/area/nonsense', '')).toEqual({ name: 'notfound' })
    expect(parseRoute('/doc/', '')).toEqual({ name: 'notfound' })
    expect(parseRoute('/elsewhere', '')).toEqual({ name: 'notfound' })
  })
})

describe('the answered field in the viewer address', () => {
  test('?field= names the stored field the answer came from', () => {
    expect(parseRoute('/doc/12', '?page=2&lines=3&field=policy_number')).toEqual({
      name: 'doc',
      id: '12',
      page: 2,
      lines: '3',
      field: 'policy_number',
    })
    expect(hrefFor({ name: 'doc', id: '12', page: 2, lines: '3', field: 'policy_number' })).toBe(
      '/doc/12?page=2&lines=3&field=policy_number',
    )
  })

  test('a field name that is not a plain word is dropped', () => {
    expect(parseRoute('/doc/12', '?field=a%20b%3Cscript')).toEqual({
      name: 'doc',
      id: '12',
      page: 0,
      lines: null,
    })
  })
})

describe('hrefFor', () => {
  test('writes the addresses parseRoute reads', () => {
    expect(hrefFor({ name: 'search', q: 'a b' })).toBe('/?q=a+b')
    expect(hrefFor({ name: 'search', q: '' })).toBe('/')
    expect(hrefFor({ name: 'inbox' })).toBe('/inbox')
    expect(hrefFor({ name: 'coming' })).toBe('/coming-up')
    expect(hrefFor({ name: 'area', area: 'rent' })).toBe('/area/rent')
    expect(hrefFor({ name: 'doc', id: '7', page: 1, lines: '2-4' })).toBe('/doc/7?page=1&lines=2-4')
    expect(hrefFor({ name: 'doc', id: '7', page: 0, lines: null })).toBe('/doc/7')
  })
})

describe('AREAS', () => {
  test('lists the twelve areas in the order of the vault', () => {
    expect(AREAS.map((a) => a.id)).toEqual([
      'insurance',
      'purchases',
      'identity',
      'vehicle',
      'work',
      'education',
      'tax',
      'cards',
      'medical',
      'property',
      'rent',
      'utilities',
    ])
    expect(AREAS[0]?.label).toBe('Insurance')
  })
})

describe('What we have', () => {
  test('/what-we-have opens the first person, /what-we-have/<id> one person or home', () => {
    expect(parseRoute('/what-we-have', '')).toEqual({ name: 'what', person: null })
    expect(parseRoute('/what-we-have/', '')).toEqual({ name: 'what', person: null })
    expect(parseRoute('/what-we-have/p2', '')).toEqual({ name: 'what', person: 'p2' })
    expect(parseRoute('/what-we-have/home', '')).toEqual({ name: 'what', person: 'home' })
    expect(parseRoute('/what-we-have/p%202', '')).toEqual({ name: 'what', person: 'p 2' })
    expect(parseRoute('/what-we-have/p1/extra', '')).toEqual({ name: 'notfound' })
  })

  test('the address writes back the same route', () => {
    expect(hrefFor({ name: 'what', person: null })).toBe('/what-we-have')
    expect(hrefFor({ name: 'what', person: 'p2' })).toBe('/what-we-have/p2')
    expect(hrefFor({ name: 'what', person: 'a b' })).toBe('/what-we-have/a%20b')
  })
})

test('a bad escape in a person address does not throw', () => {
  expect(parseRoute('/what-we-have/%zz', '')).toEqual({ name: 'what', person: '%zz' })
})

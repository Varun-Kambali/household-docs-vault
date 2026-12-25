import { describe, expect, test } from 'vitest'

import { EMPTY_LIST } from '../search/listQuery.ts'
import { AREAS } from './areas.ts'
import { hrefFor, parseRoute, type Route } from './route.ts'

describe('parseRoute', () => {
  test('/visits/<id> is the check of that recording', () => {
    expect(parseRoute('/visits/doc-visit', '')).toEqual({ name: 'visit', id: 'doc-visit' })
    expect(hrefFor({ name: 'visit', id: 'a b' })).toBe('/visits/a%20b')
  })

  test('/people is the household', () => {
    expect(parseRoute('/people', '')).toEqual({ name: 'household' })
    expect(hrefFor({ name: 'household' })).toBe('/people')
  })

  test('/devices is the signed-in devices list', () => {
    expect(parseRoute('/devices', '')).toEqual({ name: 'devices' })
    expect(hrefFor({ name: 'devices' })).toBe('/devices')
  })

  test('/add is the Add screen', () => {
    expect(parseRoute('/add', '')).toEqual({ name: 'add' })
    expect(hrefFor({ name: 'add' })).toBe('/add')
  })

  test('/ is Home', () => {
    expect(parseRoute('/', '')).toEqual({ name: 'home' })
    expect(parseRoute('/', '?other=1')).toEqual({ name: 'home' })
  })

  test('/search is search and ?q= holds the prompt', () => {
    expect(parseRoute('/search', '')).toEqual({ name: 'search', q: '' })
    expect(parseRoute('/search', '?q=passport')).toEqual({ name: 'search', q: 'passport' })
    expect(parseRoute('/search/', '?q=kavita%27s%20policy')).toEqual({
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
    expect(parseRoute('/inbox', '?item=12')).toEqual({ name: 'inbox', item: 12 })
    expect(hrefFor({ name: 'inbox', item: 12 })).toBe('/inbox?item=12')
    expect(parseRoute('/inbox', '?at=activity')).toEqual({ name: 'inbox', at: 'activity' })
    expect(parseRoute('/inbox', '?at=elsewhere')).toEqual({ name: 'inbox' })
    expect(hrefFor({ name: 'inbox', at: 'activity' })).toBe('/inbox?at=activity')
    expect(parseRoute('/coming-up', '')).toEqual({ name: 'coming' })
    expect(parseRoute('/coming-up/', '')).toEqual({ name: 'coming' })
    expect(parseRoute('/area/tax', '')).toEqual({ name: 'area', area: 'tax' })
    expect(parseRoute('/area/nonsense', '')).toEqual({ name: 'notfound' })
  })

  test('an area page may carry its own sort; newest is not written, and nonsense is ignored', () => {
    expect(parseRoute('/area/tax', '?sort=oldest')).toEqual({
      name: 'area',
      area: 'tax',
      sort: 'oldest',
    })
    expect(parseRoute('/area/tax', '?sort=name&people=p1')).toMatchObject({
      sort: 'name',
      list: { people: ['p1'] },
    })
    expect(parseRoute('/area/tax', '?sort=newest')).toEqual({ name: 'area', area: 'tax' })
    expect(parseRoute('/area/tax', '?sort=sideways')).toEqual({ name: 'area', area: 'tax' })
    expect(hrefFor({ name: 'area', area: 'tax', sort: 'oldest' })).toBe('/area/tax?sort=oldest')
    expect(
      hrefFor({
        name: 'area',
        area: 'tax',
        list: { ...EMPTY_LIST, areas: ['tax'], people: ['p1'] },
        sort: 'name',
      }),
    ).toBe('/area/tax?people=p1&areas=tax&sort=name')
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
    expect(hrefFor({ name: 'search', q: 'a b' })).toBe('/search?q=a+b')
    expect(hrefFor({ name: 'search', q: '' })).toBe('/search')
    expect(hrefFor({ name: 'home' })).toBe('/')
    expect(hrefFor({ name: 'person', id: 'kiran' })).toBe('/people/kiran')
    expect(hrefFor({ name: 'person', id: 'a b' })).toBe('/people/a%20b')
    expect(hrefFor({ name: 'notfound' })).toBe('/')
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

describe('the person page', () => {
  test('/people/<id> is one person or home', () => {
    expect(parseRoute('/people/kiran', '')).toEqual({ name: 'person', id: 'kiran' })
    expect(parseRoute('/people/home', '')).toEqual({ name: 'person', id: 'home' })
    expect(parseRoute('/people/p%202', '')).toEqual({ name: 'person', id: 'p 2' })
    expect(parseRoute('/people/p1/extra', '')).toEqual({ name: 'notfound' })
  })

  test('a bad escape in a person address does not throw', () => {
    expect(parseRoute('/people/%zz', '')).toEqual({ name: 'person', id: '%zz' })
  })

  test('the person address round-trips through hrefFor', () => {
    for (const id of ['p2', 'a b', 'home'])
      expect(parseRoute(hrefFor({ name: 'person', id }), '')).toEqual({ name: 'person', id })
  })

  test('every screen round-trips through hrefFor', () => {
    const routes: Route[] = [
      { name: 'home' },
      { name: 'inbox' },
      { name: 'coming' },
      { name: 'search', q: 'kavita policy' },
      { name: 'search', q: '', list: { ...EMPTY_LIST, people: ['p1'], role: 'expiry' } },
      { name: 'area', area: 'insurance' },
      {
        name: 'area',
        area: 'tax',
        list: { ...EMPTY_LIST, areas: ['tax'], people: ['p2'], from: '2026-01-01' },
        sort: 'name',
      },
      { name: 'doc', id: 'd1', page: 0, lines: null },
      { name: 'doc', id: 'd1', page: 2, lines: '3-5', field: 'policy_number' },
    ]
    for (const route of routes) {
      const [path = '', search = ''] = hrefFor(route).split('?')
      expect(parseRoute(path, search ? `?${search}` : '')).toEqual(route)
    }
  })
})

describe('old addresses redirect', () => {
  test('an old search address keeps its prompt', () => {
    expect(parseRoute('/', '?q=passport')).toEqual({ name: 'redirect', to: '/search?q=passport' })
  })

  test('an old list address keeps its query', () => {
    expect(parseRoute('/', '?people=p1&role=expiry')).toEqual({
      name: 'redirect',
      to: '/search?people=p1&role=expiry',
    })
  })

  test('/what-we-have/<id> goes to the person page, the bare address to Home', () => {
    expect(parseRoute('/what-we-have/kiran', '')).toEqual({
      name: 'redirect',
      to: '/people/kiran',
    })
    expect(parseRoute('/what-we-have/p%202', '')).toEqual({
      name: 'redirect',
      to: '/people/p%202',
    })
    expect(parseRoute('/what-we-have', '')).toEqual({ name: 'redirect', to: '/' })
    expect(parseRoute('/what-we-have/', '')).toEqual({ name: 'redirect', to: '/' })
  })
})

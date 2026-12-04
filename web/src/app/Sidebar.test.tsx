import type { ComponentProps } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { PEOPLE, listOut, row, stubApi } from '../test/api.ts'
import { areaList } from '../search/listQuery.ts'
import { AREAS } from './areas.ts'
import { hrefFor } from './route.ts'
import type { Route } from './route.ts'
import { marksOf, usePersonMarks } from '../common/personColour.ts'
import { Sidebar as RealSidebar } from './Sidebar.tsx'

// The app reads the people once and hands the marks down; this stands in for it.
function Sidebar(props: Omit<ComponentProps<typeof RealSidebar>, 'marks'>) {
  const marks = usePersonMarks()
  return <RealSidebar marks={marks} {...props} />
}

const ROWS = [
  row({ document_id: 'a', owner: 'p1', people: ['p1'], area: 'identity' }),
  row({ document_id: 'b', owner: 'p1', people: ['p1'], area: 'insurance' }),
  row({ document_id: 'c', owner: 'p2', people: ['p2'], area: 'insurance' }),
  row({ document_id: 'd', owner: 'home', people: ['home'], area: 'utilities' }),
]

function serve(rows = ROWS, people: { id: string; name: string }[] = PEOPLE) {
  stubApi((call) =>
    call.path === '/v1/people'
      ? { body: people }
      : call.path === '/v1/search/list'
        ? { body: listOut({ rows }) }
        : undefined,
  )
}

function mount(
  over: { route?: Route; onSpot?: (id: string | null) => void; onClose?: () => void } = {},
) {
  return render(
    <Sidebar
      route={over.route ?? { name: 'home' }}
      open={false}
      onClose={over.onClose ?? (() => undefined)}
      onSpot={over.onSpot ?? (() => undefined)}
      waiting={3}
      due={2}
      countsRound={0}
    />,
  )
}

beforeEach(() => serve())
afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('the places', () => {
  test('opening the sheet puts the keyboard on its first link', () => {
    const props = {
      route: { name: 'home' } as Route,
      onClose: () => undefined,
      onSpot: () => undefined,
      waiting: 3,
      due: 2,
      countsRound: 0,
    }
    const { rerender } = render(<Sidebar {...props} open={false} />)
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveFocus()
    rerender(<Sidebar {...props} open />)
    expect(screen.getByRole('link', { name: 'Home' })).toHaveFocus()
  })

  test('reads the counts again when asked, keeping the old numbers meanwhile', async () => {
    const { calls } = stubApi((call) =>
      call.path === '/v1/people'
        ? { body: PEOPLE }
        : call.path === '/v1/search/list'
          ? { body: listOut({ rows: ROWS }) }
          : undefined,
    )
    const props = {
      route: { name: 'home' } as Route,
      open: false,
      onClose: () => undefined,
      onSpot: () => undefined,
      waiting: 0,
      due: 0,
    }
    const { rerender } = render(<Sidebar {...props} countsRound={0} />)
    await screen.findByRole('link', { name: 'Ravi 2 papers' })
    rerender(<Sidebar {...props} countsRound={1} />)
    expect(screen.getByRole('link', { name: 'Ravi 2 papers' })).toBeInTheDocument()
    await waitFor(() => expect(calls.filter((c) => c.path === '/v1/search/list')).toHaveLength(2))
  })

  test('lists Home, Inbox and Coming up with their counts', async () => {
    mount()
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/')
    const inbox = screen.getByRole('link', { name: 'Inbox 3 waiting' })
    expect(inbox).toHaveAttribute('href', '/inbox')
    expect(inbox).toHaveTextContent('Inbox3')
    const coming = screen.getByRole('link', { name: 'Coming up 2 due now' })
    expect(coming).toHaveAttribute('href', '/coming-up')
  })

  test('shows no count when nothing waits', () => {
    render(
      <Sidebar
        route={{ name: 'home' }}
        open={false}
        onClose={() => undefined}
        onSpot={() => undefined}
        waiting={0}
        due={null}
        countsRound={0}
      />,
    )
    expect(screen.getByRole('link', { name: 'Inbox' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Coming up' })).toBeInTheDocument()
  })

  test('marks where you are', async () => {
    mount({ route: { name: 'inbox' } })
    expect(screen.getByRole('link', { name: 'Inbox 3 waiting' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  test('choosing a place asks the sheet to close', async () => {
    const onClose = vi.fn<() => void>()
    const user = userEvent.setup()
    mount({ onClose })
    await user.click(screen.getByRole('link', { name: 'Inbox 3 waiting' }))
    expect(window.location.pathname).toBe('/inbox')
    expect(onClose).toHaveBeenCalled()
  })
})

describe('the brand line', () => {
  test('names the family when everyone shares a last name', async () => {
    mount()
    expect(await screen.findByText('Rao family · 4 papers')).toBeInTheDocument()
  })

  test('says only the number when the last names differ', async () => {
    serve(ROWS, [
      { id: 'p1', name: 'Ravi Rao' },
      { id: 'p2', name: 'Meera Shah' },
    ])
    mount()
    expect(await screen.findByText('4 papers')).toBeInTheDocument()
  })

  test('says "1 paper" for one', async () => {
    serve([ROWS[0]!])
    mount()
    expect(await screen.findByText('Rao family · 1 paper')).toBeInTheDocument()
  })
})

describe('people', () => {
  test('show a face, a name and the count of papers', async () => {
    mount()
    const ravi = await screen.findByRole('link', { name: 'Ravi 2 papers' })
    expect(ravi).toHaveAttribute('href', '/people/p1')
    expect(within(ravi).getByRole('img', { name: 'Ravi Kumar Rao' })).toBeInTheDocument()
    expect(ravi).toHaveTextContent('Ravi2')
    expect(await screen.findByRole('link', { name: 'Kavita 1 paper' })).toBeInTheDocument()
  })

  test('the chevron unfolds the areas that person has papers in', async () => {
    const user = userEvent.setup()
    mount()
    const chevron = await screen.findByRole('button', { name: "Ravi's areas" })
    expect(chevron).toHaveAttribute('aria-expanded', 'false')
    await user.click(chevron)
    expect(chevron).toHaveAttribute('aria-expanded', 'true')
    const branch = within(document.getElementById(chevron.getAttribute('aria-controls')!)!)
    const links = branch.getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Insurance', 'Identity'])
    expect(links[0]).toHaveAttribute('href', '/area/insurance?people=p1&areas=insurance')
    await user.click(chevron)
    expect(chevron).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(chevron.getAttribute('aria-controls')!)).toBeNull()
  })

  test('clicking the name opens the person page and leaves the areas folded', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByRole('link', { name: 'Ravi 2 papers' }))
    expect(window.location.pathname).toBe('/people/p1')
    expect(screen.getByRole('button', { name: "Ravi's areas" })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  test('marks the person whose page is open', async () => {
    mount({ route: { name: 'person', id: 'p2' } })
    expect(await screen.findByRole('link', { name: 'Kavita 1 paper' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  test('pointing at or focusing a person reports them, and null on leave', async () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const user = userEvent.setup()
    mount({ onSpot })
    const ravi = await screen.findByRole('link', { name: 'Ravi 2 papers' })
    await user.hover(ravi)
    expect(onSpot).toHaveBeenLastCalledWith('p1')
    await user.unhover(ravi)
    expect(onSpot).toHaveBeenLastCalledWith(null)
    onSpot.mockClear()
    ravi.focus()
    expect(onSpot).toHaveBeenLastCalledWith('p1')
    await user.tab({ shift: true })
    expect(onSpot).toHaveBeenLastCalledWith(null)
  })

  test('Home papers shows with its count when the household owns a paper', async () => {
    mount()
    const home = await screen.findByRole('link', { name: 'Home papers 1 paper' })
    expect(home).toHaveAttribute('href', '/people/home')
  })

  test('Home papers is left out when the household owns none', async () => {
    serve(ROWS.slice(0, 3))
    mount()
    await screen.findByRole('link', { name: 'Ravi 2 papers' })
    expect(screen.queryByRole('link', { name: /^Home papers/ })).not.toBeInTheDocument()
  })
})

describe('areas', () => {
  test('show a count each, and the areas with no papers fold under a line', async () => {
    const user = userEvent.setup()
    mount()
    expect(await screen.findByRole('link', { name: 'Insurance 2 papers' })).toHaveAttribute(
      'href',
      '/area/insurance',
    )
    expect(screen.getByRole('link', { name: 'Utilities 1 paper' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Tax' })).not.toBeInTheDocument()
    const fold = screen.getByRole('button', { name: '9 empty areas' })
    expect(fold).toHaveAttribute('aria-expanded', 'false')
    await user.click(fold)
    expect(fold).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Tax' })).toHaveAttribute('href', '/area/tax')
  })

  test('an empty area you are on stays reachable', async () => {
    mount({ route: { name: 'area', area: 'tax' } })
    expect(await screen.findByRole('link', { name: 'Tax' })).toHaveAttribute('aria-current', 'page')
  })

  test('with every area empty, all twelve are folded', async () => {
    serve([])
    const user = userEvent.setup()
    mount()
    const fold = await screen.findByRole('button', { name: '12 empty areas' })
    for (const area of AREAS) {
      expect(screen.queryByRole('link', { name: area.label })).not.toBeInTheDocument()
    }
    await user.click(fold)
    for (const area of AREAS) {
      expect(screen.getByRole('link', { name: area.label })).toBeInTheDocument()
    }
    expect(screen.queryByRole('link', { name: /^Home papers/ })).not.toBeInTheDocument()
  })

  test('until the counts are read every area is listed, with no numbers', async () => {
    stubApi((call) => (call.path === '/v1/people' ? { body: PEOPLE } : 'hang'))
    mount()
    await waitFor(() => expect(screen.getByRole('link', { name: 'Insurance' })).toBeVisible())
    expect(screen.getAllByRole('link', { name: /^[A-Z][a-z]+$/ }).length).toBeGreaterThanOrEqual(
      AREAS.length,
    )
    expect(screen.queryByRole('button', { name: /empty area/ })).not.toBeInTheDocument()
  })
})

describe('the highlight that glides', () => {
  test('moves to the row under the pointer or the keyboard and hides when they leave', async () => {
    const user = userEvent.setup()
    const { container } = mount({ route: { name: 'inbox' } })
    const glide = container.querySelector<HTMLElement>('.glide')!
    const home = screen.getByRole('link', { name: 'Home' })
    await user.hover(home)
    expect(glide.style.opacity).toBe('1')
    expect(glide.style.transform).toMatch(/^translate\(/)
    // The selected row has its own background, so the highlight stays off it.
    await user.hover(screen.getByRole('link', { name: 'Inbox 3 waiting' }))
    expect(glide.style.opacity).toBe('0')
    // A move over something that is not a row changes nothing.
    await user.hover(container.querySelector('.sec')!)
    expect(glide.style.opacity).toBe('0')
    home.focus()
    expect(glide.style.opacity).toBe('1')
    await user.tab() // the next row is the selected Inbox
    expect(glide.style.opacity).toBe('0')
    await user.hover(home)
    expect(glide.style.opacity).toBe('1')
    container.querySelector('.side-list')!.dispatchEvent(new Event('pointerleave'))
    expect(glide.style.opacity).toBe('0')
    home.focus()
    home.blur()
    expect(glide.style.opacity).toBe('0')
  })
})

describe('what the sidebar leaves to the app', () => {
  test('reads the counts but not the people: it is handed their marks', async () => {
    const { calls } = stubApi((call) =>
      call.path === '/v1/search/list' ? { body: listOut({ rows: ROWS }) } : undefined,
    )
    render(
      <RealSidebar
        route={{ name: 'home' }}
        marks={marksOf(PEOPLE)}
        open={false}
        onClose={() => undefined}
        onSpot={() => undefined}
        waiting={0}
        due={0}
        countsRound={0}
      />,
    )
    expect(await screen.findByRole('link', { name: 'Ravi 2 papers' })).toBeInTheDocument()
    expect(calls.filter((c) => c.path === '/v1/people')).toHaveLength(0)
  })
})

describe('the Home papers row', () => {
  test('reports the spotlight on focus as well as on the pointer, and null on leaving', async () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const user = userEvent.setup()
    mount({ onSpot })
    const home = await screen.findByRole('link', { name: 'Home papers 1 paper' })
    await user.hover(home)
    expect(onSpot).toHaveBeenLastCalledWith('home')
    await user.unhover(home)
    expect(onSpot).toHaveBeenLastCalledWith(null)
    onSpot.mockClear()
    home.focus()
    expect(onSpot).toHaveBeenLastCalledWith('home')
    await user.tab()
    expect(onSpot).toHaveBeenLastCalledWith(null)
  })
})

describe('the fold of empty areas', () => {
  test('on an empty area it says shut, and opening and shutting it keeps that area reachable', async () => {
    const user = userEvent.setup()
    mount({ route: { name: 'area', area: 'tax' } })
    const fold = await screen.findByRole('button', { name: '9 empty areas' })
    expect(fold).toHaveAttribute('aria-expanded', 'false')
    const list = screen.getByRole('list', { name: 'Empty areas' })
    expect(
      within(list)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['Tax'])
    await user.click(fold)
    expect(fold).toHaveAttribute('aria-expanded', 'true')
    expect(
      within(screen.getByRole('list', { name: 'Empty areas' })).getAllByRole('link'),
    ).toHaveLength(9)
    await user.click(fold)
    expect(fold).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('link', { name: 'Tax' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('link', { name: 'Rent' })).not.toBeInTheDocument()
  })

  test('the list of empty areas has a name', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByRole('button', { name: '9 empty areas' }))
    expect(screen.getByRole('list', { name: 'Empty areas' })).toBeInTheDocument()
  })
})

describe('an area filtered to one person', () => {
  const route: Route = {
    name: 'area',
    area: 'insurance',
    list: { ...areaList('insurance'), people: ['p1'] },
  }

  test('marks the area row while that person is folded, and their own row once unfolded', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', hrefFor(route))
    mount({ route })
    const area = await screen.findByRole('link', { name: 'Insurance 2 papers' })
    expect(area).toHaveAttribute('aria-current', 'page')
    await user.click(screen.getByRole('button', { name: "Ravi's areas" }))
    expect(area).not.toHaveAttribute('aria-current')
    const branch = within(document.getElementById('branch-p1')!)
    expect(branch.getByRole('link', { name: 'Insurance' })).toHaveAttribute('aria-current', 'page')
    await user.click(screen.getByRole('button', { name: "Ravi's areas" }))
    expect(screen.getByRole('link', { name: 'Insurance 2 papers' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

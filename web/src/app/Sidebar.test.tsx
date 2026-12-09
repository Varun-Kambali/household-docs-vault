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
      onClose={over.onClose ?? (() => undefined)}
      onSpot={over.onSpot ?? (() => undefined)}
      waiting={3}
      due={2}
      countsRound={0}
    />,
  )
}

beforeEach(() => {
  localStorage.clear()
  serve()
})
afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('the places', () => {
  test('on a phone the list leaves out Home and Coming up, which the bottom bar has', () => {
    const view = render(
      <Sidebar
        route={{ name: 'home' }}
        onClose={() => undefined}
        onSpot={() => undefined}
        waiting={3}
        due={2}
        countsRound={0}
        phone
      />,
    )
    expect(screen.queryByRole('link', { name: 'Home' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Coming up/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Inbox 3 waiting' })).toBeInTheDocument()
    expect(screen.getByText('People')).toBeInTheDocument()
    expect(screen.getByText('Areas')).toBeInTheDocument()
    view.unmount()
    mount()
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Coming up/ })).toBeInTheDocument()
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
    // The current row has the chip, so the highlight stays off it.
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
    await user.tab() // its pin button: still the same row, so still the spot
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

describe('pinned', () => {
  const pinnedList = () => screen.getByRole('list', { name: 'Pinned' })
  const pinnedLinks = () =>
    within(pinnedList())
      .getAllByRole('link')
      .map((link) => link.getAttribute('aria-label'))

  test('says how to pin while nothing is pinned', async () => {
    mount()
    await screen.findByRole('link', { name: 'Ravi 2 papers' })
    expect(screen.getByText('Pin a person or area to keep it here.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Pinned' })).not.toBeInTheDocument()
    expect(screen.getByText('Pinned')).toBeInTheDocument()
  })

  test('has a pin button on every person, Home papers and area row, named for it', async () => {
    const user = userEvent.setup()
    mount()
    await screen.findByRole('link', { name: 'Ravi 2 papers' })
    for (const name of [
      'Pin Ravi',
      'Pin Kavita',
      'Pin Home papers',
      'Pin Insurance',
      'Pin Utilities',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    await user.click(screen.getByRole('button', { name: '9 empty areas' }))
    expect(screen.getByRole('button', { name: 'Pin Tax' })).toBeInTheDocument()
    // Nothing on the places, and no pin button inside any link.
    expect(
      screen.queryByRole('button', { name: /Pin (Home|Inbox|Coming up)$/ }),
    ).not.toBeInTheDocument()
    for (const link of screen.getAllByRole('link')) {
      expect(within(link).queryByRole('button')).not.toBeInTheDocument()
    }
  })

  test('pins and unpins a person from their row; the Pinned row goes to the same place', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByRole('button', { name: 'Pin Kavita' }))
    expect(pinnedLinks()).toEqual(['Kavita 1 paper'])
    const pinned = within(pinnedList()).getByRole('link')
    expect(pinned).toHaveAttribute('href', '/people/p2')
    expect(pinned).toHaveTextContent('Kavita1')
    expect(within(pinned).getByRole('img', { name: 'Kavita Rao' })).toBeInTheDocument()
    expect(screen.queryByText('Pin a person or area to keep it here.')).not.toBeInTheDocument()
    // The row below has its own button, which now reads Unpin, and so does the pinned one.
    expect(screen.getAllByRole('button', { name: 'Unpin Kavita' })).toHaveLength(2)
    await user.click(screen.getAllByRole('button', { name: 'Unpin Kavita' })[1]!)
    expect(screen.queryByRole('list', { name: 'Pinned' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pin Kavita' })).toBeInTheDocument()
  })

  test('pins an area, and Home papers, and a pin shows the count of its row', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByRole('button', { name: 'Pin Insurance' }))
    await user.click(screen.getByRole('button', { name: 'Pin Home papers' }))
    const [area, home] = within(pinnedList()).getAllByRole('link')
    expect(area).toHaveAttribute('href', '/area/insurance')
    expect(area).toHaveAttribute('aria-label', 'Insurance 2 papers')
    expect(area).toHaveTextContent('Insurance2')
    expect(home).toHaveAttribute('href', '/people/home')
    expect(home).toHaveAttribute('aria-label', 'Home papers 1 paper')
    expect(within(pinnedList()).getAllByRole('listitem')).toHaveLength(2)
  })

  test('keeps pins in the order they were pinned', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByRole('button', { name: 'Pin Kavita' }))
    await user.click(screen.getByRole('button', { name: 'Pin Insurance' }))
    await user.click(screen.getByRole('button', { name: 'Pin Ravi' }))
    expect(pinnedLinks()).toEqual(['Kavita 1 paper', 'Insurance 2 papers', 'Ravi 2 papers'])
    await user.click(within(pinnedList()).getAllByRole('button', { name: 'Unpin Kavita' })[0]!)
    await user.click(screen.getByRole('button', { name: 'Pin Kavita' }))
    expect(pinnedLinks()).toEqual(['Insurance 2 papers', 'Ravi 2 papers', 'Kavita 1 paper'])
  })

  test('remembers the pins in this browser', async () => {
    const user = userEvent.setup()
    const { unmount } = mount()
    await user.click(await screen.findByRole('button', { name: 'Pin Ravi' }))
    expect(JSON.parse(localStorage.getItem('arca.pins')!)).toEqual([{ kind: 'person', id: 'p1' }])
    unmount()
    mount()
    expect(await screen.findByRole('list', { name: 'Pinned' })).toBeInTheDocument()
    expect(pinnedLinks()).toEqual(['Ravi 2 papers'])
  })

  test('ignores a stored pin for someone or somewhere that is gone', async () => {
    localStorage.setItem(
      'arca.pins',
      JSON.stringify([
        { kind: 'person', id: 'p9' },
        { kind: 'area', id: 'gone' },
        { kind: 'type', id: 'health_policy' },
        { kind: 'area', id: 'utilities' },
      ]),
    )
    mount()
    await screen.findByRole('link', { name: 'Ravi 2 papers' })
    expect(pinnedLinks()).toEqual(['Utilities 1 paper'])
  })

  test('a pin of Home papers waits for the household to own a paper', async () => {
    localStorage.setItem('arca.pins', JSON.stringify([{ kind: 'person', id: 'home' }]))
    serve(ROWS.slice(0, 3))
    mount()
    await screen.findByRole('link', { name: 'Ravi 2 papers' })
    expect(screen.queryByRole('list', { name: 'Pinned' })).not.toBeInTheDocument()
    expect(screen.getByText('Pin a person or area to keep it here.')).toBeInTheDocument()
  })

  test('keeps the pins of people while the household is still being read', async () => {
    localStorage.setItem('arca.pins', JSON.stringify([{ kind: 'person', id: 'p2' }]))
    const user = userEvent.setup()
    let release!: (people: typeof PEOPLE) => void
    const held = new Promise<{ body: typeof PEOPLE }>((resolve) => {
      release = (people) => resolve({ body: people })
    })
    stubApi((call) =>
      call.path === '/v1/people'
        ? held
        : call.path === '/v1/search/list'
          ? { body: listOut({ rows: ROWS }) }
          : undefined,
    )
    mount()
    await screen.findByRole('link', { name: 'Insurance 2 papers' })
    await user.click(screen.getByRole('button', { name: 'Pin Insurance' }))
    expect(pinnedLinks()).toEqual(['Insurance 2 papers'])
    release(PEOPLE)
    await screen.findByRole('link', { name: 'Ravi 2 papers' })
    expect(pinnedLinks()).toEqual(['Kavita 1 paper', 'Insurance 2 papers'])
  })

  test('the pin button can be reached and used with the keyboard alone', async () => {
    const user = userEvent.setup()
    mount()
    const link = await screen.findByRole('link', { name: 'Ravi 2 papers' })
    link.focus()
    await user.tab() // the chevron
    await user.tab()
    const button = screen.getByRole('button', { name: 'Pin Ravi' })
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(pinnedLinks()).toEqual(['Ravi 2 papers'])
    // The same button stays where the keyboard was.
    expect(screen.getAllByRole('button', { name: 'Unpin Ravi' })[1]).toHaveFocus()
  })

  test('with storage off the pins last for the session and the sidebar works', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('off', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByRole('button', { name: 'Pin Ravi' }))
    expect(pinnedLinks()).toEqual(['Ravi 2 papers'])
    vi.restoreAllMocks()
  })

  test('unpinning from Pinned moves the keyboard to the pin that takes its place', async () => {
    const user = userEvent.setup()
    mount()
    for (const name of ['Pin Kavita', 'Pin Insurance', 'Pin Ravi']) {
      await user.click(await screen.findByRole('button', { name }))
    }
    const unpin = (name: string) =>
      within(pinnedList()).getByRole('button', { name: `Unpin ${name}` })
    await user.click(unpin('Insurance'))
    expect(unpin('Ravi')).toHaveFocus() // the one that moved up
    await user.click(unpin('Ravi'))
    expect(unpin('Kavita')).toHaveFocus() // nothing after it: the one before
    await user.click(unpin('Kavita'))
    // Nothing left: the keyboard goes to the same row below, now offering Pin again.
    expect(screen.getByRole('button', { name: 'Pin Kavita' })).toHaveFocus()
  })

  test('unpinning the last pin of a folded empty area leaves the keyboard in the sidebar', async () => {
    const user = userEvent.setup()
    mount()
    const fold = await screen.findByRole('button', { name: '9 empty areas' })
    await user.click(fold)
    await user.click(screen.getByRole('button', { name: 'Pin Tax' }))
    await user.click(fold) // shut again: the row below is gone
    await user.click(within(pinnedList()).getByRole('button', { name: 'Unpin Tax' }))
    expect(document.body).not.toHaveFocus()
    expect(screen.getByRole('navigation', { name: 'Vault' })).toContainElement(
      document.activeElement as HTMLElement,
    )
    // The row it came from is shut away, so the keyboard goes to the fold that holds it, not Home.
    expect(screen.getByRole('button', { name: '9 empty areas' })).toHaveFocus()
  })

  test('a pinned person reports the spotlight like their row does', async () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const user = userEvent.setup()
    mount({ onSpot })
    await user.click(await screen.findByRole('button', { name: 'Pin Kavita' }))
    onSpot.mockClear()
    const pinned = within(pinnedList()).getByRole('link')
    await user.hover(pinned)
    expect(onSpot).toHaveBeenLastCalledWith('p2')
    await user.unhover(pinned)
    expect(onSpot).toHaveBeenLastCalledWith(null)
  })

  test('unpinning a person from Pinned clears the spotlight on them', async () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const user = userEvent.setup()
    mount({ onSpot })
    await user.click(await screen.findByRole('button', { name: 'Pin Kavita' }))
    await user.click(screen.getByRole('button', { name: 'Pin Insurance' }))
    await user.hover(within(pinnedList()).getAllByRole('link')[0]!)
    expect(onSpot).toHaveBeenLastCalledWith('p2')
    await user.click(within(pinnedList()).getByRole('button', { name: 'Unpin Kavita' }))
    expect(onSpot).toHaveBeenLastCalledWith(null)
    expect(within(pinnedList()).getByRole('button', { name: 'Unpin Insurance' })).toHaveFocus()
  })

  test('marks the pinned row of the page you are on, as the row below is', async () => {
    localStorage.setItem('arca.pins', JSON.stringify([{ kind: 'person', id: 'p2' }]))
    mount({ route: { name: 'person', id: 'p2' } })
    await screen.findByRole('list', { name: 'Pinned' })
    const rows = screen.getAllByRole('link', { name: 'Kavita 1 paper' })
    expect(rows).toHaveLength(2)
    for (const each of rows) expect(each).toHaveAttribute('aria-current', 'page')
  })

  test('choosing a pinned row asks the sheet to close', async () => {
    const onClose = vi.fn<() => void>()
    const user = userEvent.setup()
    mount({ onClose })
    await user.click(await screen.findByRole('button', { name: 'Pin Kavita' }))
    await user.click(within(pinnedList()).getByRole('link'))
    expect(window.location.pathname).toBe('/people/p2')
    expect(onClose).toHaveBeenCalled()
  })
})

describe('the morph from a person row', () => {
  // A View Transitions stand-in: it notes the row's face name at call time and runs the update
  // callback in a microtask, as the browser does.
  function stubTransition() {
    const seen = { calls: 0, names: [] as string[], updated: null as Promise<void> | null }
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: (change: () => Promise<void> | void) => {
        seen.calls++
        seen.names.push(
          document.querySelector<HTMLElement>('.it .av')?.style.viewTransitionName ?? '',
        )
        const updateCallbackDone = Promise.resolve().then(change)
        seen.updated = updateCallbackDone
        return {
          finished: updateCallbackDone,
          ready: updateCallbackDone.then(() => undefined),
          updateCallbackDone,
          skipTransition: () => undefined,
        }
      },
    })
    return seen
  }

  afterEach(() => {
    Reflect.deleteProperty(document, 'startViewTransition')
    document.documentElement.classList.remove('morphing')
  })

  function named(): Element[] {
    return [...document.querySelectorAll<HTMLElement>('*')].filter(
      (el) => (el.style.viewTransitionName ?? '') !== '',
    )
  }

  test('clicking a person row morphs from its face', async () => {
    const user = userEvent.setup()
    const seen = stubTransition()
    mount()
    await user.click(await screen.findByRole('link', { name: 'Ravi 2 papers' }))
    expect(seen.calls).toBe(1)
    expect(seen.names).toEqual(['arca-person'])
    expect(window.location.pathname).toBe('/people/p1')
    await seen.updated
    await waitFor(() => expect(document.documentElement).not.toHaveClass('morphing'))
  })

  test("the row's face gives up the name before the person page is captured", async () => {
    const user = userEvent.setup()
    const seen = stubTransition()
    mount()
    const link = await screen.findByRole('link', { name: 'Ravi 2 papers' })
    await user.click(link)
    await seen.updated
    expect(link.querySelector<HTMLElement>('.av')!.style.viewTransitionName).toBe('')
    expect(link).toBeInTheDocument()
    await waitFor(() => expect(document.documentElement).not.toHaveClass('morphing'))
  })

  test('area and place rows navigate without a morph', async () => {
    const user = userEvent.setup()
    const seen = stubTransition()
    mount()
    await user.click(await screen.findByRole('link', { name: /^Insurance/ }))
    expect(window.location.pathname).toBe('/area/insurance')
    await user.click(screen.getByRole('link', { name: /^Inbox/ }))
    expect(window.location.pathname).toBe('/inbox')
    expect(seen.calls).toBe(0)
  })

  test('Home papers opens without a face to land on', async () => {
    const user = userEvent.setup()
    const seen = stubTransition()
    mount()
    await user.click(await screen.findByRole('link', { name: /^Home papers/ }))
    expect(window.location.pathname).toBe('/people/home')
    expect(seen.calls).toBe(1)
    await waitFor(() => expect(document.documentElement).not.toHaveClass('morphing'), {
      timeout: 1500,
    })
    expect(named()).toHaveLength(0)
  })
})

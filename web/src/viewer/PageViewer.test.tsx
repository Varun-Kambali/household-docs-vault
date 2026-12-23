/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { App } from '../app/App.tsx'
import { LINES, PEOPLE, document, stubApi, type Call, type Reply } from '../test/api.ts'

const page_document = window.document

function open(path: string): void {
  window.history.replaceState(null, '', path)
}

type Replies = { doc?: Reply; reveal?: Reply; lines?: Reply }

function api(replies: Replies = {}) {
  return stubApi((call: Call): Reply | undefined => {
    if (call.path === '/v1/needs-a-look') return { body: [] }
    if (call.path === '/v1/people') return { body: PEOPLE }
    if (call.path.endsWith('/lines')) return replies.lines ?? { body: LINES }
    if (call.path === '/v1/documents/doc-a/notes')
      return { body: { paper: 'Steel cupboard', login: '' } }
    if (call.path === '/v1/documents/doc-a') return replies.doc ?? { body: document() }
    if (call.path.endsWith('/reveal')) return replies.reveal ?? { status: 204 }
    return undefined
  })
}

// A page scrolls into view: the observers the viewer made are told so.
const watchers: { callback: IntersectionObserverCallback; seen: Set<Element> }[] = []
class FakeObserver {
  private readonly entry: { callback: IntersectionObserverCallback; seen: Set<Element> }
  constructor(callback: IntersectionObserverCallback) {
    this.entry = { callback, seen: new Set() }
    watchers.push(this.entry)
  }
  observe(element: Element): void {
    this.entry.seen.add(element)
  }
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
}

function scrollTo(pageNumber: number): void {
  const frame = screen.getByTestId(`page-${pageNumber}`)
  act(() => {
    for (const watcher of watchers) {
      if (watcher.seen.has(frame)) {
        watcher.callback(
          [{ isIntersecting: true, target: frame } as unknown as IntersectionObserverEntry],
          {} as IntersectionObserver,
        )
      }
    }
  })
}

const images = () => screen.queryAllByRole('img').filter((el) => el.tagName === 'IMG')

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

beforeEach(() => {
  watchers.length = 0
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  const written: string[] = []
  vi.stubGlobal('navigator', {
    ...window.navigator,
    clipboard: {
      writeText: (text: string) => {
        written.push(text)
        return Promise.resolve()
      },
    },
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  open('/')
})

describe('the page viewer', () => {
  test('a field with nothing in it is left out, a list as much as a word (ctx-12)', async () => {
    open('/doc/doc-a')
    const fields = { insurer: 'Care Health', insured: [], nominee: '', dependants: ['Meera'] }
    const field_kinds = {
      insurer: 'text',
      insured: 'list',
      nominee: 'text',
      dependants: 'list',
    } as never
    api({ doc: { body: document({ fields, field_kinds }) } })
    render(<App />)
    await flush()
    const names = [...window.document.querySelectorAll('.fields dt')].map((dt) => dt.textContent)
    expect(names).toHaveLength(2)
    expect(names.join()).not.toMatch(/insured|nominee/i)
  })

  test('shows the document, loads the open page and the others as they come into view', async () => {
    open('/doc/doc-a?page=1&lines=3')
    api()
    render(<App />)
    await flush()
    expect(screen.getByRole('heading', { level: 1, name: 'Health policy' })).toBeInTheDocument()
    expect(screen.getByText(/Kavita Rao\/Insurance\/2026-09-20 Health policy/)).toBeInTheDocument()
    // two pages are laid out; only the open one has loaded its image
    expect(screen.getByTestId('page-1')).toBeInTheDocument()
    expect(screen.getByTestId('page-2')).toBeInTheDocument()
    expect(images().map((img) => img.getAttribute('src'))).toEqual([
      expect.stringContaining('/v1/documents/doc-a/pages/0.png'),
    ])
    scrollTo(2)
    expect(images().map((img) => img.getAttribute('src'))).toEqual([
      expect.stringContaining('/v1/documents/doc-a/pages/0.png'),
      expect.stringContaining('/v1/documents/doc-a/pages/1.png'),
    ])
  })

  test('Left and Right move between pages and the address follows', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    fireEvent.keyDown(pageBody(), { key: 'ArrowRight' })
    expect(window.location.search).toBe('?page=2')
    fireEvent.keyDown(pageBody(), { key: 'ArrowRight' })
    expect(window.location.search).toBe('?page=2')
    fireEvent.keyDown(pageBody(), { key: 'ArrowLeft' })
    expect(window.location.search).toBe('?page=1')
    fireEvent.keyDown(pageBody(), { key: 'ArrowLeft' })
    expect(window.location.search).toBe('?page=1')
  })

  test('outlines the lines in the address, each a button named by its line', async () => {
    open('/doc/doc-a?page=1&lines=3,4')
    api()
    render(<App />)
    await flush()
    const first = screen.getByRole('button', { name: 'Line 4: Policy Number' })
    expect(screen.getByRole('button', { name: 'Line 5: P/21/2138/5675525' })).toBeInTheDocument()
    fireEvent.click(first)
    expect(window.location.search).toBe('?page=1&lines=3')
    expect(screen.queryByRole('button', { name: /^Line 5/ })).not.toBeInTheDocument()
  })

  test('fit width and 100% are a two-option control', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    const group = screen.getByRole('radiogroup', { name: 'Page size' })
    const fit = within(group).getByRole('radio', { name: 'Fit width' })
    const full = within(group).getByRole('radio', { name: '100%' })
    expect(fit).toBeChecked()
    fireEvent.click(full)
    expect(full).toBeChecked()
    expect(screen.getByTestId('page-1')).toHaveAttribute('data-size', 'actual')
    expect(images()[0]?.getAttribute('src')).toContain('width=1600')
  })

  test('Show in folder opens it, or copies the Drive path when the Mac says no', async () => {
    open('/doc/doc-a?page=1')
    const { calls } = api({ reveal: { status: 409, body: { detail: 'Not here.' } } })
    render(<App />)
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }))
    await flush()
    expect(calls.some((c) => c.path === '/v1/documents/doc-a/reveal' && c.method === 'POST')).toBe(
      true,
    )
    expect(screen.getByText('Drive path copied')).toBeInTheDocument()
  })

  test('Download original is the raw file as an attachment', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    const link = screen.getByRole('link', { name: 'Download original' })
    expect(link).toHaveAttribute('href', '/v1/documents/doc-a/file')
    expect(link).toHaveAttribute('download')
  })

  test('lists the stored fields, and an ID number is masked until Show', async () => {
    open('/doc/doc-a?page=1')
    api({
      doc: {
        body: document({
          doc_type: 'aadhaar',
          fields: { holder: 'Kavita Rao', number: '2345 6789 0123' },
          field_kinds: { holder: 'text', number: 'identifier' },
        }),
      },
    })
    render(<App />)
    await flush()
    expect(screen.getByText('Kavita Rao', { selector: 'dd' })).toBeInTheDocument()
    expect(screen.queryByText('2345 6789 0123')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show number' }))
    expect(screen.getByText('2345 6789 0123')).toBeInTheDocument()
  })

  test.each(['birth_certificate', 'marriage_certificate'])(
    'the number on a %s is masked until Show, and Hide masks it again',
    async (docType) => {
      open('/doc/doc-a?page=1')
      api({
        doc: {
          body: document({
            doc_type: docType,
            fields: { number: 'KA/2019/004821' },
            field_kinds: { number: 'identifier' },
          }),
        },
      })
      render(<App />)
      await flush()
      expect(screen.getByText('•••• 4821')).toBeInTheDocument()
      expect(screen.queryByText('KA/2019/004821')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Show number' }))
      expect(screen.getByText('KA/2019/004821')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Hide number' }))
      expect(screen.queryByText('KA/2019/004821')).not.toBeInTheDocument()
    },
  )

  test("field names are the vault's own labels, with a fallback for any other", async () => {
    open('/doc/doc-a?page=1')
    api({
      doc: {
        body: document({
          doc_type: 'card_statement',
          fields: { last4: '4242', bank: 'HDFC', odd_thing: 'x' },
          field_kinds: {},
        }),
      },
    })
    render(<App />)
    await flush()
    expect(screen.getByText('Last four digits', { selector: 'dt' })).toBeInTheDocument()
    expect(screen.getByText('Bank', { selector: 'dt' })).toBeInTheDocument()
    expect(screen.getByText('Odd thing', { selector: 'dt' })).toBeInTheDocument()
  })

  test('a card does not offer Download original, as the server refuses its raw bytes', async () => {
    for (const docType of ['card_front', 'card_statement', 'card_welcome_letter']) {
      open('/doc/doc-a?page=1')
      api({ doc: { body: document({ doc_type: docType, fields: { bank: 'HDFC' } }) } })
      const view = render(<App />)
      await flush()
      expect(screen.getByRole('button', { name: 'Show in folder' })).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Download original' })).not.toBeInTheDocument()
      view.unmount()
    }
  })

  test('a card says where its number is kept', async () => {
    open('/doc/doc-a?page=1')
    api({ doc: { body: document({ doc_type: 'card_front', fields: { bank: 'HDFC' } }) } })
    render(<App />)
    await flush()
    expect(
      screen.getByText(
        'The card number and CVV are kept in Secrets.kdbx and open with the master password.',
      ),
    ).toBeInTheDocument()
  })

  test('a card front with a stored secret shows Show card details and opens Card details', async () => {
    const user = userEvent.setup()
    open('/doc/doc-a?page=1')
    api({
      doc: {
        body: document({ doc_type: 'card_front', fields: { bank: 'HDFC' }, has_secret: true }),
      },
    })
    render(<App />)
    await flush()
    const trigger = screen.getByRole('button', { name: 'Show card details' })
    expect(trigger).toHaveClass('button', 'card-secret-trigger')
    expect(trigger).not.toHaveClass('button-primary')
    await user.click(trigger)
    expect(screen.getByRole('heading', { name: 'Card details' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('heading', { name: 'Card details' })).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  test('Show card details sits in the panel on a wide window and above the pages on a narrow one', async () => {
    for (const narrow of [false, true]) {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: narrow && query === '(max-width: 60rem)',
        addEventListener: () => {},
        removeEventListener: () => {},
      }))
      open('/doc/doc-a?page=1')
      api({
        doc: {
          body: document({ doc_type: 'card_front', fields: { bank: 'HDFC' }, has_secret: true }),
        },
      })
      const view = render(<App />)
      await flush()
      const trigger = screen.getByRole('button', { name: 'Show card details' })
      const panel = screen.getByRole('complementary', { name: 'About this file' })
      const pages = page_document.querySelector('.viewer-pages')!
      expect(panel.contains(trigger)).toBe(!narrow)
      const after = trigger.compareDocumentPosition(pages) & Node.DOCUMENT_POSITION_FOLLOWING
      expect(after !== 0).toBe(narrow)
      view.unmount()
    }
  })

  test('closing Card details returns focus to a tapped trigger even when it was not focused first', async () => {
    const user = userEvent.setup()
    open('/doc/doc-a?page=1')
    api({
      doc: {
        body: document({ doc_type: 'card_front', fields: { bank: 'HDFC' }, has_secret: true }),
      },
    })
    render(<App />)
    await flush()
    const trigger = screen.getByRole('button', { name: 'Show card details' })
    expect(page_document.activeElement).not.toBe(trigger)
    // A tap on iPhone Safari fires click without focusing the button first; opener restores focus.
    fireEvent.click(trigger)
    expect(screen.getByRole('heading', { name: 'Card details' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(trigger).toHaveFocus()
  })

  test('non-card documents and card fronts without a stored secret do not show Show card details', async () => {
    for (const [docType, hasSecret] of [
      ['card_front', false],
      ['health_policy', false],
      ['card_statement', false],
      ['card_welcome_letter', false],
    ] as const) {
      open('/doc/doc-a?page=1')
      api({ doc: { body: document({ doc_type: docType, has_secret: hasSecret }) } })
      const view = render(<App />)
      await flush()
      expect(screen.queryByRole('button', { name: 'Show card details' })).not.toBeInTheDocument()
      view.unmount()
    }
  })

  test('says so when the file is not there, and while it loads', async () => {
    open('/doc/doc-a?page=1')
    api({ doc: { status: 404, body: { detail: 'That file is not available.' } } })
    render(<App />)
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Loading the document')
    await flush()
    expect(screen.getByRole('alert')).toHaveTextContent('That file is not available.')
  })

  test('a page that cannot be drawn says so in its place', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    fireEvent.error(images()[0]!)
    expect(screen.getByText('This page cannot be shown.')).toBeInTheDocument()
  })

  test('scrolls the cited box into view once the lines arrive, smoothly unless motion is reduced', async () => {
    open('/doc/doc-a?page=1&lines=4')
    api()
    const scrolled: { element: Element; options: unknown }[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
      scrolled.push({ element: this, options })
    }
    try {
      render(<App />)
      await flush()
      const box = screen.getByRole('button', { name: 'Line 5: P/21/2138/5675525' })
      const last = scrolled.at(-1)
      expect(last?.element).toBe(box)
      expect(last?.options).toEqual({ block: 'center', behavior: 'smooth' })
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  test('does not animate the scroll when the person asked for reduced motion', async () => {
    open('/doc/doc-a?page=1&lines=4')
    api()
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
    }))
    const scrolled: { element: Element; options: unknown }[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
      scrolled.push({ element: this, options })
    }
    try {
      render(<App />)
      await flush()
      const box = screen.getByRole('button', { name: 'Line 5: P/21/2138/5675525' })
      expect(scrolled.at(-1)?.element).toBe(box)
      expect(scrolled.at(-1)?.options).toEqual({ block: 'center', behavior: 'auto' })
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  test('a paper opened at its first page with nothing cited stays at its top', async () => {
    open('/doc/doc-a?page=1')
    api()
    const frames: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.classList.contains('page-frame')) frames.push(this)
    }
    try {
      render(<App />)
      await flush()
      expect(screen.getByTestId('page-1')).toBeInTheDocument()
      // Centring the first page slid a phone screen down under its status bar.
      expect(frames).toEqual([])
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  test('under StrictMode a paper opened at its first page still stays at its top', async () => {
    open('/doc/doc-a?page=1')
    api()
    const frames: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.classList.contains('page-frame')) frames.push(this)
    }
    try {
      // StrictMode runs each effect twice in development, with the refs kept.
      render(
        <StrictMode>
          <App />
        </StrictMode>,
      )
      await flush()
      expect(screen.getByTestId('page-1')).toBeInTheDocument()
      expect(frames).toEqual([])
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  test('a paper opened at a later page, or a move back to the first, brings that page into view', async () => {
    open('/doc/doc-a?page=2')
    api()
    const frames: (string | null)[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.classList.contains('page-frame')) frames.push(this.getAttribute('data-testid'))
    }
    try {
      render(<App />)
      await flush()
      expect(frames.at(-1)).toBe('page-2')
      fireEvent.keyDown(pageBody(), { key: 'ArrowLeft' })
      await flush()
      expect(frames.at(-1)).toBe('page-1')
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  test('another paper opened at its first page from inside the viewer also stays at its top', async () => {
    open('/doc/doc-a?page=2')
    stubApi((call: Call): Reply | undefined => {
      if (call.path === '/v1/needs-a-look') return { body: [] }
      if (call.path === '/v1/people') return { body: PEOPLE }
      if (call.path.endsWith('/lines')) return { body: LINES }
      if (call.path.endsWith('/notes')) return { body: { paper: '', login: '' } }
      if (call.path === '/v1/documents/doc-a') return { body: document() }
      if (call.path === '/v1/documents/doc-b') return { body: document({ id: 'doc-b' }) }
      return undefined
    })
    const frames: (string | null)[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.classList.contains('page-frame')) frames.push(this.getAttribute('data-testid'))
    }
    try {
      render(<App />)
      await flush()
      expect(frames).toEqual(['page-2'])
      // The same viewer stays mounted from one paper to the next.
      act(() => {
        // replaceState, not pushState: a longer history changes Escape for the tests after this one.
        window.history.replaceState(null, '', '/doc/doc-b?page=1')
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
      await flush()
      expect(screen.getByTestId('page-1')).toBeInTheDocument()
      expect(frames).toEqual(['page-2'])
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  test('at 100% the pages still load only as they come into view', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    fireEvent.click(screen.getByRole('radio', { name: '100%' }))
    expect(images()).toHaveLength(1)
    scrollTo(2)
    expect(images()).toHaveLength(2)
  })

  test('Download original saves under the file own name', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    expect(screen.getByRole('link', { name: 'Download original' })).toHaveAttribute(
      'download',
      '2026-09-20 Health policy - Care Health.pdf',
    )
  })

  test('shows amounts and dates the way the answer writes them, identifiers as stored', async () => {
    open('/doc/doc-a?page=1')
    api({
      doc: {
        body: document({
          fields: {
            sum_insured: '1000000',
            end_date: '2027-09-19',
            policy_number: 'P/21/2138/5675525',
          },
          field_kinds: { sum_insured: 'amount', end_date: 'date', policy_number: 'identifier' },
        }),
      },
    })
    render(<App />)
    await flush()
    expect(screen.getByText('Rs 10,00,000', { selector: 'dd' })).toBeInTheDocument()
    expect(screen.getByText('19 Sep 2027', { selector: 'dd' })).toBeInTheDocument()
    const id = screen.getByText('P/21/2138/5675525', { selector: 'dd' })
    expect(id).toHaveClass('identifier')
  })

  test('Escape returns to the results', async () => {
    open('/doc/doc-a?page=1')
    api()
    vi.spyOn(window.history, 'length', 'get').mockReturnValue(3)
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined)
    render(<App />)
    await flush()
    fireEvent.keyDown(pageBody(), { key: 'Escape' })
    expect(back).toHaveBeenCalled()
  })

  test('Escape with nowhere to go back to opens Search', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    fireEvent.keyDown(pageBody(), { key: 'Escape' })
    expect(window.location.pathname).toBe('/search')
  })

  test('plus, minus and reset change the scale between 1 and 4', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    const group = screen.getByRole('group', { name: 'Zoom' })
    const zoomOut = within(group).getByRole('button', { name: 'Zoom out' })
    const reset = within(group).getByRole('button', { name: 'Reset zoom' })
    const zoomIn = within(group).getByRole('button', { name: 'Zoom in' })

    expect(zoomOut).toBeDisabled()
    expect(reset).toBeDisabled()
    expect(zoomIn).toBeEnabled()

    fireEvent.click(zoomIn)
    expect(zoomOut).toBeEnabled()
    expect(reset).toBeEnabled()

    for (let i = 0; i < 6; i += 1) fireEvent.click(zoomIn)
    expect(zoomIn).toBeDisabled()

    fireEvent.click(zoomOut)
    expect(zoomIn).toBeEnabled()

    fireEvent.click(reset)
    expect(zoomOut).toBeDisabled()
    expect(reset).toBeDisabled()
  })

  test('the page number and the zoom buttons follow the page on the screen', async () => {
    open('/doc/doc-a')
    api()
    render(<App />)
    await flush()
    const group = screen.getByRole('group', { name: 'Zoom' })
    const zoomIn = within(group).getByRole('button', { name: 'Zoom in' })
    const zoomOut = within(group).getByRole('button', { name: 'Zoom out' })
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    fireEvent.click(zoomIn)
    expect(zoomOut).toBeEnabled()
    scrollTo(2)
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
    expect(window.location.search).toBe('') // scrolling is reading, not a move to another address
    expect(zoomOut).toBeDisabled() // page 2 is not zoomed yet
    fireEvent.click(zoomIn)
    expect(zoomOut).toBeEnabled()
    fireEvent.click(zoomIn)
    scrollTo(1)
    fireEvent.click(zoomOut) // page 1 was one step in, page 2 is two
    expect(zoomOut).toBeDisabled()
    scrollTo(2)
    fireEvent.click(zoomOut)
    expect(zoomOut).toBeEnabled()
  })

  test('the arrow keys go on from the page on the screen', async () => {
    open('/doc/doc-a')
    api({ doc: { body: document({ page_count: 4 }) } })
    render(<App />)
    await flush()
    scrollTo(3)
    fireEvent.keyDown(pageBody(), { key: 'ArrowRight' })
    expect(window.location.search).toBe('?page=4')
    expect(screen.getByText('Page 4 of 4')).toBeInTheDocument()
    scrollTo(3)
    const seen = vi.fn<() => void>()
    screen.getByTestId('page-4').scrollIntoView = seen
    fireEvent.keyDown(pageBody(), { key: 'ArrowRight' }) // the address says page 4 already
    expect(seen).toHaveBeenCalled()
    expect(screen.getByText('Page 4 of 4')).toBeInTheDocument()
  })

  test('with the panel under the pages, each page carries its own number and the panel the total', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 60rem)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    open('/doc/doc-a')
    api()
    render(<App />)
    await flush()
    const captions = [...window.document.querySelectorAll('.viewer-page-number')]
    expect(captions.map((c) => c.textContent)).toEqual(['Page 1 of 2', 'Page 2 of 2'])
    expect(
      within(screen.getByRole('complementary', { name: 'About this file' })).getByText('2 pages'),
    ).toBeInTheDocument()
  })

  test('changing page or page size resets the zoom', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    const group = screen.getByRole('group', { name: 'Zoom' })
    const reset = within(group).getByRole('button', { name: 'Reset zoom' })
    const zoomIn = within(group).getByRole('button', { name: 'Zoom in' })

    fireEvent.click(zoomIn)
    expect(reset).toBeEnabled()
    fireEvent.keyDown(pageBody(), { key: 'ArrowRight' })
    expect(window.location.search).toBe('?page=2')
    expect(reset).toBeDisabled()

    fireEvent.click(zoomIn)
    expect(reset).toBeEnabled()
    fireEvent.click(screen.getByRole('radio', { name: '100%' }))
    expect(reset).toBeDisabled()
  })

  test('four Zoom in presses then four Zoom out presses leave Zoom out and Reset disabled and touch-action pan-x pan-y', async () => {
    open('/doc/doc-a?page=1')
    api()
    render(<App />)
    await flush()
    const group = screen.getByRole('group', { name: 'Zoom' })
    const zoomOut = within(group).getByRole('button', { name: 'Zoom out' })
    const reset = within(group).getByRole('button', { name: 'Reset zoom' })
    const zoomIn = within(group).getByRole('button', { name: 'Zoom in' })
    const layer = page_document.querySelector('.zoom-layer') as HTMLElement

    expect(layer.style.overflow).toBe('clip')
    expect(layer.style.touchAction).toBe('pan-x pan-y')

    for (let i = 0; i < 4; i += 1) fireEvent.click(zoomIn)
    expect(zoomOut).toBeEnabled()
    expect(reset).toBeEnabled()
    expect(layer.style.touchAction).toBe('none')

    for (let i = 0; i < 4; i += 1) fireEvent.click(zoomOut)
    expect(zoomOut).toBeDisabled()
    expect(reset).toBeDisabled()
    expect(layer.style.touchAction).toBe('pan-x pan-y')
  })

  test('choosing another field while zoomed resets the scale to 1 and then scrolls', async () => {
    open('/doc/doc-a?page=1&lines=4&field=policy_number')
    api({
      doc: {
        body: document({
          field_lines: {
            insurer: { page: 1, lines: [0] },
            policy_number: { page: 1, lines: [4] },
          },
        }),
      },
    })
    const events: string[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.classList.contains('outline')) {
        events.push(
          `scroll:${(page_document.querySelector('.zoom-layer') as HTMLElement).style.touchAction}`,
        )
      }
    }
    try {
      render(<App />)
      await flush()
      const group = screen.getByRole('group', { name: 'Zoom' })
      const reset = within(group).getByRole('button', { name: 'Reset zoom' })
      const zoomIn = within(group).getByRole('button', { name: 'Zoom in' })
      const layer = page_document.querySelector('.zoom-layer') as HTMLElement
      const content = page_document.querySelector('.zoom-content') as HTMLElement

      fireEvent.click(zoomIn)
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })
      expect(reset).toBeEnabled()
      expect(layer.style.touchAction).toBe('none')
      expect(content.style.transition).not.toBe('none')
      events.length = 0

      fireEvent.click(screen.getByRole('button', { name: 'Insurer: Care Health, show on page' }))
      expect(reset).toBeDisabled()
      expect(layer.style.touchAction).toBe('pan-x pan-y')
      expect(events).toEqual(['scroll:pan-x pan-y'])
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })
      expect(content.style.transition).toBe('none')
      expect(content.style.transform).toContain('scale(1)')
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  test('the viewport meta never sets user-scalable=no or maximum-scale', () => {
    const html = readFileSync(join(import.meta.dirname, '../../index.html'), 'utf8')
    const match = /<meta\b[^>]*name=["']viewport["'][^>]*>/i.exec(html)
    expect(match).not.toBeNull()
    expect(match![0]).not.toMatch(/user-scalable\s*=\s*(no|0)/i)
    expect(match![0]).not.toMatch(/maximum-scale/i)
  })
})

function pageBody(): HTMLElement {
  return window.document.body
}

test('the title is the kind of document', async () => {
  open('/doc/doc-a?page=1')
  api()
  render(<App />)
  await flush()
  expect(page_document.title).toBe('Health policy - Arca')
})

test('the field the answer came from is marked, and only that one', async () => {
  open('/doc/doc-a?page=1&lines=4&field=policy_number')
  api()
  render(<App />)
  await flush()
  const marked = page_document.querySelectorAll('.field[aria-current="true"]')
  expect(marked).toHaveLength(1)
  expect(marked[0]).toHaveTextContent('Policy number')
})

test('the fields come before the notes, so the field you came to check is near the top', async () => {
  open('/doc/doc-a?page=1&lines=4&field=policy_number')
  api()
  render(<App />)
  await flush()
  const fields = page_document.querySelector('dl.fields') as Element
  const notes = page_document.querySelector('fieldset.notes') as Element
  expect(fields.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('the chosen field row is brought into view inside the inspector, by the least movement', async () => {
  open('/doc/doc-a?page=1&lines=4&field=policy_number')
  api({ doc: { body: document({ field_lines: { policy_number: { page: 1, lines: [4] } } }) } })
  const scrolled: { element: Element; options: unknown }[] = []
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
    scrolled.push({ element: this, options })
  }
  try {
    render(<App />)
    await flush()
    const pressed = page_document.querySelector('.field-go[aria-pressed="true"]')
    const own = scrolled.find((s) => s.element === pressed)
    expect(own?.options).toEqual({ block: 'nearest' })
  } finally {
    Element.prototype.scrollIntoView = original
  }
})

test('with no field in the address nothing is marked', async () => {
  open('/doc/doc-a?page=1')
  api()
  render(<App />)
  await flush()
  expect(page_document.querySelectorAll('.field[aria-current]')).toHaveLength(0)
})

test('the inspector is headed by the kind of document, with the file name as a caption', async () => {
  open('/doc/doc-a?page=1')
  api()
  render(<App />)
  await flush()
  const panel = screen.getByRole('complementary', { name: 'About this file' })
  expect(within(panel).getByRole('heading', { name: 'Health policy' })).toBeInTheDocument()
  expect(within(panel).getByText(/2026-09-20 Health policy - Care Health\.pdf/)).toHaveClass(
    'inspector-path',
  )
})

test('the inspector holds the notes editor for this document', async () => {
  open('/doc/doc-a')
  api()
  render(<App />)
  const aside = await screen.findByRole('complementary', { name: 'About this file' })
  await flush()
  expect(within(aside).getByLabelText('Where the paper is')).toHaveValue('Steel cupboard')
  expect(within(aside).getByLabelText('Where the login is')).toHaveValue('')
})

describe('choosing a field moves the citation box to its line', () => {
  const located = {
    insurer: { page: 1, lines: [0] },
    policy_number: { page: 2, lines: [4] },
  }
  const withLines = () => api({ doc: { body: document({ field_lines: located }) } })

  test('says what the pin beside a value does (blind-11)', async () => {
    open('/doc/doc-a?page=1')
    withLines()
    render(<App />)
    await flush()
    expect(screen.getByText(/^A value with the pin/)).toHaveTextContent(
      'A value with the pin shows its line on the page.',
    )
  })

  test('choosing a field moves the citation box to its line', async () => {
    open('/doc/doc-a?page=1&lines=4&field=policy_number')
    withLines()
    render(<App />)
    await flush()
    expect(screen.getByRole('button', { name: /^Line 5:/ })).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Insurer: Care Health, show on page' }),
    )
    expect(window.location.search).toBe('?page=1&lines=0&field=insurer')
    expect(await screen.findByRole('button', { name: /^Line 1:/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Line 5:/ })).not.toBeInTheDocument()
  })

  test('choosing a field scrolls its box into view, and choosing it again scrolls back', async () => {
    open('/doc/doc-a?page=1')
    withLines()
    const scrolled: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    try {
      render(<App />)
      await flush()
      const button = screen.getByRole('button', { name: /^Insurer/ })
      await userEvent.click(button)
      const box = await screen.findByRole('button', { name: /^Line 1:/ })
      expect(scrolled.at(-1)).toBe(box)
      // The reader scrolls elsewhere, then chooses the same field again.
      scrolled.length = 0
      await userEvent.click(button)
      expect(scrolled.at(-1)).toBe(screen.getByRole('button', { name: /^Line 1:/ }))
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  test('a field on another page moves the page too', async () => {
    open('/doc/doc-a?page=1')
    withLines()
    render(<App />)
    await flush()
    await userEvent.click(
      screen.getByRole('button', { name: 'Policy number: P/21/2138/5675525, show on page' }),
    )
    expect(window.location.search).toBe('?page=2&lines=4&field=policy_number')
    expect(screen.getByTestId('page-2')).toHaveAttribute('data-current', 'true')
  })

  test('a field without a located line is plain text', async () => {
    open('/doc/doc-a?page=1')
    api({ doc: { body: document({ field_lines: { insurer: located.insurer } }) } })
    render(<App />)
    await flush()
    const panel = screen.getByRole('complementary', { name: 'About this file' })
    expect(within(panel).getByRole('button', { name: /^Insurer/ })).toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: /^Policy number/ })).not.toBeInTheDocument()
    expect(within(panel).getByText('P/21/2138/5675525')).toBeInTheDocument()
  })

  test('the address is replaced, not pushed, so Back still leaves the viewer', async () => {
    open('/doc/doc-a?page=1')
    withLines()
    render(<App />)
    await flush()
    const before = window.history.length
    await userEvent.click(screen.getByRole('button', { name: /^Insurer/ }))
    expect(window.history.length).toBe(before)
  })

  test('focus stays on the field button, which is marked as chosen', async () => {
    open('/doc/doc-a?page=1')
    withLines()
    render(<App />)
    await flush()
    const button = screen.getByRole('button', { name: /^Insurer/ })
    await userEvent.click(button)
    expect(button).toHaveFocus()
    expect(screen.getByRole('button', { name: /^Insurer/ })).toBe(button)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^Policy number/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  test('a field named in the address starts chosen', async () => {
    open('/doc/doc-a?page=1&lines=4&field=policy_number')
    withLines()
    render(<App />)
    await flush()
    expect(screen.getByRole('button', { name: /^Policy number/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('Tab moves through the fields in order, and Enter and Space choose', async () => {
    open('/doc/doc-a?page=1')
    withLines()
    render(<App />)
    await flush()
    const first = screen.getByRole('button', { name: /^Insurer/ })
    const second = screen.getByRole('button', { name: /^Policy number/ })
    first.focus()
    await userEvent.tab()
    expect(second).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(window.location.search).toBe('?page=2&lines=4&field=policy_number')
    first.focus()
    await userEvent.keyboard(' ')
    expect(window.location.search).toBe('?page=1&lines=0&field=insurer')
    expect(first).toHaveFocus()
  })

  test('a masked ID number has its own button beside Show', async () => {
    open('/doc/doc-a?page=1')
    api({
      doc: {
        body: document({
          doc_type: 'aadhaar',
          fields: { number: '2345 6789 0123' },
          field_kinds: { number: 'identifier' },
          field_lines: { number: { page: 1, lines: [3] } },
        }),
      },
    })
    render(<App />)
    await flush()
    expect(screen.getByRole('button', { name: /^Show number$/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Number, show on page' }))
    expect(window.location.search).toBe('?page=1&lines=3&field=number')
  })

  test('the open reveal sheet belongs to one card document id', async () => {
    open('/doc/card-a?page=1')
    stubApi((call: Call): Reply | undefined => {
      if (call.path === '/v1/needs-a-look') return { body: [] }
      if (call.path === '/v1/people') return { body: PEOPLE }
      if (call.path.endsWith('/lines'))
        return { body: { page: 0, width: 100, height: 100, lines: [] } }
      if (call.path.endsWith('/notes')) return { body: { paper: '', login: '' } }
      if (call.path === '/v1/documents/card-a') {
        return {
          body: document({ id: 'card-a', doc_type: 'card_front', has_secret: true, page_count: 1 }),
        }
      }
      if (call.path === '/v1/documents/card-b') {
        return {
          body: document({ id: 'card-b', doc_type: 'card_front', has_secret: true, page_count: 1 }),
        }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<App />)
    await flush()
    await user.click(screen.getByRole('button', { name: 'Show card details' }))
    expect(screen.getByRole('dialog', { name: 'Card details' })).toBeInTheDocument()

    act(() => {
      window.history.replaceState(null, '', '/doc/card-b?page=1')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await flush()
    expect(screen.queryByRole('dialog', { name: 'Card details' })).not.toBeInTheDocument()
  })

  test('a page load error does not carry over to the next document', async () => {
    const useDocumentMod = await import('./useDocument.ts')
    const spy = vi.spyOn(useDocumentMod, 'useDocument').mockImplementation((docId: string) => ({
      loaded: { state: 'full', doc: document({ id: docId, page_count: 1 }) },
      reload: () => undefined,
    }))
    stubApi((call: Call): Reply | undefined => {
      if (call.path.endsWith('/lines')) return { body: LINES }
      if (call.path.endsWith('/notes')) return { body: { paper: '', login: '' } }
      return undefined
    })
    try {
      const { PageViewer } = await import('./PageViewer.tsx')
      const { rerender } = render(<PageViewer id="doc-a" page={1} lines={null} />)
      fireEvent.error(screen.getByRole('img', { name: 'Page 1 of 1' }))
      expect(screen.getByText('This page cannot be shown.')).toBeInTheDocument()

      rerender(<PageViewer id="doc-b" page={1} lines={null} />)
      expect(screen.queryByText('This page cannot be shown.')).not.toBeInTheDocument()
      expect(screen.getByRole('img', { name: 'Page 1 of 1' })).toHaveAttribute(
        'src',
        expect.stringContaining('/v1/documents/doc-b/pages/0.png'),
      )
    } finally {
      spy.mockRestore()
    }
  })

  test('arrow keys, j, k and Escape do nothing behind an open dialog', async () => {
    open('/doc/doc-a?page=2')
    api()
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined)
    render(<App />)
    await flush()

    const dialog = page_document.createElement('dialog')
    dialog.setAttribute('open', '')
    page_document.body.append(dialog)
    try {
      for (const key of ['ArrowRight', 'ArrowLeft', 'j', 'k', 'Escape']) {
        fireEvent.keyDown(dialog, { key })
      }
      expect(window.location.pathname).toBe('/doc/doc-a')
      expect(window.location.search).toBe('?page=2')
      expect(back).not.toHaveBeenCalled()
    } finally {
      dialog.remove()
    }
  })
})

describe('changing the kind or the person', () => {
  test('the paper is read again after it moved, and says where it went', async () => {
    open('/doc/doc-a')
    let owner = 'p2'
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/needs-a-look') return { body: [] }
      if (call.path === '/v1/people') return { body: PEOPLE }
      if (call.path === '/v1/documents/doc-a/move') {
        owner = (call.body as { owner: string }).owner
        return { body: { id: 'doc-a' } }
      }
      if (call.path === '/v1/documents/doc-a')
        return {
          body: document({
            owner,
            rel_path: `${owner === 'p1' ? 'Ravi Kumar Rao' : 'Kavita Rao'}/Insurance/a.pdf`,
          }),
        }
      return undefined
    })
    render(<App />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Change kind or person' }))
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Whose is it?' }), 'p1')
    await user.click(screen.getByRole('button', { name: 'Move it' }))
    expect(await screen.findByText('Ravi Kumar Rao/Insurance/a.pdf')).toBeInTheDocument()
    expect(screen.getByText('Moved to Ravi Kumar Rao, Insurance.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change kind or person' })).toHaveFocus()
    expect(calls.filter((c) => c.path === '/v1/documents/doc-a')).toHaveLength(2)
  })
})

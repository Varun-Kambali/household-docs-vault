import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { PagesContext } from './pages.ts'
import { Strip } from './Strip.tsx'

afterEach(() => window.history.replaceState(null, '', '/'))

const PLACE = { page: 2, top: 0.4, bottom: 0.415, left: 0.05, right: 0.95 }
const WORDS = 'Telma 40 mg printed'

type Pending = { resolve: (src: string) => void; reject: () => void }

function pages() {
  const asked = new Map<string, Pending>()
  const load = (url: string) =>
    new Promise<string>((resolve, reject) => {
      asked.set(url, { resolve, reject: () => reject(new Error('no page')) })
    })
  const page = (doc: string) => asked.get(`/v1/documents/${doc}/pages/1.png?width=2000`)!
  return { load, page }
}

function show(load: (url: string) => Promise<string>) {
  const onOpen = vi.fn<() => void>()
  const strip = (doc: string) => (
    <PagesContext value={load}>
      <Strip doc={doc} place={PLACE} words={WORDS} onOpen={onOpen} />
    </PagesContext>
  )
  const view = render(strip('a'))
  return { onOpen, change: (doc: string) => view.rerender(strip(doc)) }
}

describe('the printed row cut from the page', () => {
  test('a page that cannot be had leaves the words and a link to the paper', async () => {
    const { load, page } = pages()
    const { onOpen } = show(load)
    await act(async () => page('a').reject())
    expect(screen.getByText(WORDS)).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    const link = screen.getByRole('link', { name: 'Open the prescription' })
    expect(link).toHaveAttribute('href', '/doc/a?page=2')
    await userEvent.setup().click(link)
    expect(onOpen).toHaveBeenCalledOnce()
    expect(window.location.pathname).toBe('/doc/a')
  })

  test.each(['arrives', 'fails'])(
    'a page of the paper used before that %s late does not replace the new one',
    async (what) => {
      const { load, page } = pages()
      const { change } = show(load)
      change('b')
      await act(async () => page('b').resolve('blob:new'))
      await act(async () => {
        if (what === 'arrives') page('a').resolve('blob:old')
        else page('a').reject()
      })
      expect(screen.getByRole('img', { name: WORDS })).toHaveAttribute('src', 'blob:new')
    },
  )

  test('the row is cut again when the screen is turned', async () => {
    let width = 300
    let resized: () => void = () => undefined
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    const { load, page } = pages()
    show(load)
    await act(async () => page('a').resolve('blob:a'))
    const image = screen.getByRole('img', { name: WORDS })
    Object.defineProperty(image, 'naturalWidth', { value: 2000 })
    Object.defineProperty(image, 'naturalHeight', { value: 2800 })
    fireEvent.load(image)
    const narrow = image.style.width
    expect(narrow).not.toBe('')
    width = 1100
    act(() => resized())
    expect(parseFloat(image.style.width)).toBeGreaterThan(parseFloat(narrow))
  })

  test('a picture with no size is not cut to nothing', async () => {
    const { load, page } = pages()
    show(load)
    await act(async () => page('a').resolve('blob:a'))
    const image = screen.getByRole('img', { name: WORDS })
    fireEvent.load(image)
    expect(image.getAttribute('style')).toBeNull()
  })
})

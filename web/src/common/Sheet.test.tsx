import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Sheet } from './Sheet.tsx'

// jsdom has no showModal; the sheet falls back to the open attribute, as Dialog does.
function Harness({ children }: { children?: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Opener
      </button>
      <Sheet open={open} title="Menu" onClose={() => setOpen(false)}>
        {children ?? <a href="/x">First link</a>}
      </Sheet>
    </>
  )
}

const dialog = () => document.querySelector('dialog')!

describe('the sheet', () => {
  test('opens modal, Escape closes, focus returns', async () => {
    const showModal = vi.fn<() => void>(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    HTMLDialogElement.prototype.showModal = showModal
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    }
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Opener' })
    await user.click(opener)
    expect(showModal).toHaveBeenCalledOnce()
    expect(dialog()).toHaveAttribute('open')
    expect(screen.getByRole('heading', { name: 'Menu' })).toBeInTheDocument()
    // The first thing in the body takes the keyboard, not the Close button above it.
    expect(screen.getByRole('link', { name: 'First link' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(dialog()).not.toHaveAttribute('open')
    expect(opener).toHaveFocus()
  })

  test('an Escape that a control inside already used does not close it', async () => {
    const user = userEvent.setup()
    render(
      <Harness>
        <input
          aria-label="Date"
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.preventDefault()
          }}
        />
      </Harness>,
    )
    await user.click(screen.getByRole('button', { name: 'Opener' }))
    await user.click(screen.getByRole('textbox', { name: 'Date' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('heading', { name: 'Menu' })).toBeInTheDocument()
    screen.getByRole('button', { name: 'Close' }).focus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('heading', { name: 'Menu' })).not.toBeInTheDocument()
  })

  test('the Close button closes it', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Opener' }))
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('link', { name: 'First link' })).not.toBeInTheDocument()
  })

  test('a field marked data-autofocus takes the keyboard first', async () => {
    const user = userEvent.setup()
    render(
      <Harness>
        <a href="/x">First link</a>
        <input aria-label="Name" data-autofocus="" />
      </Harness>,
    )
    await user.click(screen.getByRole('button', { name: 'Opener' }))
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
  })

  test('it asks the browser to close on any dismiss, and is named by its title', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Opener' }))
    expect(dialog()).toHaveAttribute('closedby', 'any')
    expect(dialog()).toHaveAccessibleName('Menu')
  })

  test('without closedby support a backdrop click closes it only when press and click both landed on the backdrop', async () => {
    // The backdrop is the dialog element itself: a click whose target is the dialog and not the
    // panel inside it landed outside the sheet.
    expect('closedBy' in HTMLDialogElement.prototype).toBe(false)
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Opener' }))
    fireEvent.click(screen.getByRole('link', { name: 'First link' }))
    expect(screen.getByRole('heading', { name: 'Menu' })).toBeInTheDocument()

    // Drag starting inside the panel and releasing on the backdrop must not close the sheet.
    fireEvent.pointerDown(screen.getByRole('link', { name: 'First link' }))
    fireEvent.click(dialog())
    expect(screen.getByRole('heading', { name: 'Menu' })).toBeInTheDocument()

    // Press and click both on the backdrop close it.
    fireEvent.pointerDown(dialog())
    fireEvent.click(dialog())
    expect(screen.queryByRole('heading', { name: 'Menu' })).not.toBeInTheDocument()
  })

  test('where closedby is supported the browser closes it, so a click on the dialog is left alone', async () => {
    Object.defineProperty(HTMLDialogElement.prototype, 'closedBy', {
      configurable: true,
      value: 'any',
    })
    try {
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Opener' }))
      fireEvent.click(dialog())
      expect(screen.getByRole('heading', { name: 'Menu' })).toBeInTheDocument()
    } finally {
      delete (HTMLDialogElement.prototype as { closedBy?: string }).closedBy
    }
  })

  test('the browser closing it (cancel, from the back gesture or Escape) closes it in the app too', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Opener' }))
    const cancel = new Event('cancel', { cancelable: true })
    act(() => {
      dialog().dispatchEvent(cancel)
    })
    expect(cancel.defaultPrevented).toBe(true)
    expect(screen.queryByRole('heading', { name: 'Menu' })).not.toBeInTheDocument()
  })
})

describe('where the focus goes when it closes', () => {
  function Page({ goes }: { goes: 'title' | 'nowhere' }) {
    const [open, setOpen] = useState(true)
    return (
      <>
        <main>
          <h1 tabIndex={-1}>Screen title</h1>
          {goes === 'nowhere' && <p>No opener here</p>}
        </main>
        <Sheet open={open} title="Menu" onClose={() => setOpen(false)}>
          <button
            type="button"
            onClick={() => {
              if (goes === 'title') document.querySelector<HTMLElement>('main h1')!.focus()
              setOpen(false)
            }}
          >
            Go
          </button>
        </Sheet>
      </>
    )
  }

  test('a choice that already moved the keyboard to the new title keeps it there', async () => {
    const user = userEvent.setup()
    render(<Page goes="title" />)
    await user.click(screen.getByRole('button', { name: 'Go' }))
    expect(screen.getByRole('heading', { name: 'Screen title' })).toHaveFocus()
  })

  test('with no opener to go back to, the keyboard goes to the screen title', async () => {
    const user = userEvent.setup()
    render(<Page goes="nowhere" />)
    await user.click(screen.getByRole('button', { name: 'Go' }))
    expect(screen.getByRole('heading', { name: 'Screen title' })).toHaveFocus()
  })

  test('with no focused opener, closing returns focus to the given element', async () => {
    function TouchTap() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <main>
            <h1 tabIndex={-1}>Screen title</h1>
            <button type="button" onClick={() => setOpen(true)}>
              Opener
            </button>
          </main>
          <Sheet
            open={open}
            title="Menu"
            onClose={() => setOpen(false)}
            opener={() => document.querySelector<HTMLElement>('main button')}
          >
            <a href="/x">First link</a>
          </Sheet>
        </>
      )
    }
    const user = userEvent.setup()
    render(<TouchTap />)
    const button = screen.getByRole('button', { name: 'Opener' })
    // Simulate a touch tap on iPhone Safari: opens the sheet without moving focus to the button.
    fireEvent.click(button)
    expect(button).not.toHaveFocus()
    expect(screen.getByRole('link', { name: 'First link' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(button).toHaveFocus()
  })
})

describe('with the on-screen keyboard up', () => {
  afterEach(() => vi.unstubAllGlobals())

  function keyboard(height: number) {
    const viewport = Object.assign(new EventTarget(), {
      width: 393,
      height,
      offsetTop: 0,
      scale: 1,
    })
    vi.stubGlobal('visualViewport', viewport)
    vi.stubGlobal('innerHeight', 800)
    vi.stubGlobal('innerWidth', 393)
    return viewport
  }

  test('a field that already has the focus when the keyboard rises is lifted and scrolled into view', async () => {
    const viewport = keyboard(800)
    const scroll = vi.fn<() => void>()
    Element.prototype.scrollIntoView = scroll
    const user = userEvent.setup()
    render(
      <Harness>
        <input aria-label="Name" />
      </Harness>,
    )
    await user.click(screen.getByRole('button', { name: 'Opener' }))
    // The field takes the focus once, before the keyboard is there (as on iPhone Safari).
    const input = screen.getByRole('textbox', { name: 'Name' })
    act(() => input.focus())
    expect(scroll).not.toHaveBeenCalled()
    act(() => {
      viewport.height = 500
      viewport.dispatchEvent(new Event('resize'))
    })
    await vi.waitFor(() =>
      expect(dialog().style.getPropertyValue('--keyboard-inset')).toBe('300px'),
    )
    expect(scroll).toHaveBeenCalledOnce()
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
  })

  test('a field that takes the focus above a keyboard that is already up is scrolled into view', async () => {
    keyboard(500)
    const scroll = vi.fn<() => void>()
    Element.prototype.scrollIntoView = scroll
    const user = userEvent.setup()
    render(
      <Harness>
        <input aria-label="Name" />
        <input aria-label="Other" />
      </Harness>,
    )
    await user.click(screen.getByRole('button', { name: 'Opener' }))
    scroll.mockClear()
    const other = screen.getByRole('textbox', { name: 'Other' })
    // The keyboard is up from the start here, so the lift is known; the focus then moves.
    await vi.waitFor(() =>
      expect(dialog().style.getPropertyValue('--keyboard-inset')).toBe('300px'),
    )
    act(() => other.focus())
    expect(scroll).toHaveBeenCalled()
  })
})

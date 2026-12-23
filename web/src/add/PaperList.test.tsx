import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import type { PaperOut } from '../api/types.ts'
import { dropPaper, heldPapers, holdPaper, UNREADABLE } from './heldStore.ts'
import { PaperList } from './PaperList.tsx'

function photo(name: string): File {
  return new File(['img'], name, { type: 'image/jpeg' })
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

describe('PaperList', () => {
  test('held papers show in the Add list as Waiting on this phone, then Sending', async () => {
    await holdPaper({ clientId: 'c-1', pages: [photo('one.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-2', pages: [photo('two.jpg')], addedAt: 200 })
    const held = await heldPapers()

    const view = render(
      <PaperList
        held={held}
        sendingClientId={null}
        recent={[]}
        state="ready"
        error={null}
        onUnlock={() => undefined}
      />,
    )
    expect(screen.getAllByText('Waiting on this phone')).toHaveLength(2)
    expect(screen.queryByText('Sending')).not.toBeInTheDocument()

    view.rerender(
      <PaperList
        held={held}
        sendingClientId="c-1"
        recent={[]}
        state="ready"
        error={null}
        onUnlock={() => undefined}
      />,
    )
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('one.jpg')
    expect(rows[0]).toHaveTextContent('Sending')
    expect(rows[1]).toHaveTextContent('two.jpg')
    expect(rows[1]).toHaveTextContent('Waiting on this phone')
  })

  test('every waiting paper can be discarded, and only a stuck one says why it is not sent (ctx-3)', async () => {
    const held = [
      {
        v: 2 as const,
        clientId: 'c-two',
        pages: [{ name: 'two.jpg', type: 'image/jpeg', size: 1 }],
        addedAt: 100,
        attempts: 2,
        lastError: 'Server busy.',
      },
      {
        v: 2 as const,
        clientId: 'c-three',
        pages: [{ name: 'three.jpg', type: 'image/jpeg', size: 1 }],
        addedAt: 200,
        attempts: 3,
        lastError: 'Something went wrong. Nothing was changed.',
      },
    ]

    render(
      <PaperList
        held={held}
        sendingClientId={null}
        recent={[]}
        state="ready"
        error={null}
        onUnlock={() => undefined}
      />,
    )
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).not.toHaveTextContent('Not sent yet')
    expect(within(rows[0]!).getByRole('button', { name: 'Discard' })).toBeInTheDocument()

    expect(rows[1]).toHaveTextContent('Not sent yet: Something went wrong. Nothing was changed.')
    const discard = within(rows[1]!).getByRole('button', { name: 'Discard' })
    expect(discard).toHaveClass('b', 's')
  })

  test('a paper the phone cannot read says so at once', () => {
    render(
      <PaperList
        held={[
          {
            v: 2,
            clientId: 'c-bad',
            pages: [{ name: 'bad.jpg', type: 'image/jpeg', size: 1 }],
            addedAt: 100,
            attempts: 1,
            lastError: UNREADABLE,
          },
        ]}
        sendingClientId={null}
        recent={[]}
        state="ready"
        error={null}
        onUnlock={() => undefined}
      />,
    )
    expect(screen.getByRole('listitem')).toHaveTextContent(`Not sent yet: ${UNREADABLE}`)
  })

  test('a paper on its way to the Mac has no Discard', () => {
    const held = [
      {
        v: 2 as const,
        clientId: 'c-going',
        pages: [{ name: 'going.jpg', type: 'image/jpeg', size: 1 }],
        addedAt: 100,
        attempts: 0,
        lastError: null,
      },
    ]
    render(
      <PaperList
        held={held}
        sendingClientId="c-going"
        recent={[]}
        state="ready"
        error={null}
        onUnlock={() => undefined}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument()
  })

  test('a paper sent while Discard is asking is not called discarded', async () => {
    await holdPaper({ clientId: 'c-sent', pages: [photo('sent.jpg')], addedAt: 100 })
    const held = await heldPapers()
    const user = userEvent.setup()
    const list = (papers: typeof held) => (
      <PaperList
        held={papers}
        sendingClientId={null}
        recent={[]}
        state="ready"
        error={null}
        onUnlock={() => undefined}
      />
    )
    const said = 'It has already gone to the Mac, so it was not discarded. It shows under Recent.'
    const view = render(list(held))

    // It goes before Discard is pressed, and the list on screen has not caught up.
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    await dropPaper('c-sent')
    const dialog = screen.getByRole('dialog', { name: 'Discard this paper?' })
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }))
    expect(await within(dialog).findByText(said)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // It goes while the question is open.
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    view.rerender(list([]))
    expect(await screen.findByText(said)).toBeInTheDocument()
  })

  test('Discard asks first and drops only that paper', async () => {
    await holdPaper({ clientId: 'c-drop', pages: [photo('drop.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-keep', pages: [photo('keep.jpg')], addedAt: 200 })
    const list = await heldPapers()
    const stuck = [
      { ...list[0]!, attempts: 3, lastError: 'Reader offline.' },
      { ...list[1]!, attempts: 3, lastError: 'Reader offline.' },
    ]

    const lockCalls: string[] = []
    const origRequest = vi.fn<(_name: string, fn: () => Promise<unknown>) => Promise<unknown>>(
      async (name, fn) => {
        lockCalls.push(name)
        return fn()
      },
    )
    vi.stubGlobal('navigator', { ...navigator, locks: { request: origRequest } })

    const user = userEvent.setup()
    render(
      <PaperList
        held={stuck}
        sendingClientId={null}
        recent={[]}
        state="ready"
        error={null}
        onUnlock={() => undefined}
      />,
    )

    // Cancel keeps both papers.
    const rows = screen.getAllByRole('listitem')
    await user.click(within(rows[0]!).getByRole('button', { name: 'Discard' }))
    const dialog = screen.getByRole('dialog', { name: 'Discard this paper?' })
    expect(dialog).toHaveTextContent(
      'It stays in your Photos or Files, but a photo taken here with Take a photo is gone.',
    )
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await heldPapers()).toHaveLength(2)

    // Confirming Discard takes arca-send lock and drops only c-drop.
    await user.click(within(rows[0]!).getByRole('button', { name: 'Discard' }))
    const confirmDialog = screen.getByRole('dialog', { name: 'Discard this paper?' })
    await user.click(within(confirmDialog).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(lockCalls).toEqual(['arca-send'])
    expect((await heldPapers()).map((p) => p.clientId)).toEqual(['c-keep'])
  })

  test('says once that a photo takes a while, only while one is being read (blind-4)', () => {
    const reading: PaperOut = {
      client_id: 'c-1',
      item_id: 1,
      state: 'reading',
      title: 'bill.jpg',
      document_id: null,
      where: null,
      reason: null,
    }
    const note = 'The Mac is reading. A photo can take a minute or two.'
    const list = (recent: PaperOut[], macAway = false) => (
      <PaperList
        recent={recent}
        state="ready"
        error={null}
        macAway={macAway}
        onUnlock={vi.fn<() => void>()}
      />
    )
    const { rerender } = render(list([reading, { ...reading, client_id: 'c-2' }]))
    expect(screen.getAllByText(note)).toHaveLength(1)
    rerender(list([{ ...reading, state: 'filed' }]))
    expect(screen.queryByText(note)).toBeNull()
    rerender(list([reading], true))
    expect(screen.queryByText(note)).toBeNull()
  })

  test('a waiting row says Waiting once', () => {
    render(
      <PaperList
        held={[]}
        sendingClientId={null}
        recent={[
          {
            client_id: 'c-1',
            item_id: 1,
            state: 'reading',
            title: 'ollama-down.pdf',
            document_id: null,
            where: null,
            reason: 'Waiting for the reader on the Mac. Arca tries again by itself.',
          },
          {
            client_id: 'c-2',
            item_id: 2,
            state: 'reading',
            title: 'short-wait.pdf',
            document_id: null,
            where: null,
            reason: 'Waiting for the reader',
          },
          {
            client_id: 'c-3',
            item_id: 3,
            state: 'reading',
            title: 'unknown-wait.pdf',
            document_id: null,
            where: null,
            reason: 'Waiting on a busy queue',
          },
          {
            client_id: 'c-4',
            item_id: 4,
            state: 'reading',
            title: 'scanning.pdf',
            document_id: null,
            where: null,
            reason: 'Reading page 2 of 4.',
          },
        ]}
        state="ready"
        error={null}
        onUnlock={() => undefined}
      />,
    )
    const rows = screen.getAllByRole('listitem')
    expect(within(rows[0]!).getAllByText(/\bWaiting\b/i)).toHaveLength(1)
    expect(within(rows[0]!).getByText('Waiting').closest('.tag')).not.toBeNull()
    expect(rows[0]).toHaveTextContent(
      'The reader on the Mac has not started yet. Arca tries again by itself.',
    )

    expect(within(rows[1]!).getAllByText(/\bWaiting\b/i)).toHaveLength(1)
    expect(rows[1]).toHaveTextContent('The reader has not started it yet.')

    expect(within(rows[2]!).getAllByText(/\bWaiting\b/i)).toHaveLength(1)
    expect(rows[2]).toHaveTextContent('The Mac has not started reading it yet.')

    expect(within(rows[3]!).getAllByText(/\bWaiting\b/i)).toHaveLength(1)
    expect(rows[3]).toHaveTextContent('Reading page 2 of 4.')
  })
})

describe('a Recent list the Mac cannot refresh', () => {
  const filed: PaperOut = {
    client_id: 'c-filed',
    item_id: 7,
    state: 'filed',
    title: 'Utility bill, Kaveri Power Supply Co',
    document_id: 'doc-7',
    where: 'Home / Utilities',
    reason: null,
  }

  test('with the Mac away, the last list stays with a quiet note, not a red failure', () => {
    render(
      <PaperList
        recent={[filed]}
        state="error"
        error="This could not be read."
        macAway
        onUnlock={() => undefined}
      />,
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('This could not be read.')).toBeNull()
    expect(
      screen.getByText('This list is from earlier. It updates when the Mac answers again.'),
    ).toBeVisible()
    expect(screen.getByText('Utility bill, Kaveri Power Supply Co')).toBeVisible()
  })

  test('with the Mac away and nothing to show, it says when the list comes', () => {
    render(
      <PaperList
        recent={[]}
        state="error"
        error="This could not be read."
        macAway
        onUnlock={() => undefined}
      />,
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Papers you add show here once the Mac answers.')).toBeVisible()
  })

  test('with the Mac answering, a failed read is still shown as one', () => {
    render(
      <PaperList
        recent={[filed]}
        state="error"
        error="This could not be read."
        onUnlock={() => undefined}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('This could not be read.')
  })
})

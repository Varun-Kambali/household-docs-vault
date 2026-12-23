import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { PaperOut } from '../api/types.ts'
import { App } from '../app/App.tsx'
import { ReachContext, type Reach, type ReachState } from '../app/reach.ts'
import { resetSession } from '../app/useSession.ts'
import { stubApi } from '../test/api.ts'
import { AddPage } from './AddPage.tsx'
import { heldPapers, holdPaper, resetHeldStore } from './heldStore.ts'
import { sendHeld } from './sender.ts'
import { keepShared, sharedFiles } from './sharedStore.ts'
import { resetTrayStore } from './trayStore.ts'

function reachValue(reach: Reach = 'ok'): ReachState {
  return { reach, retry: () => undefined, onGood: () => () => undefined }
}

function renderAdd(props: { onChanged?: () => void } = {}, reach: Reach = 'ok') {
  const view = render(
    <ReachContext.Provider value={reachValue(reach)}>
      <AddPage {...props} />
    </ReachContext.Provider>,
  )
  return {
    ...view,
    setReach(next: Reach) {
      view.rerender(
        <ReachContext.Provider value={reachValue(next)}>
          <AddPage {...props} />
        </ReachContext.Provider>,
      )
    },
  }
}

function makeFile(name: string, type: string, size = 4): File {
  return new File([new Uint8Array(size)], name, { type })
}

function paper(over: Partial<PaperOut> = {}): PaperOut {
  return {
    client_id: '11111111-1111-4111-8111-111111111111',
    item_id: 1,
    state: 'reading',
    title: 'bill.jpg',
    document_id: null,
    where: null,
    reason: null,
    ...over,
  }
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

describe('AddPage', () => {
  test('Take a photo uses capture, Photos and Files use file inputs with accepted types', () => {
    stubApi((call) => (call.path === '/v1/papers/recent' ? { body: [] } : undefined))
    const { container } = renderAdd()

    expect(screen.getByRole('heading', { level: 1, name: 'Add' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'A paper' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'A card' })).not.toBeChecked()

    const takeInput = container.querySelector('input[capture="environment"]') as HTMLInputElement
    expect(takeInput).not.toBeNull()
    expect(takeInput).toHaveAttribute('type', 'file')
    expect(takeInput).toHaveAttribute('accept', 'image/*')
    expect(takeInput).toHaveAttribute('aria-hidden', 'true')
    expect(takeInput).toHaveAttribute('tabindex', '-1')

    const photosInput = container.querySelector(
      'input[accept="image/*,.heic,.heif"]',
    ) as HTMLInputElement
    expect(photosInput).not.toBeNull()
    expect(photosInput).toHaveAttribute('type', 'file')
    expect(photosInput).toHaveAttribute('multiple')
    expect(photosInput).toHaveAttribute('aria-hidden', 'true')
    expect(photosInput).toHaveAttribute('tabindex', '-1')

    const filesInput = container.querySelector(
      'input[accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
    ) as HTMLInputElement
    expect(filesInput).not.toBeNull()
    expect(filesInput).toHaveAttribute('type', 'file')
    expect(filesInput).toHaveAttribute('multiple')
    expect(filesInput).toHaveAttribute('aria-hidden', 'true')
    expect(filesInput).toHaveAttribute('tabindex', '-1')
  })

  test('Take a photo, Choose from Photos and Choose a file buttons each have title, description, classes and file inputs', async () => {
    stubApi((call) => (call.path === '/v1/papers/recent' ? { body: [] } : undefined))
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd()

    const takeInput = container.querySelector('input[capture="environment"]') as HTMLInputElement
    const photosInput = container.querySelector(
      'input[accept="image/*,.heic,.heif"]',
    ) as HTMLInputElement
    const filesInput = container.querySelector(
      'input[accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
    ) as HTMLInputElement

    expect(takeInput).toHaveAttribute('accept', 'image/*')
    expect(photosInput).not.toHaveAttribute('capture')
    expect(filesInput).not.toHaveAttribute('capture')

    const takeClick = vi.spyOn(takeInput, 'click').mockImplementation(() => {})
    const photosClick = vi.spyOn(photosInput, 'click').mockImplementation(() => {})
    const filesClick = vi.spyOn(filesInput, 'click').mockImplementation(() => {})

    const takeBtn = screen.getByRole('button', { name: 'Take a photo' })
    expect(takeBtn).toHaveAccessibleName('Take a photo')
    expect(takeBtn).toHaveAccessibleDescription('Photograph each page')
    expect(takeBtn).toHaveClass('add-picker', 'add-way')
    await user.click(takeBtn)
    expect(takeClick).toHaveBeenCalledTimes(1)
    expect(photosClick).not.toHaveBeenCalled()
    expect(filesClick).not.toHaveBeenCalled()

    const photosBtn = screen.getByRole('button', { name: 'Choose from Photos' })
    expect(photosBtn).toHaveAccessibleName('Choose from Photos')
    expect(photosBtn).toHaveAccessibleDescription('Every page of one paper')
    expect(photosBtn).toHaveClass('add-picker', 'add-way')
    await user.click(photosBtn)
    expect(photosClick).toHaveBeenCalledTimes(1)

    const filesBtn = screen.getByRole('button', { name: 'Choose a file' })
    expect(filesBtn).toHaveAccessibleName('Choose a file')
    expect(filesBtn).toHaveAccessibleDescription('PDFs, scans and recordings')
    expect(filesBtn).toHaveClass('add-picker', 'add-way')
    await user.click(filesBtn)
    expect(filesClick).toHaveBeenCalledTimes(1)
  })

  test('a page can be removed from the strip before sending, revoking its object URL', async () => {
    const createUrl = vi.fn<() => string>(() => 'blob:mock-1')
    const revokeUrl = vi.fn<(url: string) => void>()
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }),
    )
    stubApi((call) => (call.path === '/v1/papers/recent' ? { body: [] } : undefined))
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd()

    const a = makeFile('page-a.jpg', 'image/jpeg')
    const b = makeFile('page-b.jpg', 'image/jpeg')
    await user.upload(
      container.querySelector('input[accept="image/*,.heic,.heif"]') as HTMLInputElement,
      [a, b],
    )

    expect(screen.getByText('2 pages, one paper')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove page-a.jpg' }))
    expect(revokeUrl).toHaveBeenCalledWith('blob:mock-1')
    expect(screen.getByText('1 page, one paper')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove page-a.jpg' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove page-b.jpg' })).toBeInTheDocument()
  })

  test('a mixed pick says "3 papers" before sending and Send posts each paper in order and grouping', async () => {
    const posted: string[][] = []
    let recentList: PaperOut[] = []
    const { fetchMock } = stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: recentList }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        return {
          status: 201,
          body: paper({ client_id: 'c1', item_id: posted.length + 1, title: 'one.pdf' }),
        }
      }
      return undefined
    })
    const onChanged = vi.fn<() => void>()
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd({ onChanged })

    const pdf1 = makeFile('one.pdf', 'application/pdf')
    const pdf2 = makeFile('two.pdf', 'application/pdf')
    const img1 = makeFile('p1.jpg', 'image/jpeg')
    const img2 = makeFile('p2.png', 'image/png')
    const img3 = makeFile('p3.heic', 'image/heic')

    await user.upload(
      container.querySelector(
        'input[accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
      ) as HTMLInputElement,
      [pdf1, pdf2, img1, img2, img3],
    )
    expect(screen.getByText('3 papers')).toBeInTheDocument()

    recentList = [paper({ title: 'one.pdf', state: 'reading' })]
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await vi.waitFor(() => {
      const posts = fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === '/v1/papers' && init?.method === 'POST',
      )
      expect(posts).toHaveLength(3)
    })

    for (const [url, init] of fetchMock.mock.calls) {
      if (String(url) === '/v1/papers' && init?.method === 'POST') {
        const form = init.body as FormData
        posted.push(form.getAll('page').map((f) => (f as File).name))
      }
    }
    expect(posted).toEqual([['one.pdf'], ['two.pdf'], ['p1.jpg', 'p2.png', 'p3.heic']])
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
    expect(await screen.findByText('one.pdf')).toBeInTheDocument()
    expect(onChanged).toHaveBeenCalled()
  })

  test('one paper accepted, the next fails with 500 -> held as Waiting on this phone, retry uses the same client_id', async () => {
    const sent: { clientId: string; names: string[] }[] = []
    let postCount = 0
    let failSecond = true
    const { fetchMock } = stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        postCount += 1
        if (failSecond && postCount === 2) {
          return {
            status: 500,
            body: { detail: 'Something went wrong. Nothing was changed.' },
          }
        }
        return { status: 201, body: paper({ title: 'ok.pdf' }) }
      }
      return undefined
    })
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd()

    await user.upload(
      container.querySelector(
        'input[accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
      ) as HTMLInputElement,
      [
        makeFile('ok.pdf', 'application/pdf'),
        makeFile('p1.jpg', 'image/jpeg'),
        makeFile('p2.jpg', 'image/jpeg'),
      ],
    )
    expect(screen.getByText('2 papers')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await vi.waitFor(async () => {
      expect(await heldPapers()).toHaveLength(1)
      const posts = fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === '/v1/papers' && init?.method === 'POST',
      )
      expect(posts).toHaveLength(2)
    })

    for (const [url, init] of fetchMock.mock.calls) {
      if (String(url) === '/v1/papers' && init?.method === 'POST') {
        const form = init.body as FormData
        sent.push({
          clientId: String(form.get('client_id')),
          names: form.getAll('page').map((f) => (f as File).name),
        })
      }
    }
    expect(sent).toHaveLength(2)
    const failedClientId = sent[1]!.clientId
    expect(screen.queryByRole('button', { name: 'Remove ok.pdf' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove p1.jpg' })).not.toBeInTheDocument()
    expect(screen.getByText('p1.jpg and 1 more')).toBeInTheDocument()
    expect(screen.getByText('Waiting on this phone')).toBeInTheDocument()

    // Resending carries the exact same client_id for the held paper.
    failSecond = false
    const callsBefore = fetchMock.mock.calls.length
    await act(async () => {
      await sendHeld()
    })
    const retryIds: string[] = []
    for (const [url, init] of fetchMock.mock.calls.slice(callsBefore)) {
      if (String(url) === '/v1/papers' && init?.method === 'POST') {
        retryIds.push(String((init.body as FormData).get('client_id')))
      }
    }
    expect(retryIds).toEqual([failedClientId])
    expect(await heldPapers()).toEqual([])
  })

  test('A card shows a panel row with Upload a card button, keeps A card on Cancel/Done, and handles Mac away cleanly', async () => {
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: [] }
      return undefined
    })
    const user = userEvent.setup({ applyAccept: false })
    const view = renderAdd()

    // Arrow key onto A card changes radio choice without opening any dialog (WCAG 3.2.2).
    const paperRadio = screen.getByRole('radio', { name: 'A paper' })
    paperRadio.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'A card' })).toBeChecked()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.querySelector('.add-card-note')).toBeNull()
    const uploadBtn = screen.getByRole('button', { name: 'Upload a card' })
    expect(uploadBtn).toHaveAccessibleName('Upload a card')
    expect(uploadBtn).toHaveAccessibleDescription(
      'Read on the Mac. Its number and security code are never shown here.',
    )
    expect(uploadBtn).toHaveClass('add-picker', 'add-way', 'add-card-button')
    expect(uploadBtn).toHaveAttribute('aria-haspopup', 'dialog')
    expect(screen.queryByRole('button', { name: 'Take a photo' })).not.toBeInTheDocument()

    // Clicking Upload a card opens CardUpload; Cancel returns focus to it and keeps A card.
    await user.click(uploadBtn)
    const dialog = screen.getByRole('dialog', { name: 'Upload a card' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'A card' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Upload a card' })).toHaveFocus()

    // Mac goes away while CardUpload is open -> dialog closes, shows away sentence, no button.
    await user.click(screen.getByRole('button', { name: 'Upload a card' }))
    expect(screen.getByRole('dialog', { name: 'Upload a card' })).toBeInTheDocument()
    view.setReach('mac-away')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'A card' })).toBeChecked()
    expect(screen.getByText('A card needs the Mac. Try again when it is back.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upload a card' })).not.toBeInTheDocument()

    // Mac comes back -> panel shows Upload a card again, dialog does NOT reopen by itself.
    view.setReach('ok')
    expect(await screen.findByRole('button', { name: 'Upload a card' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Recent shows loading, empty, error, and each paper state with .b.s actions', async () => {
    let reply: { status?: number; body?: unknown } | 'hang' = 'hang'
    stubApi((call) => (call.path === '/v1/papers/recent' ? reply : undefined))
    const view = renderAdd()
    expect(screen.getByText('Loading recent papers')).toBeInTheDocument()
    view.unmount()

    reply = { body: [] }
    const emptyView = renderAdd()
    expect(await screen.findByText('Papers you add show here.')).toBeInTheDocument()
    emptyView.unmount()

    const rows: PaperOut[] = [
      paper({ client_id: 'c1', item_id: 1, state: 'reading', title: 'scan-1.jpg' }),
      paper({
        client_id: 'c2',
        item_id: 2,
        state: 'filed',
        title: 'Health policy',
        document_id: 'doc-99',
        where: 'Kiran Rao/Insurance',
      }),
      paper({ client_id: 'c3', item_id: 33, state: 'needs-answer', title: 'rx.jpg' }),
      paper({ client_id: 'c4', item_id: 44, state: 'waiting-secrets', title: 'card.jpg' }),
      paper({
        client_id: 'c5',
        item_id: 55,
        state: 'not-read',
        title: 'blur.jpg',
        reason: 'Discarded.',
      }),
    ]
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: rows }
      if (call.path === '/v1/secrets/status') return { body: { exists: true, unlocked: false } }
      return undefined
    })

    const user = userEvent.setup({ applyAccept: false })
    renderAdd()
    expect(await screen.findByText('scan-1.jpg')).toBeInTheDocument()
    expect(screen.getByText('Reading')).toBeInTheDocument()

    expect(screen.getByText('Health policy')).toBeInTheDocument()
    expect(screen.getByText('Filed in Kiran Rao / Insurance')).toBeInTheDocument()
    const openLink = screen.getByRole('link', { name: 'Open' })
    expect(openLink).toHaveAttribute('href', '/doc/doc-99')
    expect(openLink).toHaveClass('b', 's')

    expect(screen.getByText('rx.jpg')).toBeInTheDocument()
    expect(screen.getByText('Needs your answer')).toBeInTheDocument()
    const answerLink = screen.getByRole('link', { name: 'Answer' })
    expect(answerLink).toHaveAttribute('href', '/inbox?item=33')
    expect(answerLink).toHaveClass('b', 's')

    expect(screen.getByText('card.jpg')).toBeInTheDocument()
    expect(screen.getByText('Waiting for the secrets file')).toBeInTheDocument()
    const unlockBtn = screen.getByRole('button', { name: 'Unlock' })
    expect(unlockBtn).toHaveClass('b', 's')
    await user.click(unlockBtn)
    const dialog = screen.getByRole('dialog', { name: 'Secrets file' })
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Unlock Secrets.kdbx' })).toBeInTheDocument()

    expect(screen.getByText('blur.jpg')).toBeInTheDocument()
    expect(screen.getByText("Couldn't be read: Discarded.")).toBeInTheDocument()
  })

  test('Recent shows Waiting and one-line reason when a reading paper has a reason', async () => {
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') {
        return {
          body: [
            paper({
              client_id: 'c-wait',
              item_id: 91,
              state: 'reading',
              title: 'ollama-down.pdf',
              reason: 'Waiting for the reader on the Mac. Arca tries again by itself.',
            }),
          ],
        }
      }
      return undefined
    })
    renderAdd()
    expect(await screen.findByText('ollama-down.pdf')).toBeInTheDocument()
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    expect(screen.queryByText('Reading')).not.toBeInTheDocument()
    expect(
      screen.getByText('The reader on the Mac has not started yet. Arca tries again by itself.'),
    ).toBeInTheDocument()
  })

  test('refused 400/413 paper is dropped from the store and shows its sentence in the refusals box', async () => {
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        return {
          status: 413,
          body: { detail: 'That file is too large. Files can be up to 25 MB.' },
        }
      }
      return undefined
    })
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd()
    const filesInput = container.querySelector(
      'input[accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
    ) as HTMLInputElement

    // Multi-page refused paper shows "<first> and N more" and is dropped from heldStore.
    await user.upload(filesInput, [
      makeFile('first.jpg', 'image/jpeg'),
      makeFile('second.jpg', 'image/jpeg'),
      makeFile('third.jpg', 'image/jpeg'),
    ])
    await user.click(screen.getByRole('button', { name: 'Send' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('first.jpg and 2 more')
    expect(alert).toHaveTextContent('That file is too large. Files can be up to 25 MB.')
    expect(await heldPapers()).toEqual([])
  })

  test('held papers show Waiting on this phone and Sending above Recent rows, and storage full keeps the tray', async () => {
    await holdPaper({
      clientId: 'c-sending',
      pages: [makeFile('sending.jpg', 'image/jpeg')],
      names: ['sending.jpg'],
      addedAt: 100,
    })
    await holdPaper({
      clientId: 'c-waiting',
      pages: [makeFile('waiting.pdf', 'application/pdf')],
      names: ['waiting.pdf'],
      addedAt: 200,
    })

    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => (releaseFirst = r))
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') {
        return {
          body: [
            paper({
              client_id: 'c-recent',
              title: 'older.pdf',
              state: 'filed',
              where: 'Kiran Rao/Insurance',
            }),
          ],
        }
      }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        return firstGate.then(() => ({ status: 503, body: { detail: 'Mac busy.' } }))
      }
      return undefined
    })

    const firstView = renderAdd()
    expect(await screen.findByText('older.pdf')).toBeInTheDocument()
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('sending.jpg')
    expect(rows[0]).toHaveTextContent('Waiting on this phone')
    expect(rows[1]).toHaveTextContent('waiting.pdf')
    expect(rows[2]).toHaveTextContent('older.pdf')

    let sendingRun!: ReturnType<typeof sendHeld>
    act(() => {
      sendingRun = sendHeld()
    })
    expect(await screen.findByText('Sending')).toBeInTheDocument()
    expect(screen.getByText('Waiting on this phone')).toBeInTheDocument()
    releaseFirst()
    await act(async () => {
      await sendingRun
    })
    expect(await screen.findAllByText('Waiting on this phone')).toHaveLength(2)
    firstView.unmount()

    // QuotaExceededError keeps the tray and shows the storage-full sentence.
    resetHeldStore()
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError')
    const openSpy = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      const request = {
        result: {
          objectStoreNames: { contains: () => true },
          onversionchange: null,
          close: vi.fn<() => void>(),
          transaction: () => ({
            error: quotaError,
            oncomplete: null,
            onabort: null,
            onerror: null,
            abort: vi.fn<() => void>(),
            objectStore: () => ({
              put: () => {
                throw quotaError
              },
            }),
          }),
        },
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
      }
      queueMicrotask(() => request.onsuccess?.())
      return request as unknown as IDBOpenDBRequest
    })
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd()
    await user.upload(
      container.querySelector('input[accept="image/*,.heic,.heif"]') as HTMLInputElement,
      [makeFile('full.jpg', 'image/jpeg')],
    )
    await user.click(screen.getAllByRole('button', { name: 'Send' })[0]!)
    expect(
      await screen.findByText(
        "This phone is out of space. The paper wasn't kept; it is still in your Photos or Files.",
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove full.jpg' })).toBeInTheDocument()
    openSpy.mockRestore()
    resetHeldStore()
  })

  test('indexedDB.open rejecting resets holding, keeps the tray, and shows the try-again sentence so Send works again', async () => {
    let posted = 0
    let recentReads = 0
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') {
        recentReads += 1
        return { body: [] }
      }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        posted += 1
        return { status: 201, body: paper({ title: 'retry.jpg' }) }
      }
      return undefined
    })

    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd()
    await screen.findByText('Papers you add show here.')
    resetHeldStore()
    const open = indexedDB.open.bind(indexedDB)
    // Only the store of held papers is broken: Add also opens the shared files when looked at.
    const openSpy = vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      if (name !== 'arca-held') return open(name, version)
      const request = {
        error: new DOMException('IDB blocked', 'UnknownError'),
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
      }
      queueMicrotask(() => request.onerror?.())
      return request as unknown as IDBOpenDBRequest
    })
    await user.upload(
      container.querySelector('input[accept="image/*,.heic,.heif"]') as HTMLInputElement,
      [makeFile('retry.jpg', 'image/jpeg')],
    )

    const sendBtn = screen.getByRole('button', { name: 'Send' })
    await user.click(sendBtn)

    expect(
      await screen.findByText('This phone could not keep the paper. Try again.'),
    ).toBeInTheDocument()
    expect(sendBtn).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Remove retry.jpg' })).toBeInTheDocument()
    expect(posted).toBe(0)

    // Next tap on Send works cleanly once IndexedDB is available again.
    openSpy.mockRestore()
    await user.click(sendBtn)
    await vi.waitFor(() => expect(posted).toBe(1))
    await vi.waitFor(() => expect(recentReads).toBe(2))
    expect(screen.queryByRole('button', { name: 'Remove retry.jpg' })).not.toBeInTheDocument()
  })

  test('choosing A card then A paper shows the pickers again, and CardUpload Close/Done work', async () => {
    let recentReads = 0
    let uploaded = false
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') {
        recentReads += 1
        return {
          body: uploaded
            ? [paper({ client_id: 'card-1', title: 'Visa card', state: 'reading' })]
            : [],
        }
      }
      if (call.method === 'POST' && call.path === '/v1/cards') {
        uploaded = true
        return { body: { status: 'filed', item_id: 9 } }
      }
      return undefined
    })
    const onChanged = vi.fn<() => void>()
    const user = userEvent.setup({ applyAccept: false })
    renderAdd({ onChanged })
    await screen.findByText('Papers you add show here.')
    expect(recentReads).toBe(1)

    // Opening A card hides the paper pickers without opening any dialog; clicking A paper brings them back.
    await user.click(screen.getByRole('radio', { name: 'A card' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Take a photo' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload a card' })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'A paper' }))
    expect(screen.getByRole('button', { name: 'Take a photo' })).toBeInTheDocument()

    // Cancel closes Upload a card, keeps A card selected, and returns focus to Upload a card.
    await user.click(screen.getByRole('radio', { name: 'A card' }))
    await user.click(screen.getByRole('button', { name: 'Upload a card' }))
    const dialog = screen.getByRole('dialog', { name: 'Upload a card' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'A card' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Upload a card' })).toHaveFocus()
    expect(onChanged).not.toHaveBeenCalled()

    // Uploading a card triggers Done -> refreshes Recent and calls onChanged; Done returns focus and keeps A card.
    await user.click(screen.getByRole('button', { name: 'Upload a card' }))
    const cardDialog = screen.getByRole('dialog', { name: 'Upload a card' })
    await user.upload(
      within(cardDialog).getByLabelText('Front of the card'),
      makeFile('front.jpg', 'image/jpeg'),
    )
    await user.type(within(cardDialog).getByLabelText('Master password'), 'secret-pw')
    await user.click(within(cardDialog).getByRole('button', { name: 'Upload the card' }))
    await vi.waitFor(() => expect(recentReads).toBe(2))
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Visa card')).toBeInTheDocument()
    await user.click(within(cardDialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'A card' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Upload a card' })).toHaveFocus()
  })

  test('Unlock dialog Close closes it and Done refreshes Recent and calls onChanged', async () => {
    let recentReads = 0
    let unlocked = false
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') {
        recentReads += 1
        return {
          body: [
            paper({
              client_id: 'c4',
              item_id: 44,
              state: unlocked ? 'reading' : 'waiting-secrets',
              title: 'card.jpg',
            }),
          ],
        }
      }
      if (call.path === '/v1/secrets/status') return { body: { exists: true, unlocked: false } }
      if (call.method === 'POST' && call.path === '/v1/secrets/unlock') {
        unlocked = true
        return { body: { unlocked: true } }
      }
      return undefined
    })
    const onChanged = vi.fn<() => void>()
    const user = userEvent.setup({ applyAccept: false })
    renderAdd({ onChanged })
    expect(await screen.findByText('Waiting for the secrets file')).toBeInTheDocument()
    expect(recentReads).toBe(1)

    // Cancel closes the Unlock dialog without refreshing.
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    const firstDialog = screen.getByRole('dialog', { name: 'Secrets file' })
    await user.click(within(firstDialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()

    // Submitting unlocks -> refreshes Recent and calls onChanged, then Done closes the dialog.
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    const dialog = screen.getByRole('dialog', { name: 'Secrets file' })
    await user.type(await within(dialog).findByLabelText('Master password'), 'secret-pw')
    await user.click(within(dialog).getByRole('button', { name: 'Unlock Secrets.kdbx' }))
    await vi.waitFor(() => expect(recentReads).toBe(2))
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Reading')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Recent shows Region error when initial load fails', async () => {
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') {
        return { status: 500, body: { detail: 'This could not be read.' } }
      }
      return undefined
    })
    renderAdd()
    expect(await screen.findByRole('alert')).toHaveTextContent('This could not be read.')
  })

  test('after Send, the waiting paper is scrolled into view (agy-ctx-1)', async () => {
    const seen: string[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(this.textContent ?? '')
    }
    stubApi((call) => (call.path === '/v1/papers/recent' ? { body: [] } : { status: 503 }))
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd({}, 'mac-away')
    const files = container.querySelector(
      'input[accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
    ) as HTMLInputElement
    await user.upload(files, makeFile('bill.pdf', 'application/pdf'))
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await vi.waitFor(() => expect(seen.at(-1)).toContain('bill.pdf'))
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })

  test('chosen pages bring the tray and its Send into view', async () => {
    const seen: string[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(this.className)
    }
    stubApi((call) => (call.path === '/v1/papers/recent' ? { body: [] } : undefined))
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd()
    const files = container.querySelector(
      'input[accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
    ) as HTMLInputElement
    await user.upload(files, makeFile('bill.pdf', 'application/pdf'))
    await vi.waitFor(() => expect(seen).toContain('add-tray'))
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })

  test('a refused file reads as name, colon, reason (ctx-15)', async () => {
    stubApi((call) => (call.path === '/v1/papers/recent' ? { body: [] } : undefined))
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderAdd()
    const files = container.querySelector(
      'input[accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
    ) as HTMLInputElement
    await user.upload(files, makeFile('notes.txt', 'text/plain'))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'notes.txt: Arca can add photos, PDFs and recordings.',
    )
  })

  test('a paper shared from another app is waiting in Add, and sending it takes it off the phone', async () => {
    const posted: string[] = []
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: [] }
      if (call.path === '/v1/papers' && call.method === 'POST') {
        posted.push('paper')
        return { status: 202, body: paper() }
      }
      return undefined
    })
    await keepShared([makeFile('page-1.jpg', 'image/jpeg'), makeFile('page-2.jpg', 'image/jpeg')])
    renderAdd()
    expect(await screen.findByText('2 pages, one paper')).toBeInTheDocument()
    expect(posted).toEqual([]) // nothing is sent before the person has looked
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await vi.waitFor(() => expect(posted).toEqual(['paper']))
    await vi.waitFor(async () => expect(await sharedFiles()).toEqual([]))
  })

  test('a share that did not arrive is said once, in its own words', async () => {
    stubApi((call) => (call.path === '/v1/papers/recent' ? { body: [] } : undefined))
    window.history.replaceState(null, '', '/add?share=empty')
    const view = renderAdd()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Shared paper: It did not arrive. Share it again, or choose it here.',
    )
    // The reason leaves the address, so opening Add again does not repeat it.
    expect(window.location.search).toBe('')
    expect(window.location.pathname).toBe('/add')
    view.unmount()
    resetTrayStore()
    renderAdd()
    await screen.findByRole('heading', { level: 1, name: 'Add' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('AddPage starts no reach probe of its own', async () => {
    resetSession()
    window.history.replaceState(null, '', '/add')
    let healthCalls = 0
    stubApi((call) => {
      if (call.path === '/healthz') {
        healthCalls += 1
        return { body: { status: 'ok', version: '0.1', reader: 'fake' } }
      }
      if (call.path === '/v1/papers/recent') return { body: [] }
      if (call.path === '/v1/session') return { body: { kind: 'tailnet' } }
      return { body: [] }
    })
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: 'Add' })
    await act(async () => {
      await Promise.resolve()
    })
    expect(healthCalls).toBe(1)
    resetSession()
  })
})

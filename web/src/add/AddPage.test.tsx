import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { PaperOut } from '../api/types.ts'
import { stubApi } from '../test/api.ts'
import { AddPage } from './AddPage.tsx'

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
    const { container } = render(<AddPage />)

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
      'input[accept="application/pdf,image/*,.heic,.heif"]',
    ) as HTMLInputElement
    expect(filesInput).not.toBeNull()
    expect(filesInput).toHaveAttribute('type', 'file')
    expect(filesInput).toHaveAttribute('multiple')
    expect(filesInput).toHaveAttribute('aria-hidden', 'true')
    expect(filesInput).toHaveAttribute('tabindex', '-1')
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
    const { container } = render(<AddPage />)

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
    const { container } = render(<AddPage onChanged={onChanged} />)

    const pdf1 = makeFile('one.pdf', 'application/pdf')
    const pdf2 = makeFile('two.pdf', 'application/pdf')
    const img1 = makeFile('p1.jpg', 'image/jpeg')
    const img2 = makeFile('p2.png', 'image/png')
    const img3 = makeFile('p3.heic', 'image/heic')

    await user.upload(
      container.querySelector(
        'input[accept="application/pdf,image/*,.heic,.heif"]',
      ) as HTMLInputElement,
      [pdf1, pdf2, img1, img2, img3],
    )
    expect(screen.getByText('3 papers')).toBeInTheDocument()

    recentList = [paper({ title: 'one.pdf', state: 'reading' })]
    await user.click(screen.getByRole('button', { name: 'Send' }))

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

  test('one paper accepted, the next fails, Send again uses the same client_id and keeps its sentence', async () => {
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
    const { container } = render(<AddPage />)

    await user.upload(
      container.querySelector(
        'input[accept="application/pdf,image/*,.heic,.heif"]',
      ) as HTMLInputElement,
      [
        makeFile('ok.pdf', 'application/pdf'),
        makeFile('p1.jpg', 'image/jpeg'),
        makeFile('p2.jpg', 'image/jpeg'),
      ],
    )
    expect(screen.getByText('2 papers')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send' }))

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
    expect(screen.getByRole('button', { name: 'Remove p1.jpg' })).toBeInTheDocument()
    const alert = screen.getByRole('alert')
    expect(alert.tagName).toBe('DIV')
    expect(within(alert).getByRole('list')).toBeInTheDocument()
    expect(alert).toHaveTextContent('p1.jpg and 1 more')
    expect(alert).toHaveTextContent('Something went wrong. Nothing was changed.')

    // Picking another file does not clear the still-waiting paper's server sentence.
    await user.upload(
      container.querySelector(
        'input[accept="application/pdf,image/*,.heic,.heif"]',
      ) as HTMLInputElement,
      [makeFile('bad.docx', 'text/plain')],
    )
    expect(screen.getByRole('alert')).toHaveTextContent('p1.jpg and 1 more')
    expect(screen.getByRole('alert')).toHaveTextContent('bad.docx')

    // Sending again carries the exact same client_id for the failed paper.
    failSecond = false
    const callsBefore = fetchMock.mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Send' }))
    const retryIds: string[] = []
    for (const [url, init] of fetchMock.mock.calls.slice(callsBefore)) {
      if (String(url) === '/v1/papers' && init?.method === 'POST') {
        retryIds.push(String((init.body as FormData).get('client_id')))
      }
    }
    expect(retryIds).toEqual([failedClientId])
  })

  test('A card opens CardUpload, resets to A paper if Mac leaves, and does not reopen on return', async () => {
    let healthReject = false
    let healthCalls = 0
    stubApi((call) => {
      if (call.path === '/healthz') {
        healthCalls += 1
        if (healthReject) return Promise.reject(new TypeError('Failed to fetch')) as never
        return { body: { status: 'ok', version: '0.1', reader: 'fake' } }
      }
      if (call.path === '/v1/papers/recent') return { body: [] }
      return undefined
    })
    const user = userEvent.setup({ applyAccept: false })
    render(<AddPage />)

    await user.click(screen.getByRole('radio', { name: 'A card' }))
    expect(screen.getByRole('dialog', { name: 'Upload a card' })).toBeInTheDocument()

    // Mac goes away while CardUpload is open -> mode resets to A paper and dialog closes.
    const beforeDrop = healthCalls
    healthReject = true
    fireEvent(window, new Event('online'))
    await vi.waitFor(() => expect(healthCalls).toBeGreaterThan(beforeDrop))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('radio', { name: 'A paper' })).toBeChecked()

    // Mac comes back -> CardUpload must NOT reopen by itself.
    const beforeReturn = healthCalls
    healthReject = false
    fireEvent(window, new Event('online'))
    await vi.waitFor(() => expect(healthCalls).toBeGreaterThan(beforeReturn))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Choosing A card while Mac is already away shows the away line and keeps nothing.
    const beforeAway = healthCalls
    healthReject = true
    fireEvent(window, new Event('online'))
    await vi.waitFor(() => expect(healthCalls).toBeGreaterThan(beforeAway))
    await user.click(screen.getByRole('radio', { name: 'A card' }))
    expect(
      await screen.findByText('A card needs the Mac. Try again when it is back.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Recent shows loading, empty, error, and each paper state with .b.s actions', async () => {
    let reply: { status?: number; body?: unknown } | 'hang' = 'hang'
    stubApi((call) => (call.path === '/v1/papers/recent' ? reply : undefined))
    const view = render(<AddPage />)
    expect(screen.getByText('Loading recent papers')).toBeInTheDocument()
    view.unmount()

    reply = { body: [] }
    const emptyView = render(<AddPage />)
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
    render(<AddPage />)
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

  test('Recent shows Region error when initial load fails', async () => {
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') {
        return { status: 500, body: { detail: 'This could not be read.' } }
      }
      return undefined
    })
    render(<AddPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('This could not be read.')
  })
})

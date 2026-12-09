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

    const photosInput = screen.getByLabelText('Photos') as HTMLInputElement
    expect(photosInput).toHaveAttribute('type', 'file')
    expect(photosInput).toHaveAttribute('accept', 'image/*,.heic,.heif')
    expect(photosInput).toHaveAttribute('multiple')

    const filesInput = screen.getByLabelText('Files') as HTMLInputElement
    expect(filesInput).toHaveAttribute('type', 'file')
    expect(filesInput).toHaveAttribute('accept', 'application/pdf,image/*,.heic,.heif')
    expect(filesInput).toHaveAttribute('multiple')
  })

  test('a page can be removed from the strip before sending, revoking its object URL', async () => {
    const createUrl = vi.fn<() => string>(() => 'blob:mock-1')
    const revokeUrl = vi.fn<(url: string) => void>()
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }),
    )
    stubApi((call) => (call.path === '/v1/papers/recent' ? { body: [] } : undefined))
    const user = userEvent.setup()
    render(<AddPage />)

    const a = makeFile('page-a.jpg', 'image/jpeg')
    const b = makeFile('page-b.jpg', 'image/jpeg')
    await user.upload(screen.getByLabelText('Photos'), [a, b])

    expect(screen.getByText('2 pages, one paper')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove page-a.jpg' }))
    expect(revokeUrl).toHaveBeenCalledWith('blob:mock-1')
    expect(screen.getByText('1 page, one paper')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove page-a.jpg' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove page-b.jpg' })).toBeInTheDocument()
  })

  test('a mixed pick says "3 papers" before sending and Send posts each paper in order', async () => {
    const posted: string[] = []
    let recentList: PaperOut[] = []
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: recentList }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        posted.push('post')
        return {
          status: 201,
          body: paper({ client_id: 'c1', item_id: posted.length, title: `p-${posted.length}` }),
        }
      }
      return undefined
    })
    const onChanged = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<AddPage onChanged={onChanged} />)

    const pdf1 = makeFile('one.pdf', 'application/pdf')
    const pdf2 = makeFile('two.pdf', 'application/pdf')
    const img1 = makeFile('p1.jpg', 'image/jpeg')
    const img2 = makeFile('p2.png', 'image/png')
    const img3 = makeFile('p3.heic', 'image/heic')

    await user.upload(screen.getByLabelText('Files'), [pdf1, pdf2, img1, img2, img3])
    expect(screen.getByText('3 papers')).toBeInTheDocument()

    recentList = [paper({ title: 'one.pdf', state: 'reading' })]
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(posted).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
    expect(await screen.findByText('one.pdf')).toBeInTheDocument()
    expect(onChanged).toHaveBeenCalled()
  })

  test('Send keeps a refused paper in the tray with its sentence while emptying accepted ones', async () => {
    let count = 0
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        count += 1
        if (count === 2) {
          return {
            status: 413,
            body: { detail: 'That file is too large. Files can be up to 25 MB.' },
          }
        }
        return { status: 201, body: paper({ title: 'ok.pdf' }) }
      }
      return undefined
    })
    const user = userEvent.setup()
    render(<AddPage />)

    await user.upload(screen.getByLabelText('Files'), [
      makeFile('ok.pdf', 'application/pdf'),
      makeFile('too-big.pdf', 'application/pdf'),
    ])
    expect(screen.getByText('2 papers')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(screen.queryByRole('button', { name: 'Remove ok.pdf' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove too-big.pdf' })).toBeInTheDocument()
    expect(
      screen.getByText(/That file is too large\. Files can be up to 25 MB\./),
    ).toBeInTheDocument()
  })

  test('A card opens CardUpload when the Mac is ok, and refuses with nothing kept when away', async () => {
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
    const user = userEvent.setup()
    render(<AddPage />)

    await user.click(screen.getByRole('radio', { name: 'A card' }))
    expect(screen.getByRole('dialog', { name: 'Upload a card' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'A paper' })).toBeChecked()

    const before = healthCalls
    healthReject = true
    fireEvent(window, new Event('online'))
    await vi.waitFor(() => expect(healthCalls).toBeGreaterThan(before))
    await user.click(screen.getByRole('radio', { name: 'A card' }))
    expect(
      await screen.findByText('A card needs the Mac. Try again when it is back.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Recent shows empty state when empty, and each paper state with its action', async () => {
    stubApi((call) => {
      if (call.path === '/v1/papers/recent') return { body: [] }
      return undefined
    })
    const view = render(<AddPage />)
    expect(await screen.findByText('Papers you add show here.')).toBeInTheDocument()
    view.unmount()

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

    const user = userEvent.setup()
    render(<AddPage />)
    expect(await screen.findByText('scan-1.jpg')).toBeInTheDocument()
    expect(screen.getByText('Reading')).toBeInTheDocument()

    expect(screen.getByText('Health policy')).toBeInTheDocument()
    expect(screen.getByText('Filed in Kiran Rao / Insurance')).toBeInTheDocument()
    const openLink = screen.getByRole('link', { name: 'Open' })
    expect(openLink).toHaveAttribute('href', '/doc/doc-99')

    expect(screen.getByText('rx.jpg')).toBeInTheDocument()
    expect(screen.getByText('Needs your answer')).toBeInTheDocument()
    const answerLink = screen.getByRole('link', { name: 'Answer' })
    expect(answerLink).toHaveAttribute('href', '/inbox?item=33')

    expect(screen.getByText('card.jpg')).toBeInTheDocument()
    expect(screen.getByText('Waiting for the secrets file')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    const dialog = screen.getByRole('dialog', { name: 'Secrets file' })
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Unlock Secrets.kdbx' })).toBeInTheDocument()

    expect(screen.getByText('blur.jpg')).toBeInTheDocument()
    expect(screen.getByText("Couldn't be read: Discarded.")).toBeInTheDocument()
  })
})

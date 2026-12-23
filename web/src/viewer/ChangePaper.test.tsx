import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { RetypeOut } from '../api/types.ts'
import { PEOPLE, document, stubApi, type Call, type Reply } from '../test/api.ts'
import { ChangePaper } from './ChangePaper.tsx'

const RETYPE = '/v1/documents/doc-a/retype'
const MOVE = '/v1/documents/doc-a/move'

function proposal(over: Partial<RetypeOut> = {}): RetypeOut {
  return {
    state: 'ready',
    doc_type: 'lab_report',
    waiting: 0,
    owner: 'p2',
    fields: { lab: 'City Lab', patient: 'Kavita Rao', date: '2026-05-02', tests: ['TSH'] },
    field_kinds: { lab: 'text', patient: 'text', date: 'date', tests: 'list' },
    needs: [],
    problem: null,
    ...over,
  }
}

const READING = proposal({ state: 'reading', owner: null, fields: {}, field_kinds: {} })

// The server as the sheet sees it: `now` is what a GET answers, and a test moves it on.
function server(now: RetypeOut | null, over: (call: Call) => Reply | undefined = () => undefined) {
  const at = { now }
  const { calls } = stubApi((call) => {
    const special = over(call)
    if (special !== undefined) return special
    if (call.path === '/v1/people') return { body: PEOPLE }
    if (call.path === RETYPE && call.method === 'GET')
      return at.now === null ? { status: 404, body: { detail: 'None.' } } : { body: at.now }
    if (call.path === RETYPE && call.method === 'POST') {
      at.now = { ...READING, doc_type: (call.body as { doc_type: string }).doc_type as never }
      return { status: 202, body: at.now }
    }
    if (call.path === RETYPE && call.method === 'DELETE') {
      at.now = null
      return { status: 204 }
    }
    if (call.path === MOVE) return { body: { id: 'doc-a' } }
    return undefined
  })
  return { calls, at, sent: (path: string) => calls.filter((c) => c.path === path) }
}

function show(over: Parameters<typeof document>[0] = {}) {
  const onMoved = vi.fn<(words: string) => void>()
  const doc = document({ doc_type: 'prescription', owner: 'p2', ...over })
  render(
    <div className="viewer">
      <ChangePaper doc={doc} onMoved={onMoved} />
    </div>,
  )
  return { onMoved }
}

const kind = () => screen.getByRole('combobox', { name: 'Kind of paper' })
const whose = () => screen.getByRole('combobox', { name: 'Whose is it?' })
const button = (name: string) => screen.getByRole('button', { name })

async function open(name = 'Change kind or person') {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name }))
  await screen.findByRole('option', { name: 'Ravi Kumar Rao' })
  return user
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('choosing', () => {
  test('starts at what the paper is, and has nothing to do until something changes', async () => {
    server(null)
    show()
    await open()
    expect(kind()).toHaveValue('prescription')
    expect(whose()).toHaveValue('p2')
    expect(button('Move it')).toBeDisabled()
    expect(button('Move it')).toHaveAccessibleDescription('Choose another kind or another person.')
  })

  test('the first choice has the focus once the form is there', async () => {
    server(null)
    show()
    await open()
    expect(kind()).toHaveFocus()
  })

  test('the kinds are grouped by area, without the two that cannot be chosen', async () => {
    server(null)
    show()
    await open()
    const groups = within(kind()).getAllByRole('group')
    expect(groups.map((g) => g.getAttribute('label')).slice(0, 2)).toEqual([
      'Insurance',
      'Purchases',
    ])
    expect(within(kind()).queryByRole('option', { name: 'Card' })).toBeNull()
    expect(within(kind()).queryByRole('option', { name: 'Visit recording' })).toBeNull()
    expect(within(kind()).getByRole('option', { name: 'Card statement' })).toBeInTheDocument()
  })

  test('the right kind and the wrong person moves at once, with no reading', async () => {
    const { sent } = server(null)
    const { onMoved } = show()
    const user = await open()
    await user.selectOptions(whose(), 'p1')
    expect(screen.getByText('It goes to Ravi Kumar Rao, Medical.')).toBeInTheDocument()
    await user.click(button('Move it'))
    await waitFor(() => expect(onMoved).toHaveBeenCalledWith('Moved to Ravi Kumar Rao, Medical.'))
    expect(sent(MOVE)[0]?.body).toEqual({ doc_type: 'prescription', owner: 'p1', fields: {} })
    expect(sent(RETYPE)).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('a bank card keeps its kind and can still go to another person', async () => {
    const { sent } = server(null)
    show({ doc_type: 'card_front' })
    const user = await open()
    expect(screen.queryByRole('combobox', { name: 'Kind of paper' })).toBeNull()
    expect(screen.getByText(/This is a bank card, so its kind stays/)).toBeInTheDocument()
    await user.selectOptions(whose(), 'home')
    await user.click(button('Move it'))
    expect(sent(MOVE)[0]?.body).toEqual({ doc_type: 'card_front', owner: 'home', fields: {} })
  })
})

describe('another kind', () => {
  test('is read again first, and shows what was read before it moves', async () => {
    const { at, sent } = server(null)
    const { onMoved } = show()
    const user = await open()
    await user.selectOptions(kind(), 'lab_report')
    expect(screen.queryByRole('button', { name: 'Move it' })).toBeNull()
    await user.click(button('Read it again'))
    expect(sent(RETYPE)[0]?.body).toEqual({ doc_type: 'lab_report' })
    expect(await screen.findByText('Reading it again as Lab report.')).toBeInTheDocument()
    expect(screen.getByText(/^This can take a minute\. You can close this/)).toBeInTheDocument()
    expect(sent(MOVE)).toEqual([])

    at.now = proposal()
    expect(await screen.findByText('City Lab', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByText('2 May 2026')).toBeInTheDocument()
    expect(screen.getByText('It goes to Kavita Rao, Medical.')).toBeInTheDocument()
    await user.click(button('Move it'))
    await waitFor(() => expect(onMoved).toHaveBeenCalledWith('Moved to Kavita Rao, Medical.'))
    expect(sent(MOVE)[0]?.body).toEqual({ doc_type: 'lab_report', owner: 'p2', fields: {} })
  })

  test('says how many papers are read before it', async () => {
    const { at } = server({ ...READING, waiting: 2 })
    show({ changing_to: 'lab_report' })
    await open('Finish the change')
    expect(await screen.findByText('2 papers are read before this one.')).toBeInTheDocument()
    at.now = { ...READING, waiting: 1 }
    expect(
      await screen.findByText('1 paper is read before this one.', {}, { timeout: 4000 }),
    ).toBeInTheDocument()
  })

  test('says why it is waiting when the reader is not running', async () => {
    server({ ...READING, problem: 'Waiting for the reader (Ollama is not running)' })
    show({ changing_to: 'lab_report' })
    await open('Finish the change')
    expect(await screen.findByText(/Waiting for the reader/)).toBeInTheDocument()
  })

  test('is still there after the app was closed', async () => {
    server(proposal())
    show({ changing_to: 'lab_report' })
    await open('Finish the change')
    expect(await screen.findByText('City Lab')).toBeInTheDocument()
    expect(kind()).toHaveValue('lab_report')
  })

  test('asks for what the paper does not show, and moves only with it', async () => {
    const fields = { lab: 'City Lab', patient: 'Kavita Rao', date: null, tests: ['TSH'] }
    const { sent } = server(proposal({ needs: ['date'], fields }))
    show({ changing_to: 'lab_report' })
    const user = await open('Finish the change')
    const date = await screen.findByLabelText('Date')
    expect(date).toHaveAttribute('type', 'date')
    expect(button('Move it')).toBeDisabled()
    expect(button('Move it')).toHaveAccessibleDescription('Fill in the date first.')
    await user.type(date, '2026-05-02')
    await user.click(button('Move it'))
    expect(sent(MOVE)[0]?.body).toEqual({
      doc_type: 'lab_report',
      owner: 'p2',
      fields: { date: '2026-05-02' },
    })
  })

  test('a refused value is said at its box, and what was typed stays', async () => {
    const detail = 'That is not something I can use for the patient'
    server(proposal({ needs: ['patient'], fields: { patient: null } }), (call) =>
      call.path === MOVE ? { status: 422, body: { detail, field: 'patient' } } : undefined,
    )
    const { onMoved } = show({ changing_to: 'lab_report' })
    const user = await open('Finish the change')
    const box = await screen.findByLabelText('Patient')
    await user.type(box, '??')
    await user.click(button('Move it'))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(box).toHaveValue('??')
    expect(box).toHaveAccessibleDescription(detail)
    expect(box).toHaveFocus()
    expect(onMoved).not.toHaveBeenCalled()
  })

  test('a paper for the whole household goes to Home, unless a person was chosen', async () => {
    const invoice = proposal({
      doc_type: 'tax_invoice',
      owner: 'home',
      fields: { seller: 'Croma' },
    })
    const { at } = server(null)
    show()
    const user = await open()
    await user.selectOptions(kind(), 'tax_invoice')
    await user.click(button('Read it again'))
    at.now = invoice
    expect(
      await screen.findByText('It goes to Home, Purchases.', {}, { timeout: 4000 }),
    ).toBeInTheDocument()
    // blind-4: the box had changed by itself, and nothing said so.
    const hint =
      "This was Kavita Rao's. As this kind it goes to Home, unless you choose someone else."
    expect(screen.getByText(hint)).toBeInTheDocument()
    expect(whose()).toHaveAccessibleDescription(hint)
    await user.selectOptions(whose(), 'p1')
    expect(screen.getByText('It goes to Ravi Kumar Rao, Purchases.')).toBeInTheDocument()
    expect(screen.queryByText(hint)).toBeNull()
  })

  test('a person chosen before the reading stays chosen after it', async () => {
    const { at } = server(null)
    show()
    const user = await open()
    await user.selectOptions(whose(), 'p1')
    await user.selectOptions(kind(), 'lab_report')
    await user.click(button('Read it again'))
    at.now = proposal({ owner: 'p2' })
    await screen.findByText('City Lab', {}, { timeout: 4000 })
    expect(whose()).toHaveValue('p1')
  })

  test('a certificate number stays hidden until it is asked for', async () => {
    const fields = { person_name: 'Kavita Rao', number: 'KA-1998-0042771' }
    server(proposal({ doc_type: 'birth_certificate', fields, field_kinds: {} }))
    show({ changing_to: 'birth_certificate' })
    const user = await open('Finish the change')
    await screen.findByText('Kavita Rao', { selector: 'dd' })
    expect(screen.queryByText('KA-1998-0042771')).toBeNull()
    await user.click(button('Show number'))
    expect(screen.getByText('KA-1998-0042771')).toBeInTheDocument()
  })

  test('another choice is read again in its turn', async () => {
    const { sent } = server(proposal())
    show({ changing_to: 'lab_report' })
    const user = await open('Finish the change')
    await screen.findByText('City Lab')
    await user.selectOptions(kind(), 'scan_report')
    expect(screen.queryByText('City Lab')).toBeNull()
    await user.click(button('Read it again'))
    expect(sent(RETYPE).find((c) => c.method === 'POST')?.body).toEqual({ doc_type: 'scan_report' })
  })

  test('can be given up, and the paper stays as it is', async () => {
    const { sent } = server(proposal())
    const { onMoved } = show({ changing_to: 'lab_report' })
    const user = await open('Finish the change')
    await screen.findByText('City Lab')
    await user.click(button('Keep it as it is'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent(RETYPE).some((c) => c.method === 'DELETE')).toBe(true)
    expect(button('Change kind or person')).toBeInTheDocument()
    expect(onMoved).not.toHaveBeenCalled()
  })
})

describe('when it cannot go on', () => {
  test('a locked PDF asks for its password and forgets it', async () => {
    const { sent } = server(proposal({ state: 'locked', owner: null, fields: {} }))
    show({ changing_to: 'lab_report' })
    const user = await open('Finish the change')
    const box = await screen.findByLabelText('Password of the PDF')
    expect(box).toHaveAttribute('type', 'password')
    await user.type(box, 'open-sesame')
    await user.click(button('Read it again'))
    expect(sent(RETYPE).find((c) => c.method === 'POST')?.body).toEqual({
      doc_type: 'lab_report',
      password: 'open-sesame',
    })
    expect(await screen.findByText('Reading it again as Lab report.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Password of the PDF')).toBeNull()
  })

  test('a reading that failed says so and can be tried again', async () => {
    const problem = 'I could not read the paper as this type. Nothing was changed.'
    const { sent } = server(proposal({ state: 'failed', owner: null, fields: {}, problem }))
    show({ changing_to: 'lab_report' })
    const user = await open('Finish the change')
    expect(await screen.findByText(problem)).toBeInTheDocument()
    await user.click(button('Read it again'))
    expect(sent(RETYPE).filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  test('a refusal is shown and the sheet stays open', async () => {
    const detail = 'The file was changed or moved in Drive. Nothing was changed.'
    server(null, (call) => (call.path === MOVE ? { status: 409, body: { detail } } : undefined))
    const { onMoved } = show()
    const user = await open()
    await user.selectOptions(whose(), 'p1')
    await user.click(button('Move it'))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(kind()).toBeInTheDocument()
    // The paper may be somewhere else by now, so it is read again behind the sheet.
    expect(onMoved.mock.calls).toEqual([['']])
  })

  test('a refused move looks at the change again, which may be another one by now', async () => {
    const detail = 'This paper has to be read again for that type first.'
    const { at, sent } = server(proposal(), (call) =>
      call.path === MOVE ? { status: 409, body: { detail } } : undefined,
    )
    show({ changing_to: 'lab_report' })
    const user = await open('Finish the change')
    await screen.findByText('City Lab')
    at.now = { ...READING, doc_type: 'tax_invoice' } // chosen on the other phone
    await user.click(button('Move it'))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(await screen.findByText('Reading it again as Invoice.')).toBeInTheDocument()
    expect(sent(RETYPE).filter((c) => c.method === 'GET').length).toBeGreaterThan(1)
  })

  test('a refusal that comes after the sheet was closed is still said', async () => {
    const detail = 'This paper was moved or changed just now. Nothing was changed.'
    let answer: (reply: Reply) => void = () => undefined
    const held = new Promise<Reply>((resolve) => (answer = resolve))
    server(null, (call) => (call.path === MOVE ? held : undefined))
    const { onMoved } = show()
    const user = await open()
    await user.selectOptions(whose(), 'p1')
    await user.click(button('Move it'))
    await user.click(button('Close'))
    await act(async () => answer({ status: 409, body: { detail } }))
    await waitFor(() => expect(onMoved).toHaveBeenLastCalledWith(detail))
  })

  test('a PDF that turns out to be locked takes the focus to its password', async () => {
    const locked = proposal({ state: 'locked', owner: null, fields: {} })
    server(locked, (call) =>
      call.path === RETYPE && call.method === 'POST' ? { status: 202, body: locked } : undefined,
    )
    show()
    const user = await open()
    await user.selectOptions(kind(), 'lab_report')
    await user.click(button('Read it again'))
    expect(await screen.findByLabelText('Password of the PDF')).toHaveFocus()
  })

  test('a wrong password is said at its box, which takes the focus', async () => {
    const detail = 'That password did not open the PDF'
    let answer: (reply: Reply) => void = () => undefined
    const held = new Promise<Reply>((resolve) => (answer = resolve))
    server(proposal({ state: 'locked', owner: null, fields: {} }), (call) =>
      call.path === RETYPE && call.method === 'POST' ? held : undefined,
    )
    show({ changing_to: 'lab_report' })
    const user = await open('Finish the change')
    await user.type(await screen.findByLabelText('Password of the PDF'), 'wrong')
    await user.click(button('Read it again'))
    // A button that is switched off loses the focus in a browser, so it is only marked busy.
    expect(button('Read it again')).toBeEnabled()
    await act(async () => answer({ status: 409, body: { detail } }))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    const box = screen.getByLabelText('Password of the PDF')
    expect(box).toHaveFocus()
    expect(box).toHaveValue('')
    expect(box).toHaveAccessibleDescription(detail)
  })

  test('two taps on Move it send one move', async () => {
    let answer: (reply: Reply) => void = () => undefined
    const held = new Promise<Reply>((resolve) => (answer = resolve))
    const { sent } = server(null, (call) => (call.path === MOVE ? held : undefined))
    const { onMoved } = show()
    const user = await open()
    await user.selectOptions(whose(), 'p1')
    await user.dblClick(button('Move it'))
    expect(button('Moving it')).toHaveAttribute('aria-disabled', 'true')
    await act(async () => answer({ body: { id: 'doc-a' } }))
    expect(sent(MOVE)).toHaveLength(1)
    expect(onMoved).toHaveBeenCalledTimes(1)
  })

  test('the change was finished on another phone', async () => {
    const { at } = server(READING)
    const { onMoved } = show({ changing_to: 'lab_report' })
    await open('Finish the change')
    await screen.findByText('Reading it again as Lab report.')
    at.now = null
    await waitFor(() => expect(onMoved).toHaveBeenCalledWith(''), { timeout: 4000 })
  })
})

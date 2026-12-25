import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { VisitLineOut, VisitOut } from '../api/types.ts'
import { stubApi, type Call, type Reply } from '../test/api.ts'
import { clearHeld } from './held.ts'
import { ROW_MIN } from './pages.ts'
import { line, printed, said, visit } from './testData.ts'
import { VisitPage } from './VisitPage.tsx'

let paused = true
let plays: number[] = []

beforeEach(() => {
  paused = true
  plays = []
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    paused = false
    plays.push(this.currentTime)
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {
    paused = true
  })
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused)
  URL.createObjectURL = vi.fn<() => string>(() => 'blob:page')
  URL.revokeObjectURL = vi.fn<() => void>()
})
afterEach(() => {
  window.history.replaceState(null, '', '/')
  clearHeld()
})

const CLIP = { number: 4, start: 12, end: 18, words: 'Make it eighty.', heard: true }

const strength = (given: Partial<VisitLineOut> = {}): VisitLineOut =>
  line({
    key: 'telma',
    why: ['strength'],
    heard: said({ doses: ['80'], timing: 'in the morning' }),
    paper: printed(),
    clips: [CLIP],
    choices: [
      { choice: 'paper', name: 'Telma', dose: '40 mg' },
      { choice: 'heard', name: 'Telma', dose: '80' },
      { choice: 'stopped', name: null, dose: null },
      { choice: 'typed', name: null, dose: null },
      { choice: 'ask', name: null, dose: null },
    ],
    ...given,
  })

const testLine = (given: Partial<VisitLineOut> = {}): VisitLineOut =>
  line({
    key: 'kft',
    part: 'test',
    state: null,
    heard: null,
    paper: null,
    words: 'KFT',
    choices: [
      { choice: 'keep', name: null, dose: null },
      { choice: 'typed', name: null, dose: null },
      { choice: 'drop', name: null, dose: null },
    ],
    ...given,
  })

function open(first: VisitOut, extra?: (call: Call) => Reply | undefined) {
  let now = first
  const api = stubApi((call) => {
    const mine = extra?.(call)
    if (mine !== undefined) return mine
    if (call.path === '/v1/visits/doc-visit') return { body: now }
    return undefined
  })
  const user = userEvent.setup()
  const view = render(<VisitPage id="doc-visit" />)
  return { api, user, view, set: (next: VisitOut) => (now = next) }
}

const rowOf = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`)!
const summaryOf = (key: string) => rowOf(key).querySelector('summary')!
const isOpen = (key: string) => rowOf(key).querySelector('details')!.open
const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET')
const two = () => visit({ lines: [strength(), testLine()], left: 2 })
const answered = (given: VisitLineOut, choice: 'paper' | 'keep'): VisitLineOut => ({
  ...given,
  answer:
    choice === 'paper'
      ? { choice, text: 'Telma', dose: '40 mg' }
      : { choice, text: null, dose: null },
})

describe('rows', () => {
  test('one row is open and an answer opens the next', async () => {
    const after = visit({ lines: [answered(strength(), 'paper'), testLine()], left: 1 })
    const { user, api } = open(two(), (call) =>
      call.method === 'PUT' ? { body: after } : undefined,
    )
    await screen.findByText('KFT')
    expect(document.querySelectorAll('details[open]')).toHaveLength(0)
    await user.click(summaryOf('kft'))
    await user.click(summaryOf('telma'))
    expect(isOpen('telma')).toBe(true)
    expect(isOpen('kft')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Telma 40 mg printed' }))
    await waitFor(() => expect(isOpen('kft')).toBe(true))
    expect(isOpen('telma')).toBe(false)
    expect(summaryOf('kft')).toHaveFocus()
    expect(writes(api.calls)[0]).toMatchObject({
      path: '/v1/visits/doc-visit/lines/telma',
      body: { choice: 'paper', dose: '40 mg' },
    })
  })

  test('after the last answer the focus is on Save the note', async () => {
    const after = visit({ lines: [answered(testLine(), 'keep')], left: 0 })
    const { user } = open(visit({ lines: [testLine()], left: 1 }), (call) =>
      call.method === 'PUT' ? { body: after } : undefined,
    )
    await screen.findByText('KFT')
    await user.click(summaryOf('kft'))
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save the note' })).toHaveFocus())
  })

  test('a row has no yes button', async () => {
    const { user } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    for (const button of within(rowOf('telma')).getAllByRole('button'))
      expect(button.textContent).not.toMatch(/^(yes|correct|confirm)$/i)
  })

  test('nothing is chosen beforehand', async () => {
    const { user } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    const pressed = rowOf('telma').querySelectorAll('[aria-pressed="true"]')
    expect(pressed).toHaveLength(0)
    // Not even the name field: the strength is never filled in.
    await user.click(screen.getByRole('button', { name: 'Something else' }))
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Telma')
    expect(screen.getByRole('textbox', { name: 'Strength' })).toHaveValue('')
  })

  test('a row only on the paper says the name was not heard', async () => {
    open(
      visit({
        lines: [strength({ state: 'only_paper', needs: false, heard: null, choices: [] })],
      }),
    )
    expect(await screen.findByText('Printed, name not heard')).toBeInTheDocument()
  })

  test('a stop stands beside what replaces it', async () => {
    open(
      visit({
        lines: [
          strength({ key: 'old', why: ['change'], heard: said({ change: 'stopped' }) }),
          strength({ key: 'new', beside: 'old' }),
        ],
        left: 2,
      }),
    )
    await screen.findByText('Stopped?')
    const rows = [...document.querySelectorAll('[data-key]')].map((r) => r.getAttribute('data-key'))
    expect(rows).toEqual(['old', 'new'])
    expect(rowOf('new')).toHaveAttribute('data-partner')
    expect(rowOf('old')).not.toHaveAttribute('data-partner')
  })

  test('said and printed timing are both shown', async () => {
    const same = strength({
      paper: printed({ place: { page: 1, top: 0.4, bottom: 0.415, left: 0.05, right: 0.95 } }),
      state: 'same',
      needs: false,
      why: [],
      answer: { choice: 'paper', text: 'Telma', dose: '40 mg' },
    })
    const { user } = open(visit({ lines: [same] }))
    await screen.findByText('Same in both')
    await user.click(summaryOf('telma'))
    expect(screen.getByText('1-0-0, 30 days')).toBeInTheDocument()
    expect(screen.getByText('in the morning')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Take this answer back' })).toBeNull()
  })

  test('a failed answer keeps the row open', async () => {
    const { user } = open(two(), (call) =>
      call.method === 'PUT' ? { status: 500, body: { detail: 'Not saved.' } } : undefined,
    )
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Telma 80 heard' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved.')
    expect(isOpen('telma')).toBe(true)
  })

  test('two answers in a row are sent one after the other', async () => {
    let release: (reply: Reply) => void = () => undefined
    const reasons = ['a', 'b'].map((key) =>
      line({
        key,
        part: 'reason',
        state: null,
        heard: null,
        paper: null,
        needs: false,
        words: `reason ${key}`,
        choices: [{ choice: 'keep', name: null, dose: null }],
      }),
    )
    const { user, api } = open(visit({ lines: reasons }), (call) =>
      call.method === 'PUT' && call.path.endsWith('/a')
        ? new Promise<Reply>((resolve) => (release = resolve))
        : call.method === 'PUT'
          ? { body: visit({ lines: reasons }) }
          : undefined,
    )
    await user.click(await screen.findByRole('checkbox', { name: 'reason a' }))
    await user.click(screen.getByRole('checkbox', { name: 'reason b' }))
    expect(writes(api.calls)).toHaveLength(1)
    release({ body: visit({ lines: reasons }) })
    await waitFor(() => expect(writes(api.calls)).toHaveLength(2))
  })

  test('an unticked finding needs no answer', async () => {
    const finding = line({
      key: 'bp',
      part: 'finding',
      state: null,
      heard: null,
      paper: null,
      needs: false,
      words: 'BP is 154 over 94',
      choices: [{ choice: 'keep', name: null, dose: null }],
    })
    const { user, api } = open(visit({ lines: [finding], left: 0 }), (call) =>
      call.method === 'PUT' ? { body: visit({ lines: [finding] }) } : undefined,
    )
    const box = await screen.findByRole('checkbox', { name: 'BP is 154 over 94' })
    expect(box).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Save the note' })).toBeEnabled()
    await user.click(box)
    expect(writes(api.calls)[0]!.body).toEqual({ choice: 'keep' })
  })

  test('the row left for the prescription opens again on the way back', async () => {
    const { user, view } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('link', { name: 'Open the prescription' }))
    view.unmount()
    render(<VisitPage id="doc-visit" />)
    await screen.findByText('KFT')
    await waitFor(() => expect(isOpen('telma')).toBe(true))
  })
})

describe('playing', () => {
  const both = () =>
    visit({
      lines: [
        strength({
          clips: [CLIP, { ...CLIP, number: 5, start: 30, end: 33, words: 'Once a day.' }],
        }),
      ],
      left: 1,
    })
  const audio = () => document.querySelector('audio')!
  const ready = async () => {
    const opened = open(both())
    await screen.findByText('Which strength?')
    await opened.user.click(summaryOf('telma'))
    return opened
  }

  test('a clip plays its seconds and stops', async () => {
    const { user } = await ready()
    expect(audio()).toHaveAttribute('preload', 'none')
    await user.click(screen.getByRole('button', { name: 'Play 6 s' }))
    expect(plays).toEqual([12])
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
    audio().currentTime = 17
    fireEvent.timeUpdate(audio())
    expect(paused).toBe(false)
    audio().currentTime = 18.1
    await waitFor(() => expect(paused).toBe(true))
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  })

  test('another clip stops the first', async () => {
    const { user } = await ready()
    await user.click(screen.getByRole('button', { name: 'Play 6 s' }))
    await user.click(screen.getByRole('button', { name: 'Play 3 s' }))
    expect(plays).toEqual([12, 30])
    expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(paused).toBe(true)
  })

  test('the sound stops when the page is hidden', async () => {
    const { user } = await ready()
    await user.click(screen.getByRole('button', { name: 'Play 6 s' }))
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    expect(paused).toBe(true)
  })
})

describe('saving', () => {
  test('save is disabled and names what is left', async () => {
    open(two())
    expect(await screen.findByRole('button', { name: 'Save the note' })).toBeDisabled()
    expect(screen.getByText('2 answers left: Telma, the tests')).toBeInTheDocument()
  })

  test('a refused save reads the page again', async () => {
    let reads = 0
    const { user, api } = open(visit({ lines: [], left: 0 }), (call) => {
      if (call.method === 'POST')
        return { status: 409, body: { detail: 'Something changed since you looked.' } }
      reads += 1
      return reads > 1 ? { body: visit({ seen: 'seen-2', noisy: true }) } : undefined
    })
    await user.click(await screen.findByRole('button', { name: 'Save the note' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something changed since you looked.',
    )
    expect(await screen.findByText(/The room was loud/)).toBeInTheDocument()
    expect(writes(api.calls)[0]!.body).toEqual({ seen: 'seen-1' })
  })

  test('a saved visit has no controls and keeps its lines', async () => {
    open(
      visit({
        state: 'confirmed',
        confirmed_by: 'Asha',
        confirmed_at: '2026-12-15T10:00:00+05:30',
        settled: [
          {
            part: 'medicine',
            choice: 'ask',
            name: 'Telma',
            dose: null,
            words: null,
            day: null,
            timing: null,
            duration: null,
            heard: said({ doses: ['80'] }),
            paper: printed(),
            by_person: true,
            clips: [CLIP],
          },
          {
            part: 'medicine',
            choice: 'not_heard',
            name: 'Pan',
            dose: '40 mg',
            words: null,
            day: null,
            timing: null,
            duration: null,
            heard: null,
            paper: printed({ name: 'Pan' }),
            by_person: false,
            clips: [],
          },
        ],
      }),
    )
    expect(await screen.findByText('Checked by Asha on 15 December.')).toBeInTheDocument()
    expect(screen.getByText('40 mg on the prescription, 80 heard')).toBeInTheDocument()
    expect(screen.getByText('On the prescription, not heard')).toBeInTheDocument()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Back', 'Play 6 s'])
  })

  test('hearing again asks first and counts the answers', async () => {
    const { user, api } = open(
      visit({ lines: [answered(strength(), 'paper'), answered(testLine(), 'keep')] }),
      (call) => (call.method === 'POST' ? { body: visit({ state: 'waiting' }) } : undefined),
    )
    await user.click(await screen.findByRole('button', { name: 'Hear it again' }))
    const dialog = screen.getByRole('dialog', { name: 'Hear it again' })
    expect(within(dialog).getByText('Your 2 answers will be cleared.')).toBeInTheDocument()
    expect(writes(api.calls)).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: 'Hear it again' }))
    expect(await screen.findByText('Waiting to be heard.')).toBeInTheDocument()
  })
})

describe('a stop beside two names', () => {
  const differing = (): VisitOut =>
    visit({
      lines: [
        strength({
          why: ['name'],
          heard: said({ name: 'Telma AM', doses: ['40'] }),
        }),
      ],
      left: 1,
    })

  test('asks which one was stopped before it answers', async () => {
    const { user, api } = open(differing(), (call) =>
      call.method === 'PUT' ? { body: differing() } : undefined,
    )
    await screen.findByText('Which name?')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Stopped' }))
    const asked = screen.getByRole('group', { name: 'Which one was stopped?' })
    expect(writes(api.calls)).toHaveLength(0)
    expect(
      within(asked)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Telma', 'Telma AM', 'Another name'])
    await user.click(within(asked).getByRole('button', { name: 'Telma AM' }))
    expect(writes(api.calls)[0]!.body).toEqual({ choice: 'stopped', text: 'Telma AM' })
  })

  test('another name is typed', async () => {
    const { user, api } = open(differing(), (call) =>
      call.method === 'PUT' ? { body: differing() } : undefined,
    )
    await screen.findByText('Which name?')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Stopped' }))
    await user.click(screen.getByRole('button', { name: 'Another name' }))
    await user.type(screen.getByLabelText('Name'), 'Telmikind')
    await user.click(screen.getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls)[0]!.body).toEqual({ choice: 'stopped', text: 'Telmikind' })
  })
})

describe('the wrong name belongs to a stop', () => {
  test('a row that has no stop offers no link for the name', async () => {
    const { user } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    expect(screen.queryByRole('button', { name: 'The name is wrong' })).toBeNull()
  })

  test('a stopped row offers it, and the form asks which was stopped', async () => {
    const stopped = visit({
      lines: [strength({ answer: { choice: 'stopped', text: null, dose: null } })],
    })
    const { user, api } = open(stopped, (call) =>
      call.method === 'PUT' ? { body: stopped } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'The name is wrong' }))
    const asked = screen.getByRole('group', { name: 'Which one was stopped?' })
    await user.type(within(asked).getByRole('textbox', { name: 'Name' }), 'Telmikind')
    await user.click(within(asked).getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls)[0]!.body).toEqual({ choice: 'stopped', text: 'Telmikind' })
  })
})

describe('a tap that was meant for the row before', () => {
  const first = () => visit({ lines: [strength(), testLine()], left: 2 })
  const next = () => visit({ lines: [answered(strength(), 'paper'), testLine()], left: 1 })
  const answerFirst = async () => {
    const opened = open(first(), (call) => (call.method === 'PUT' ? { body: next() } : undefined))
    await screen.findByText('KFT')
    await opened.user.click(summaryOf('telma'))
    await opened.user.click(screen.getByRole('button', { name: 'Telma 40 mg printed' }))
    await waitFor(() => expect(isOpen('kft')).toBe(true))
    return opened
  }

  test('a row the page opened takes no answer at once, and takes it after', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { user, api } = await answerFirst()
    now.mockReturnValue(1300)
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    expect(writes(api.calls)).toHaveLength(1)
    now.mockReturnValue(1600)
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    expect(writes(api.calls)).toHaveLength(2)
  })

  test('the second click of a double click answers nothing', async () => {
    const { user, api } = open(first())
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    fireEvent.click(screen.getByRole('button', { name: 'Telma 80 heard' }), { detail: 2 })
    await new Promise((done) => setTimeout(done, 20))
    expect(writes(api.calls)).toHaveLength(0)
  })
})

describe('what a person was doing is not lost', () => {
  const heardOnly = (key: string): VisitLineOut =>
    line({
      key,
      state: 'no_paper',
      why: ['no_paper'],
      heard: said({ name: 'Dolo', doses: ['650'] }),
      paper: null,
      choices: [
        { choice: 'heard', name: 'Dolo', dose: '650' },
        { choice: 'stopped', name: null, dose: null },
        { choice: 'typed', name: null, dose: null },
      ],
    })
  const replaced = () =>
    visit({
      lines: [
        {
          ...heardOnly('new'),
          state: 'same',
          why: [],
          needs: false,
          answer: { choice: 'paper', text: 'Dolo', dose: '650' },
        },
      ],
    })

  test('an answer whose row was replaced is said, and save waits', async () => {
    let gone = false
    const { user } = open(visit({ lines: [heardOnly('old')], left: 1 }), (call) => {
      if (call.method === 'PUT') {
        gone = true
        return { status: 404, body: { detail: 'That line is not there any more.' } }
      }
      return gone && call.path === '/v1/visits/doc-visit' ? { body: replaced() } : undefined
    })
    await screen.findByText('Only heard')
    await user.click(summaryOf('old'))
    await user.click(screen.getByRole('button', { name: 'Stopped' }))
    expect(
      await screen.findByText('Your answer for Dolo was not saved: Stopped. The line has changed.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save the note' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Look again' }))
    expect(isOpen('new')).toBe(true)
    expect(screen.queryByText(/was not saved/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Save the note' })).toBeEnabled()
  })

  test('a half-typed name whose row was replaced is said', async () => {
    const { user, set } = open(visit({ lines: [heardOnly('old')], left: 1 }))
    await screen.findByText('Only heard')
    await user.click(summaryOf('old'))
    await user.click(screen.getByRole('button', { name: 'Something else' }))
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Calpol')
    set(replaced())
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(await screen.findByText(/was not saved: Calpol/)).toBeInTheDocument()
  })

  test('the rows take no answer while the prescription is being changed', async () => {
    const before = visit({
      lines: [strength()],
      left: 1,
      prescription: null,
      others: [{ id: 'rx', description: 'Prescription', day: '2026-12-14', day_printed: true }],
    })
    const { user, api } = open(before, (call) => (call.method === 'PUT' ? 'hang' : undefined))
    await screen.findByText('Which strength?')
    await user.click(screen.getByRole('button', { name: 'Choose a prescription' }))
    await user.click(screen.getByRole('button', { name: /14 December/ }))
    expect(screen.getByText('Saving.')).toBeInTheDocument()
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Telma 80 heard' }))
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('save opens a form that holds text, and says what was not used', async () => {
    const settled = visit({ lines: [answered(strength(), 'paper'), testLine({ needs: false })] })
    const { user, api } = open(settled)
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Something else' }))
    await user.type(screen.getByRole('textbox', { name: 'Strength' }), '20')
    await user.click(summaryOf('kft'))
    await user.click(screen.getByRole('button', { name: 'Save the note' }))
    expect(isOpen('telma')).toBe(true)
    expect(screen.getByRole('alert')).toHaveTextContent('You typed Telma 20 but did not use it.')
    expect(screen.getByRole('textbox', { name: 'Strength' })).toHaveValue('20')
    expect(writes(api.calls)).toHaveLength(0)
  })

  test('save opens the new medicine that was not added', async () => {
    const { user, api } = open(visit({ lines: [answered(strength(), 'paper')] }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Ecosprin')
    await user.click(screen.getByRole('button', { name: 'Add a medicine' }))
    await user.click(screen.getByRole('button', { name: 'Save the note' }))
    expect(screen.getByRole('alert')).toHaveTextContent('You typed Ecosprin but did not add it.')
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Ecosprin')
    expect(writes(api.calls)).toHaveLength(0)
  })

  test('the typed name stays when the Mac refuses it', async () => {
    const { user } = open(two(), (call) =>
      call.method === 'PUT' ? { status: 422, body: { detail: 'Not that.' } } : undefined,
    )
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Something else' }))
    await user.type(screen.getByRole('textbox', { name: 'Strength' }), '20')
    await user.click(screen.getByRole('button', { name: 'Use this' }))
    expect(await screen.findByText('Not that.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Strength' })).toHaveValue('20')
  })

  test('an answer that got no reply is read again', async () => {
    let asked = false
    const held = visit({ lines: [answered(strength(), 'paper'), testLine()], left: 1 })
    const { user } = open(two(), (call) => {
      if (call.method === 'PUT') {
        asked = true
        return { status: 502 }
      }
      return asked && call.path === '/v1/visits/doc-visit' ? { body: held } : undefined
    })
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Telma 40 mg printed' }))
    expect(await screen.findByText('As printed')).toBeInTheDocument()
  })

  test('an answer on its way when the session ended is said after signing in', async () => {
    const gate = { status: 401, body: { detail: 'Sign in to use Arca.' } }
    const { user, view } = open(two(), (call) => (call.method === 'PUT' ? gate : undefined))
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Telma 80 heard' }))
    await screen.findByText('Sign in to use Arca.')
    view.unmount()
    render(<VisitPage id="doc-visit" />)
    expect(
      await screen.findByText('Your answer for Telma was not saved: Telma 80.'),
    ).toBeInTheDocument()
  })
})

describe('a medicine added by hand', () => {
  test('enter does not choose between taking and stopped', async () => {
    const { user, api } = open(visit({ lines: [] }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Aspirin{Enter}')
    await new Promise((done) => setTimeout(done, 20))
    expect(writes(api.calls)).toHaveLength(0)
  })

  test('the row says which of the two, and that it was added by hand', async () => {
    const added = (key: string, choice: 'typed' | 'stopped') =>
      line({
        key,
        part: 'added',
        needs: false,
        heard: null,
        paper: null,
        answer: { choice, text: key, dose: null },
      })
    open(visit({ lines: [added('Aspirin', 'typed'), added('Atorva', 'stopped')] }))
    await screen.findByText('Aspirin')
    expect(summaryOf('Aspirin')).toHaveTextContent('AspirinAdded by handTaking it')
    expect(summaryOf('Atorva')).toHaveTextContent('AtorvaAdded by handStopped')
  })
})

describe('sound', () => {
  test('a clip stops when the open row changes', async () => {
    const { user } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(screen.getByRole('button', { name: 'Play 6 s' }))
    expect(paused).toBe(false)
    await user.click(summaryOf('kft'))
    expect(paused).toBe(true)
  })

  test('a clip stops when its closed list is shut', async () => {
    const { user } = open(visit({ lines: [], gaps: [{ kind: 'nobody', start: 100, end: 112 }] }))
    const summary = await screen.findByText(/part with nothing written|not heard|nothing/i, {
      selector: 'summary span',
    })
    await user.click(summary)
    await user.click(screen.getByRole('button', { name: 'Play 12 s' }))
    expect(paused).toBe(false)
    await user.click(summary)
    await waitFor(() => expect(paused).toBe(true))
  })
})

describe('what cannot be read or done', () => {
  test('a waiting visit on a Mac that cannot listen says so', async () => {
    open(visit({ state: 'waiting', trouble: 'not_set_up', lines: [] }))
    expect(await screen.findByText('Listening is not set up on this Mac.')).toBeInTheDocument()
    expect(screen.queryByText('Waiting to be heard.')).toBeNull()
  })

  test('a printed name that could not be read is said on the closed row', async () => {
    const { user, api } = open(
      visit({
        lines: [
          strength({
            state: 'only_paper',
            why: ['no_name'],
            needs: false,
            heard: null,
            paper: printed({ name: null }),
            choices: [],
          }),
        ],
      }),
    )
    expect(await screen.findByText('Name could not be read')).toBeInTheDocument()
    await user.click(summaryOf('telma'))
    expect(screen.getByText('Put the name right on the prescription.')).toBeInTheDocument()
    expect(writes(api.calls)).toHaveLength(0)
  })

  test('a saved line that was only printed keeps its strength, and two names stay', async () => {
    const settled = (given: Partial<VisitOut['settled'][number]>) => ({
      part: 'medicine' as const,
      choice: 'not_heard' as const,
      name: null,
      dose: null,
      words: null,
      day: null,
      timing: null,
      duration: null,
      heard: null,
      paper: null,
      by_person: false,
      clips: [],
      ...given,
    })
    open(
      visit({
        state: 'confirmed',
        settled: [
          settled({ name: 'Pan', paper: printed({ name: 'Pan' }) }),
          settled({ name: null, paper: printed({ name: null, dose: '5 mg' }) }),
          settled({
            choice: 'mentioned',
            name: 'Telma AM',
            heard: said({ name: 'Telma AM' }),
            paper: printed(),
            by_person: true,
          }),
        ],
      }),
    )
    expect(await screen.findByText('Pan 40 mg')).toBeInTheDocument()
    expect(screen.getByText('A medicine 5 mg')).toBeInTheDocument()
    expect(screen.getAllByText('1-0-0, 30 days')).toHaveLength(2)
    expect(screen.getByText('Telma 40 mg on the prescription, Telma AM heard')).toBeInTheDocument()
  })
})

describe('said once, and where it came from', () => {
  const missing = () =>
    line({
      key: 'gone',
      part: 'missing',
      state: null,
      heard: null,
      paper: null,
      choices: [
        { choice: 'nothing', name: null, dose: null },
        { choice: 'ask', name: null, dose: null },
      ],
    })

  test('with the missing row there, nothing else says medicines are missing', async () => {
    open(visit({ failed: ['medicines'], lines: [missing()], left: 1 }))
    expect(await screen.findByText('Not all could be read')).toBeInTheDocument()
    expect(screen.queryByText('Some medicines may be missing from this list.')).toBeNull()
  })

  test('two strengths say which was printed and which heard', async () => {
    const { user } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    expect(screen.getByRole('button', { name: 'Telma 40 mg printed' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Telma 80 heard' })).toBeInTheDocument()
  })

  test('a day nobody confirmed is the day the recording arrived', async () => {
    open(visit({ day_known: false }))
    expect(await screen.findByText('Arrived 14 December 2026')).toBeInTheDocument()
  })
})

describe('the smaller ones', () => {
  test('a lost answer with nothing in its place is only closed', async () => {
    let gone = false
    const { user } = open(visit({ lines: [testLine()], left: 1 }), (call) => {
      if (call.method === 'PUT') {
        gone = true
        return { status: 404, body: { detail: 'That line is not there any more.' } }
      }
      return gone && call.path === '/v1/visits/doc-visit' ? { body: visit() } : undefined
    })
    await screen.findByText('KFT')
    await user.click(summaryOf('kft'))
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    await user.click(await screen.findByRole('button', { name: 'Look again' }))
    expect(screen.queryByText(/was not saved/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Save the note' })).toBeEnabled()
  })

  test("the whole recording's player stops when the page is hidden", async () => {
    const gone = line({
      key: 'gone',
      part: 'missing',
      state: null,
      heard: null,
      paper: null,
      choices: [{ choice: 'nothing', name: null, dose: null }],
    })
    open(visit({ lines: [gone], left: 1 }))
    const whole = await screen.findByLabelText('The whole recording')
    await (whole as HTMLAudioElement).play()
    expect(paused).toBe(false)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(paused).toBe(true)
  })

  test('a name that could not be read links to the paper', async () => {
    const { user } = open(
      visit({
        lines: [
          strength({
            state: 'only_paper',
            why: ['no_name'],
            needs: false,
            heard: null,
            paper: printed({ name: null }),
            choices: [],
          }),
        ],
      }),
    )
    await screen.findByText('Name could not be read')
    await user.click(summaryOf('telma'))
    const links = screen.getAllByRole('link', { name: 'Open the prescription' })
    expect(links[0]).toHaveAttribute('href', '/doc/doc-pdf')
  })

  test('playing a clip leaves the focus where it is while the words are being changed', async () => {
    const { user } = open(visit({ lines: [testLine({ clips: [CLIP] })], left: 1 }))
    await screen.findByText('KFT')
    await user.click(summaryOf('kft'))
    await user.click(screen.getByRole('button', { name: 'Change the words' }))
    const play = screen.getByRole('button', { name: 'Play 6 s' })
    await user.click(play)
    expect(screen.getByRole('button', { name: 'Stop' })).toHaveFocus()
  })

  test('a saved visit says added by hand, and every play button has its words', async () => {
    const settled = (part: 'added' | 'next_visit', choice: 'typed' | 'keep') => ({
      part,
      choice,
      name: part === 'added' ? 'Aspirin' : null,
      dose: null,
      words: part === 'added' ? null : 'after six weeks',
      day: null,
      timing: null,
      duration: null,
      heard: null,
      paper: null,
      by_person: true,
      clips: [CLIP],
    })
    open(
      visit({
        state: 'confirmed',
        settled: [settled('added', 'typed'), settled('next_visit', 'keep')],
      }),
    )
    expect(await screen.findByText('Added by hand')).toBeInTheDocument()
    expect(screen.getByText('Taking it')).toBeInTheDocument()
    for (const play of screen.getAllByRole('button', { name: 'Play 6 s' })) {
      const ids = (play.getAttribute('aria-describedby') ?? '').split(' ')
      expect(ids).toHaveLength(1)
      expect(document.getElementById(ids[0]!)).not.toBeNull()
    }
  })

  test('a refused save carries the caution sign', async () => {
    const { user } = open(visit(), (call) =>
      call.method === 'POST' ? { status: 409, body: { detail: 'Not as it was.' } } : undefined,
    )
    await user.click(await screen.findByRole('button', { name: 'Save the note' }))
    expect((await screen.findByRole('alert')).querySelector('svg')).not.toBeNull()
  })
})

describe('the other states', () => {
  test('a locked phone can read and not answer', async () => {
    const { user } = open({ ...two(), locked: 'Only Meera can change this.' })
    await screen.findByText('KFT')
    expect(screen.getByText('Only Meera can change this.')).toBeInTheDocument()
    await user.click(summaryOf('telma'))
    expect(screen.getByRole('button', { name: 'Play 6 s' })).toBeInTheDocument()
    for (const name of ['Telma 40 mg printed', 'Save the note', 'Hear it again', 'Add a medicine'])
      expect(screen.queryByRole('button', { name })).toBeNull()
  })

  test('a part that failed is not shown as empty', async () => {
    open(visit({ failed: ['tests', 'medicines'] }))
    const tests = await screen.findByRole('region', { name: 'Tests' })
    expect(within(tests).getByText('Arca could not read this part.')).toBeInTheDocument()
    expect(screen.getByText('Some medicines may be missing from this list.')).toBeInTheDocument()
  })

  test('the printed row is at least 12 px high', async () => {
    const place = { page: 2, top: 0.4, bottom: 0.415, left: 0.05, right: 0.95 }
    const { user, api } = open(
      visit({ lines: [strength({ paper: printed({ place }) })], left: 1 }),
      (call) => (call.path.includes('.png') ? { body: {} } : undefined),
    )
    await screen.findByText('Which strength?')
    await user.click(summaryOf('telma'))
    const image = await screen.findByRole('img', { name: 'Telma 40 mg 1-0-0 30 days' })
    Object.defineProperty(image, 'naturalWidth', { value: 2000 })
    Object.defineProperty(image, 'naturalHeight', { value: 2800 })
    fireEvent.load(image)
    const rowHigh = (0.415 - 0.4) * 2800 * (Number.parseFloat(image.style.width) / 2000)
    expect(rowHigh).toBeGreaterThanOrEqual(ROW_MIN - 0.01)
    expect(ROW_MIN).toBeGreaterThanOrEqual(12)
    expect(api.calls.find((c) => c.path.includes('.png'))!.path).toBe(
      '/v1/documents/doc-pdf/pages/1.png?width=2000',
    )
  })

  test('a recording that is not there says so', async () => {
    stubApi(() => ({ status: 404, body: { detail: 'That recording is not in the vault.' } }))
    render(<VisitPage id="nothing" />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That recording is not in the vault.',
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})

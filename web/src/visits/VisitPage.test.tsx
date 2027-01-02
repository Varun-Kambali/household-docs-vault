import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { VisitLineOut, VisitOut } from '../api/types.ts'
import { stubApi, type Call, type Reply } from '../test/api.ts'
import { signOut } from '../app/useSession.ts'
import { clearHeld, heldNow } from './held.ts'
import { ROW_MIN } from './pages.ts'
import { gave, line, printed, said, visit } from './testData.ts'
import { VisitPage } from './VisitPage.tsx'
import { SAY } from './words.ts'

// Which of the page's players are playing: each player for itself.
let sounding = new Set<HTMLMediaElement>()
let plays: number[] = []

beforeEach(() => {
  sounding = new Set()
  plays = []
  // A person is slower than the half second a moved page holds its buttons for.
  let at = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (at += 1000))
  Element.prototype.scrollIntoView = vi.fn<() => void>()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    sounding.add(this)
    plays.push(this.currentTime)
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    sounding.delete(this)
  })
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return !sounding.has(this)
  })
  URL.createObjectURL = vi.fn<() => string>(() => 'blob:page')
  URL.revokeObjectURL = vi.fn<() => void>()
})
afterEach(() => {
  window.history.replaceState(null, '', '/')
  clearHeld()
})

const silent = () => sounding.size === 0

const CLIP = { number: 4, start: 12, end: 18, words: 'Make it eighty.', heard: true, main: true }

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
  answer: choice === 'paper' ? gave(choice, 'Telma', '40 mg') : gave(choice),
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
        lines: [
          strength({
            ...{ state: 'only_paper', why: [], needs: false, heard: null },
            choices: [
              { choice: 'paper', name: 'Telma', dose: '40 mg' },
              plain('stopped'),
              plain('ask'),
            ],
          }),
        ],
      }),
    )
    expect(await screen.findByText('Printed, name not heard')).toBeInTheDocument()
    // It asks nothing, and a person can still say what the doctor did with it.
    fireEvent.click(summaryOf('telma'))
    const answers = [...rowOf('telma').querySelectorAll('.visit-answers button')]
    expect(answers.map((b) => b.textContent)).toEqual([
      'Telma 40 mg',
      'Stopped',
      'Not sure, ask the doctor',
    ])
    expect(screen.queryByText(/answers? left/)).toBeNull()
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
      answer: gave('paper', 'Telma', '40 mg'),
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
    expect(await screen.findByText('Not saved.')).toBeInTheDocument()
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
    expect(writes(api.calls)[0]!.body).toEqual({ choice: 'keep', shown: null })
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
    expect(silent()).toBe(false)
    audio().currentTime = 18.1
    await waitFor(() => expect(silent()).toBe(true))
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  })

  test('another clip stops the first', async () => {
    const { user } = await ready()
    await user.click(screen.getByRole('button', { name: 'Play 6 s' }))
    await user.click(screen.getByRole('button', { name: 'Play 3 s' }))
    expect(plays).toEqual([12, 30])
    expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(silent()).toBe(true)
  })

  test('the sound stops when the page is hidden', async () => {
    const { user } = await ready()
    await user.click(screen.getByRole('button', { name: 'Play 6 s' }))
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    expect(silent()).toBe(true)
  })

  const play = () => screen.getByRole('button', { name: 'Play 6 s' })
  const stopButton = () => screen.queryByRole('button', { name: 'Stop' })
  const refuse = (name: string) =>
    vi
      .mocked(HTMLMediaElement.prototype.play)
      .mockImplementationOnce(() => Promise.reject(new DOMException('no', name)))

  test('a sound that may not be played says so, until one plays', async () => {
    const { user } = await ready()
    refuse('NotAllowedError')
    await user.click(play())
    expect(await screen.findByRole('alert')).toHaveTextContent(SAY.noSound)
    expect(stopButton()).toBeNull()
    await user.click(play())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(stopButton()).toBeInTheDocument()
  })

  test('a play cut short by the next tap is not an error', async () => {
    const { user } = await ready()
    refuse('AbortError')
    await user.click(play())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(stopButton()).toBeInTheDocument()
  })

  test('a recording that cannot be loaded says so only when a clip was asked for', async () => {
    const { user } = await ready()
    fireEvent.error(audio())
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(play())
    fireEvent.error(audio())
    expect(screen.getByRole('alert')).toHaveTextContent(SAY.noSound)
    expect(silent()).toBe(true)
    expect(stopButton()).toBeNull()
  })

  test('a clip stopped from outside, or at the end of the recording, offers Play again', async () => {
    const { user } = await ready()
    await user.click(play())
    // A late event of the clip before: the player is playing, so the button stays.
    fireEvent.pause(audio())
    expect(stopButton()).toBeInTheDocument()
    audio().pause()
    fireEvent.pause(audio())
    expect(stopButton()).toBeNull()
    await user.click(play())
    fireEvent.ended(audio())
    expect(stopButton()).toBeNull()
    expect(silent()).toBe(true)
  })

  test('a place the phone lost while loading is set again', async () => {
    const { user } = await ready()
    await user.click(play())
    audio().currentTime = 0
    fireEvent.loadedMetadata(audio())
    expect(audio().currentTime).toBe(12)
    audio().currentTime = 14
    fireEvent.loadedMetadata(audio())
    expect(audio().currentTime).toBe(14)
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    audio().currentTime = 0
    fireEvent.loadedMetadata(audio())
    expect(audio().currentTime).toBe(0)
  })

  test('a clip stops any other sound on the page', async () => {
    const { user } = await ready()
    const other = document.body.appendChild(document.createElement('audio'))
    await other.play()
    await user.click(play())
    expect([...sounding]).toEqual([audio()])
    other.remove()
  })

  test('leaving the page stops the clip', async () => {
    const { user } = await ready()
    await user.click(play())
    fireEvent(window, new Event('pagehide'))
    expect(silent()).toBe(true)
    expect(stopButton()).toBeNull()
  })

  test('closing the check screen stops the clip', async () => {
    const { user, view } = await ready()
    await user.click(play())
    view.unmount()
    expect(silent()).toBe(true)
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
            order: null,
            about: null,
            why: [],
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
            order: null,
            about: null,
            why: [],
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
    expect(writes(api.calls)[0]!.body).toEqual({ choice: 'stopped', text: 'Telma AM', shown: null })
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
    expect(writes(api.calls)[0]!.body).toEqual({
      choice: 'stopped',
      text: 'Telmikind',
      shown: null,
    })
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
      lines: [strength({ answer: gave('stopped') })],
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
    expect(writes(api.calls)[0]!.body).toEqual({
      choice: 'stopped',
      text: 'Telmikind',
      shown: gave('stopped').mark,
    })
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
          answer: gave('paper', 'Dolo', '650'),
        },
      ],
    })

  test('an answer whose row was replaced is said, and save waits', async () => {
    let gone = false
    const { user, api } = open(visit({ lines: [heardOnly('old')], left: 1 }), (call) => {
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
    expect(screen.getByRole('button', { name: 'Save the note' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await user.click(screen.getByRole('button', { name: 'Look again' }))
    // The row that took its place has settled by itself: the stop is asked for there.
    expect(isOpen('new')).toBe(true)
    expect(screen.queryByText(/was not saved/)).toBeNull()
    expect(screen.getByText('Which one was stopped?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save the note' }))
    expect(writes(api.calls)).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Dolo' }))
    expect(writes(api.calls)[1]).toMatchObject({
      path: '/v1/visits/doc-visit/lines/new',
      body: { choice: 'stopped', text: 'Dolo' },
    })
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
    await user.click(screen.getByRole('button', { name: 'Look again' }))
    expect(isOpen('new')).toBe(true)
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Calpol')
    expect(screen.queryByText(/was not saved/)).toBeNull()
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
    expect(screen.getByRole('alert')).toHaveTextContent('You typed 20 but did not use it.')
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
      await screen.findAllByText('Your answer for Telma was not saved: Telma 80.'),
    ).toHaveLength(2) // the row and Save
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
        answer: gave(choice, key),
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
    expect(silent()).toBe(false)
    await user.click(summaryOf('kft'))
    expect(silent()).toBe(true)
  })

  test('a clip stops when its closed list is shut', async () => {
    const { user } = open(visit({ lines: [], gaps: [{ kind: 'nobody', start: 100, end: 112 }] }))
    const summary = await screen.findByText(/part with nothing written|not heard|nothing/i, {
      selector: 'summary span',
    })
    await user.click(summary)
    await user.click(screen.getByRole('button', { name: 'Play 12 s' }))
    expect(silent()).toBe(false)
    await user.click(summary)
    await waitFor(() => expect(silent()).toBe(true))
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
      order: null,
      about: null,
      why: [],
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
            order: null,
            about: null,
            why: [],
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
  test('a lost answer with nothing in its place is left out by the person', async () => {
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
    await user.click(await screen.findByRole('button', { name: 'Leave it out' }))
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
    expect(silent()).toBe(false)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(silent()).toBe(true)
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
    expect(links).toHaveLength(1)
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
      order: null,
      about: null,
      why: [],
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

const missingLine = () =>
  line({
    key: 'gone',
    part: 'missing',
    state: null,
    heard: null,
    paper: null,
    choices: [{ choice: 'nothing', name: null, dose: null }],
  })
const button = (name: string) => screen.getByRole('button', { name })
const textbox = (name: string) => screen.getByRole('textbox', { name })

/** The answer to the first row never got a reply; the Mac turns out to hold `then`. */
function unanswered(first: VisitOut, then: VisitOut) {
  let asked = false
  return open(first, (call) => {
    if (call.method !== 'GET') {
      asked = true
      return { status: 502 }
    }
    return asked && call.path === '/v1/visits/doc-visit' ? { body: then } : undefined
  })
}

describe('while the note is saved or heard again', () => {
  const ready = () =>
    visit({
      lines: [
        answered(strength(), 'paper'),
        line({
          key: 'why',
          part: 'reason',
          state: null,
          heard: null,
          paper: null,
          needs: false,
          words: 'A check',
          choices: [{ choice: 'keep', name: null, dose: null }],
        }),
      ],
    })

  test.each(['Save the note', 'Hear it again'])('%s holds rows, ticks and forms', async (what) => {
    const { user, api } = open(ready(), (call) => (call.method === 'POST' ? 'hang' : undefined))
    await screen.findByText('A check')
    await user.click(button('Add a medicine'))
    await user.type(textbox('Name'), 'Ecosprin')
    if (what === 'Save the note') {
      await user.clear(textbox('Name'))
    }
    await user.click(button(what))
    if (what === 'Hear it again')
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: what }))
    expect(screen.getByText('Saving.')).toBeInTheDocument()
    await user.click(summaryOf('telma'))
    const stop = within(rowOf('telma')).getByRole('button', { name: 'Stopped' })
    expect(stop).toHaveAttribute('aria-disabled', 'true')
    await user.click(stop)
    expect(heldNow('doc-visit', 'telma')).toBeUndefined()
    expect(screen.getByRole('checkbox')).toHaveAttribute('aria-busy', 'true')
    await user.click(screen.getByRole('checkbox'))
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(textbox('Name')).toHaveAttribute('readonly')
    expect(button('Taking it')).toHaveAttribute('aria-disabled', 'true')
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('the rows take no answer while the day is changed', async () => {
    const unsure = { ...two(), day_known: false }
    const { user } = open(unsure, (call) => (call.method === 'PUT' ? 'hang' : undefined))
    await screen.findByText('KFT')
    fireEvent.change(screen.getByLabelText('Day of the visit'), {
      target: { value: '2026-12-10' },
    })
    await user.click(button('Set the day'))
    await user.click(summaryOf('kft'))
    expect(button('Keep')).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('a second tap on a form that is open', () => {
  const stopped = () => strength({ answer: gave('stopped') })
  const nextVisit = () =>
    testLine({
      key: 'kft',
      part: 'next_visit',
      words: 'after six weeks',
      day: '2027-01-20',
    })
  const loose = () =>
    line({
      key: 'kft',
      part: 'unplaced',
      state: null,
      heard: null,
      paper: null,
      choices: [
        { choice: 'stopped', name: null, dose: null },
        { choice: 'typed', name: null, dose: null },
      ],
    })

  test.each([
    ['Something else', () => strength(), 'telma', 'Strength', '20', '20'],
    ['The name is wrong', stopped, 'telma', 'Name', 'Telmikind', 'Telmikind'],
    ['A medicine to stop', loose, 'kft', 'Name', 'Aspirin', 'Aspirin, stopped,'],
  ])('%s keeps the text', async (name, made, key, field, typed, says) => {
    const { user, api } = open(visit({ lines: [made()], left: 0 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf(key))
    await user.click(button(name))
    await user.type(textbox(field), typed)
    await user.click(button(name))
    expect(textbox(field)).toHaveValue(typed)
    await user.click(button('Save the note'))
    expect(screen.getByRole('alert')).toHaveTextContent(`You typed ${says} but did not use it.`)
    expect(writes(api.calls)).toHaveLength(0)
  })

  test('Another day keeps the day, and says it as a day', async () => {
    const { user } = open(visit({ lines: [nextVisit()], left: 0 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    await user.click(button('Another day'))
    fireEvent.change(screen.getByLabelText('Next visit', { selector: 'input' }), {
      target: { value: '2027-02-03' },
    })
    await user.click(button('Another day'))
    expect(screen.getByLabelText('Next visit', { selector: 'input' })).toHaveValue('2027-02-03')
    await user.click(button('Save the note'))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'You typed 3 February 2027 but did not use it.',
    )
  })

  test('Stopped again keeps the name typed for it', async () => {
    const differing = strength({ why: ['name'], heard: said({ name: 'Telma AM' }) })
    const { user } = open(visit({ lines: [differing], left: 1 }))
    await screen.findByText('Which name?')
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(button('Another name'))
    await user.type(textbox('Name'), 'Telmikind')
    await user.click(button('Stopped'))
    expect(textbox('Name')).toHaveValue('Telmikind')
  })

  test('the button whose form is open says so', async () => {
    const { user } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    expect(button('Something else')).toHaveAttribute('aria-expanded', 'false')
    await user.click(button('Something else'))
    expect(button('Something else')).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('after the page has moved, nothing takes a tap at once', () => {
  const still = () => vi.spyOn(performance, 'now').mockReturnValue(1000)
  const reason = () =>
    line({
      key: 'why',
      part: 'reason',
      state: null,
      heard: null,
      paper: null,
      needs: false,
      words: 'A check',
      clips: [CLIP],
      choices: [{ choice: 'keep', name: null, dose: null }],
    })

  test('the row Look again opens', async () => {
    const now = still()
    const old = visit({ lines: [strength({ key: 'old' })], left: 1 })
    let gone = false
    const { user, api } = open(old, (call) => {
      if (call.method === 'PUT') {
        gone = true
        return { status: 404, body: { detail: 'Not there.' } }
      }
      return gone && call.path === '/v1/visits/doc-visit'
        ? { body: visit({ lines: [strength({ key: 'new' })], left: 1 }) }
        : undefined
    })
    await screen.findByText('Which strength?')
    await user.click(summaryOf('old'))
    now.mockReturnValue(2000)
    await user.click(button('Telma 40 mg printed'))
    await screen.findByRole('button', { name: 'Look again' })
    now.mockReturnValue(3000)
    await user.click(button('Look again'))
    now.mockReturnValue(3200)
    await user.click(button('Telma 40 mg printed'))
    expect(writes(api.calls)).toHaveLength(1)
    now.mockReturnValue(3600)
    await user.click(button('Telma 40 mg printed'))
    expect(writes(api.calls)).toHaveLength(2)
  })

  test('a tick and Save, after the last row closes', async () => {
    const now = still()
    const first = visit({ lines: [strength(), reason()], left: 1 })
    const done = visit({ lines: [answered(strength(), 'paper'), reason()] })
    const { user, api } = open(first, (call) =>
      call.method === 'PUT' ? { body: done } : undefined,
    )
    await screen.findByText('A check')
    await user.click(summaryOf('telma'))
    now.mockReturnValue(2000)
    await user.click(button('Telma 40 mg printed'))
    await waitFor(() => expect(isOpen('telma')).toBe(false))
    now.mockReturnValue(2200)
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByText('A check'))
    await user.click(button('Save the note'))
    await user.click(summaryOf('telma'))
    expect(writes(api.calls)).toHaveLength(1)
    expect(isOpen('telma')).toBe(false)
    // A line may still be played.
    await user.click(button('Play 6 s'))
    expect(silent()).toBe(false)
    now.mockReturnValue(2600)
    await user.click(screen.getByRole('checkbox'))
    expect(writes(api.calls)).toHaveLength(2)
  })

  test('the form a tap opened', async () => {
    const now = still()
    const { user, api } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('kft'))
    now.mockReturnValue(2000)
    await user.click(button('Change the words'))
    now.mockReturnValue(2200)
    await user.click(button('Use this'))
    expect(writes(api.calls)).toHaveLength(0)
    now.mockReturnValue(2600)
    await user.click(button('Use this'))
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('the form Save opens', async () => {
    const now = still()
    const { user, api } = open(visit({ lines: [testLine({ needs: false })] }))
    await screen.findByText('KFT')
    await user.click(summaryOf('kft'))
    now.mockReturnValue(2000)
    await user.click(button('Change the words'))
    now.mockReturnValue(3000)
    await user.type(screen.getByRole('textbox', { name: 'Name' }), ' and LFT')
    await user.click(summaryOf('kft'))
    now.mockReturnValue(4000)
    await user.click(button('Save the note'))
    now.mockReturnValue(4200)
    await user.click(button('Use this'))
    expect(writes(api.calls)).toHaveLength(0)
  })

  test('a row the person opened is free at once, and nothing else if the page moved', async () => {
    still()
    // Far down, so that the page scrolls the opened row up.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 500 } as DOMRect)
    const { user, api } = open(two())
    await screen.findByText('KFT')
    await user.click(summaryOf('kft'))
    await user.click(summaryOf('telma'))
    expect(isOpen('kft')).toBe(true)
    await user.click(button('Keep'))
    expect(writes(api.calls)).toHaveLength(1)
  })
})

describe('what needs the person is where the person looks', () => {
  const settled = () => visit({ lines: [testLine({ needs: false })] })

  test('a form Save opens is in view, has the focus and says why itself', async () => {
    const { user } = open(settled())
    await screen.findByText('KFT')
    await user.click(summaryOf('kft'))
    await user.click(button('Change the words'))
    await user.type(textbox('Name'), ' and LFT')
    await user.click(summaryOf('kft'))
    await user.click(button('Save the note'))
    expect(textbox('Name')).toHaveFocus()
    const note = screen.getByRole('alert')
    expect(note.closest('form')).toBe(textbox('Name').closest('form'))
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(textbox('Name'))
  })

  test('so does the new medicine', async () => {
    const { user } = open(visit({ lines: [] }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(button('Save the note'))
    expect(textbox('Name')).toHaveFocus()
    expect(screen.getByRole('alert').closest('form')).not.toBeNull()
  })

  test.each([[['old']], [['old', 'other']]])(
    'an answer not saved is brought into view, and Save says it too: %s',
    async (keys) => {
      let failed = 0
      const first = visit({ lines: keys.map((key) => testLine({ key })), left: keys.length })
      const { user } = open(first, (call) => {
        if (call.method === 'PUT') {
          failed += 1
          return { status: 404, body: { detail: 'Not there.' } }
        }
        return call.path === '/v1/visits/doc-visit'
          ? { body: visit({ lines: first.lines.slice(failed), left: keys.length - failed }) }
          : undefined
      })
      await screen.findAllByText('KFT')
      for (const key of keys) {
        await user.click(summaryOf(key))
        await user.click(button('Keep'))
        await waitFor(() => expect(document.querySelector(`[data-key="${key}"]`)).toBeNull())
      }
      const messages = screen.getAllByRole('alert')
      expect(messages).toHaveLength(keys.length)
      expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(messages[0])
      const sentences = messages.map((m) => m.querySelector('p')!.textContent)
      expect(button('Save the note')).toHaveAccessibleDescription(sentences.join(' '))
    },
  )
})

describe('a draft is done, or was never one', () => {
  const typed = (text: string, dose: string | null) =>
    visit({ lines: [{ ...strength(), answer: gave('typed', text, dose) }] })

  test('signing out clears what was typed', async () => {
    const { user } = open(two(), (call) => (call.method === 'DELETE' ? { status: 204 } : undefined))
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '20')
    await act(() => signOut())
    expect(heldNow('doc-visit', 'telma')).toBeUndefined()
  })

  test('an answer the Mac holds after all is not said to be unused', async () => {
    const { user } = unanswered(two(), typed('Telma', '20'))
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '20')
    await user.click(button('Use this'))
    await screen.findByText('Typed in')
    await user.click(button('Save the note'))
    expect(screen.queryByText(/You typed/)).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  test('nor a medicine the Mac added after all', async () => {
    const added = line({
      key: 'new',
      part: 'added',
      needs: false,
      heard: null,
      paper: null,
      answer: gave('typed', 'Ecosprin'),
    })
    const { user } = unanswered(visit(), visit({ lines: [added] }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(button('Taking it'))
    await screen.findByText('Added by hand')
    expect(screen.queryByRole('textbox')).toBeNull()
    await user.click(button('Save the note'))
    expect(screen.queryByText(/You typed/)).toBeNull()
  })

  test('what a form filled in by itself is not typed', async () => {
    const { user, api } = open(visit({ lines: [answered(strength(), 'paper')] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    expect(textbox('Name')).toHaveValue('Telma')
    await user.type(textbox('Strength'), '2')
    await user.clear(textbox('Strength'))
    await user.click(button('Save the note'))
    expect(screen.queryByText(/You typed/)).toBeNull()
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('a day in a lost answer is written as a day', async () => {
    const next = testLine({ part: 'next_visit', words: 'after six weeks', day: '2027-01-01' })
    let gone = false
    const { user } = open(visit({ lines: [next], left: 1 }), (call) => {
      if (call.method === 'PUT') {
        gone = true
        return { status: 404, body: { detail: 'Not there.' } }
      }
      return gone && call.path === '/v1/visits/doc-visit' ? { body: visit() } : undefined
    })
    await screen.findByText('Keep it?')
    await user.click(summaryOf('kft'))
    await user.click(button('Another day'))
    fireEvent.change(screen.getByLabelText('Next visit', { selector: 'input' }), {
      target: { value: '2027-01-20' },
    })
    await user.click(button('Use this'))
    expect(await screen.findByText(/was not saved: 20 January 2027\./)).toBeInTheDocument()
  })
})

describe('the form for a new medicine', () => {
  test('is not closed by emptying its field, or by its button while it holds text', async () => {
    const { user } = open(visit({ lines: [] }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(button('Add a medicine'))
    expect(textbox('Name')).toHaveValue('Ecosprin')
    await user.clear(textbox('Name'))
    expect(textbox('Name')).toBeInTheDocument()
    await user.click(button('Add a medicine'))
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  test('says it again after signing in, when it was on its way', async () => {
    const gate = { status: 401, body: { detail: 'Sign in to use Arca.' } }
    const { user, view } = open(visit(), (call) => (call.method === 'POST' ? gate : undefined))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(button('Taking it'))
    await screen.findByText('Sign in to use Arca.')
    view.unmount()
    render(<VisitPage id="doc-visit" />)
    expect(await screen.findAllByText(/for Ecosprin was not saved: Taking it\./)).toHaveLength(2) // the row and Save
  })
})

describe('the other players', () => {
  test('the whole recording stops when a row opens', async () => {
    open(visit({ lines: [missingLine(), testLine()], left: 2 }))
    const user = userEvent.setup()
    const whole = await screen.findByLabelText('The whole recording')
    await (whole as HTMLAudioElement).play()
    await user.click(summaryOf('kft'))
    expect(silent()).toBe(true)
  })
})

describe('the saved note folds its lines', () => {
  const clips = Array.from({ length: 10 }, (_, at) => ({ ...CLIP, number: at + 1 }))
  const saved = visit({
    state: 'confirmed',
    settled: [
      {
        part: 'medicine',
        choice: 'paper',
        name: 'Telma',
        dose: '40 mg',
        words: null,
        day: null,
        timing: '1-0-0',
        duration: null,
        heard: null,
        paper: null,
        by_person: false,
        order: null,
        about: null,
        why: [],
        clips,
      },
    ],
  })

  test('behind "In the recording", with their number', async () => {
    const { user } = open(saved)
    const summary = await screen.findByText('In the recording (10)')
    const folded = summary.closest('details')!
    expect(folded.open).toBe(false)
    expect(folded.querySelectorAll('.visit-clip')).toHaveLength(10)
    await user.click(summary)
    await user.click(screen.getAllByRole('button', { name: 'Play 6 s' })[0]!)
    expect(silent()).toBe(false)
    await user.click(summary)
    await waitFor(() => expect(silent()).toBe(true))
  })
})

describe('after a change to the whole page, the person sees it from the top', () => {
  // Where the page stands, and whether its heading has the focus.
  const seen = () => ({
    focused: document.activeElement?.tagName,
    scrolled: document.querySelector<HTMLElement>('[data-scrolled]')!.scrollTop,
  })
  const top = { focused: 'H1', scrolled: 0 }
  const scrolled = (opened: ReturnType<typeof open>) => {
    opened.view.container.setAttribute('data-scrolled', '')
    opened.view.container.scrollTop = 500
    return opened
  }

  test('after Save', async () => {
    const { user } = scrolled(
      open(visit(), (call) =>
        call.method === 'POST' ? { body: visit({ state: 'confirmed' }) } : undefined,
      ),
    )
    await user.click(await screen.findByRole('button', { name: 'Save the note' }))
    await waitFor(() => expect(seen()).toEqual(top))
  })

  test('after "None of these"', async () => {
    const { user } = scrolled(
      open(visit(), (call) => (call.method === 'PUT' ? { body: visit() } : undefined)),
    )
    await user.click(await screen.findByRole('button', { name: 'Change prescription' }))
    await user.click(screen.getByRole('button', { name: 'None of these' }))
    await waitFor(() => expect(seen()).toEqual(top))
  })
})

describe('one row, two forms', () => {
  const loose = () =>
    line({
      key: 'kft',
      part: 'unplaced',
      state: null,
      heard: null,
      paper: null,
      choices: [
        { choice: 'stopped', name: null, dose: null },
        { choice: 'typed', name: null, dose: null },
      ],
    })

  test('switching keeps what was typed in each, and Save opens the one with text', async () => {
    const { user, api } = open(visit({ lines: [loose()], left: 0 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Aspirin')
    await user.click(button('A medicine to stop'))
    expect(textbox('Name')).toHaveValue('')
    await user.click(button('A medicine to take'))
    expect(textbox('Name')).toHaveValue('Aspirin')
    await user.click(button('A medicine to stop'))
    await user.click(summaryOf('kft'))
    // The stop that was tapped and left open comes first.
    await user.click(button('Save the note'))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'You tapped Stopped but did not say which one.',
    )
    await user.click(button('Not stopped'))
    await user.click(button('Save the note'))
    expect(textbox('Name')).toHaveValue('Aspirin')
    expect(button('A medicine to take')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('You typed Aspirin but did not use it.')
    expect(writes(api.calls)).toHaveLength(0)
  })

  test('with text in both, Save opens the one that is open', async () => {
    const { user } = open(visit({ lines: [loose()], left: 0 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Aspirin')
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'Pan')
    await user.click(button('Save the note'))
    expect(textbox('Name')).toHaveValue('Pan')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'You typed Pan, stopped, but did not use it.',
    )
  })
})

describe('a new medicine whose reply was lost', () => {
  const added = line({
    key: 'new',
    part: 'added',
    needs: false,
    heard: null,
    paper: null,
    answer: gave('typed', 'Ecosprin'),
  })

  test('keeps the form and its error until the visit is read, then neither', async () => {
    let lost = false
    let arrive: (reply: Reply) => void = () => undefined
    const { user } = open(visit(), (call) => {
      if (call.method === 'POST') {
        lost = true
        return { status: 502, body: { detail: 'No answer from the Mac.' } }
      }
      return lost && call.path === '/v1/visits/doc-visit'
        ? new Promise<Reply>((done) => (arrive = done))
        : undefined
    })
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(button('Taking it'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(textbox('Name')).toHaveValue('Ecosprin')
    act(() => arrive({ body: visit({ lines: [added] }) }))
    await screen.findByText('Added by hand')
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(screen.queryByRole('textbox')).toBeNull()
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

describe('a new medicine is done only by a line that was not there', () => {
  const there = line({
    key: 'old',
    part: 'added',
    needs: false,
    heard: null,
    paper: null,
    answer: gave('typed', 'Aspirin'),
  })

  test.each(['Stopped', 'Taking it'])('%s again, not stored: the form stays', async (tap) => {
    const { user } = open(visit({ lines: [there] }), (call) =>
      call.method === 'POST' ? { status: 500, body: { detail: 'No.' } } : undefined,
    )
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Aspirin')
    await user.click(screen.getByRole('button', { name: tap }))
    await screen.findByText('No.')
    await act(() => new Promise<void>((done) => setTimeout(done, 20)))
    expect(textbox('Name')).toHaveValue('Aspirin')
  })
})

describe('emptying what a form filled in is a change', () => {
  const answeredWith = strength({ answer: gave('typed', 'Telma', '20') })

  test.each([
    ['Strength', 'You changed this but did not use it.'],
    ['Name', 'You typed 20 but did not use it.'],
    [null, 'You changed this but did not use it.'],
  ])('Save waits when the %s field was emptied', async (field, words) => {
    const { user, api } = open(visit({ lines: [answeredWith], left: 0 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    expect(textbox('Strength')).toHaveValue('20')
    for (const name of field === null ? ['Name', 'Strength'] : [field])
      await user.clear(textbox(name))
    await user.click(summaryOf('telma'))
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(0)
    expect(screen.getByRole('alert')).toHaveTextContent(words)
    expect(textbox('Strength')).toHaveValue(field === 'Name' ? '20' : '')
  })
})

describe('a sent answer that is not in the visit is not saved over', () => {
  const settled = () =>
    visit({ lines: [answered(strength(), 'paper'), answered(testLine(), 'keep')], left: 0 })
  const words = 'Your answer for Telma was not saved: Stopped.'

  async function refused(reply: Reply, tap = 'Stopped') {
    const opened = open(settled(), (call) => (call.method === 'PUT' ? reply : undefined))
    await screen.findByRole('button', { name: 'Save the note' })
    await opened.user.click(summaryOf('telma'))
    await opened.user.click(button(tap))
    return opened
  }

  test('on a row that is still there it stands with the row and beside Save', async () => {
    const { user, api } = await refused({ status: 500, body: { detail: 'No.' } })
    await waitFor(() => expect(within(rowOf('telma')).getAllByText(words)).toHaveLength(1))
    expect(screen.getAllByText(words)).toHaveLength(2)
    expect(button('Save the note')).toHaveAccessibleDescription(words)
    expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
    vi.mocked(Element.prototype.scrollIntoView).mockClear()
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(1)
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts[0]).toHaveClass('visit-lost')
    expect(within(rowOf('telma')).getByRole('button', { name: 'Look again' })).toHaveFocus()
  })

  test.each([
    ['on the row', 0],
    ['beside Save', 1],
  ])('looking again %s opens the row, and Save goes', async (_case, at) => {
    const { user } = await refused(
      { status: 500, body: { detail: 'No.' } },
      'Not sure, ask the doctor',
    )
    await user.click((await screen.findAllByRole('button', { name: 'Look again' }))[at]!)
    expect(screen.queryByText(/for Telma was not saved/)).toBeNull()
    expect(isOpen('telma')).toBe(true)
    expect(button('Save the note')).not.toHaveAttribute('aria-disabled')
  })

  test('a tapped answer that arrived, with its reply lost, is done and so is the error', async () => {
    let stored = false
    const stop = {
      ...strength(),
      answer: gave('stopped'),
    }
    const { user } = open(settled(), (call) => {
      if (call.method === 'PUT') {
        stored = true
        return { status: 502, body: { detail: 'No answer from the Mac.' } }
      }
      return stored && call.path === '/v1/visits/doc-visit'
        ? { body: visit({ lines: [stop], left: 0 }) }
        : undefined
    })
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await waitFor(() => expect(summaryOf('telma')).toHaveTextContent('Stopped'))
    expect(screen.queryByText(/was not saved/)).toBeNull()
    expect(screen.queryByText('No answer from the Mac.')).toBeNull()
  })

  test('a take-back that did not get through is said too', async () => {
    const { user } = open(settled(), (call) =>
      call.method === 'PUT' ? { status: 500, body: { detail: 'No.' } } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Take this answer back'))
    expect(
      await within(rowOf('telma')).findByText(
        'Your answer for Telma was not saved: Take this answer back.',
      ),
    ).toBeInTheDocument()
  })
})

describe('a line with no name is still called something', () => {
  test('a missing-medicines answer that was not saved', async () => {
    const gone = line({
      key: 'gone',
      part: 'missing',
      state: null,
      heard: null,
      paper: null,
      choices: [{ choice: 'ask', name: null, dose: null }],
    })
    const { user } = open(visit({ lines: [gone], left: 1 }), (call) =>
      call.method === 'PUT' ? { status: 500, body: { detail: 'No.' } } : undefined,
    )
    await user.click(await screen.findByRole('button', { name: /ask the doctor/ }))
    expect(
      await screen.findAllByText(
        'Your answer for the missing medicines was not saved: Not sure, ask the doctor.',
      ),
    ).toHaveLength(2)
  })
})

describe('"Look again" for a new medicine', () => {
  test.each([
    ['refused', { status: 500, body: { detail: 'No.' } }],
    ['the session ended', { status: 401, body: { detail: 'Sign in to use Arca.' } }],
  ])('opens its form with the words: %s', async (_case, reply) => {
    const { user, view, api } = open(visit(), (call) =>
      call.method === 'POST' ? reply : undefined,
    )
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(button('Stopped'))
    await screen.findAllByText(/for Ecosprin was not saved: Stopped\./)
    view.unmount()
    render(<VisitPage id="doc-visit" />)
    await screen.findAllByText(/for Ecosprin was not saved: Stopped\./)
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    expect(screen.queryByText(/was not saved/)).toBeNull()
    expect(textbox('Name')).toHaveValue('Ecosprin')
    expect(textbox('Name')).toHaveFocus()
    await user.click(button('Save the note'))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'You typed Ecosprin, stopped, but did not add it.',
    )
    expect(writes(api.calls)).toHaveLength(1)
  })
})

describe("a form's text goes only when its own answer got through", () => {
  const loose = () =>
    line({
      key: 'kft',
      part: 'unplaced',
      state: null,
      heard: null,
      paper: null,
      choices: [
        { choice: 'nothing', name: null, dose: null },
        { choice: 'stopped', name: null, dose: null },
        { choice: 'typed', name: null, dose: null },
      ],
    })
  const stopped = () => ({
    ...loose(),
    answer: gave('stopped', 'Ecosprin'),
  })
  const also = 'You also typed Clopidogrel. A line holds one answer.'

  async function both(first: 'take' | 'stop' = 'take') {
    let now = visit({ lines: [loose()], left: 1 })
    const opened = open(now, (call) => {
      if (call.method === 'PUT') {
        const { choice } = call.body as { choice: 'nothing' | 'typed' }
        const given = choice === 'nothing' ? { ...loose(), answer: gave(choice) } : stopped()
        now = visit({ lines: [given], left: 0 })
        return { body: now }
      }
      if (call.method === 'POST' && call.path.endsWith('/lines')) {
        const body = call.body as { choice: 'typed'; text: string }
        const added = line({
          key: 'new',
          part: 'added',
          needs: false,
          heard: null,
          paper: null,
          answer: gave(body.choice, body.text),
        })
        now = visit({ lines: [added, stopped()], left: 0 })
        return { body: now }
      }
      return call.path === '/v1/visits/doc-visit' ? { body: now } : undefined
    })
    const { user } = opened
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    const [former, latter] =
      first === 'take'
        ? ['A medicine to take', 'A medicine to stop']
        : ['A medicine to stop', 'A medicine to take']
    await user.click(button(former!))
    await user.type(textbox('Name'), first === 'take' ? 'Clopidogrel' : 'Ecosprin')
    await user.click(button(latter!))
    await user.type(textbox('Name'), first === 'take' ? 'Ecosprin' : 'Clopidogrel')
    return opened
  }

  test('a line that can name two medicines keeps the other, in sight', async () => {
    const { user, api } = await both()
    await user.click(button('Use this'))
    expect(await screen.findByText(also)).toBeInTheDocument()
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(1)
    expect(button('Add Clopidogrel')).toHaveFocus()
    await user.click(button('Add Clopidogrel'))
    expect(writes(api.calls)[1]).toMatchObject({
      method: 'POST',
      body: { choice: 'typed', text: 'Clopidogrel' },
    })
    await screen.findByText('Added by hand')
    expect(screen.queryByText(also)).toBeNull()
    await user.click(button('Save the note'))
    expect(writes(api.calls)[2]).toMatchObject({ path: '/v1/visits/doc-visit/confirm' })
  })

  test('and can be left out', async () => {
    const { user, api } = await both()
    await user.click(button('Use this'))
    await user.click(await screen.findByRole('button', { name: 'Leave it out' }))
    expect(screen.queryByText(also)).toBeNull()
    await user.click(button('Save the note'))
    expect(writes(api.calls)[1]).toMatchObject({ path: '/v1/visits/doc-visit/confirm' })
  })

  test('an answer button keeps it too', async () => {
    const { user } = await both('stop')
    await user.click(button('Nothing for the note'))
    expect(await screen.findByText(also)).toBeInTheDocument()
    expect(screen.getByText(/You also typed Ecosprin\./)).toBeInTheDocument()
    expect(button('Add Ecosprin, stopped')).toBeInTheDocument()
  })

  test('nothing goes when the answer was refused', async () => {
    const { user } = open(visit({ lines: [strength()], left: 1 }), (call) =>
      call.method === 'PUT' ? { status: 500, body: { detail: 'No.' } } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '20')
    await user.click(button('Telma 80 heard'))
    await screen.findByText('No.')
    expect(textbox('Strength')).toHaveValue('20')
  })

  test('a read of the visit settles only the form the Mac has', async () => {
    let now = visit({ lines: [loose()], left: 1 })
    const { user } = open(now, (call) =>
      call.path === '/v1/visits/doc-visit' ? { body: now } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'Ecosprin')
    now = visit({ lines: [stopped()], left: 0 })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(await screen.findByText(also)).toBeInTheDocument()
    expect(screen.queryByText(/You also typed Ecosprin/)).toBeNull()
  })
})

describe('a tap on the answer that is already chosen changes nothing typed', () => {
  test('when it is refused', async () => {
    const chosen = strength({ answer: gave('paper', 'Telma', '40 mg') })
    const { user } = open(visit({ lines: [chosen], left: 0 }), (call) =>
      call.method === 'PUT' ? { status: 500, body: { detail: 'No.' } } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '20')
    await user.click(button('Telma 40 mg printed'))
    await act(() => new Promise<void>((done) => setTimeout(done, 20)))
    expect(textbox('Strength')).toHaveValue('20')
    expect(screen.queryByText(/was not saved/)).toBeNull()
  })
})

describe('typed text on a row that is gone is said in full', () => {
  test('the name with the strength', async () => {
    const answeredRow = strength({ answer: gave('paper', 'Telma', '40 mg') })
    let now = visit({ lines: [answeredRow], left: 0 })
    const { user } = open(now, (call) =>
      call.path === '/v1/visits/doc-visit' ? { body: now } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '20')
    now = visit({ lines: [], left: 0 })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(
      await screen.findByText(
        'Your answer for Telma was not saved: Telma 20. The line has changed.',
      ),
    ).toBeInTheDocument()
  })
})

describe('what was typed stays within reach', () => {
  const misheard = () =>
    strength({
      heard: said({ name: 'Telma H', doses: ['80'] }),
      answer: gave('paper', 'Telma', '40 mg'),
    })

  test('the form for another name, after signing in again', async () => {
    const gate = { status: 401, body: { detail: 'Sign in to use Arca.' } }
    const { user, view } = open(visit({ lines: [misheard()], left: 0 }), (call) =>
      call.method === 'PUT' ? gate : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(button('Another name'))
    await user.type(textbox('Name'), 'Telma')
    await user.click(button('Telma 80 heard'))
    await screen.findAllByText(/was not saved/)
    view.unmount()
    render(<VisitPage id="doc-visit" />)
    await screen.findAllByText(/was not saved/)
    await user.click(summaryOf('telma'))
    await user.click(summaryOf('telma'))
    await user.click(summaryOf('telma'))
    expect(screen.getByRole('button', { name: 'The name is wrong' })).toBeInTheDocument()
  })

  test('a new medicine from a row that was refused is still said after another one', async () => {
    let now = visit({
      lines: [
        line({
          key: 'kft',
          part: 'unplaced',
          state: null,
          heard: null,
          paper: null,
          answer: gave('nothing'),
          choices: [{ choice: 'typed', name: null, dose: null }],
        }),
      ],
      left: 0,
    })
    const { user } = open(now, (call) => {
      if (call.method === 'POST') return { status: 500, body: { detail: 'No.' } }
      return call.path === '/v1/visits/doc-visit' ? { body: now } : undefined
    })
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Aspirin')
    await user.click(summaryOf('kft'))
    await user.click(button('Add Aspirin'))
    await screen.findAllByText(/for Aspirin was not saved/)
    await user.click(summaryOf('kft'))
    await user.click(button('A medicine to take'))
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), 'Pan')
    await user.click(summaryOf('kft'))
    await user.click(button('Add Pan'))
    await screen.findAllByText(/for Pan was not saved/)
    expect(screen.getAllByText(/for Aspirin was not saved/)).toHaveLength(2)
  })
})

describe('a stop that was tapped and not said', () => {
  const unsaid = 'You tapped Stopped but did not say which one.'
  const misheard = () =>
    strength({
      heard: said({ name: 'Telma H', doses: ['80'] }),
      answer: gave('paper', 'Telma', '40 mg'),
    })
  const loose = () =>
    line({
      key: 'kft',
      part: 'unplaced',
      state: null,
      heard: null,
      paper: null,
      answer: gave('nothing'),
      choices: [
        { choice: 'nothing', name: null, dose: null },
        { choice: 'stopped', name: null, dose: null },
        { choice: 'typed', name: null, dose: null },
      ],
    })

  test.each([
    ['which one, on a row of two names', misheard, 'telma', 'Stopped'],
    ['a medicine to stop, left empty', loose, 'kft', 'A medicine to stop'],
  ])('Save goes to it: %s', async (_case, make, key, tap) => {
    const { user, api } = open(visit({ lines: [make()], left: 0 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf(key))
    await user.click(button(tap))
    await user.click(summaryOf(key))
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(0)
    expect(isOpen(key)).toBe(true)
    expect(within(rowOf(key)).getByRole('alert')).toHaveTextContent(unsaid)
    expect(rowOf(key).querySelector('.visit-which button, .visit-form input')).toHaveFocus()
    await user.click(button('Not stopped'))
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('another form on the row holds nothing up', async () => {
    const { user, api } = open(visit({ lines: [misheard()], left: 0 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), 'x')
    await user.clear(textbox('Name'))
    await user.click(summaryOf('telma'))
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('Save goes to the first thing in the order of the page', async () => {
    const first = strength({ answer: gave('paper', 'Telma', '40 mg') })
    const last = loose()
    const { user } = open(visit({ lines: [first, last], left: 0 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    await user.click(button('A medicine to stop'))
    await user.click(button('Add a medicine'))
    const add = within(document.querySelector<HTMLElement>('.visit-add')!)
    await user.type(add.getByRole('textbox', { name: 'Name' }), 'Pan')
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.type(within(rowOf('telma')).getByRole('textbox', { name: 'Strength' }), '20')
    await user.click(summaryOf('telma'))
    await user.click(button('Save the note'))
    expect(isOpen('telma')).toBe(true)
  })
})

describe('the page holds its buttons for half a second after it moved', () => {
  const settled = () =>
    visit({ lines: [answered(strength(), 'paper'), answered(testLine(), 'keep')], left: 0 })
  const held = () => vi.spyOn(performance, 'now').mockReturnValue(1000)

  test('after "Add a medicine" opened its form', async () => {
    const { user, api } = open(settled(), () => undefined)
    await screen.findByRole('button', { name: 'Save the note' })
    const now = held()
    await user.click(button('Add a medicine'))
    now.mockReturnValue(1300)
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(0)
    now.mockReturnValue(1600)
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('after an answer that was not saved was brought into view', async () => {
    const { user, api } = open(settled(), (call) =>
      call.method === 'PUT' ? { status: 500, body: { detail: 'No.' } } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    const now = held()
    await user.click(button('Stopped'))
    await screen.findAllByText(/was not saved/)
    now.mockReturnValue(1300)
    await user.click(button('Take this answer back'))
    expect(writes(api.calls)).toHaveLength(1)
    now.mockReturnValue(1600)
    await user.click(button('Take this answer back'))
    expect(writes(api.calls)).toHaveLength(2)
  })

  test('after the page went to its top', async () => {
    const { user, api } = open(settled(), (call) =>
      call.method === 'PUT' ? { body: settled() } : undefined,
    )
    await user.click(await screen.findByRole('button', { name: 'Change prescription' }))
    const now = held()
    await user.click(button('None of these'))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
    now.mockReturnValue(1300)
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(1)
    now.mockReturnValue(1600)
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toHaveLength(2)
  })
})

describe('the visit read while a new medicine is on its way', () => {
  test('leaves its form until the reply', async () => {
    const same = line({
      key: 'new',
      part: 'added',
      needs: false,
      heard: null,
      paper: null,
      answer: gave('typed', 'Ecosprin'),
    })
    let now = visit()
    const { user } = open(now, (call) => {
      if (call.method === 'POST') return 'hang'
      return call.path === '/v1/visits/doc-visit' ? { body: now } : undefined
    })
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(button('Taking it'))
    now = visit({ lines: [same] })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await screen.findByText('Added by hand')
    expect(textbox('Name')).toHaveValue('Ecosprin')
  })
})

describe('a new medicine is the same one only with its name and its strength', () => {
  test.each([
    ['another strength', 'Ecosprin', '75 mg'],
    ['another name', 'Aspirin', '20'],
  ])('%s: still not saved', async (_case, text, dose) => {
    const other = line({
      key: 'new',
      part: 'added',
      needs: false,
      heard: null,
      paper: null,
      answer: gave('typed', text, dose),
    })
    let now = visit()
    const { user } = open(now, (call) => {
      if (call.method === 'POST') {
        now = visit({ lines: [other] })
        return { status: 502, body: { detail: 'No answer from the Mac.' } }
      }
      return call.path === '/v1/visits/doc-visit' ? { body: now } : undefined
    })
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.type(textbox('Strength'), '20')
    await user.click(button('Taking it'))
    expect(await screen.findAllByText(/for Ecosprin was not saved/)).toHaveLength(2)
  })
})

describe('words typed after a refused answer', () => {
  test('stay when the same answer arrives from elsewhere', async () => {
    let now = two()
    const { user } = open(now, (call) => {
      if (call.method === 'PUT') return { status: 422, body: { detail: 'No.' } }
      return call.path === '/v1/visits/doc-visit' ? { body: now } : undefined
    })
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(button('Telma 40 mg printed'))
    await user.click(button('Something else'))
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), 'Telmikind')
    const paper = gave('paper', 'Telma', '40 mg')
    now = visit({ lines: [{ ...strength(), answer: paper }, testLine()], left: 1 })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(screen.queryByText(/was not saved/)).not.toBeInTheDocument())
    expect(textbox('Name')).toHaveValue('Telmikind')
  })
})

describe('a row that is gone with a refused answer and an emptied field', () => {
  test('says both', async () => {
    let now = two()
    const { user } = open(now, (call) => {
      if (call.method === 'PUT') return { status: 422, body: { detail: 'No.' } }
      return call.path === '/v1/visits/doc-visit' ? { body: now } : undefined
    })
    await screen.findByText('KFT')
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.clear(textbox('Name'))
    await user.click(button('Telma 40 mg printed'))
    now = visit({ lines: [testLine()], left: 1 })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(
      (await screen.findAllByText(/You changed Telma but did not use it\./)).length,
    ).toBeGreaterThan(0)
  })
})

// Everything that is not in the note is in one list, which Save asks: what waits is said there.
const read = async () => {
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await act(() => new Promise((done) => setTimeout(done, 30)))
}
const plain = (choice: 'nothing' | 'stopped' | 'typed' | 'ask' | 'keep') => ({
  choice,
  name: null,
  dose: null,
})
const unsettled = (more: Partial<VisitLineOut> = {}) =>
  line({
    key: 'l',
    part: 'unplaced',
    state: null,
    heard: null,
    paper: null,
    words: 'Stop the Ecosprin and start Clopidogrel.',
    choices: [plain('nothing'), plain('stopped'), plain('typed'), plain('ask')],
    ...more,
  })
const sorry = { status: 502, body: { detail: 'No answer from the Mac.' } }
const confirms = (calls: Call[]) => calls.filter((c) => c.path.endsWith('/confirm'))

test.each([false, true])(
  'R1 an open "Which one was stopped?" outlives its row (another row opened after: %s)',
  async (after) => {
    const old = line({
      key: 'a',
      state: 'close',
      why: ['name'],
      heard: said({ name: 'Atorvas', doses: ['10'] }),
      paper: printed({ name: 'Atorva', dose: '10 mg' }),
      choices: [
        { choice: 'paper', name: 'Atorva', dose: '10 mg' },
        plain('stopped'),
        plain('typed'),
      ],
    })
    const agrees = {
      ...old,
      key: 'b',
      state: 'same' as const,
      why: [],
      needs: false,
      paper: printed({ name: 'Atorvas', dose: '10 mg' }),
      answer: gave('paper', 'Atorvas', '10 mg'),
    }
    const { user, api, set } = open(visit({ lines: [old], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('a'))
    await user.click(button('Stopped'))
    set(visit({ seen: 's2', lines: [agrees] }))
    await read()
    if (after) await user.click(summaryOf('b'))
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toEqual([])
    expect(screen.getAllByText(/You tapped Stopped/).length).toBeGreaterThan(0)
  },
)

test.each([false, true])(
  'R2 a doubted line that is asked no more, with something on it (sent: %s)',
  async (sent) => {
    const asked = unsettled({ part: 'doubted', words: 'The Ecosprin in the evening.' })
    const { user, api, set } = open(visit({ lines: [asked], left: 1 }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'Ecosprin')
    if (sent) await user.click(button('Use this'))
    set(visit({ seen: 's2', lines: [{ ...asked, needs: false, choices: [] }] })) // the same key
    await read()
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toEqual([])
    await user.click(button('Leave it out')) // it can be seen and dropped
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toHaveLength(1)
  },
)

test('R3 a strength typed while "Add Clopidogrel" is on its way', async () => {
  const row = unsettled({ answer: gave('stopped', 'Ecosprin') })
  const added = line({
    key: 'x',
    part: 'added',
    needs: false,
    heard: null,
    paper: null,
    answer: gave('typed', 'Clopidogrel'),
  })
  let reply: (r: Reply) => void = () => undefined
  const { user, api } = open(visit({ lines: [row] }), (call) =>
    call.path.endsWith('/lines') ? new Promise<Reply>((done) => (reply = done)) : undefined,
  )
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to take'))
  await user.type(textbox('Name'), 'Clopidogrel')
  await user.click(summaryOf('l'))
  await user.click(button('Add Clopidogrel'))
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to take'))
  await user.type(textbox('Strength'), '75')
  reply({ body: visit({ seen: 's2', lines: [added, row] }) })
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(textbox('Strength')).toHaveValue('75')
  await user.click(button('Save the note'))
  expect(confirms(api.calls)).toEqual([])
})

test('R4 a tick that could not be taken away does not say it is left out', async () => {
  const found = line({
    key: 'f',
    part: 'finding',
    needs: false,
    state: null,
    heard: null,
    paper: null,
    words: 'BP is 150 over 90',
    choices: [plain('keep')],
    answer: gave('keep'),
  })
  const { user } = open(visit({ lines: [found] }), (call) =>
    call.method === 'PUT' ? sorry : undefined,
  )
  await user.click(await screen.findByRole('checkbox'))
  await screen.findAllByText(/was not saved/)
  expect(screen.queryByRole('button', { name: 'Leave it out' })).toBeNull()
})

test('R5 a new medicine that was typed when another person saved the note', async () => {
  const { user, set } = open(visit())
  await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
  await user.type(textbox('Name'), 'Aspirin')
  set(
    visit({ state: 'confirmed', confirmed_by: 'Ravi', confirmed_at: '2026-12-14T10:00:00+05:30' }),
  )
  await read()
  expect(screen.getByRole('alert')).toHaveTextContent('Aspirin')
  expect(screen.queryByRole('button', { name: 'Look again' })).toBeNull()
})

test('R8 a stop question stays open after a name was typed and deleted', async () => {
  const { user, api } = open(visit({ lines: [unsettled()], left: 1 }), (call) =>
    call.method === 'PUT'
      ? { body: visit({ seen: 's2', lines: [unsettled({ answer: gave('nothing') })] }) }
      : undefined,
  )
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to stop'))
  await user.type(textbox('Name'), 'Eco')
  await user.clear(textbox('Name'))
  await user.click(button('Nothing for the note'))
  await user.click(button('Save the note'))
  expect(confirms(api.calls)).toEqual([])
})

test('R9 for half a second after a new medicine appeared, nothing answers', async () => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const row = unsettled({ answer: gave('nothing') }),
    kft = testLine()
  const added = line({
    key: 'x',
    part: 'added',
    needs: false,
    heard: null,
    paper: null,
    answer: gave('typed', 'Aspirin'),
  })
  const { user } = open(visit({ lines: [row, kft], left: 1 }), (call) =>
    call.path.endsWith('/lines')
      ? { body: visit({ seen: 's2', lines: [added, row, kft], left: 1 }) }
      : undefined,
  )
  await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
  now = 5000
  await user.type(textbox('Name'), 'Aspirin')
  await user.click(button('Taking it'))
  await screen.findByText('Added by hand')
  now = 5100
  await user.click(summaryOf('kft'))
  expect(isOpen('kft')).toBe(false)
})

test('R10 "Taking it" waits for the answer before it', async () => {
  const added = (choice: 'typed' | 'stopped') =>
    line({
      key: 'x',
      part: 'added',
      needs: false,
      heard: null,
      paper: null,
      choices: [plain('stopped')],
      answer: gave(choice, 'Aspirin'),
    })
  let reply: (r: Reply) => void = () => undefined
  const { user, api } = open(visit({ lines: [added('typed')] }), (call) =>
    call.method === 'PUT' ? new Promise<Reply>((done) => (reply = done)) : undefined,
  )
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('x'))
  await user.click(button('Stopped'))
  await user.click(button('Taking it'))
  reply({ body: visit({ seen: 's2', lines: [added('stopped')] }) })
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(writes(api.calls)).toHaveLength(1)
})

test.each(['Leave it out', 'Not stopped'])('R7 the focus is not lost after "%s"', async (tap) => {
  const { user } = open(visit({ lines: [unsettled({ answer: gave('nothing') })] }))
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  await user.click(button(tap === 'Not stopped' ? 'A medicine to stop' : 'A medicine to take'))
  if (tap === 'Leave it out') {
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(summaryOf('l'))
  }
  await user.click(button(tap))
  expect(document.activeElement).not.toBe(document.body)
})

const added = (key: string, text: string, dose: string | null = null) =>
  line({
    key,
    part: 'added',
    needs: false,
    heard: null,
    paper: null,
    choices: [plain('typed'), plain('stopped')],
    answer: gave('typed', text, dose),
  })
/** A row that the page added itself: it shows the code that was sent first. */
const byForm = (calls: Call[], row: VisitLineOut): VisitLineOut => {
  const post = calls.find((c) => c.method === 'POST' && c.path.endsWith('/lines'))!
  return { ...row, once: (post.body as { once: string }).once }
}
const tick = (choice: 'keep' | null) =>
  line({
    key: 'f',
    part: 'finding',
    needs: false,
    state: null,
    heard: null,
    paper: null,
    words: 'BP is 150 over 90',
    choices: [plain('keep')],
    answer: choice && gave(choice),
  })

describe('an entry leads to the row that took the place of its own', () => {
  const old = line({
    key: 'a',
    state: 'close',
    why: ['name'],
    heard: said({ name: 'Atorvas', doses: ['10'] }),
    paper: printed({ name: 'Atorva', dose: '10 mg' }),
    choices: [plain('stopped'), plain('typed')],
  })
  const settled = {
    ...old,
    key: 'b',
    state: 'same' as const,
    why: [],
    needs: false,
    paper: printed({ name: 'Atorvas', dose: '10 mg' }),
    answer: gave('paper', 'Atorvas', '10 mg'),
  }

  test('a stop without a name takes its question to a row that has settled', async () => {
    const { user, api, set } = open(visit({ lines: [old], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('a'))
    await user.click(button('Stopped'))
    set(visit({ seen: 's2', lines: [settled] }))
    await read()
    expect(screen.queryByRole('button', { name: /^Add Atorva/ })).toBeNull()
    await user.click(button('Look again'))
    expect(isOpen('b')).toBe(true)
    // It waits there as it did before.
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toEqual([])
    await user.click(button('Atorvas'))
    expect(writes(api.calls)).toMatchObject([
      { path: '/v1/visits/doc-visit/lines/b', body: { choice: 'stopped', text: 'Atorvas' } },
    ])
  })

  test('there "Stopped" itself answers it, and "Not stopped" ends it', async () => {
    const { user, api, set } = open(visit({ lines: [old], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('a'))
    await user.click(button('Stopped'))
    set(visit({ seen: 's2', lines: [settled] }))
    await read()
    await user.click(button('Look again'))
    await user.click(button('Stopped'))
    expect(writes(api.calls)).toMatchObject([{ body: { choice: 'stopped' } }])
    await user.click(await screen.findByRole('button', { name: 'Not stopped' }))
    expect(screen.queryByText(/You tapped Stopped/)).toBeNull()
  })

  test('typed words stand in its form, and words that are there are not written over', async () => {
    const { user, set } = open(visit({ lines: [old], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('a'))
    await user.click(button('Something else'))
    await user.type(textbox('Name'), 'Atorvas')
    await user.type(textbox('Strength'), '20')
    set(visit({ seen: 's2', lines: [settled] }))
    await read()
    await user.click(summaryOf('b'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '40')
    await user.click(
      within(document.querySelector<HTMLElement>('[data-of="a"]')!).getByRole('button', {
        name: 'Look again',
      }),
    )
    expect(textbox('Strength')).toHaveValue('40')
    expect(screen.getByText(/was not saved: Atorvas 20\./)).toBeInTheDocument()
    await user.clear(textbox('Strength'))
    await user.click(
      within(document.querySelector<HTMLElement>('[data-of="a"]')!).getByRole('button', {
        name: 'Look again',
      }),
    )
    expect(textbox('Name')).toHaveValue('Atorvas')
    expect(textbox('Strength')).toHaveValue('20')
    expect(screen.queryByText(/was not saved/)).toBeNull()
  })

  test('where no row has the name it can be added, and is said while that fails', async () => {
    const calpol = said({ name: 'Dolo', doses: ['650'] })
    const row = line({ key: 'a', heard: calpol, paper: null, choices: [plain('typed')] })
    const { user, api, set } = open(visit({ lines: [row], left: 1 }), (call) =>
      call.method === 'POST' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('a'))
    await user.click(button('Something else'))
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), 'Calpol')
    await user.type(textbox('Strength'), '250')
    set(visit({ seen: 's2' }))
    await read()
    await user.click(button('Add Calpol'))
    expect(await screen.findByText(/for Calpol was not saved: Taking it, 250\./)).toBeVisible()
    expect(writes(api.calls)).toMatchObject([
      { method: 'POST', body: { choice: 'typed', text: 'Calpol', dose: '250' } },
    ])
    await user.click(button('Leave it out'))
    expect(button('Save the note')).not.toHaveAttribute('aria-disabled')
  })

  test('nor beside a line that keeps an earlier answer about it', async () => {
    const pan = line({
      key: 'a',
      heard: said({ name: 'Pan', doses: ['40'] }),
      paper: null,
      choices: [plain('stopped'), plain('typed')],
    })
    const keeps = (about: string) =>
      unsettled({ key: about, words: 'Stop the Pan.', about, needs: true })
    const { user, api, set } = open(visit({ lines: [pan], left: 1 }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('a'))
    await user.click(button('Stopped'))
    await screen.findAllByText(/was not saved/)
    set(visit({ seen: 's2', lines: [keeps('Pan D 40 mg'), keeps('Pan 40 mg / 80 mg')], left: 2 }))
    await read()
    expect(screen.queryByRole('button', { name: /^Add Pan/ })).toBeNull()
    await user.click(button('Look again'))
    expect(isOpen('Pan 40 mg / 80 mg')).toBe(true)
    expect(button('Not stopped')).toBeInTheDocument()
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('a field that was only emptied has nothing to take along', async () => {
    const { user, set } = open(visit({ lines: [settled] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('b'))
    await user.click(button('Something else'))
    await user.clear(textbox('Name'))
    set(visit({ seen: 's2', lines: [old], left: 1 }))
    await read()
    await user.click(button('Look again'))
    expect(isOpen('a')).toBe(true)
    expect(document.querySelector('.visit-waits')).toBeNull()
  })

  test('nor is it added beside a printed row of that name that asks nothing', async () => {
    const only = line({ key: 'p', needs: false, heard: null, paper: printed({ name: 'Pan' }) })
    const row = line({
      key: 'a',
      heard: said({ name: 'Pan' }),
      paper: null,
      choices: [plain('typed')],
    })
    const { user, set } = open(visit({ lines: [row, only], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('a'))
    await user.click(button('Something else'))
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), 'Pan')
    await user.type(textbox('Strength'), '20')
    set(visit({ seen: 's2', lines: [only] }))
    await read()
    const beside = document.querySelector<HTMLElement>('.visit-waits')!
    expect(
      within(beside)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Leave it out'])
  })

  test('words typed at a line that holds another answer go to the row that has the name', async () => {
    const lines = [settled, unsettled({ answer: gave('nothing') })]
    const { user } = open(visit({ lines }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'atorvas')
    await user.click(summaryOf('l'))
    expect(screen.queryByRole('button', { name: /^Add atorvas/ })).toBeNull()
    await user.click(within(rowOf('l')).getByRole('button', { name: 'Look again' }))
    expect(isOpen('b')).toBe(true)
    expect(textbox('Name')).toHaveValue('atorvas')
    expect(screen.queryByText(/You also typed/)).toBeNull()
  })
})

describe('a strength typed after the reply of "Add" was lost', () => {
  const row = unsettled({ answer: gave('stopped', 'Ecosprin') })
  const toRow = {
    path: '/v1/visits/doc-visit/lines/x',
    body: { choice: 'typed', text: 'Clopidogrel', dose: '75' },
  }

  test('leads from the line to the medicine that was added', async () => {
    const { user, api, set } = open(visit({ lines: [row] }), (call) =>
      call.path.endsWith('/lines') ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(summaryOf('l'))
    await user.click(button('Add Clopidogrel'))
    await screen.findAllByText(/was not saved/)
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Strength'), '75')
    set(visit({ seen: 's2', lines: [byForm(api.calls, added('x', 'Clopidogrel')), row] }))
    await read()
    expect(textbox('Strength')).toHaveValue('75')
    await user.click(summaryOf('l'))
    expect(screen.queryByRole('button', { name: 'Add Clopidogrel' })).toBeNull()
    await user.click(within(rowOf('l')).getByRole('button', { name: 'Look again' }))
    expect(isOpen('x')).toBe(true)
    expect(textbox('Name')).toHaveValue('Clopidogrel')
    expect(textbox('Strength')).toHaveValue('75')
    await user.click(button('Use this'))
    expect(writes(api.calls)[1]).toMatchObject(toRow)
  })

  test('leads from the form for a new medicine, too', async () => {
    const { user, api, set } = open(visit(), (call) =>
      call.path.endsWith('/lines') ? sorry : undefined,
    )
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(button('Taking it'))
    await screen.findAllByText(/was not saved/)
    await user.type(textbox('Strength'), '75')
    expect(screen.queryByText(/was not saved/)).toBeNull()
    set(visit({ seen: 's2', lines: [byForm(api.calls, added('x', 'Clopidogrel'))] }))
    await read()
    expect(textbox('Strength')).toHaveValue('75')
    await user.click(button('Look again'))
    expect(writes(api.calls)).toHaveLength(1)
    expect(within(rowOf('x')).getByRole('textbox', { name: 'Strength' })).toHaveValue('75')
    // It has left the form it was typed in.
    expect(screen.getAllByRole('textbox', { name: 'Strength' })).toHaveLength(1)
  })
})

test('a strength corrected after the medicine came is still that medicine', async () => {
  const { user, api, set } = open(visit(), (call) =>
    call.path.endsWith('/lines') ? sorry : undefined,
  )
  await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
  await user.type(textbox('Name'), 'Clopidogrel')
  await user.click(button('Taking it'))
  await screen.findAllByText(/was not saved/)
  await user.type(textbox('Strength'), '7')
  set(visit({ seen: 's2', lines: [byForm(api.calls, added('x', 'Clopidogrel'))] }))
  await read()
  await user.type(textbox('Strength'), '5')
  await user.click(button('Taking it'))
  expect(writes(api.calls)).toHaveLength(1)
  expect(within(rowOf('x')).getByRole('textbox', { name: 'Strength' })).toHaveValue('75')
  await user.click(within(rowOf('x')).getByRole('button', { name: 'Use this' }))
  expect(writes(api.calls)[1]).toMatchObject({
    path: '/v1/visits/doc-visit/lines/x',
    body: { choice: 'typed', text: 'Clopidogrel', dose: '75' },
  })
})

describe('a tick that failed', () => {
  test('says the line is still in the note, and is sent once more', async () => {
    const { user, api } = open(visit({ lines: [tick('keep')] }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await user.click(await screen.findByRole('checkbox'))
    await screen.findAllByText(
      'Your answer was not saved: “BP is 150 over 90” is still in the note.',
    )
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toEqual([])
    await user.click(within(rowOf('f')).getByRole('button', { name: 'Try again' }))
    expect(writes(api.calls).map((c) => c.body)).toEqual([
      { choice: null, shown: gave('keep').mark },
      { choice: null, shown: gave('keep').mark },
    ])
  })

  test('can be left out where the line is not in the note', async () => {
    const { user } = open(visit({ lines: [tick(null)] }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await user.click(await screen.findByRole('checkbox'))
    await screen.findAllByText('Your answer was not saved: “BP is 150 over 90” is not in the note.')
    await user.click(within(rowOf('f')).getByRole('button', { name: 'Leave it out' }))
    expect(screen.queryByText(/was not saved/)).toBeNull()
    expect(screen.queryByText('No answer from the Mac.')).toBeNull()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(button('Save the note')).not.toHaveAttribute('aria-disabled')
  })
})

describe('where nothing can be changed any more, what waits is said and can be dropped', () => {
  const Saved = {
    state: 'confirmed' as const,
    confirmed_by: 'Ravi',
    confirmed_at: '2026-12-14T10:00:00+05:30',
  }
  const inNote = (over: Partial<VisitOut['settled'][number]>) => ({
    about: null,
    by_person: true,
    choice: 'typed' as const,
    clips: [],
    day: null,
    dose: null,
    duration: null,
    heard: null,
    name: null,
    order: 1,
    paper: null,
    part: 'medicine' as const,
    timing: null,
    why: [],
    words: null,
    ...over,
  })
  const locked = "This is Meera's recording. Only Meera or the Mac can change it."

  test.each([
    ['saved', { state: 'confirmed' as const }, 'This note is saved. Aspirin is not in it.'],
    ['locked', { locked }, 'This visit can no longer be changed here. Aspirin is not in it.'],
  ])('a new medicine, %s', async (_case, now, words) => {
    const { user, set } = open(visit())
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Aspirin')
    set(visit(now))
    await read()
    expect(screen.getByRole('alert')).toHaveTextContent(words)
    expect(screen.queryByRole('button', { name: 'Look again' })).toBeNull()
    await user.click(button('Leave it out'))
    expect(screen.queryByText(/Aspirin/)).toBeNull()
  })

  test('a refused stop, and one without a name', async () => {
    const { user, set } = open(visit({ lines: [strength(), unsettled()], left: 2 }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    set(visit({ ...Saved, settled: [inNote({ choice: 'paper', name: 'Telma', dose: '40 mg' })] }))
    await read()
    expect(screen.getAllByRole('alert').map((el) => el.querySelector('p')!.textContent)).toEqual([
      'This note is saved. It does not say that Telma was stopped.',
      'This note is saved. You tapped Stopped for “Stop the Ecosprin and start Clopidogrel.” but did not say which one.',
    ])
  })

  test('an answer that could not be taken back is still in it', async () => {
    const chosen = answered(strength(), 'paper')
    const { user, set } = open(visit({ lines: [chosen] }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Take this answer back'))
    set(visit({ ...Saved, settled: [inNote({ choice: 'paper', name: 'Telma', dose: '40 mg' })] }))
    await read()
    expect(screen.getByRole('alert')).toHaveTextContent('Your answer for Telma is still in it.')
    expect(screen.queryByRole('button', { name: 'Leave it out' })).toBeNull()
    await user.click(button('Leave it in'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('what the saved note does hold is not said to be missing', async () => {
    const { user, set } = open(visit())
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Aspirin')
    await user.type(textbox('Strength'), '75')
    set(visit({ ...Saved, settled: [inNote({ part: 'added', name: 'Aspirin' })] }))
    await read()
    expect(screen.getByRole('alert')).toHaveTextContent('What you typed is not in it: Aspirin 75.')
    set(visit({ ...Saved, seen: 's3', settled: [inNote({ name: 'Aspirin', dose: '75' })] }))
    await read()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

test('an answer that was seen in the visit before its reply was lost is not said to be missing', async () => {
  let lose: () => void = () => undefined
  let away = false
  const { user, set } = open(visit({ lines: [strength()], left: 1 }), (call) => {
    if (call.method === 'PUT')
      return new Promise<Reply>((_done, fail) => (lose = () => fail(new TypeError('Failed'))))
    return away ? sorry : undefined
  })
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('telma'))
  await user.click(button('Telma 40 mg printed'))
  set(visit({ seen: 's2', lines: [answered(strength(), 'paper')] }))
  await read()
  away = true
  await act(async () => lose())
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(screen.queryByText(/was not saved/)).toBeNull()
  expect(button('Save the note')).not.toHaveAttribute('aria-disabled')
})

test('the visit an answer was sent on does not prove that it got through', async () => {
  const nothing = unsettled({ answer: gave('nothing') })
  let away = false
  const { user, set } = open(visit({ lines: [nothing] }), () => (away ? sorry : undefined))
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  away = true
  // It says so already, and is tapped once more; nothing can be read after that.
  await user.click(button('Nothing for the note'))
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
  away = false
  set(visit({ seen: 's2', lines: [unsettled({ answer: gave('typed', 'Clopidogrel') })] }))
  await read()
  expect(screen.getAllByText(/was not saved: Nothing for the note\./).length).toBeGreaterThan(0)
  set(visit({ seen: 's3', lines: [nothing] }))
  await read()
  expect(screen.queryByText(/was not saved/)).toBeNull()
})

describe('only what says the same goes with an answer', () => {
  test('an open stop question stays when another answer got through', async () => {
    const { user, api } = open(visit({ lines: [unsettled()], left: 1 }), (call) =>
      call.method === 'PUT'
        ? { body: visit({ seen: 's2', lines: [unsettled({ answer: gave('nothing') })] }) }
        : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.click(button('Nothing for the note'))
    await user.click(summaryOf('l'))
    expect(button('Not stopped')).toBeInTheDocument()
    await user.click(summaryOf('l'))
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toEqual([])
    expect(button('Not stopped')).toBeInTheDocument()
  })

  test('it is over once the note has a stop there, from whomever', async () => {
    const { user, set } = open(visit({ lines: [unsettled()], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    expect(document.querySelector('.visit-waits')).toHaveTextContent('You tapped Stopped')
    set(visit({ seen: 's2', lines: [unsettled({ answer: gave('stopped', 'Ecosprin') })] }))
    await read()
    expect(document.querySelector('.visit-waits')).toBeNull()
  })

  test('"Leave it out" drops one of two', async () => {
    const { user } = open(visit({ lines: [unsettled({ answer: gave('nothing') })] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(summaryOf('l'))
    const about = screen.getByText(/You also typed Ecosprin\./).parentElement!
    await user.click(within(about).getByRole('button', { name: 'Leave it out' }))
    expect(screen.queryByText(/You also typed Ecosprin/)).toBeNull()
    expect(screen.getByText(/You also typed Clopidogrel/)).toBeInTheDocument()
  })

  test('a strength without a name beside another answer opens in its form', async () => {
    const { user } = open(visit({ lines: [unsettled()], left: 1 }), (call) =>
      call.method === 'PUT'
        ? { body: visit({ seen: 's2', lines: [unsettled({ answer: gave('nothing') })] }) }
        : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Strength'), '75')
    await user.click(button('Nothing for the note'))
    await screen.findByText('Nothing for the note', { selector: '.visit-state *, .visit-state' })
    await user.click(button('Save the note'))
    expect(button('Save the note')).toHaveAccessibleDescription(
      'You typed 75 for “Stop the Ecosprin and start Clopidogrel.” but did not use it.',
    )
    const also = screen.getByText(/You also typed 75\./).parentElement!
    expect(also).toContainElement(document.activeElement as HTMLElement)
    await user.click(within(also).getByRole('button', { name: 'Look again' }))
    expect(textbox('Strength')).toHaveValue('75')
    expect(textbox('Name')).toHaveFocus()
  })

  test('a strength the Mac does not have stays', async () => {
    const { user, set } = open(visit({ lines: [unsettled()], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.type(textbox('Strength'), '75')
    set(visit({ seen: 's2', lines: [unsettled({ answer: gave('typed', 'Ecosprin') })] }))
    await read()
    expect(textbox('Strength')).toHaveValue('75')
    expect(button('Save the note')).toHaveAccessibleDescription(
      'You typed Ecosprin 75 for “Stop the Ecosprin and start Clopidogrel.” but did not use it.',
    )
  })

  test('on a row of one medicine another answer ends what was typed', async () => {
    const settled = visit({ seen: 's2', lines: [answered(strength(), 'paper')] })
    const { user, api } = open(visit({ lines: [strength()], left: 1 }), (call) =>
      call.method === 'PUT' ? { body: settled } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '20')
    await user.click(button('Telma 40 mg printed'))
    await screen.findByText('As printed')
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toHaveLength(1)
  })
})

test('beside Save stands everything that waits, in the order of the page', async () => {
  const lines = [answered(strength(), 'paper'), unsettled({ answer: gave('nothing') })]
  const { user } = open(visit({ lines: [...lines, answered(testLine(), 'keep')] }), (call) =>
    call.method === 'PUT' ? sorry : undefined,
  )
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('kft'))
  await user.click(button('Leave out'))
  await screen.findAllByText(/was not saved/)
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to stop'))
  await user.click(summaryOf('telma'))
  await user.click(button('Something else'))
  await user.type(textbox('Strength'), '20')
  expect(button('Save the note')).toHaveAccessibleDescription(
    [
      'You typed 20 for Telma but did not use it.',
      'You tapped Stopped for “Stop the Ecosprin and start Clopidogrel.” but did not say which one.',
      'Your answer for KFT was not saved: Leave out.',
    ].join(' '),
  )
  const beside = document.querySelector<HTMLElement>('.visit-waits')!
  await user.click(within(beside).getAllByRole('button', { name: 'Look again' })[1]!)
  expect(isOpen('l')).toBe(true)
  expect(textbox('Name')).toHaveFocus()
})

test('looking at typed words does not end a stop that waits on the same row', async () => {
  const { user } = open(visit({ lines: [unsettled()] }))
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to take'))
  await user.type(textbox('Name'), 'Clopidogrel')
  await user.click(button('A medicine to stop'))
  const beside = document.querySelector<HTMLElement>('.visit-waits')!
  await user.click(within(beside).getAllByRole('button', { name: 'Look again' })[1]!)
  expect(textbox('Name')).toHaveValue('Clopidogrel')
  expect(within(beside).getByText(/You tapped Stopped/)).toBeInTheDocument()
})

describe('the half second starts where a visit with other rows is taken in', () => {
  test.each([
    ['another person added a row', [testLine(), testLine({ key: 'new' })], 0],
    ['nothing changed', [testLine()], 1],
  ])('%s', async (_case, lines, sent) => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { user, api, set } = open(visit({ lines: [testLine()], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    now = 5000
    set(visit({ seen: 's2', lines, left: 1 }))
    await read()
    now = 5100
    await user.click(button('Keep'))
    expect(writes(api.calls)).toHaveLength(sent)
  })
})

describe('no other control answers while an answer is on its way', () => {
  test('nor does "Not stopped" or "Another name"', async () => {
    const row = strength({ heard: said({ name: 'Telma H', doses: ['80'] }) })
    const { user, api } = open(visit({ lines: [row], left: 1 }), (call) =>
      call.method === 'PUT' ? 'hang' : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(button('Telma H'))
    for (const name of ['Not stopped', 'Another name']) {
      expect(button(name)).toHaveAttribute('aria-disabled', 'true')
      await user.click(button(name))
    }
    expect(screen.getByText('Which one was stopped?')).toBeInTheDocument()
    expect(button('Telma H')).toBeInTheDocument()
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('nor is a second medicine added', async () => {
    const typedAt = (key: string) => unsettled({ key, answer: gave('nothing') })
    const { user, api } = open(visit({ lines: [typedAt('l'), typedAt('m')] }), (call) =>
      call.path.endsWith('/lines') ? 'hang' : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    for (const [key, form] of [
      ['l', 'A medicine to stop'],
      ['m', 'A medicine to take'],
    ] as const) {
      await user.click(summaryOf(key))
      await user.click(button(form))
      await user.type(textbox('Name'), 'Ecosprin')
    }
    await user.click(summaryOf('m'))
    await user.click(button('Add Ecosprin, stopped'))
    expect(button('Add Ecosprin')).toHaveAttribute('aria-disabled', 'true')
    await user.click(button('Add Ecosprin'))
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('nor does "The name is wrong"', async () => {
    const { user } = open(visit({ lines: [strength()], left: 1 }), (call) =>
      call.method === 'PUT' ? 'hang' : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(button('The name is wrong'))
    expect(button('The name is wrong')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByText('Which one was stopped?')).toBeNull()
  })
})

describe('the focus when its button goes', () => {
  const back = () => document.activeElement

  test('after "Leave it out" and "Not stopped" it is on the line of the row', async () => {
    const { user } = open(visit({ lines: [unsettled({ answer: gave('nothing') })] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.click(button('Not stopped'))
    expect(back()).toBe(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(summaryOf('l'))
    await user.click(button('Leave it out'))
    expect(back()).toBe(summaryOf('l'))
  })

  test('after "Add" it is on the line of the row', async () => {
    const row = unsettled({ answer: gave('nothing') })
    const { user } = open(visit({ lines: [row] }), (call) =>
      call.path.endsWith('/lines')
        ? { body: visit({ seen: 's2', lines: [added('x', 'Clopidogrel'), row] }) }
        : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(summaryOf('l'))
    await user.click(button('Add Clopidogrel'))
    await screen.findByText('Added by hand')
    await waitFor(() => expect(screen.queryByText(/You also typed/)).toBeNull())
    expect(back()).toBe(summaryOf('l'))
  })

  test('with no row it is on the next entry beside Save, then on Save', async () => {
    const row = (key: string, name: string) =>
      line({ key, heard: said({ name }), paper: null, choices: [plain('typed')] })
    const { user, set } = open(visit({ lines: [row('a', 'Dolo'), row('b', 'Pan')], left: 2 }))
    await screen.findByRole('button', { name: 'Save the note' })
    for (const key of ['a', 'b']) {
      await user.click(summaryOf(key))
      await user.click(button('Something else'))
      await user.type(textbox('Strength'), '20')
    }
    set(visit({ seen: 's2' }))
    await read()
    await user.click(screen.getAllByRole('button', { name: 'Leave it out' })[0]!)
    expect(back()).toBe(document.querySelector('.visit-waits button'))
    await user.click(button('Leave it out'))
    expect(back()).toBe(button('Save the note'))
  })
})

const pause = () => act(() => new Promise((done) => setTimeout(done, 30)))
const waitsText = () => document.querySelector('.visit-waits')?.textContent ?? ''
describe('what was tapped as "Stopped" stays a stop', () => {
  test.each([
    ['Stopped', 'stopped', 'Look again'],
    ['Taking it', 'typed', 'Stopped'],
  ] as const)(
    'sent as "%s", there as %s, a strength since, then "%s"',
    async (first, choice, tap) => {
      const there = { ...added('x', 'Aspirin'), answer: gave(choice, 'Aspirin') }
      const { user, api, set } = open(visit(), (call) =>
        call.path.endsWith('/lines') ? sorry : undefined,
      )
      await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
      const form = within(document.querySelector<HTMLElement>('.visit-add')!)
      await user.type(textbox('Name'), 'Aspirin')
      await user.click(form.getByRole('button', { name: first }))
      await screen.findAllByText(/was not saved/)
      await user.type(textbox('Strength'), '75')
      set(visit({ seen: 's2', lines: [byForm(api.calls, there)] }))
      await read()
      await user.click(tap === 'Stopped' ? form.getByRole('button', { name: tap }) : button(tap))
      const use = screen.queryByRole('button', { name: 'Use this' })
      if (use) await user.click(use)
      // Whatever the way: no tap here may say that Aspirin is taken.
      expect(
        writes(api.calls)
          .slice(1)
          .map((c) => (c.body as { choice: string }).choice),
      ).not.toContain('typed')
    },
  )

  const aspirin = (choice: 'typed' | 'stopped') => ({
    ...added('x', 'Aspirin'),
    answer: gave(choice, 'Aspirin'),
  })
  const stopped75 = {
    path: '/v1/visits/doc-visit/lines/x',
    body: { choice: 'stopped', text: 'Aspirin', dose: '75' },
  }
  /** Aspirin was added and the reply lost, 75 typed, and Aspirin is a row by now. */
  const sinceAdded = async (first: string, choice: 'typed' | 'stopped') => {
    const page = open(visit(), (call) => (call.method === 'GET' ? undefined : sorry))
    await page.user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await page.user.type(textbox('Name'), 'Aspirin')
    await page.user.click(button(first))
    await screen.findAllByText(/was not saved/)
    await page.user.type(textbox('Strength'), '75')
    page.set(visit({ seen: 's2', lines: [byForm(page.api.calls, aspirin(choice))] }))
    await read()
    return page
  }

  test('"Look again" and "Use this" send the stop with its strength', async () => {
    const { user, api } = await sinceAdded('Stopped', 'stopped')
    expect(waitsText()).toContain('You typed Aspirin 75, stopped, but did not add it.')
    await user.click(button('Look again'))
    expect(within(rowOf('x')).getByText('Which one was stopped?')).toBeInTheDocument()
    expect(textbox('Strength')).toHaveValue('75')
    await user.click(button('Use this'))
    expect(writes(api.calls)[1]).toMatchObject(stopped75)
  })

  test('"Stopped" in the form for a new medicine begins a stop on the row it is by now', async () => {
    const { user, api } = await sinceAdded('Taking it', 'typed')
    await user.click(button('Stopped'))
    expect(writes(api.calls)).toHaveLength(1)
    expect(within(rowOf('x')).getByText('Which one was stopped?')).toBeInTheDocument()
    await user.click(button('Use this'))
    expect(writes(api.calls)[1]).toMatchObject(stopped75)
    await pause()
    expect(waitsText()).toContain('Your answer for Aspirin was not saved: Aspirin 75, Stopped.')
  })

  test('another strength for a medicine added as stopped', async () => {
    const { user, api } = open(visit({ lines: [aspirin('stopped')] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('x'))
    await user.click(button('Something else'))
    expect(within(rowOf('x')).getByText('Which one was stopped?')).toBeInTheDocument()
    expect(textbox('Name')).toHaveValue('Aspirin')
    await user.type(textbox('Strength'), '75')
    await user.click(button('Use this'))
    expect(writes(api.calls)[0]).toMatchObject(stopped75)
  })

  test('the strength that waits for it is said as part of a stop', async () => {
    const { user } = open(visit({ lines: [aspirin('stopped')] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('x'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '75')
    expect(waitsText()).toContain('You typed 75, stopped, for Aspirin but did not use it.')
    await user.click(button('Save the note'))
    // The question over the field says it already.
    expect(within(rowOf('x')).getByText('Which one was stopped?')).toBeInTheDocument()
    expect(within(rowOf('x')).getByRole('alert')).toHaveTextContent(
      'You typed 75 but did not use it.',
    )
  })

  /** 20 is typed for a Telma 80 that was added as stopped, and somebody else takes that row out.
   * What is left is a printed Telma 40, stopped as well. */
  const takenOut = async () => {
    const telma = strength({
      ...{ key: 'a', needs: false, state: 'close', why: ['change'], paper: printed() },
      ...{ heard: said({ doses: ['40'] }), answer: gave('stopped', 'Telma', '40 mg') },
    })
    const added80 = { ...aspirin('stopped'), answer: gave('stopped', 'Telma', '80') }
    const page = open(visit({ lines: [telma, added80] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await page.user.click(summaryOf('x'))
    await page.user.click(button('Something else'))
    await page.user.clear(textbox('Strength'))
    await page.user.type(textbox('Strength'), '20')
    page.set(visit({ seen: 's2', lines: [telma] }))
    await read()
    return page
  }

  test('where its row is gone, it is still said to be a stop', async () => {
    await takenOut()
    expect(waitsText()).toContain(
      'Your answer for Telma 80 was not saved: Telma 20, stopped. The line has changed.',
    )
  })

  test('a strength that the row does not have is not dropped by "Look again"', async () => {
    const { user, api } = await takenOut()
    expect(waitsText()).toContain('Telma 20')
    await user.click(button('Look again'))
    expect(isOpen('a')).toBe(true)
    expect(waitsText()).toContain('Telma 20')
    await user.click(button('Save the note'))
    expect(writes(api.calls)).toEqual([])
    await user.click(button('Leave it out'))
    expect(waitsText()).toBe('')
  })

  test('emptying its strength is a change like any other', async () => {
    const { user } = open(
      visit({
        lines: [{ ...aspirin('stopped'), answer: gave('stopped', 'Aspirin', '75') }],
      }),
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('x'))
    await user.click(button('Something else'))
    await user.clear(textbox('Strength'))
    await read()
    expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
  })

  test('where another answer would end it, the button says "Taking it"', async () => {
    const { user, api } = open(visit({ lines: [strength({ answer: gave('stopped') })] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '20')
    expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull()
    await user.click(button('Taking it'))
    expect(writes(api.calls)[0]!.body).toMatchObject({ choice: 'typed', dose: '20' })
  })

  test('and on a medicine that was added by hand no other button says so', async () => {
    const { user, api } = open(visit({ lines: [aspirin('stopped')] }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Aspirin')
    await user.type(textbox('Strength'), '75')
    await user.click(
      within(document.querySelector<HTMLElement>('.visit-add')!).getByRole('button', {
        name: 'Taking it',
      }),
    )
    // The row's own would have sent Aspirin without the 75, which was then gone.
    await user.click(within(rowOf('x')).getByRole('button', { name: 'Taking it' }))
    expect(writes(api.calls)[0]!.body).toMatchObject({ choice: 'typed', dose: '75' })
  })
})

const savedWith = (over: Partial<VisitOut['settled'][number]>) =>
  visit({
    state: 'confirmed',
    confirmed_by: 'Ravi',
    confirmed_at: '2026-12-14T10:00:00+05:30',
    settled: [
      {
        ...{ about: null, by_person: true, choice: 'stopped', clips: [], day: null, dose: null },
        ...{ duration: null, heard: null, name: null, order: 1, paper: null, part: 'medicine' },
        ...{ timing: null, why: [], words: null, ...over },
      } as VisitOut['settled'][number],
    ],
  })

/** The visit as it is when another person has saved the note, or taken it over, with these rows. */
const closed = (how: string, rows: VisitLineOut[]): VisitOut =>
  how === 'locked'
    ? visit({ seen: 'closed', lines: rows, locked: "This is Meera's recording." })
    : {
        ...savedWith({}),
        settled: rows.flatMap(({ part, heard, paper, answer }) =>
          answer === null
            ? []
            : savedWith({
                ...{ part, heard, paper, choice: answer.choice, dose: answer.dose },
                // The Mac says a stop without a name with the name that was heard, else printed.
                name: answer.text ?? heard?.name ?? paper?.name ?? null,
              }).settled,
        ),
      }

test('words typed beside a lost answer, when another person saved the note', async () => {
  let away = false
  const { user, set } = open(visit({ lines: [unsettled()], left: 1 }), (call) => {
    if (call.method === 'PUT') away = true
    return away ? sorry : undefined
  })
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to take'))
  await user.type(textbox('Name'), 'Clopidogrel')
  await user.click(button('A medicine to stop'))
  await user.type(textbox('Name'), 'Ecosprin')
  await user.click(button('Use this'))
  await pause()
  expect(waitsText()).toContain('Clopidogrel')
  away = false
  set(savedWith({ part: 'unplaced', words: unsettled().words, name: 'Ecosprin' }))
  await read()
  expect(waitsText()).toContain('Clopidogrel')
})

test('nor does a stop without a name beside a lost answer', async () => {
  let away = false
  const { user, set } = open(visit({ lines: [unsettled()], left: 1 }), (call) => {
    if (call.method === 'PUT') away = true
    return away ? sorry : undefined
  })
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to stop'))
  await user.click(button('Nothing for the note'))
  await pause()
  away = false
  const { words } = unsettled()
  set(savedWith({ part: 'unplaced', words, choice: 'nothing' }))
  await read()
  expect(waitsText()).toContain('You tapped Stopped for “Stop the Ecosprin')
  expect(waitsText()).not.toContain('Nothing for the note')
})

test('a stop the saved note does hold is not said to be missing', async () => {
  const doubted = unsettled({ part: 'doubted', words: 'The Ecosprin in the evening.' })
  const { user, set } = open(visit({ lines: [doubted], left: 1 }))
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to stop'))
  await user.type(textbox('Name'), 'Ecosprin')
  const paper = printed({ name: 'Ecosprin', dose: '75 mg' })
  set(savedWith({ name: 'Ecosprin', dose: '75 mg', paper }))
  await read()
  expect(screen.queryByText(/does not say that Ecosprin was stopped/)).toBeNull()
})

describe('what a closed visit says is not said to be missing', () => {
  const ecosprin = (dose: string | null) =>
    strength({
      key: 'e',
      heard: null,
      paper: printed({ name: 'Ecosprin', dose: '75 mg' }),
      answer: gave('stopped', null, dose),
    })
  const locked = "This is Meera's recording. Only Meera or the Mac can change it."

  test.each([
    ['saved', savedWith({ paper: printed({ name: 'Ecosprin', dose: '75 mg' }), dose: '75 mg' })],
    ['locked', visit({ locked, lines: [ecosprin('75 mg')] })],
  ])('a stop with its strength, %s', async (_case, now) => {
    const { user, set } = open(visit(), (call) => (call.method === 'POST' ? sorry : undefined))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.type(textbox('Strength'), '75')
    await user.click(button('Stopped'))
    await screen.findAllByText(/was not saved/)
    set(now)
    await read()
    expect(waitsText()).toBe('')
  })

  test('with another strength, only what was typed is', async () => {
    const { user, set } = open(visit(), (call) => (call.method === 'POST' ? sorry : undefined))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.type(textbox('Strength'), '150')
    await user.click(button('Stopped'))
    set(savedWith({ paper: printed({ name: 'Ecosprin', dose: '75 mg' }), dose: '75 mg' }))
    await read()
    expect(waitsText()).toContain('What you typed is not in it: Ecosprin 150, stopped.')
    set({ ...savedWith({ name: 'Pan' }), seen: 's3' })
    await read()
    expect(waitsText()).toContain('It does not say that Ecosprin 150 was stopped.')
  })

  test('typed at a line that is there, on a visit that is locked', async () => {
    const doubted = unsettled({ part: 'doubted', words: 'The Ecosprin in the evening.' })
    const { user, set } = open(visit({ lines: [doubted], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'Ecosprin')
    set(visit({ locked, seen: 's2', lines: [ecosprin(null), doubted] }))
    await read()
    expect(waitsText()).toBe('')
  })

  describe.each(['locked', 'saved'])('a strength that was typed alone, on a visit %s', (how) => {
    const names = {
      heard: said({ name: 'Telmisartan', doses: [] }),
      paper: printed({ dose: null }),
    }
    const type = async (lines: VisitLineOut[], taps: string[]) => {
      const { user, set } = open(visit({ lines }), (call) =>
        call.method === 'PUT' ? sorry : undefined,
      )
      await screen.findByRole('button', { name: 'Save the note' })
      await user.click(summaryOf(lines[0]!.key))
      for (const tap of taps) await user.click(button(tap))
      await user.type(textbox('Strength'), '40')
      set(closed(how, []))
      await read()
    }

    test('is said with its row and as a stop, where the row has two names', async () => {
      await type([strength({ ...names, answer: gave('stopped', 'Telma') })], ['The name is wrong'])
      expect(waitsText()).toContain('What you typed for Telma is not in it: 40, stopped.')
    })

    test('and on a line that was not understood', async () => {
      await type([unsettled()], ['A medicine to stop'])
      expect(waitsText()).toContain(
        'What you typed for “Stop the Ecosprin and start Clopidogrel.” is not in it: 40, stopped.',
      )
    })

    test('and for what is taken, without that word', async () => {
      await type([unsettled()], ['A medicine to take'])
      expect(waitsText()).toContain(
        'What you typed for “Stop the Ecosprin and start Clopidogrel.” is not in it: 40.',
      )
    })

    test('and in the form for a new medicine', async () => {
      const { user, set } = open(visit(), (call) => (call.method === 'POST' ? sorry : undefined))
      await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
      await user.type(textbox('Name'), 'Telma')
      await user.type(textbox('Strength'), '20')
      await user.click(button('Stopped'))
      await pause()
      await user.clear(textbox('Name'))
      set(closed(how, []))
      await read()
      expect(waitsText()).toContain('What you typed is not in it: 20, stopped.')
    })

    test('with the name of the row, where it has one', async () => {
      const row = strength({ answer: gave('stopped') })
      await type([row], ['The name is wrong'])
      expect(waitsText()).toContain('It does not say that Telma 40 was stopped.')
    })
  })

  /** A name is typed at the question which one was stopped, and the visit is read again: its row is
   * stopped, and the answer has no name. */
  const typedOnStopped = async (name: string, how: string, heardAs: string | null = null) => {
    const heard = heardAs === null ? null : said({ name: heardAs, doses: [] })
    const row = { ...ecosprin(null), heard }
    const { user, set } = open(visit({ lines: [row] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('e'))
    await user.click(button('The name is wrong'))
    await user.type(textbox('Name'), name)
    expect(waitsText()).toContain(name)
    set({
      ...(how === 'saved' ? savedWith({ paper: row.paper, heard }) : visit({ lines: [row] })),
      ...{ seen: 's2', locked: how === 'locked' ? locked : null },
    })
    await read()
  }

  test.each(['open', 'locked', 'saved'])(
    'a stop without a name is about the medicine of its row, on a visit %s',
    async (how) => {
      await typedOnStopped('ecosprin', how)
      expect(waitsText()).toBe('')
    },
  )

  test.each(['open', 'locked', 'saved'])(
    'but not about another one, on a visit %s',
    async (how) => {
      await typedOnStopped('Telma', how)
      expect(waitsText()).toMatch(/Telma,? (was )?stopped/)
    },
  )

  test.each(['open', 'locked', 'saved'])(
    'nor does it say which of two names, on a visit %s',
    async (how) => {
      await typedOnStopped('Ecosprin', how, 'Ecospirin AV')
      expect(waitsText()).toMatch(/Ecosprin,? (was )?stopped/)
    },
  )

  test.each(['locked', 'saved'])(
    'but a stop for one of two strengths is, on a visit %s',
    async (how) => {
      const first = strength({ needs: false, state: 'same', answer: gave('stopped', 'Telma') })
      const paper = printed({ dose: '80 mg' })
      const second = { ...first, key: 'telma2', paper, answer: gave('ask') }
      const { user, set } = open(visit({ lines: [first, second] }), (call) =>
        call.method === 'PUT' ? sorry : undefined,
      )
      await screen.findByRole('button', { name: 'Save the note' })
      await user.click(summaryOf('telma2'))
      await user.click(within(rowOf('telma2')).getByRole('button', { name: 'Stopped' }))
      await pause()
      const one = savedWith({}).settled[0]!
      const settled = [first, second].map(({ paper: row, heard, answer }) => ({
        ...{ ...one, paper: row, heard },
        ...{ choice: answer!.choice, name: answer!.text, dose: null },
      }))
      set(
        how === 'saved'
          ? { ...savedWith({}), settled }
          : visit({ locked, seen: 's2', lines: [first, second] }),
      )
      await read()
      expect(waitsText()).toContain('Your answer for Telma is not in it: Telma 80 mg, stopped.')
    },
  )

  describe.each(['locked', 'saved'])(
    'a stop of Telma 80 whose row is gone, on a visit %s',
    (how) => {
      const row = (key: string, dose: string, answer: VisitLineOut['answer'] = null) =>
        strength({ key, needs: false, heard: null, paper: printed({ dose }), answer })
      test.each([
        [
          'is said where Telma 40 was stopped on its row',
          gave('stopped', null, '40 mg'),
          null,
          /Telma 80 mg/,
        ],
        ['is said where Telma 40 was added as stopped', gave('ask'), '40', /Telma 80 mg/],
        ['is there where Telma 80 was added as stopped', gave('ask'), '80', /^$/],
      ])('%s', async (_, first, byHand, words) => {
        const { user, set } = open(
          visit({ lines: [row('a', '40 mg'), row('b', '80 mg')] }),
          (call) => (call.method === 'PUT' ? sorry : undefined),
        )
        await screen.findByRole('button', { name: 'Save the note' })
        await user.click(summaryOf('b'))
        await user.click(within(rowOf('b')).getByRole('button', { name: 'Stopped' }))
        await pause()
        const stop = { ...added('n', 'Telma'), answer: gave('stopped', 'Telma', byHand) }
        set(closed(how, [row('a', '40 mg', first), ...(byHand === null ? [] : [stop])]))
        await read()
        expect(waitsText()).toMatch(words)
      })
    },
  )

  /** "Stopped" was tapped on the row of Telma 80 and not saved, and that row is gone. */
  const stopAndGone = async (lines: VisitLineOut[], given: VisitLineOut['answer'] = null) => {
    const paper = printed({ dose: '80 mg' })
    const own = strength({ key: 'b', needs: false, heard: null, paper, answer: given })
    const page = open(visit({ lines: [own] }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await page.user.click(summaryOf('b'))
    await page.user.click(button('Stopped'))
    await pause()
    page.set(visit({ seen: 's2', lines }))
    await read()
    return page
  }

  test('on an open visit it is said with that strength, too', async () => {
    await stopAndGone([])
    expect(waitsText()).toContain(
      'Your answer for Telma was not saved: Telma 80 mg, stopped. The line has changed.',
    )
  })

  test('and it is not asked on the row of another strength', async () => {
    const row = strength({ key: 'a', needs: false, heard: null, paper: printed({ dose: '40 mg' }) })
    const { user } = await stopAndGone([row])
    await user.click(button('Look again'))
    expect(isOpen('a')).toBe(true)
    expect(rowOf('a').querySelector('.visit-which')).toBeNull()
    expect(waitsText()).toContain('Telma 80 mg, stopped')
    expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
  })

  test('where another strength was typed on the row before, the stop is about that one', async () => {
    const { user, api } = await stopAndGone([], gave('typed', 'Telma', '20'))
    expect(waitsText()).toContain('Telma 20, stopped')
    await user.click(button('Add Telma, stopped'))
    expect(writes(api.calls)[1]!.body).toMatchObject({ text: 'Telma', dose: '20' })
  })

  test('and on an open visit it can be added with that strength', async () => {
    const rows = ['40 mg', '80 mg'].map((dose) =>
      strength({ key: dose, needs: false, heard: null, paper: printed({ dose }) }),
    )
    const { user, api, set } = open(visit({ lines: rows }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('80 mg'))
    await user.click(within(rowOf('80 mg')).getByRole('button', { name: 'Stopped' }))
    await pause()
    set(visit({ seen: 's2', lines: [] }))
    await read()
    await user.click(button('Add Telma, stopped'))
    expect(writes(api.calls)[1]!.body).toMatchObject({
      choice: 'stopped',
      text: 'Telma',
      dose: '80 mg',
    })
  })

  test('nor a next visit that was left out, though the line is called by its day', async () => {
    const next = testLine({
      ...{ part: 'next_visit', words: 'after six weeks', day: '2027-01-20' },
      choices: [plain('keep'), { choice: 'drop', name: null, dose: null }],
    })
    let away = false
    const { user, set } = open(visit({ lines: [next], left: 1 }), (call) => {
      if (call.method === 'PUT') away = true
      return away ? sorry : undefined
    })
    await screen.findByText('Keep it?')
    await user.click(summaryOf('kft'))
    await user.click(button('Leave out'))
    await pause()
    expect(waitsText()).toContain('Leave out')
    away = false
    const { words, day } = next
    set(savedWith({ part: 'next_visit', words, day, choice: 'drop' }))
    await read()
    expect(waitsText()).toBe('')
  })

  test('nor a medicine that is taken as it was printed', async () => {
    const { user, set } = open(visit())
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Clopidogrel')
    set(savedWith({ choice: 'paper', name: 'Clopidogrel', dose: '75 mg' }))
    await read()
    expect(waitsText()).toBe('')
  })
})

describe('a stop that was refused or begun ends only where the person says so', () => {
  const same = () =>
    strength({
      needs: false,
      state: 'same',
      answer: gave('paper', 'Telma', '40 mg'),
    })
  const refuse = (call: Call): Reply | undefined => (call.method === 'PUT' ? sorry : undefined)
  /** What waits beside Save, while Save waits. */
  const waits = () =>
    button('Save the note').getAttribute('aria-disabled') === 'true' ? waitsText() : ''
  const stop = 'You tapped Stopped for'

  test('"Look again" keeps it as the open question', async () => {
    const { user, api } = open(visit({ lines: [same()] }), refuse)
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    expect(isOpen('telma')).toBe(true)
    expect(button('Stopped')).toHaveAttribute('aria-expanded', 'true')
    // Its one medicine was said by the tap: nobody claims that it was not.
    expect(waitsText()).toContain('You tapped Stopped for Telma, but the note does not say so yet.')
    await user.click(summaryOf('telma'))
    expect(waits()).toContain(stop)
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toEqual([])
    expect(within(rowOf('telma')).getByRole('button', { name: 'Telma' })).toHaveFocus()
    await user.click(button('Not stopped'))
    expect(waitsText()).toBe('')
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toHaveLength(1)
  })

  test('with its name and strength, on a medicine added by hand', async () => {
    const row = { ...added('x', 'Aspirin'), answer: { ...gave('typed', 'Aspirin'), dose: '75' } }
    const { user, api } = open(visit({ lines: [row] }), refuse)
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('x'))
    await user.click(button('Stopped'))
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    expect(textbox('Name')).toHaveValue('Aspirin')
    expect(textbox('Strength')).toHaveValue('75')
    expect(button('Not stopped')).toBeInTheDocument()
    await user.click(button('Use this'))
    expect(writes(api.calls)[1]!.body).toEqual({
      choice: 'stopped',
      text: 'Aspirin',
      dose: '75',
      shown: gave('typed', 'Aspirin').mark,
    })
  })

  test('and is one again in the form for a new medicine, though "Taking it" was tapped there since', async () => {
    // A row of two strengths: what is taken goes there, a stop of one of them does not.
    const { user } = open(visit({ lines: [strength()] }), (call) =>
      call.method === 'POST' ? sorry : undefined,
    )
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    // Other words stand in the form of its row, so what is typed for it stays in this one.
    await user.click(summaryOf('telma'))
    await user.click(within(rowOf('telma')).getByRole('button', { name: 'Something else' }))
    await user.type(within(rowOf('telma')).getByRole('textbox', { name: 'Strength' }), '20')
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    await user.type(form.getByRole('textbox', { name: 'Name' }), 'Telma')
    await user.type(form.getByRole('textbox', { name: 'Strength' }), '40')
    await user.click(form.getByRole('button', { name: 'Stopped' }))
    expect(waitsText()).toContain('Your answer for Telma was not saved: Stopped, 40.')
    await user.click(form.getByRole('button', { name: 'Taking it' }))
    expect(waitsText()).toContain('Your answer for Telma was not saved: Stopped, 40.')
    const lost = [...document.querySelectorAll<HTMLElement>('.visit-waits .visit-lost')].find(
      (el) => el.textContent.includes('Stopped, 40.'),
    )!
    await user.click(within(lost).getByRole('button', { name: 'Look again' }))
    expect(waitsText()).toContain('You typed Telma 40, stopped, but did not add it.')
    expect(waitsText()).not.toContain('was not saved')
  })

  test('is said once where its words were emptied', async () => {
    const row = { ...added('x', 'Aspirin'), answer: { ...gave('typed', 'Aspirin'), dose: '75' } }
    const { user } = open(visit({ lines: [row] }), refuse)
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('x'))
    await user.click(button('Stopped'))
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    await user.clear(textbox('Name'))
    await user.clear(textbox('Strength'))
    expect(waits()).toContain(stop)
    expect(document.querySelectorAll('.visit-waits .visit-lost')).toHaveLength(1)
  })

  test('another form on a line of two medicines does not take its place', async () => {
    const took = unsettled({ answer: gave('typed', 'Clopidogrel') })
    const { user, api } = open(visit({ lines: [unsettled()], left: 1 }), (call) =>
      call.method === 'PUT' ? { body: visit({ seen: 's2', lines: [took] }) } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(button('Use this'))
    await pause()
    expect(waits()).toContain(stop)
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toEqual([])
    await user.click(button('Not stopped'))
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toHaveLength(1)
  })

  test('nor on a row of one, and another answer there does not end it either', async () => {
    const heard = said({ name: 'Telma H', doses: ['80'] })
    const row = strength({ heard, answer: same().answer })
    const { user, api } = open(visit({ lines: [row] }), (call) =>
      call.method === 'PUT' ? { body: visit({ seen: 's2', lines: [row] }) } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(button('Something else'))
    expect(waits()).toContain(stop)
    await user.type(textbox('Name'), 'Telma')
    await user.click(button('Use this'))
    await pause()
    expect(writes(api.calls)).toHaveLength(1)
    expect(waits()).toContain(stop)
    await user.click(button('Look again'))
    await user.click(button('Not stopped'))
    expect(waits()).toBe('')
  })

  test('nor does taking back the answer that stands there', async () => {
    let refused = true
    const { user } = open(visit({ lines: [answered(strength(), 'paper')] }), (call) => {
      if (call.method !== 'PUT') return undefined
      return refused ? sorry : { body: visit({ seen: 's2', lines: [strength()], left: 1 }) }
    })
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await pause()
    refused = false
    await user.click(button('Take this answer back'))
    await pause()
    expect(waits()).toContain(stop)
  })

  test('the name typed for it is part of the same question', async () => {
    const { user } = open(visit({ lines: [answered(strength(), 'paper')] }), refuse)
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(button('The name is wrong'))
    await user.type(textbox('Name'), 'Telma H')
    await user.click(button('Take this answer back'))
    await pause()
    await user.click(screen.getAllByRole('button', { name: 'Look again' }).at(-1)!)
    expect(waits()).toContain('You typed Telma H, stopped, for Telma but did not use it.')
    expect(waits()).not.toContain(stop)
  })

  test('nor other words in the form it was added from', async () => {
    const row = unsettled({ answer: gave('nothing') })
    const { user } = open(visit({ lines: [row] }), (call) =>
      call.method === 'POST' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(summaryOf('l'))
    await user.click(button('Add Ecosprin, stopped'))
    await user.click(summaryOf('l'))
    await user.type(textbox('Name'), ' Gold')
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    expect(waitsText()).toContain('Your answer for Ecosprin was not saved: Stopped.')
    expect(waitsText()).toContain('You typed Ecosprin Gold')
  })
})

test('a strength from the form for a new medicine, not saved on its row, stays in sight after "Look again"', async () => {
  const { user, api, set } = open(visit(), (c) =>
    c.path.endsWith('/confirm') ? { body: savedWith({}) } : c.method === 'GET' ? undefined : sorry,
  )
  await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
  await user.type(textbox('Name'), 'Aspirin')
  await user.click(button('Taking it'))
  await screen.findAllByText(/was not saved/)
  await user.type(textbox('Strength'), '75')
  set(visit({ seen: 's2', lines: [byForm(api.calls, added('x', 'Aspirin'))] }))
  await read()
  await user.click(button('Taking it'))
  await user.click(within(rowOf('x')).getByRole('button', { name: 'Use this' }))
  await pause()
  expect(writes(api.calls)).toHaveLength(2)
  await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
  await user.click(button('Save the note'))
  await pause()
  expect(confirms(api.calls)).toEqual([])
})

test('two stops on one line', async () => {
  let n = 0
  const row = unsettled({ words: 'Stop the Ecosprin and the Pan.' })
  const { user, api } = open(visit({ lines: [row], left: 1 }), (c) =>
    c.path.endsWith('/confirm')
      ? { body: savedWith({}) }
      : c.method !== 'PUT'
        ? undefined
        : ++n === 1
          ? sorry
          : {
              body: visit({
                seen: 's2',
                lines: [{ ...row, answer: { ...gave('stopped', 'Pan'), mark: null } }],
              }),
            },
  )
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('l'))
  await user.click(button('A medicine to stop'))
  await user.type(textbox('Name'), 'Ecosprin')
  await user.click(button('Use this'))
  await pause()
  expect(waitsText()).toContain('Ecosprin, Stopped')
  await user.clear(textbox('Name'))
  await user.type(textbox('Name'), 'Pan')
  await user.click(button('Use this'))
  await pause()
  await user.click(button('Save the note'))
  await pause()
  expect(confirms(api.calls)).toEqual([])
})

describe('a stop with a name for one of two strengths, when the visit is closed', () => {
  const locked = "This is Meera's recording. Only Meera or the Mac can change it."
  const settle = (lines: VisitLineOut[]) =>
    lines.map((l, order) => ({
      ...savedWith({}).settled[0]!,
      ...{ order, part: l.part, about: l.about, words: l.words, paper: l.paper, heard: l.heard },
      ...{ choice: l.answer!.choice, name: l.answer!.text, dose: l.answer!.dose },
    }))
  const t80 = () =>
    strength({
      key: 't80',
      needs: false,
      state: 'same',
      heard: null,
      paper: printed({ dose: '80 mg' }),
      answer: { choice: 'stopped', text: 'Telma', dose: '80 mg', mark: null },
    })
  const two40 = () =>
    strength({
      key: 'a',
      state: 'close',
      why: ['name'],
      heard: said({ name: 'Telma H', doses: ['40'] }),
      paper: printed(),
      answer: { choice: 'paper', text: 'Telma', dose: '40 mg', mark: null },
    })

  test.each([
    ['tapped', 'saved'],
    ['tapped', 'locked'],
    ['typed', 'saved'],
    ['typed', 'locked'],
  ])('%s, %s', async (way, how) => {
    const lines = [two40(), t80()]
    const { user, set } = open(visit({ lines }), (c) => (c.method === 'PUT' ? sorry : undefined))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('a'))
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Stopped' }))
    if (way === 'tapped') {
      await user.click(within(rowOf('a')).getByRole('button', { name: 'Telma' }))
    } else {
      await user.click(button('Another name'))
      await user.type(textbox('Name'), 'Telma')
    }
    await pause()
    set(
      how === 'saved'
        ? { ...savedWith({}), settled: settle(lines) }
        : visit({ locked, seen: 's2', lines }),
    )
    await read()
    expect(waitsText()).not.toBe('')
  })
})

// Two people can check one visit. Every answer says which one the page showed when it was given.
const meanwhile = { status: 409, body: { detail: 'This line was answered meanwhile.' } }
describe('an answer says which one it was given over', () => {
  const metformin = (given: Partial<VisitLineOut> = {}) =>
    strength({
      key: 'met',
      heard: said({ name: 'Metformin', doses: ['850'] }),
      paper: printed({ name: 'Metformin', dose: '500 mg' }),
      choices: [
        { choice: 'paper', name: 'Metformin', dose: '500 mg' },
        { choice: 'heard', name: 'Metformin', dose: '850' },
        plain('stopped'),
        plain('ask'),
      ],
      ...given,
    })
  const earlier = { ...gave('heard', 'Metformin', '850'), name: 'Metformin', mark: 'earlier' }

  test.each([
    ['an open row', {}, null],
    ['an open row with an earlier answer', { before: earlier }, 'earlier'],
    ['an answered row', { answer: { ...gave('ask'), mark: 'other' } }, 'other'],
    ['an answer that followed by itself', { answer: { ...gave('ask'), mark: null } }, null],
  ])('%s', async (_, given, shown) => {
    const { user, api } = open(visit({ lines: [metformin(given)] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('met'))
    await user.click(button('Metformin 500 mg printed'))
    expect(writes(api.calls)[0]!.body).toEqual({ choice: 'paper', dose: '500 mg', shown })
  })

  test('taking it back and a tick say it too', async () => {
    const lines = [metformin({ answer: gave('ask') }), tick('keep')]
    const { user, api } = open(visit({ lines }), (call) =>
      call.method === 'PUT' ? { body: visit({ seen: 's2', lines }) } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('met'))
    await user.click(button('Take this answer back'))
    await pause()
    await user.click(screen.getByRole('checkbox', { name: /BP is 150/ }))
    expect(writes(api.calls).map((c) => c.body)).toEqual([
      { choice: null, shown: gave('ask').mark },
      { choice: null, shown: gave('keep').mark },
    ])
  })

  /** Another person answers the row while it is looked at; the page finds out by its own answer. */
  const crossed = async (first: VisitLineOut, theirs: VisitLineOut, tap: string) => {
    let there = false
    const page = open(visit({ lines: [first], left: first.answer === null ? 1 : 0 }), (call) => {
      if (call.method === 'PUT' && !there) {
        there = true
        page.set(visit({ seen: 's2', lines: [theirs] }))
        return meanwhile
      }
      return undefined
    })
    await screen.findByRole('button', { name: 'Save the note' })
    await page.user.click(summaryOf('met'))
    await page.user.click(button(tap))
    await pause()
    return page
  }

  test('the other answer stands, and this one is said on its row until it is looked at', async () => {
    const theirs = metformin({ answer: { ...gave('heard', 'Metformin', '850'), mark: 'theirs' } })
    const { user, api } = await crossed(metformin(), theirs, 'Metformin 500 mg printed')
    const row = within(rowOf('met'))
    expect(row.getByText('As heard')).toBeInTheDocument()
    expect(row.getByText('This line was answered meanwhile.')).toBeInTheDocument()
    expect(
      row.getByText('Your answer for Metformin was not saved: Metformin 500 mg.'),
    ).toBeInTheDocument()
    expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toEqual([])
    await user.click(row.getByRole('button', { name: 'Look again' }))
    expect(waitsText()).toBe('')
    // Given again it takes the place of the one that is shown now.
    await user.click(button('Metformin 500 mg printed'))
    expect(writes(api.calls)[1]!.body).toEqual({ choice: 'paper', dose: '500 mg', shown: 'theirs' })
  })

  test('an answer that was not taken back, because there is another one by now', async () => {
    const theirs = metformin({ answer: { ...gave('heard', 'Metformin', '850'), mark: 'theirs' } })
    const first = metformin({ answer: gave('ask') })
    await crossed(first, theirs, 'Take this answer back')
    expect(waitsText()).toContain('Your answer for Metformin was not saved')
  })

  test('nothing is left to say where it was taken back already', async () => {
    await crossed(metformin({ answer: gave('ask') }), metformin(), 'Take this answer back')
    expect(waitsText()).toBe('')
  })

  test('a stop is not in the note where another medicine was stopped on its row', async () => {
    const theirs = metformin({ answer: gave('stopped', 'Glycomet') })
    await crossed(metformin(), theirs, 'Stopped')
    expect(waitsText()).toContain('Your answer for Metformin was not saved: Stopped.')
  })

  test('and it is where this one was', async () => {
    await crossed(metformin(), metformin({ answer: gave('stopped') }), 'Stopped')
    expect(waitsText()).toBe('')
  })

  describe.each([
    ['refused', meanwhile],
    ['lost', sorry],
  ])('a stop that was %s, where another medicine is stopped on its row', (_, reply) => {
    const theirs = metformin({ answer: { ...gave('stopped', 'Glycomet'), mark: 'theirs' } })
    const stop = async () => {
      const page = open(visit({ lines: [metformin()] }), (call) =>
        call.method === 'PUT' ? reply : undefined,
      )
      await screen.findByRole('button', { name: 'Save the note' })
      await page.user.click(summaryOf('met'))
      page.set(visit({ seen: 's2', lines: [theirs] }))
      await page.user.click(button('Stopped'))
      await pause()
      return page
    }

    test.each(['locked', 'saved'])('is said on a visit that is %s', async (how) => {
      const { set } = await stop()
      set(closed(how, [theirs]))
      await read()
      expect(waitsText()).toContain('It does not say that Metformin was stopped.')
    })

    test('holds Save, and is still to be answered after "Look again"', async () => {
      const { user, set } = await stop()
      await read()
      expect(waitsText()).toContain('Your answer for Metformin was not saved: Stopped.')
      await user.click(within(rowOf('met')).getByRole('button', { name: 'Look again' }))
      expect(waitsText()).toContain('You tapped Stopped for Metformin')
      expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
      expect(rowOf('met').querySelector('.visit-which')).not.toBeNull()
      // Reading the visit again does not answer the question, a stop of this medicine does.
      set(visit({ seen: 's3', lines: [theirs] }))
      await read()
      expect(waitsText()).toContain('You tapped Stopped for Metformin')
      set(visit({ seen: 's4', lines: [metformin({ answer: gave('stopped') })] }))
      await read()
      expect(waitsText()).toBe('')
    })
  })

  test('nor is a stop that was added by hand, with its strength emptied since', async () => {
    const mine = { ...added('x', 'Metformin'), answer: gave('stopped', 'Metformin', '20') }
    const theirs = metformin({ answer: gave('stopped', 'Glycomet') })
    const { user, set } = open(visit({ lines: [theirs, mine] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('x'))
    await user.click(within(rowOf('x')).getByRole('button', { name: 'Something else' }))
    await user.clear(textbox('Strength'))
    set(visit({ seen: 's2', lines: [theirs] }))
    await read()
    await user.click(button('Look again'))
    expect(waitsText()).toContain('You tapped Stopped for Metformin')
    expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
  })

  test.each(['open', 'locked', 'saved'])(
    'an open question which one was stopped is not answered by a third medicine, on a visit %s',
    async (how) => {
      const both = (answer: VisitLineOut['answer'] = null) =>
        metformin({ paper: printed({ name: 'Glycomet', dose: '500 mg' }), answer })
      const { user, set } = open(visit({ lines: [both()] }))
      await screen.findByRole('button', { name: 'Save the note' })
      await user.click(summaryOf('met'))
      await user.click(button('Stopped'))
      const now = (text: string) => {
        const lines = [both(gave('stopped', text))]
        return how === 'open' ? visit({ lines }) : closed(how, lines)
      }
      set({ ...now('Telma'), seen: 's2' })
      await read()
      expect(waitsText()).toMatch(/tapped Stopped|was stopped/)
      if (how !== 'open') return
      set({ ...now('Glycomet'), seen: 's3' })
      await read()
      expect(waitsText()).toBe('')
    },
  )

  describe('such a question, where the row says that a third medicine was stopped', () => {
    const both = (answer: VisitLineOut['answer'] = null) =>
      metformin({ paper: printed({ name: 'Glycomet', dose: '500 mg' }), answer })
    const asked = async () => {
      const page = open(visit({ lines: [both()] }))
      await screen.findByRole('button', { name: 'Save the note' })
      await page.user.click(summaryOf('met'))
      await page.user.click(button('Stopped'))
      page.set(visit({ seen: 's2', lines: [both(gave('stopped', 'Telma'))], left: 0 }))
      await read()
      return page
    }

    test('can be left out, and their answer stays', async () => {
      const { user, api } = await asked()
      expect(waitsText()).toContain('You tapped Stopped')
      expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
      await user.click(button('Leave it out'))
      expect(waitsText()).toBe('')
      expect(button('Save the note')).not.toHaveAttribute('aria-disabled', 'true')
      expect(writes(api.calls)).toEqual([])
      expect(summaryOf('met')).toHaveTextContent('Telma')
    })

    test('is not over when another name is to be typed', async () => {
      const { user } = await asked()
      await user.click(within(rowOf('met')).getByRole('button', { name: 'Another name' }))
      expect(waitsText()).toContain('You tapped Stopped')
      expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
    })

    test('takes one tap, in whichever of its forms it stands', async () => {
      const page = open(visit({ lines: [metformin()] }), (call) =>
        call.method === 'PUT' ? meanwhile : undefined,
      )
      const { user, set } = page
      await screen.findByRole('button', { name: 'Save the note' })
      await user.click(summaryOf('met'))
      await user.click(button('Stopped'))
      await pause()
      await user.click(within(rowOf('met')).getByRole('button', { name: 'Look again' }))
      await user.click(button('Add a medicine'))
      const add = document.querySelector<HTMLElement>('.visit-add')!
      await user.type(within(add).getByRole('textbox', { name: 'Name' }), 'Metformin')
      await user.click(within(add).getByRole('button', { name: 'Stopped' }))
      await user.clear(within(rowOf('met')).getByRole('textbox', { name: 'Name' }))
      set(visit({ seen: 's2', lines: [metformin({ answer: gave('stopped', 'Telma') })], left: 0 }))
      await read()
      expect(waitsText()).toContain('You tapped Stopped for Metformin')
      await user.click(button('Leave it out'))
      expect(waitsText()).toBe('')
    })
  })
})

test('words that are in the visit by a line are over in the form for a new medicine, too', async () => {
  const c1 = (answer: VisitLineOut['answer'] = null) =>
    line({
      ...{ key: 'c1', part: 'unplaced', state: null, heard: null, paper: null, answer },
      choices: [plain('nothing'), plain('typed'), plain('stopped'), plain('ask')],
    })
  let reply: Reply = sorry
  const { user } = open(visit({ lines: [c1()] }), ({ method }) =>
    method === 'GET' ? undefined : reply,
  )
  const stop = async (name: string) => {
    const [field] = rowOf('c1').querySelectorAll<HTMLInputElement>('.visit-form input')
    fireEvent.change(field!, { target: { value: name } })
    await user.click(within(rowOf('c1')).getByRole('button', { name: 'Use this' }))
    await pause()
  }
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('c1'))
  await user.click(button('A medicine to stop'))
  await stop('Atorvas')
  await user.click(button('Add a medicine'))
  const add = within(document.querySelector<HTMLElement>('.visit-add')!)
  fireEvent.change(add.getByRole('textbox', { name: 'Name' }), { target: { value: 'Atorvas' } })
  reply = meanwhile
  await user.click(add.getByRole('button', { name: 'Stopped' }))
  await pause()
  if (!isOpen('c1')) await user.click(summaryOf('c1'))
  reply = sorry
  await stop('Dolo')
  reply = { body: visit({ seen: 's2', lines: [c1(gave('stopped', 'Atorvas'))], left: 0 }) }
  await stop('Atorvas')
  const left = [...document.querySelectorAll<HTMLInputElement>('.visit-add input')]
  expect(left.map(({ value }) => value)).not.toContain('Atorvas')
})

describe('a form for a new medicine has one code for all its tries', () => {
  const codes = (calls: Call[]) =>
    calls
      .filter((c) => c.method === 'POST' && c.path.endsWith('/lines'))
      .map((c) => (c.body as { once?: string }).once)
  /** The Mac is away until `there` is set. */
  const away = (first: VisitOut, reply: (call: Call) => Reply | undefined = () => undefined) => {
    const mac = { away: true }
    const page = open(first, (call) =>
      mac.away && call.method !== 'GET' ? sorry : call.method === 'GET' ? undefined : reply(call),
    )
    return { ...page, mac }
  }
  const type = async (user: ReturnType<typeof userEvent.setup>, name: string, dose = '') => {
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), name)
    await user.clear(textbox('Strength'))
    if (dose !== '') await user.type(textbox('Strength'), dose)
  }

  test('the same when it is sent again, another for the next medicine', async () => {
    const there = visit({ seen: 's2', lines: [added('x', 'Aspirin')] })
    const { user, api, mac } = away(visit(), () => ({ body: there }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await type(user, 'Aspirin')
    await user.click(button('Taking it'))
    await screen.findAllByText(/was not saved/)
    mac.away = false
    await user.click(button('Taking it'))
    await screen.findByText('Added by hand')
    await user.click(button('Add a medicine'))
    await type(user, 'Dolo')
    await user.click(button('Taking it'))
    const [first, again, next] = codes(api.calls)
    expect(first).toMatch(/^[A-Za-z0-9-]{1,40}$/)
    expect(again).toBe(first)
    expect(next).toMatch(/^[A-Za-z0-9-]{1,40}$/)
    expect(next).not.toBe(first)
  })

  test('the same when the empty form was closed while its medicine was not in the visit', async () => {
    const { user, api } = away(visit({ lines: [strength()] }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await type(user, 'Dolo')
    await user.click(button('Taking it'))
    await pause()
    // The next words go to the row that they are, and the form is empty.
    fireEvent.change(textbox('Name'), { target: { value: 'Telma' } })
    await user.click(button('Taking it'))
    const opener = button('Add a medicine')
    expect(opener).toHaveAttribute('aria-expanded', 'false')
    for (let n = 0; n < 3; n += 1) await user.click(opener)
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    await user.type(form.getByRole('textbox', { name: 'Name' }), 'Dolo')
    await user.click(form.getByRole('button', { name: 'Stopped' }))
    await pause()
    const [first, again] = codes(api.calls)
    expect(again).toBe(first)
  })

  /** Aspirin was added and its reply lost; the visit could not be read since. */
  const corrected = async (dose: string, name = 'Aspirin') => {
    let first = true
    const page = open(visit(), (call) => {
      if (call.method === 'GET') return first ? undefined : { body: there() }
      if (call.method === 'POST' && first) return sorry
      return call.method === 'POST' ? meanwhile : undefined
    })
    const there = () =>
      visit({ seen: 's2', lines: [byForm(page.api.calls, added('x', 'Aspirin'))] })
    await page.user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await type(page.user, 'Aspirin')
    await page.user.click(button('Taking it'))
    await screen.findAllByText(/was not saved/)
    await type(page.user, name, dose)
    first = false
    await page.user.click(button('Taking it'))
    await screen.findByText('Added by hand')
    return page
  }

  test('with other words the first stands, and the page says what was not saved', async () => {
    const { user, api } = await corrected('75')
    expect(waitsText()).toContain('Your answer for Aspirin was not saved: Taking it, 75.')
    expect(screen.queryByText('This line was answered meanwhile.')).toBeNull()
    await user.click(button('Save the note'))
    expect(confirms(api.calls)).toEqual([])
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    // It is a row by now, and the words go on there.
    expect(within(rowOf('x')).getByRole('textbox', { name: 'Strength' })).toHaveValue('75')
    await user.click(within(rowOf('x')).getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls).at(-1)).toMatchObject({
      method: 'PUT',
      path: '/v1/visits/doc-visit/lines/x',
      body: { choice: 'typed', text: 'Aspirin', dose: '75' },
    })
  })

  test.each([
    ['Taking it', 'typed'],
    ['Stopped', 'stopped'],
  ])('"%s" once more goes to the row it is, not beside it', async (tap, choice) => {
    const { user, api } = await corrected('75')
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    await user.click(form.getByRole('button', { name: tap }))
    await pause()
    // The words stand there, with the button that was tapped, and are sent from there.
    expect(writes(api.calls)).toHaveLength(2)
    await user.click(within(rowOf('x')).getByRole('button', { name: 'Use this' }))
    expect(codes(api.calls)).toHaveLength(2)
    expect(writes(api.calls).at(-1)).toMatchObject({
      path: '/v1/visits/doc-visit/lines/x',
      body: { choice, text: 'Aspirin', dose: '75' },
    })
  })

  test('nor beside it where somebody else had changed its strength by then', async () => {
    const { user, api, set, mac } = away(visit(), () => meanwhile)
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await type(user, 'Aspirin')
    await user.click(button('Taking it'))
    await screen.findAllByText(/was not saved/)
    set(visit({ seen: 's2', lines: [byForm(api.calls, added('x', 'Aspirin', '150'))] }))
    await read()
    mac.away = false
    await user.click(button('Taking it'))
    await pause()
    expect(writes(api.calls)).toHaveLength(1)
    expect(summaryOf('x')).toHaveTextContent('Aspirin 150')
    expect(waitsText()).toContain('You typed Aspirin but did not use it.')
    await user.click(within(rowOf('x')).getByRole('button', { name: 'Use this' }))
    expect(codes(api.calls)).toHaveLength(1)
    expect(writes(api.calls).at(-1)).toMatchObject({ path: '/v1/visits/doc-visit/lines/x' })
  })

  test('words typed over the refused ones take their place', async () => {
    const { user } = await corrected('75')
    await user.type(textbox('Strength'), '0')
    expect(waitsText()).toContain('You typed Aspirin 750 but did not add it.')
    await user.click(button('Look again'))
    expect(within(rowOf('x')).getByRole('textbox', { name: 'Strength' })).toHaveValue('750')
    expect(waitsText()).not.toContain('75.')
  })

  test('nor beside it where the form added another one since', async () => {
    let answer: (r: Reply) => void = () => undefined
    const { user, api } = open(visit(), (call) =>
      call.method === 'POST' ? new Promise<Reply>((done) => (answer = done)) : undefined,
    )
    const land = async (...names: string[]) => {
      const lines = names.map((n, at) => ({ ...added(n, n), once: codes(api.calls)[at]! }))
      answer({ body: visit({ seen: names.join(), lines }) })
      await pause()
    }
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    const name = () => form.getByRole('textbox', { name: 'Name' })
    // Each time the next one is typed while the one before is on its way.
    await user.type(name(), 'Aspirin')
    await user.click(form.getByRole('button', { name: 'Taking it' }))
    fireEvent.change(name(), { target: { value: 'Dolo' } })
    await land('Aspirin')
    await user.click(form.getByRole('button', { name: 'Taking it' }))
    fireEvent.change(name(), { target: { value: 'Aspirin' } })
    const strengthOf = form.getByRole('textbox', { name: 'Strength' })
    fireEvent.change(strengthOf, { target: { value: '75' } })
    await land('Aspirin', 'Dolo')
    await user.click(form.getByRole('button', { name: 'Taking it' }))
    expect(writes(api.calls)).toHaveLength(2)
    await user.click(within(rowOf('Aspirin')).getByRole('button', { name: 'Use this' }))
    expect(codes(api.calls)).toHaveLength(2)
    expect(writes(api.calls).at(-1)).toMatchObject({
      path: '/v1/visits/doc-visit/lines/Aspirin',
      body: { text: 'Aspirin', dose: '75' },
    })
  })

  /** "Dolo 500" was sent and landed, its reply was lost, and "Dolo 650" was refused. What stands in the
   * form then is about Dolo, and about no other medicine that was added by hand. */
  const refusedAdd = async (first: VisitLineOut[]) => {
    let now = visit({ lines: first })
    const replies: Reply[] = [sorry, meanwhile]
    const page = open(now, (call) => {
      if (call.method === 'GET') return { body: now }
      const reply = replies.shift() ?? sorry
      if (reply === meanwhile)
        now = visit({
          seen: 's2',
          lines: [...first, byForm(page.api.calls, added('dolo', 'Dolo', '500'))],
        })
      return reply
    })
    const { user, api } = page
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    const add = async (name: string, dose: string, tap: string) => {
      for (const [label, value] of Object.entries({ Name: name, Strength: dose }))
        fireEvent.change(form.getByRole('textbox', { name: label }), { target: { value } })
      await user.click(form.getByRole('button', { name: tap }))
      await pause()
    }
    await add('Dolo', '500', 'Taking it')
    await add('Dolo', '650', 'Taking it')
    expect(writes(api.calls)).toHaveLength(2)
    const comes = async (more: VisitLineOut) => {
      now = visit({ seen: 's3', lines: [...now.lines, more] })
      await read()
    }
    return { ...page, add, comes, sent: () => writes(api.calls).slice(2) }
  }
  const rosuvas = () => ({ ...added('r', 'Rosuvas'), answer: gave('stopped', 'Rosuvas', '10') })

  test.each(['before', 'after'])(
    'a stop that was added by hand %s the refusal is not the medicine of the form',
    async (when) => {
      const { add, comes, sent } = await refusedAdd(when === 'before' ? [rosuvas()] : [strength()])
      if (when === 'after') await comes(rosuvas())
      // Led to that row, "Rosuvas 20" would be one tap from ending its stop.
      await add('Rosuvas', '20', 'Taking it')
      expect(rowOf('r').querySelector('details')).not.toHaveAttribute('open')
      expect(sent()).toMatchObject([
        {
          path: '/v1/visits/doc-visit/lines',
          body: { choice: 'typed', text: 'Rosuvas', dose: '20' },
        },
      ])
    },
  )

  test('nor is one that has a row of its own already: the first row is shown', async () => {
    const taken = strength({ answer: { ...gave('typed', 'Telma'), dose: null } })
    const { add, sent } = await refusedAdd([taken, added('t', 'Telma')])
    await add('Telma', '40', 'Taking it')
    expect(sent()).toEqual([])
    expect(rowOf('telma').querySelector('details')).toHaveAttribute('open')
    expect(within(rowOf('telma')).getByRole('textbox', { name: 'Strength' })).toHaveValue('40')
  })

  test('but Dolo is: the other strength of it goes to its row', async () => {
    const { add, sent } = await refusedAdd([strength()])
    await add('Dolo', '650', 'Taking it')
    expect(sent()).toEqual([])
    expect(within(rowOf('dolo')).getByRole('textbox', { name: 'Strength' })).toHaveValue('650')
  })

  test('another medicine in the same form is refused once, then sent as its own', async () => {
    const { user, api } = await corrected('', 'Dolo')
    expect(waitsText()).toContain('Your answer for Dolo was not saved: Taking it.')
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    expect(textbox('Name')).toHaveValue('Dolo')
    await user.click(button('Taking it'))
    const [first, second, third] = codes(api.calls)
    expect(second).toBe(first)
    expect(third).not.toBe(first)
  })

  test('a form that was emptied and closed is another one when it opens', async () => {
    const { user, api } = away(visit())
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await type(user, 'Aspirin')
    await user.click(button('Taking it'))
    await screen.findAllByText(/was not saved/)
    await user.clear(textbox('Name'))
    await user.click(button('Add a medicine'))
    await user.click(button('Add a medicine'))
    await type(user, 'Dolo')
    await user.click(button('Taking it'))
    const [first, next] = codes(api.calls)
    expect(next).not.toBe(first)
  })

  test('"Add Ecosprin" on a line keeps its own through "Look again"', async () => {
    const row = unsettled({ answer: gave('nothing') })
    const { user, api } = away(visit({ lines: [row] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(summaryOf('l'))
    await user.click(button('Add Ecosprin, stopped'))
    await pause()
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    await user.click(summaryOf('l'))
    await user.click(button('Add Ecosprin, stopped'))
    const [first, again] = codes(api.calls)
    expect(first).toMatch(/^[A-Za-z0-9-]{1,40}$/)
    expect(again).toBe(first)
  })
})

describe('the form for a new medicine never answers a row that is there', () => {
  const row = (text: string, choice: 'typed' | 'stopped', dose: string | null = null) => ({
    ...added(`row-${text}`, text),
    answer: gave(choice, text, dose),
  })
  /** Aspirin was sent and its reply lost; the Mac has it, and by now `lines` stand there. */
  const lost = async (lines: VisitLineOut[], tap = 'Taking it') => {
    let first = true
    // The one that was sent shows its code, whatever it says by now.
    const own = (of: VisitLineOut[]) =>
      of.map((l) => (l.answer!.text === 'Aspirin' ? byForm(page.api.calls, l) : l))
    let now = visit()
    const page = open(visit(), (call) => {
      if (first) return call.method === 'GET' ? undefined : sorry
      if (call.path.endsWith('/confirm')) return { body: savedWith({}) }
      if (call.method === 'POST') {
        // The code of the first one is used up.
        const { choice, text, dose, once } = call.body as Record<string, string>
        if (once === byForm(page.api.calls, line()).once) return meanwhile
        const more = { ...row(text!, choice as 'typed', dose ?? null), key: 'new', once: once! }
        now = visit({ seen: 's3', lines: [...now.lines, more] })
      }
      if (call.method === 'PUT') {
        const body = call.body as { choice: 'typed' | 'stopped'; text: string; dose?: string }
        const put = row(body.text, body.choice, body.dose ?? null)
        now = visit({
          seen: 's3',
          lines: now.lines.map((l) =>
            call.path.endsWith(`/${l.key}`) ? { ...put, once: l.once } : l,
          ),
        })
      }
      return { body: now }
    })
    const { user, api } = page
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    await user.type(textbox('Name'), 'Aspirin')
    await user.click(button(tap))
    await screen.findAllByText(/was not saved/)
    now = visit({ seen: 's2', lines: own(lines) })
    first = false
    const puts = () => writes(api.calls).filter((c) => c.method === 'PUT')
    /** Taps in the form for a new medicine. */
    const add = async (name = 'Taking it') => {
      await user.click(form.getByRole('button', { name }))
      await pause()
    }
    const isFree = async () => {
      await user.click(button('Save the note'))
      await pause()
      return confirms(api.calls).length === 1
    }
    const there = async (then: VisitLineOut[]) => {
      now = visit({ seen: 's2b', lines: own(then) })
      await read()
    }
    return { ...page, form, puts, add, isFree, there }
  }
  /** What stands in the open form of a row, with its last button. */
  const formOf = (key: string) => {
    const at = rowOf(key).querySelector<HTMLElement>('.visit-form')!
    const fields = [...at.querySelectorAll('input')].map((input) => input.value)
    return { fields, send: at.querySelector<HTMLElement>('button[type=submit]')! }
  }

  test.each([
    ['gave it a strength', row('Aspirin', 'typed', '150'), 'Aspirin 150'],
    ['stopped it', row('Aspirin', 'stopped'), 'Stopped'],
  ])('somebody else %s, and the refused "Add" is tapped again', async (_what, theirs, says) => {
    const { puts, add, isFree } = await lost([theirs])
    await add()
    await add()
    expect(puts()).toEqual([])
    expect(summaryOf('row-Aspirin')).toHaveTextContent(says)
    expect(isOpen('row-Aspirin')).toBe(true)
    expect(formOf('row-Aspirin').fields).toEqual(['Aspirin', ''])
    expect(waitsText()).toContain('You typed Aspirin but did not use it.')
    expect(await isFree()).toBe(false)
  })

  test('what somebody else added is never its row: another strength of it is a line', async () => {
    const theirs = row('Telma', 'stopped', '40')
    const { user, api, puts, add, isFree } = await lost([row('Aspirin', 'typed'), theirs])
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), 'Telma')
    await user.type(textbox('Strength'), '80')
    await add()
    expect(waitsText()).toContain('Your answer for Telma was not saved: Taking it, 80.')
    await add()
    expect(puts()).toEqual([])
    expect(writes(api.calls).at(-1)).toMatchObject({
      path: '/v1/visits/doc-visit/lines',
      body: { choice: 'typed', text: 'Telma', dose: '80' },
    })
    expect(isOpen('row-Telma')).toBe(false)
    expect(summaryOf('row-Telma')).toHaveTextContent('Stopped')
    expect(summaryOf('new')).toHaveTextContent('Telma 80')
    expect(waitsText()).toBe('')
    expect(await isFree()).toBe(true)
  })

  test('somebody else stopped it, and that was on the page', async () => {
    const { user, puts, add, isFree, there } = await lost([row('Aspirin', 'typed')])
    await user.type(textbox('Strength'), '75')
    await read()
    await there([row('Aspirin', 'stopped')])
    await add()
    expect(puts()).toEqual([])
    expect(summaryOf('row-Aspirin')).toHaveTextContent('Stopped')
    expect(formOf('row-Aspirin').fields).toEqual(['Aspirin', '75'])
    expect(waitsText()).toContain('You typed Aspirin 75 but did not use it.')
    expect(await isFree()).toBe(false)
  })

  test.each([
    ['a stop', 'Stopped', '', { choice: 'stopped', text: 'Aspirin' }],
    ['a taking', 'Taking it', '', { choice: 'typed', text: 'Aspirin' }],
    ['a strength', 'Taking it', '75', { choice: 'typed', text: 'Aspirin', dose: '75' }],
  ])('one person alone saves %s with one more tap there', async (_what, tap, dose, body) => {
    // It was sent the other way round, but for the strength.
    const before = tap === 'Stopped' || dose !== '' ? 'typed' : 'stopped'
    const { user, puts, add, isFree } = await lost(
      [row('Aspirin', before)],
      before === 'typed' ? 'Taking it' : 'Stopped',
    )
    if (dose !== '') await user.type(textbox('Strength'), dose)
    await add(tap)
    await add(tap)
    expect(puts()).toEqual([])
    await user.click(formOf('row-Aspirin').send)
    await pause()
    expect(puts()).toHaveLength(1)
    expect(puts()[0]).toMatchObject({ path: '/v1/visits/doc-visit/lines/row-Aspirin', body })
    expect(waitsText()).toBe('')
    expect(await isFree()).toBe(true)
  })

  test.each([
    ['75', 'You typed Aspirin 75, stopped, but did not use it.'],
    ['', 'You typed Aspirin, stopped, but did not use it.'],
  ])(
    'words that wait for a stop there say so when another row is open: "%s"',
    async (dose, says) => {
      const { user, puts, add, isFree } = await lost([
        row('Aspirin', 'typed'),
        row('Telma', 'typed'),
      ])
      if (dose !== '') await user.type(textbox('Strength'), dose)
      await add('Stopped')
      await add('Stopped')
      await user.click(summaryOf('row-Telma'))
      expect(isOpen('row-Aspirin')).toBe(false)
      expect(summaryOf('row-Aspirin')).toHaveTextContent('Taking it')
      expect(waitsText()).toContain(says)
      expect(button('Save the note')).toHaveAccessibleDescription(says)
      expect(puts()).toEqual([])
      expect(await isFree()).toBe(false)
    },
  )

  test('they do not write over other words in the form of the row: one after the other', async () => {
    const { user, puts, add, isFree } = await lost([row('Aspirin', 'typed')])
    await user.type(textbox('Strength'), '75')
    await read()
    await user.click(summaryOf('row-Aspirin'))
    await user.click(within(rowOf('row-Aspirin')).getByRole('button', { name: 'Something else' }))
    await user.type(rowOf('row-Aspirin').querySelectorAll('input')[1]!, '150')
    await add()
    expect(formOf('row-Aspirin').fields).toEqual(['Aspirin', '150'])
    expect(waitsText()).toContain('You typed 150 for Aspirin but did not use it.')
    expect(waitsText()).toContain('You typed Aspirin 75 but did not add it.')
    await user.click(formOf('row-Aspirin').send)
    await pause()
    expect(waitsText()).toContain('You typed Aspirin 75 but did not add it.')
    expect(await isFree()).toBe(false)
    await add()
    expect(formOf('row-Aspirin').fields).toEqual(['Aspirin', '75'])
    await user.click(formOf('row-Aspirin').send)
    await pause()
    expect(puts().map((c) => (c.body as { dose?: string }).dose)).toEqual(['150', '75'])
    expect(await isFree()).toBe(true)
  })

  test('where the row says just that by now, nothing waits and the form is empty', async () => {
    const { user, form, puts, add, isFree, there } = await lost([row('Aspirin', 'typed')])
    await user.type(textbox('Strength'), '75')
    await read()
    await there([row('Aspirin', 'stopped', '75')])
    expect(waitsText()).toContain('You typed Aspirin 75')
    await add('Stopped')
    expect(puts()).toEqual([])
    expect(waitsText()).toBe('')
    expect(form.queryByRole('textbox', { name: 'Name' })).toBeNull()
    expect(await isFree()).toBe(true)
  })
})

describe('a visit of which little was understood', () => {
  const words =
    'Arca understood 3 of 9 lines of this visit. It understands English only, so medicines may be missing.'
  const few = { lines_said: 9, lines_heard: 3, mostly_unheard: true, mostly_unheard_words: words }

  test.each([
    ['to check', () => visit({ ...few, lines: [strength()], left: 1 })],
    ['saved', () => ({ ...savedWith({ name: 'Telma' }), ...few })],
  ])('says so in the words of the Mac, before the medicines: %s', async (_, first) => {
    open(first())
    const sentence = await screen.findByText(words)
    const paper = document.querySelector('.visit-against')!
    for (const el of [paper, screen.getByRole('heading', { name: 'Medicines' })])
      expect(sentence.compareDocumentPosition(el)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  test('and nothing of its own where the Mac has no sentence', async () => {
    open(visit({ ...few, mostly_unheard_words: null, lines: [strength()], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    expect(document.body.textContent).not.toMatch(/understood|3 of 9/)
  })
})

describe('the form for a new medicine waits for an "Add" on a line', () => {
  /** "Add Clopidogrel" is tapped at a line that holds another answer, then the form is filled in. */
  const both = async (reply: () => Reply | Promise<Reply>, name = 'Clopidogrel', dose = '') => {
    const row = unsettled({ answer: gave('stopped', 'Ecosprin') })
    const page = open(visit({ lines: [row] }), (call) =>
      call.method === 'POST' ? reply() : undefined,
    )
    const { user } = page
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(summaryOf('l'))
    await user.click(button('Add a medicine'))
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    await user.type(form.getByRole('textbox', { name: 'Name' }), name)
    if (dose !== '') await user.type(form.getByRole('textbox', { name: 'Strength' }), dose)
    await user.click(button('Add Clopidogrel'))
    await pause()
    const posts = () => writes(page.api.calls).filter((c) => c.method === 'POST')
    const after = (seen: string) =>
      visit({ seen, lines: [byForm(page.api.calls, added('x', 'Clopidogrel')), row] })
    return { ...page, form, posts, after }
  }
  const slow = () => {
    let answer: (r: Reply) => void = () => undefined
    return {
      wait: () => new Promise<Reply>((done) => (answer = done)),
      land: (r: Reply) => answer(r),
    }
  }

  test('while it is on its way, and is done with it when it says the same', async () => {
    const mac = slow()
    const { user, form, posts, after } = await both(mac.wait)
    expect(form.getByRole('button', { name: 'Taking it' })).toHaveAttribute('aria-disabled', 'true')
    await user.click(form.getByRole('button', { name: 'Taking it' }))
    mac.land({ body: after('s2') })
    await pause()
    expect(posts()).toHaveLength(1)
    expect(waitsText()).toBe('')
    expect(form.queryByRole('textbox', { name: 'Name' })).toBeNull()
  })

  test('and goes on at its row with another strength', async () => {
    const mac = slow()
    const { user, api, form, posts, after } = await both(mac.wait, 'Clopidogrel', '75')
    mac.land({ body: after('s2') })
    await pause()
    await user.click(form.getByRole('button', { name: 'Taking it' }))
    expect(writes(api.calls)).toHaveLength(1)
    await user.click(within(rowOf('x')).getByRole('button', { name: 'Use this' }))
    expect(posts()).toHaveLength(1)
    expect(writes(api.calls).at(-1)).toMatchObject({
      path: '/v1/visits/doc-visit/lines/x',
      body: { choice: 'typed', text: 'Clopidogrel', dose: '75' },
    })
  })

  test.each(['Taking it', 'Stopped'])(
    'and "%s" leads to it where its reply was lost',
    async (tap) => {
      const { user, form, posts } = await both(() => sorry)
      await user.click(form.getByRole('button', { name: tap }))
      expect(posts()).toHaveLength(1)
      const waits = document.activeElement!.closest('.visit-lost')!
      expect(waits).toHaveTextContent('Your answer for Clopidogrel was not saved: Taking it.')
      // What was tapped here is not lost by that.
      expect(waitsText()).toContain(
        tap === 'Stopped' ? 'You typed Clopidogrel, stopped,' : 'You typed Clopidogrel but',
      )
    },
  )

  test('another medicine does not wait for one that was lost', async () => {
    const { user, form, posts } = await both(() => sorry, 'Dolo')
    await user.click(form.getByRole('button', { name: 'Taking it' }))
    expect(posts()).toHaveLength(2)
  })

  /** The other way round: the form's own was sent and lost, then "Add Clopidogrel" at the line. */
  const formFirst = async (name = 'Clopidogrel', isRead = true) => {
    const row = unsettled({ answer: gave('stopped', 'Ecosprin') })
    let sent = false
    const page = open(visit({ lines: [row] }), (call) => {
      if (call.method === 'GET') return sent && !isRead ? sorry : undefined
      sent = true
      return sorry
    })
    const { user, api } = page
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to take'))
    await user.type(textbox('Name'), 'Clopidogrel')
    await user.click(summaryOf('l'))
    await user.click(button('Add a medicine'))
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    await user.type(form.getByRole('textbox', { name: 'Name' }), name)
    await user.click(form.getByRole('button', { name: 'Stopped' }))
    await pause()
    const posts = () => writes(api.calls).filter((c) => c.method === 'POST')
    return { ...page, form, posts }
  }

  test('and "Add" on a line leads to the form where the reply of that was lost', async () => {
    const { user, posts } = await formFirst()
    await user.click(button('Add Clopidogrel'))
    await pause()
    expect(posts()).toHaveLength(1)
    expect(document.activeElement!.closest('.visit-lost')).toHaveTextContent(
      'Your answer for Clopidogrel was not saved: Stopped.',
    )
    // What was typed at the line stays, with its button.
    expect(waitsText()).toContain('You typed Clopidogrel')
    expect(button('Add Clopidogrel')).toBeInTheDocument()
  })

  test('also where the form says something else by now and the visit was not read', async () => {
    const { user, posts, form } = await formFirst('Clopidogrel', false)
    fireEvent.change(form.getByRole('textbox', { name: 'Name' }), { target: { value: 'Dolo' } })
    await user.click(button('Add Clopidogrel'))
    await pause()
    expect(posts()).toHaveLength(1)
  })

  test('but not where the form had sent another medicine', async () => {
    const { user, posts } = await formFirst('Dolo')
    await user.click(button('Add Clopidogrel'))
    await pause()
    expect(posts()).toHaveLength(2)
  })
})

describe('a new form with the name of a row that is there', () => {
  const telma = (
    key: string,
    dose: string,
    answer: VisitLineOut['answer'] = gave('paper', 'Telma', `${dose} mg`),
  ) =>
    strength({
      ...{ key, needs: false, state: 'same', why: [], answer },
      ...{ paper: printed({ dose: `${dose} mg` }), heard: said({ doses: [dose] }) },
    })
  const start = async (lines: VisitLineOut[], name: string, dose = '') => {
    const page = open(visit({ lines }), (call) =>
      call.path.endsWith('/confirm')
        ? { body: savedWith({}) }
        : call.method === 'GET'
          ? undefined
          : { body: visit({ seen: 's2', lines: [...lines, added('new', name, dose || null)] }) },
    )
    const { user, api } = page
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    const add = async (tap: string) => {
      await user.click(form.getByRole('button', { name: tap }))
      await pause()
    }
    await user.type(form.getByRole('textbox', { name: 'Name' }), name)
    if (dose !== '') await user.type(form.getByRole('textbox', { name: 'Strength' }), dose)
    const isFree = async () => {
      await user.click(button('Save the note'))
      await pause()
      return confirms(api.calls).length === 1
    }
    return { ...page, form, add, isFree }
  }
  const fields = (key: string) =>
    [...rowOf(key).querySelectorAll<HTMLInputElement>('.visit-form input')].map((i) => i.value)

  test.each([
    ['no strength', '', {}],
    ['the strength of the row', '40', { dose: '40' }],
  ])('a stop with %s is asked at the row', async (_, dose, sent) => {
    const { user, api, add, isFree } = await start([telma('a', '40')], 'telma', dose)
    await add('Stopped')
    expect(writes(api.calls)).toEqual([])
    expect(isOpen('a')).toBe(true)
    expect(fields('a')).toEqual(['telma', dose])
    expect(rowOf('a')).toContainElement(document.activeElement as HTMLElement)
    expect(await isFree()).toBe(false)
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    const { path, body } = writes(api.calls)[0]!
    expect(path).toBe('/v1/visits/doc-visit/lines/a')
    expect(body).toEqual({ choice: 'stopped', text: 'telma', ...sent, shown: expect.anything() })
  })

  test('a row that says it already is shown, and nothing waits', async () => {
    const { api, form, add, isFree } = await start([telma('a', '40')], 'Telma')
    await add('Taking it')
    expect(writes(api.calls)).toEqual([])
    expect(isOpen('a')).toBe(true)
    expect(summaryOf('a')).toHaveFocus()
    expect(form.queryByRole('textbox', { name: 'Name' })).toBeNull()
    expect(waitsText()).toBe('')
    expect(await isFree()).toBe(true)
  })

  test('and only what was sent for another medicine is left to say', async () => {
    const { user, form, add } = await start([telma('a', '40')], 'Dolo')
    // The Mac does not take it.
    stubApi((call) =>
      call.method === 'GET' ? { body: visit({ lines: [telma('a', '40')] }) } : sorry,
    )
    await add('Taking it')
    const name = form.getByRole('textbox', { name: 'Name' })
    fireEvent.change(name, { target: { value: 'Telma' } })
    expect(waitsText()).toContain('You typed Telma but did not add it.')
    await add('Taking it')
    expect(isOpen('a')).toBe(true)
    expect(waitsText()).not.toContain('Telma')
    expect(waitsText()).toContain('Your answer for Dolo was not saved: Taking it.')
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    expect(textbox('Name')).toHaveValue('Dolo')
  })

  test('"Taking it" does not end a stop: its words wait at the row', async () => {
    const stopped = telma('a', '40', gave('stopped', 'Telma', '40 mg'))
    const { api, add, isFree } = await start([stopped], 'Telma')
    await add('Taking it')
    expect(writes(api.calls)).toEqual([])
    expect(fields('a')).toEqual(['Telma', ''])
    expect(waitsText()).toContain('You typed Telma but did not use it.')
    expect(await isFree()).toBe(false)
  })

  test('another strength is another medicine', async () => {
    const { api, add } = await start([telma('a', '40')], 'Telma', '80')
    await add('Taking it')
    expect(writes(api.calls)).toHaveLength(1)
    expect(writes(api.calls)[0]).toMatchObject({
      path: '/v1/visits/doc-visit/lines',
      body: { choice: 'typed', text: 'Telma', dose: '80' },
    })
  })

  test('a row with an answer has the strength of its answer, else any that was seen', async () => {
    const both = { heard: said({ doses: ['80'] }), paper: printed() }
    const taken = strength({ ...both, key: 'a', answer: gave('paper', 'Telma', '40 mg') })
    const { api, add } = await start([taken], 'Telma', '80')
    await add('Taking it')
    expect(writes(api.calls)).toHaveLength(1)
    clearHeld()
    document.body.replaceChildren()
    const next = await start([strength({ ...both, key: 'a' })], 'Telma', '80')
    await next.add('Taking it')
    expect(writes(next.api.calls)).toEqual([])
    expect(fields('a')).toEqual(['Telma', '80'])
  })

  test.each([
    ['50 mcg', '50'],
    ['40 mg/12.5 mg', '40/12.5'],
    ['1000 mg', '1 g'],
    ['60000 IU', '60000'],
  ])('printed %s and typed %s are one strength', async (dose, typed) => {
    const row = { ...telma('a', ''), paper: printed({ dose }), heard: null }
    const taken = { ...row, answer: gave('paper', 'Telma', dose) }
    const { api, add } = await start([taken], 'Telma', typed)
    await add('Stopped')
    expect(writes(api.calls)).toEqual([])
    expect(isOpen('a')).toBe(true)
  })

  test('in another unit it is another strength', async () => {
    const row = { ...telma('a', ''), paper: printed({ dose: '50 mcg' }), heard: null }
    const taken = { ...row, answer: gave('paper', 'Telma', '50 mcg') }
    const { api, add } = await start([taken], 'Telma', '50 mg')
    await add('Stopped')
    expect(writes(api.calls)[0]).toMatchObject({ body: { choice: 'stopped', dose: '50 mg' } })
  })

  // The recording has a strength as it was said, in figures or in words.
  const spoken = (dose: string, answer = gave('heard', 'Telma', dose)) =>
    strength({
      ...{ key: 'a', needs: false, state: 'only_heard', why: [], answer },
      ...{ paper: null, heard: said({ doses: [dose] }) },
    })

  test.each([
    ['answered', spoken('forty')],
    ['open', { ...spoken('forty mg'), answer: null, needs: true }],
  ])('a strength heard in words is the same strength: %s', async (_, telmaForty) => {
    const { api, add } = await start([telmaForty], 'Telma', '40')
    await add('Taking it')
    expect(writes(api.calls)).toEqual([])
    expect(isOpen('a')).toBe(true)
  })

  test('and beside it another strength is still another medicine', async () => {
    const { api, add } = await start([spoken('forty')], 'Telma', '80')
    await add('Taking it')
    expect(writes(api.calls)[0]).toMatchObject({ body: { choice: 'typed', dose: '80' } })
  })

  // "Stop the forty or eighty", answered "Stopped": the row does not say which.
  const unsaid = (choice: 'stopped' | 'typed') =>
    strength({
      ...{ key: 'a', needs: false, state: 'close', why: ['doses'], paper: printed() },
      ...{ heard: said({ doses: ['40', '80'] }), answer: gave(choice, 'Telma') },
    })

  test('words that go to a row a second time stand in its form, though they were emptied there', async () => {
    const page = await start([{ ...unsaid('stopped'), answer: null }], 'Telma')
    await page.add('Stopped')
    for (const field of rowOf('a').querySelectorAll<HTMLInputElement>('.visit-form input'))
      await page.user.clear(field)
    await page.user.click(button('Add a medicine'))
    const add = document.querySelector<HTMLElement>('.visit-add')!
    await page.user.type(within(add).getByRole('textbox', { name: 'Name' }), 'Telma')
    await page.user.click(within(add).getByRole('button', { name: 'Stopped' }))
    expect(fields('a')).toEqual(['Telma', ''])
  })

  test('a stop with a strength is not said by a row that is stopped without one', async () => {
    const { user, api, add, isFree } = await start([unsaid('stopped')], 'Telma', '40')
    await add('Stopped')
    expect(fields('a')).toEqual(['Telma', '40'])
    expect(waitsText()).toContain('You typed Telma 40, stopped, but did not use it.')
    expect(await isFree()).toBe(false)
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls)).toMatchObject([
      {
        path: '/v1/visits/doc-visit/lines/a',
        body: { choice: 'stopped', text: 'Telma', dose: '40' },
      },
    ])
  })

  test('nor a strength that is taken: it goes on in the form of that row', async () => {
    const { api, add, isFree } = await start([unsaid('typed')], 'Telma', '40')
    await add('Taking it')
    expect(writes(api.calls)).toEqual([])
    expect(fields('a')).toEqual(['Telma', '40'])
    expect(waitsText()).toContain('You typed Telma 40 but did not use it.')
    expect(await isFree()).toBe(false)
  })

  test.each([
    ['the first of two', '', 'a'],
    ['the one with its strength', '80', 'b'],
  ])('it leads to %s', async (_, dose, to) => {
    const { api, add } = await start([telma('a', '40'), telma('b', '80')], 'Telma', dose)
    await add('Stopped')
    expect(writes(api.calls)).toEqual([])
    expect(isOpen(to)).toBe(true)
    expect(fields(to)).toEqual(['Telma', dose])
  })

  test('a row without a strength takes the one that was typed', async () => {
    const dolo = strength({
      ...{ key: 'a', needs: false, paper: null, state: 'only_heard', why: [] },
      ...{ heard: said({ name: 'Dolo' }), answer: gave('heard', 'Dolo') },
    })
    const { api, add } = await start([dolo], 'Dolo', '650')
    await add('Taking it')
    expect(writes(api.calls)).toEqual([])
    expect(fields('a')).toEqual(['Dolo', '650'])
  })

  test('and so it does with a stop', async () => {
    const dolo = strength({
      ...{ key: 'a', needs: false, paper: null, state: 'only_heard', why: [] },
      ...{ heard: said({ name: 'Dolo' }), answer: gave('heard', 'Dolo') },
    })
    const { user, api, add } = await start([dolo], 'Dolo', '650')
    await add('Stopped')
    expect(writes(api.calls)).toEqual([])
    expect(fields('a')).toEqual(['Dolo', '650'])
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls)[0]).toMatchObject({
      path: '/v1/visits/doc-visit/lines/a',
      body: { choice: 'stopped', text: 'Dolo', dose: '650' },
    })
  })

  test('a form for a stop says that it is one, a form for what is taken does not', async () => {
    const heard = unsettled({ key: 'a', words: 'Stop the Ecosprin.', about: null })
    const { user } = await start([heard], 'Dolo')
    await user.click(summaryOf('a'))
    const row = within(rowOf('a'))
    await user.click(row.getByRole('button', { name: 'A medicine to stop' }))
    const which = row.getByRole('group', { name: 'Which one was stopped?' })
    expect(within(which).getAllByRole('textbox')).toHaveLength(2)
    expect(within(which).getByRole('button', { name: 'Use this' })).toBeVisible()
    await user.click(row.getByRole('button', { name: 'A medicine to take' }))
    expect(row.queryByRole('group', { name: 'Which one was stopped?' })).toBeNull()
    expect(row.getAllByRole('textbox')).toHaveLength(2)
  })

  test('once the added row is taken out, the next strength is not led to another row', async () => {
    const lines = [telma('a', '40')]
    const calls: Call[] = []
    const { user, set } = open(visit({ lines }), (call) => {
      if (call.method === 'GET') return undefined
      calls.push(call)
      return calls.length === 1 ? sorry : { body: visit({ seen: 's4', lines }) }
    })
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Telma')
    await user.type(textbox('Strength'), '20')
    await user.click(button('Taking it'))
    await pause()
    // The reply was lost, and more was typed before the visit showed the row.
    fireEvent.change(textbox('Strength'), { target: { value: '80' } })
    set(visit({ seen: 's2', lines: [...lines, byForm(calls, added('new', 'Telma', '20'))] }))
    await read()
    set(visit({ seen: 's3', lines }))
    await read()
    await user.click(button('Taking it'))
    await pause()
    expect(calls[1]).toMatchObject({
      path: '/v1/visits/doc-visit/lines',
      body: { text: 'Telma', dose: '80' },
    })
  })

  test('nor to one that somebody else added after it', async () => {
    const lines = [telma('a', '80')]
    const { user, api, set } = open(visit({ lines }), ({ method }) =>
      method === 'GET' ? undefined : sorry,
    )
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Telma')
    await user.type(textbox('Strength'), '20')
    await user.click(button('Taking it'))
    await pause()
    fireEvent.change(textbox('Strength'), { target: { value: '80' } })
    set(visit({ seen: 's2', lines: [...lines, byForm(api.calls, added('new', 'Telma', '20'))] }))
    await read()
    set(visit({ seen: 's3', lines }))
    await read()
    set(visit({ seen: 's4', lines: [...lines, added('other', 'Telma')] }))
    await read()
    await user.click(button('Taking it'))
    await pause()
    // The prescription has Telma 80.
    expect([isOpen('a'), isOpen('other')]).toEqual([true, false])
  })

  test('they do so after a try for another medicine, too', async () => {
    const calls: Call[] = []
    const { user, set } = open(visit({ lines: [] }), (call) => {
      if (call.method === 'GET') return undefined
      calls.push(call)
      return calls.length === 1 ? sorry : meanwhile
    })
    const type = (name: string, dose: string) => {
      fireEvent.change(textbox('Name'), { target: { value: name } })
      fireEvent.change(textbox('Strength'), { target: { value: dose } })
    }
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    type('Telma', '85')
    await user.click(button('Stopped'))
    await pause()
    // The Mac has it, and the reply was lost. Its code is used up, so the next one is refused.
    const mine = { ...added('new', 'Telma'), answer: gave('stopped', 'Telma', '85') }
    set(visit({ seen: 's2', lines: [byForm(calls, mine)] }))
    type('Clopidogrel', '')
    await user.click(button('Taking it'))
    await pause()
    type('Telma', '20')
    await user.click(button('Stopped'))
    await pause()
    expect(calls).toHaveLength(2)
    expect(isOpen('new')).toBe(true)
    expect(fields('new')).toEqual(['Telma', '20'])
  })

  test('more words for a medicine that the form had added go to its row, also after a refusal', async () => {
    const calls: Call[] = []
    const { user, set } = open(visit({ lines: [] }), (call) => {
      if (call.method === 'GET') return undefined
      calls.push(call)
      return calls.length === 1 ? sorry : meanwhile
    })
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Telma')
    await user.type(textbox('Strength'), '20')
    await user.click(button('Taking it'))
    await pause()
    // The reply was lost, though the Mac has it. The person goes on in the form.
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    set(visit({ seen: 's2', lines: [byForm(calls, added('new', 'Telma', '20'))] }))
    await read()
    fireEvent.change(textbox('Strength'), { target: { value: '75' } })
    await user.click(button('Taking it'))
    await pause()
    await user.click(button('Taking it'))
    await pause()
    expect(calls).toHaveLength(2)
    expect(isOpen('new')).toBe(true)
    expect(fields('new')).toEqual(['Telma', '75'])
  })

  test('in the form for a new medicine a stop whose strength was emptied is another one', async () => {
    const { user, add } = await start([telma('a', '40')], 'Pan', '20')
    stubApi((call) =>
      call.method === 'POST' ? sorry : { body: visit({ lines: [telma('a', '40')] }) },
    )
    await add('Stopped')
    await pause()
    await user.clear(textbox('Strength'))
    // What the form says now stands in place of what was sent from it.
    expect(waitsText()).toContain('You typed Pan, stopped, but did not add it.')
    expect(waitsText()).not.toContain('20')
  })

  test('a line that was not understood takes a stop with its strength, too', async () => {
    const stopIt = unsettled({ key: 'a', words: 'Stop the Ecosprin.', about: null })
    const { user, api } = await start([stopIt], 'Dolo')
    await user.click(summaryOf('a'))
    await user.click(within(rowOf('a')).getByRole('button', { name: 'A medicine to stop' }))
    expect(fields('a')).toEqual(['', ''])
    await user.type(rowOf('a').querySelectorAll('.visit-form input')[0]!, 'Ecosprin')
    await user.type(rowOf('a').querySelectorAll('.visit-form input')[1]!, '75')
    expect(waitsText()).toContain('Ecosprin 75, stopped')
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls)[0]).toMatchObject({
      path: '/v1/visits/doc-visit/lines/a',
      body: { choice: 'stopped', text: 'Ecosprin', dose: '75' },
    })
  })

  // One row, one answer: on it "Telma 40, stopped" would leave the printed 80 without any.
  const split = (given: Partial<VisitLineOut> = {}) =>
    strength({
      ...{ key: 'a', heard: said({ doses: ['40'], change: 'stopped' }) },
      ...{ paper: printed({ dose: '80 mg' }), ...given },
    })

  test.each(['40', '80', '80 mg'])(
    'a stop of %s, one of the two strengths of a row, is a medicine of its own',
    async (dose) => {
      const { api, add } = await start([split()], 'Telma', dose)
      await add('Stopped')
      expect(isOpen('a')).toBe(false)
      expect(writes(api.calls)).toMatchObject([
        { path: '/v1/visits/doc-visit/lines', body: { choice: 'stopped', text: 'Telma', dose } },
      ])
    },
  )

  test('a stop of the strength that was typed on the row goes there, with that strength', async () => {
    const typed = telma('a', '40', gave('typed', 'Telma', '20'))
    const { user, api, add } = await start([typed], 'Telma', '20')
    await add('Stopped')
    expect(fields('a')).toEqual(['Telma', '20'])
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls)).toMatchObject([
      {
        path: '/v1/visits/doc-visit/lines/a',
        body: { choice: 'stopped', text: 'Telma', dose: '20' },
      },
    ])
  })

  test('a stop is said where somebody else stopped another strength meanwhile', async () => {
    const page = await start([telma('a', '40', gave('typed', 'Telma', '20'))], 'Telma', '20')
    await page.add('Stopped')
    const theirs = telma('a', '40', { ...gave('stopped', 'Telma', '40'), mark: 'theirs' })
    stubApi((call) =>
      call.method === 'GET' ? { body: visit({ seen: 's2', lines: [theirs] }) } : meanwhile,
    )
    await page.user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    await pause()
    expect(waitsText()).toContain('Your answer for Telma was not saved: Telma 20, Stopped.')
    expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
  })

  test('nor does a line that was about another strength take it', async () => {
    const kept = unsettled({ key: 'a', words: null, clips: [], about: 'Telma 40 mg' })
    const { api, add } = await start([kept], 'Telma', '80')
    await add('Stopped')
    expect(writes(api.calls)[0]).toMatchObject({ body: { choice: 'stopped', dose: '80' } })
    cleanup()
    clearHeld()
    const next = await start([kept], 'Telma', '40')
    await next.add('Stopped')
    expect(writes(next.api.calls)).toEqual([])
    expect(fields('a')).toEqual(['Telma', '40'])
  })

  test('after "Look again" such a stop stays beside Save, with its strength', async () => {
    const stopped = { ...added('x', 'Telma'), answer: gave('stopped', 'Telma', '75') }
    const page = open(visit({ lines: [stopped] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await page.user.click(summaryOf('x'))
    await page.user.click(within(rowOf('x')).getByRole('button', { name: 'Something else' }))
    fireEvent.change(rowOf('x').querySelectorAll('.visit-form input')[1]!, {
      target: { value: '40' },
    })
    page.set(visit({ seen: 's2', lines: [split()] }))
    await read()
    await page.user.click(button('Look again'))
    expect(isOpen('a')).toBe(true)
    expect(waitsText()).toContain('Telma 40, stopped')
    expect(button('Save the note')).toHaveAttribute('aria-disabled', 'true')
  })

  test('and so does a strength that was typed alone: it is one of the medicine of its row', async () => {
    const page = open(visit({ lines: [telma('x', '75', gave('stopped', null, '75 mg'))] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await page.user.click(summaryOf('x'))
    await page.user.click(within(rowOf('x')).getByRole('button', { name: 'The name is wrong' }))
    await page.user.type(rowOf('x').querySelectorAll('.visit-form input')[1]!, '40')
    page.set(visit({ seen: 's2', lines: [split()] }))
    await read()
    await page.user.click(button('Look again'))
    expect(isOpen('a')).toBe(true)
    expect(fields('a')).toEqual([])
    expect(waitsText()).toContain('Telma 40, stopped')
  })

  test('a stop whose prescription changed under it goes on where its strength is', async () => {
    const page = open(visit({ lines: [telma('a', '40', gave('stopped', null, '40 mg'))] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await page.user.click(summaryOf('a'))
    await page.user.click(within(rowOf('a')).getByRole('button', { name: 'The name is wrong' }))
    const [name, dose] = rowOf('a').querySelectorAll<HTMLInputElement>('.visit-form input')
    await page.user.type(name!, 'Telma')
    await page.user.type(dose!, '20')
    // The Mac has it, the reply is lost, and another strip of Telma is this visit's by now: its row
    // asks, and the stop has a line of its own.
    const kept = unsettled({ key: 'k', words: null, clips: [], about: 'Telma 20' })
    const lines = [{ ...telma('b', '80', null), needs: true }, kept]
    stubApi((call) =>
      call.method === 'GET' ? { body: visit({ seen: 's2', lines, left: 2 }) } : sorry,
    )
    await page.user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    await pause()
    await read()
    expect(waitsText()).toContain('Your answer for Telma was not saved: Telma 20, Stopped.')
    await page.user.click(button('Look again'))
    expect(isOpen('k')).toBe(true)
    expect(fields('k')).toEqual(['Telma', '20'])
    expect(waitsText()).toContain('Telma 20, stopped')
  })

  test('"75" and "75 mg" are one strength in a stop, whoever gave it', async () => {
    const ecosprin = (answer: VisitLineOut['answer'] = null) =>
      strength({
        ...{ key: 'a', needs: false, state: 'same', answer },
        ...{
          heard: said({ name: 'Ecosprin' }),
          paper: printed({ name: 'Ecosprin', dose: '75 mg' }),
        },
      })
    const page = await start([ecosprin()], 'Ecosprin', '75')
    await page.add('Stopped')
    expect(waitsText()).toContain('You typed Ecosprin 75, stopped, but did not use it.')
    const theirs = ecosprin({ ...gave('stopped', null, '75 mg'), mark: 'theirs' })
    page.set(visit({ seen: 's2', lines: [theirs] }))
    await read()
    expect(waitsText()).toBe('')
  })

  test('also where it was sent and its reply was lost', async () => {
    const ecosprin = (answer: VisitLineOut['answer'] = null) =>
      strength({
        ...{ key: 'a', needs: false, state: 'same', answer },
        ...{
          heard: said({ name: 'Ecosprin' }),
          paper: printed({ name: 'Ecosprin', dose: '75 mg' }),
        },
      })
    const page = await start([ecosprin()], 'Ecosprin', '75')
    await page.add('Stopped')
    stubApi((call) => (call.method === 'GET' ? { body: visit({ lines: [ecosprin()] }) } : sorry))
    await page.user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    await pause()
    expect(waitsText()).toContain('Your answer for Ecosprin was not saved')
    stubApi(() => ({
      body: visit({ seen: 's3', lines: [ecosprin(gave('stopped', 'Ecosprin', '75 mg'))] }),
    }))
    await read()
    expect(waitsText()).toBe('')
  })

  test('the form for the name of a stop has an empty strength: nothing is filled in', async () => {
    const stopped = telma('a', '40', gave('stopped', null, '40 mg'))
    const { user, api } = await start([stopped], 'Dolo')
    await user.click(summaryOf('a'))
    await user.click(within(rowOf('a')).getByRole('button', { name: 'The name is wrong' }))
    expect(fields('a')).toEqual(['', ''])
    await user.type(rowOf('a').querySelectorAll('.visit-form input')[0]!, 'Ecosprin')
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls)[0]!.body).toEqual({
      choice: 'stopped',
      text: 'Ecosprin',
      shown: expect.anything(),
    })
  })

  test('a row whose answer is another medicine is not it', async () => {
    const other = telma('a', '40', gave('typed', 'Telma H', '40'))
    const { api, add } = await start([other], 'Telma')
    await add('Stopped')
    expect(writes(api.calls)).toHaveLength(1)
  })

  /** Pan 40 mg is only on the prescription: it asks nothing and takes three answers. */
  const onPaper = (answer: VisitLineOut['answer'] = null, dose: string | null = '40 mg') =>
    strength({
      ...{ key: 'a', needs: false, state: 'only_paper', why: [], heard: null, answer },
      ...{ paper: printed({ name: 'Pan', dose }) },
      choices: [{ choice: 'paper', name: 'Pan', dose }, plain('stopped'), plain('ask')],
    })

  test('a medicine that is only on the paper is stopped at its row', async () => {
    const { user, api, add, isFree } = await start([onPaper()], 'pan', '40')
    await add('Stopped')
    expect(writes(api.calls)).toEqual([])
    expect(isOpen('a')).toBe(true)
    expect(within(rowOf('a')).getByText('Which one was stopped?')).toBeInTheDocument()
    expect(fields('a')).toEqual(['pan', '40'])
    expect(await isFree()).toBe(false)
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Use this' }))
    expect(writes(api.calls)).toMatchObject([
      {
        path: '/v1/visits/doc-visit/lines/a',
        body: { choice: 'stopped', text: 'pan', dose: '40' },
      },
    ])
  })

  test.each([
    ['no strength', '', 'Pan'],
    ['the strength of the row', '40', 'Pan 40'],
  ])('one that is taken, with %s, waits at its row, which has no form', async (_, dose, words) => {
    const { user, api, add, isFree } = await start([onPaper()], 'Pan', dose)
    await add('Taking it')
    expect(writes(api.calls)).toEqual([])
    expect(isOpen('a')).toBe(true)
    expect(summaryOf('a')).toHaveFocus()
    expect(fields('a')).toEqual([])
    const row = within(rowOf('a'))
    expect(row.getByText(`You typed ${words} but did not use it.`)).toBeInTheDocument()
    expect(waitsText()).toContain(`You typed ${words} but did not use it.`)
    expect(await isFree()).toBe(false)
    // From beside Save too the way is the row, and there is one thing to tap beside its answers.
    await user.click(summaryOf('a'))
    await user.click(button('Look again'))
    expect(isOpen('a')).toBe(true)
    const beside = within(rowOf('a').querySelector<HTMLElement>('.visit-also')!)
    expect(beside.getAllByRole('button').map((b) => b.textContent)).toEqual(['Leave it out'])
    await user.click(row.getByRole('button', { name: 'Pan 40 mg' }))
    expect(writes(api.calls)).toMatchObject([
      { path: '/v1/visits/doc-visit/lines/a', body: { choice: 'paper' } },
    ])
    await pause()
    expect(waitsText()).toBe('')
  })

  test('and those words can be left out', async () => {
    const { user, api, add, isFree } = await start([onPaper()], 'Pan')
    await add('Taking it')
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Leave it out' }))
    expect(waitsText()).toBe('')
    expect(rowOf('a').querySelector('.visit-also')).toBeNull()
    expect(await isFree()).toBe(true)
    expect(writes(api.calls)).toHaveLength(1) // Save alone
  })

  test('nor are these written over by the next ones, and both have a way out', async () => {
    const { user, add } = await start([onPaper()], 'Pan')
    await add('Taking it')
    await user.click(button('Add a medicine'))
    const form = within(document.querySelector<HTMLElement>('.visit-add')!)
    await user.type(form.getByRole('textbox', { name: 'Name' }), 'Pan')
    await user.type(form.getByRole('textbox', { name: 'Strength' }), '40')
    await user.click(form.getByRole('button', { name: 'Taking it' }))
    expect(waitsText()).toContain('You typed Pan but did not use it.')
    expect(waitsText()).toContain('You typed Pan 40 but did not add it.')
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Leave it out' }))
    expect(waitsText()).not.toContain('You typed Pan but')
    expect(form.getByRole('textbox', { name: 'Name' })).toHaveValue('Pan')
  })

  test.each([
    ['paper', 'Taking it'],
    ['stopped', 'Stopped'],
  ] as const)('where its answer is %s, that row says it', async (choice, tap) => {
    const row = onPaper(gave(choice, choice === 'paper' ? 'Pan' : null, '40 mg'))
    const { api, add, isFree } = await start([row], 'Pan', '40')
    await add(tap)
    expect(writes(api.calls)).toEqual([])
    expect(isOpen('a')).toBe(true)
    expect(waitsText()).toBe('')
    expect(await isFree()).toBe(true)
  })

  test.each([
    ['with another strength', '40 mg', 'Taking it'],
    ['with another strength', '40 mg', 'Stopped'],
    ['with a strength where none is printed', null, 'Taking it'],
  ])('%s it is another medicine', async (_, dose, tap) => {
    const { api, add } = await start([onPaper(null, dose)], 'Pan', '20')
    await add(tap)
    expect(writes(api.calls)).toMatchObject([
      { path: '/v1/visits/doc-visit/lines', body: { text: 'Pan', dose: '20' } },
    ])
  })

  // These answers never have a strength, so the row still has the one that was printed or heard.
  describe.each(['ask', 'mentioned', 'not_medicine'] as const)('a row answered "%s"', (choice) => {
    test.each(['Taking it', 'Stopped'])('is the one with its strength: %s', async (tap) => {
      const { api, add, isFree } = await start([telma('a', '40', gave(choice))], 'Telma', '40')
      await add(tap)
      expect(writes(api.calls)).toEqual([])
      expect(isOpen('a')).toBe(true)
      expect(fields('a')).toEqual(['Telma', '40'])
      expect(await isFree()).toBe(false)
    })

    test.each(['Taking it', 'Stopped'])('is not the one with another: %s', async (tap) => {
      const { api, add } = await start([telma('a', '40', gave(choice))], 'Telma', '80')
      await add(tap)
      expect(writes(api.calls)[0]).toMatchObject({ path: '/v1/visits/doc-visit/lines' })
    })
  })

  test('nor does a medicine that is only on the paper get a second row', async () => {
    const { api, add } = await start([onPaper(gave('ask'))], 'Pan', '40')
    await add('Taking it')
    expect(writes(api.calls)).toEqual([])
    expect(isOpen('a')).toBe(true)
    expect(waitsText()).toContain('You typed Pan 40 but did not use it.')
  })

  test('but its stop has a place for a strength that is not printed', async () => {
    const { api, add } = await start([onPaper(null, null)], 'Pan', '20')
    await add('Stopped')
    expect(writes(api.calls)).toEqual([])
    expect(fields('a')).toEqual(['Pan', '20'])
  })

  test('words of a row that is gone, with another strength, stay beside Save', async () => {
    const page = open(visit({ lines: [strength({ key: 'b', paper: null })] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await page.user.click(summaryOf('b'))
    await page.user.click(button('Something else'))
    await page.user.clear(textbox('Name'))
    await page.user.type(textbox('Name'), 'Pan')
    await page.user.type(textbox('Strength'), '20')
    page.set(visit({ seen: 's2', lines: [onPaper()] }))
    await read()
    await page.user.click(button('Look again'))
    expect(isOpen('a')).toBe(true)
    expect(rowOf('a').querySelector('.visit-also')).toBeNull()
    expect(waitsText()).toContain('Pan 20')
    await page.user.click(button('Leave it out'))
    expect(waitsText()).toBe('')
  })

  test('a printed row whose name could not be read takes no answer and is not it', async () => {
    const nameless = { ...onPaper(), why: ['no_name' as const], choices: [] }
    const { api, add } = await start(
      [{ ...nameless, paper: printed({ name: null, dose: '40 mg' }) }],
      'Pan',
      '40',
    )
    await add('Stopped')
    expect(writes(api.calls)).toHaveLength(1)
  })

  test('words in the form of the row are not written over, nor are these lost', async () => {
    const stopped = telma('a', '40', gave('stopped', 'Telma', '40 mg'))
    const { user, api, form, add, isFree } = await start([stopped], 'Telma', '40')
    await user.click(summaryOf('a'))
    await user.click(within(rowOf('a')).getByRole('button', { name: 'Something else' }))
    await user.type(rowOf('a').querySelectorAll('input')[1]!, '20')
    await add('Taking it')
    expect(writes(api.calls)).toEqual([])
    expect(fields('a')).toEqual(['Telma', '20'])
    expect(form.getByRole('textbox', { name: 'Name' })).toHaveValue('Telma')
    expect(waitsText()).toContain('You typed 20 for Telma but did not use it.')
    expect(waitsText()).toContain('You typed Telma 40 but did not add it.')
    expect(await isFree()).toBe(false)
  })
})

describe('words that wait name the row, where that is not the name typed', () => {
  test.each([
    ['Dolopar', '', 'You typed Dolopar for Dolo 650 but did not use it.'],
    ['Dolopar', '500', 'You typed Dolopar 500 for Dolo 650 but did not use it.'],
    ['dolo 650', '500', 'You typed dolo 650 500 but did not use it.'],
  ])('"%s" "%s"', async (name, dose, says) => {
    const dolo = strength({
      ...{ needs: false, paper: null, why: [], answer: gave('heard', 'Dolo 650') },
      heard: said({ name: 'Dolo 650' }),
    })
    const { user } = open(visit({ lines: [dolo, testLine({ answer: gave('keep') })] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Something else'))
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), name)
    if (dose !== '') await user.type(textbox('Strength'), dose)
    await user.click(summaryOf('kft'))
    expect(waitsText()).toContain(says)
  })

  test('a test too', async () => {
    const { user } = open(visit({ lines: [testLine({ answer: gave('keep') })] }))
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('kft'))
    await user.click(button('Change the words'))
    const field = rowOf('kft').querySelector('input')!
    await user.clear(field)
    await user.type(field, 'Lipid profile')
    expect(waitsText()).toContain('You typed Lipid profile for KFT but did not use it.')
  })
})

test('"Look again" ends what the Mac said about the answer that was refused', async () => {
  const { user } = open(visit({ lines: [strength()], left: 1 }), (call) =>
    call.method === 'PUT' ? meanwhile : undefined,
  )
  await screen.findByRole('button', { name: 'Save the note' })
  await user.click(summaryOf('telma'))
  await user.click(button('Telma 80 heard'))
  await pause()
  expect(screen.getByText('This line was answered meanwhile.')).toBeInTheDocument()
  await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
  expect(screen.queryByText('This line was answered meanwhile.')).toBeNull()
})

describe('the head of a card counts what holds Save', () => {
  const count = (title: string) =>
    within(screen.getByRole('region', { name: new RegExp(`^${title}`) })).getByRole('heading', {
      level: 2,
    }).nextElementSibling?.textContent
  const settled = () => strength({ needs: false, state: 'same', answer: gave('paper', 'Telma') })

  test('an answer that was refused, until it is looked at', async () => {
    const { user } = open(
      visit({ lines: [settled(), testLine({ answer: gave('keep') })] }),
      (call) => (call.method === 'PUT' ? sorry : undefined),
    )
    await screen.findByRole('button', { name: 'Save the note' })
    expect(count('Medicines')).toBe('Settled')
    await user.click(summaryOf('telma'))
    await user.click(button('Not sure, ask the doctor'))
    await pause()
    expect(count('Medicines')).toBe('1 to check')
    expect(count('Tests')).toBe('Settled')
    // The row says what the note holds.
    expect(summaryOf('telma')).toHaveTextContent('Same in both')
    await user.click(screen.getAllByRole('button', { name: 'Look again' })[0]!)
    expect(count('Medicines')).toBe('Settled')
  })

  test('a stop that is still a question, beside rows that are asked', async () => {
    const other = strength({ key: 'b' })
    const row = strength({
      ...{ needs: false, state: 'close', answer: gave('paper', 'Telma') },
      heard: said({ name: 'Telma H', doses: ['80'] }),
    })
    const { user } = open(visit({ lines: [row, other], left: 1 }))
    await screen.findByRole('button', { name: 'Save the note' })
    expect(count('Medicines')).toBe('1 of 2 left to settle')
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    expect(count('Medicines')).toBe('2 to check')
    await user.click(button('Not stopped'))
    expect(count('Medicines')).toBe('1 of 2 left to settle')
    // What is typed on a row that is asked anyway is one row, not two.
    await user.click(summaryOf('b'))
    await user.click(button('Something else'))
    await user.type(textbox('Strength'), '20')
    expect(count('Medicines')).toBe('1 of 2 left to settle')
  })

  test('a medicine that was typed and not added', async () => {
    const { user } = open(visit({ lines: [settled()] }))
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    await user.type(textbox('Name'), 'Aspirin')
    expect(count('Medicines')).toBe('1 to check')
  })

  test('a tick that was refused; without one that card has no count', async () => {
    const why = line({
      ...{ key: 'r', part: 'reason', state: null, heard: null, paper: null, needs: false },
      ...{ words: 'Knee pain.', choices: [{ choice: 'keep', name: null, dose: null }] },
    })
    const { user } = open(visit({ lines: [settled(), why] }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    expect(count('Why the visit')).toBeUndefined()
    await user.click(screen.getByRole('checkbox', { name: 'Knee pain.' }))
    await pause()
    expect(count('Why the visit')).toBe('1 to check')
    expect(count('Medicines')).toBe('Settled')
    await user.click(screen.getAllByRole('button', { name: 'Leave it out' })[0]!)
    expect(count('Why the visit')).toBeUndefined()
  })

  test('nothing while an answer is on its way', async () => {
    const { user } = open(visit({ lines: [settled()] }), (call) =>
      call.method === 'PUT' ? new Promise<Reply>(() => undefined) : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Not sure, ask the doctor'))
    expect(count('Medicines')).toBe('Settled')
  })
})

test.each([
  ['the same stop', 'Ecosprin', false],
  ['a stop of the other medicine', 'Clopidogrel', true],
])(
  'a refused stop that waits by itself, once somebody else gave its line %s',
  async (_, name, waits) => {
    const { user, set } = open(visit({ lines: [unsettled()], left: 1 }), (call) =>
      call.method === 'GET' ? undefined : sorry,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('l'))
    await user.click(button('A medicine to stop'))
    await user.type(textbox('Name'), 'Ecosprin')
    await user.click(button('Use this'))
    await pause()
    // Another name in the same form, sent and refused too: the first stop waits by itself.
    await user.clear(textbox('Name'))
    await user.type(textbox('Name'), 'Pan')
    await user.click(button('Use this'))
    await pause()
    expect(waitsText()).toContain('Ecosprin, Stopped')
    set(visit({ seen: 's2', lines: [unsettled({ answer: gave('stopped', name) })] }))
    await read()
    expect(waitsText().includes('Ecosprin, Stopped')).toBe(waits)
    expect(waitsText()).toContain('Pan, Stopped')
  },
)

describe('a medicine that was not saved, when the form went on with another one', () => {
  /** Aspirin is a row that this form added; Dolo was sent after it and is not in the visit. */
  const after = async () => {
    let answer: (r: Reply) => void = () => undefined
    const page = open(visit(), (call) =>
      call.method === 'POST' ? new Promise<Reply>((done) => (answer = done)) : undefined,
    )
    const { user, set } = page
    await user.click(await screen.findByRole('button', { name: 'Add a medicine' }))
    const form = () => within(document.querySelector<HTMLElement>('.visit-add')!)
    const name = () => form().getByRole('textbox', { name: 'Name' })
    await user.type(name(), 'Aspirin')
    await user.click(form().getByRole('button', { name: 'Taking it' }))
    fireEvent.change(name(), { target: { value: 'Dolo' } })
    const there = visit({ seen: 's2', lines: [byForm(page.api.calls, added('x', 'Aspirin'))] })
    set(there)
    answer({ body: there })
    await pause()
    await user.click(form().getByRole('button', { name: 'Stopped' }))
    answer(sorry)
    await pause()
    // Aspirin is a row, so these words go on there. Dolo is still not in the note.
    fireEvent.change(name(), { target: { value: 'Aspirin' } })
    await user.type(form().getByRole('textbox', { name: 'Strength' }), '75')
    await user.click(button('Look again'))
    return { ...page, form, name }
  }

  test('is said by its own name', async () => {
    await after()
    expect(waitsText()).toContain('Your answer for Dolo was not saved: Stopped.')
  })

  test('the form has let go of the words that went on', async () => {
    const { form } = await after()
    expect(form().queryByDisplayValue('Aspirin')).toBeNull()
  })

  test('and stands in the form again when it is looked at', async () => {
    const { user, api, form, name } = await after()
    await user.click(form().getByRole('button', { name: 'Look again' }))
    expect(name()).toHaveValue('Dolo')
    expect(waitsText()).toContain('You typed Dolo, stopped, but did not add it.')
    await user.click(form().getByRole('button', { name: 'Stopped' }))
    expect(writes(api.calls).at(-1)).toMatchObject({
      method: 'POST',
      body: { choice: 'stopped', text: 'Dolo' },
    })
  })
})

describe('what was refused, and then', () => {
  test('a stop with its name is not over when the field was emptied and another answer tapped', async () => {
    const row = strength({ paper: printed({ name: 'Telvas' }) })
    const { user } = open(visit({ lines: [row], left: 1 }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button('Stopped'))
    await user.click(button(SAY.anotherName))
    fireEvent.change(textbox('Name'), { target: { value: 'Atorvas' } })
    await user.click(button('Use this'))
    await pause()
    fireEvent.change(textbox('Name'), { target: { value: '' } })
    await user.click(button('Not sure, ask the doctor'))
    await pause()
    expect(waitsText()).toContain('Atorvas')
  })

  test('a stop with other words in its place leads to those words', async () => {
    const row = strength({ answer: gave('stopped', 'Telma') })
    const { user } = open(visit({ lines: [row] }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button(SAY.wrongName))
    fireEvent.change(textbox('Name'), { target: { value: 'Clopidogrel' } })
    await user.click(button('Use this'))
    await pause()
    fireEvent.change(textbox('Name'), { target: { value: 'Atorvas' } })
    await user.click(button('Something else'))
    const lost = [...document.querySelectorAll<HTMLElement>('.visit-waits .visit-lost')]
    const sent = lost.find((el) => el.textContent!.includes('Clopidogrel'))!
    await user.click(within(sent).getByRole('button', { name: 'Look again' }))
    expect(screen.getByRole('group', { name: SAY.whichStopped })).toBeVisible()
    expect(textbox('Name')).toHaveValue('Atorvas')
    // Neither of the two is lost by it.
    expect(waitsText()).toContain('Clopidogrel')
    expect(waitsText()).toContain('You typed Atorvas, stopped, for Telma but did not use it.')
  })

  test('taking a medicine out is not done while somebody else has an answer on it', async () => {
    const { user, set } = open(visit({ lines: [added('x', 'Telma')] }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    await screen.findByText('Telma')
    await user.click(summaryOf('x'))
    set(
      visit({ seen: 's2', lines: [{ ...added('x', 'Telma'), answer: gave('stopped', 'Telma') }] }),
    )
    await user.click(button(SAY.takeOut))
    await pause()
    expect(waitsText()).toContain(`Your answer for Telma was not saved: ${SAY.takeOut}.`)
  })

  const strengthTyped = async (then: VisitOut) => {
    const page = open(visit({ lines: [added('x', 'Ecosprin')] }), (call) =>
      call.method === 'PUT' ? sorry : undefined,
    )
    const { user, set } = page
    await screen.findByText('Ecosprin')
    await user.click(summaryOf('x'))
    await user.click(button('Something else'))
    fireEvent.change(textbox('Strength'), { target: { value: '20' } })
    await user.click(button('Stopped'))
    await pause()
    set(then)
    await read()
    return page
  }

  test('a strength that was typed is not in a note that says the medicine with another one', async () => {
    await strengthTyped(
      savedWith({ paper: printed({ name: 'Ecosprin', dose: '75 mg' }), dose: '75 mg' }),
    )
    expect(waitsText()).toContain('Ecosprin 20')
  })

  test('words that the visit had when it was read last are held against the next one', async () => {
    const at = (name: string) => strength({ answer: gave('stopped', name) })
    const then = visit({ seen: 's2', lines: [at('Clopidogrel'), tick('keep')] })
    const { user } = open(visit({ lines: [at('Atorvas'), tick(null)] }), (call) =>
      call.method === 'PUT' ? { body: then } : undefined,
    )
    await screen.findByRole('button', { name: 'Save the note' })
    await user.click(summaryOf('telma'))
    await user.click(button(SAY.wrongName))
    fireEvent.change(textbox('Name'), { target: { value: 'Atorvas' } })
    // Somebody else said another name meanwhile: this page hears of it with its next answer.
    await user.click(screen.getByRole('checkbox'))
    await pause()
    expect(waitsText()).toContain('You typed Atorvas, stopped, for Telma but did not use it.')
  })

  test('a field for a stop that was only emptied has no name to say in a saved note', async () => {
    const at = { ...added('x', 'Telma'), answer: gave('stopped', 'Telma') }
    const { user, set } = open(visit({ lines: [at] }))
    await screen.findByText('Telma')
    await user.click(summaryOf('x'))
    await user.click(button('Something else'))
    fireEvent.change(textbox('Name'), { target: { value: '' } })
    set(savedWith({ name: 'Dolo', dose: null, choice: 'typed' }))
    await read()
    expect(waitsText()).toContain('This note is saved. Your change to Telma is not in it.')
  })
})

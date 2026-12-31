// The last question before Save: the page reads the note back, and there is one answer.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { VisitLineOut, VisitOut } from '../api/types.ts'
import { stubApi, type Call, type Reply } from '../test/api.ts'
import { clearHeld, useHeld } from './held.ts'
import { gave, last, line, printed, said, visit } from './testData.ts'
import { VisitPage } from './VisitPage.tsx'
import { waiting } from './waiting.ts'
import { choiceLabel, leftWords, medicineOf, rowName, rowState } from './words.ts'

beforeEach(() => {
  // A person is slower than the half second a moved page holds its buttons for.
  let at = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (at += 1000))
  Element.prototype.scrollIntoView = vi.fn<() => void>()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})
afterEach(() => clearHeld())

const offers = (...choices: VisitLineOut['choices'][number]['choice'][]) =>
  choices.map((choice) => ({ choice, name: null, dose: null }))

/** A medicine that is printed and was heard, with the answers of such a row. */
function medicine(name: string, dose: string, given: Partial<VisitLineOut> = {}): VisitLineOut {
  return line({
    key: name,
    heard: said({ name, doses: [dose] }),
    paper: printed({ name, dose: `${dose} mg` }),
    choices: [
      { choice: 'paper', name, dose: `${dose} mg` },
      ...offers('stopped', 'mentioned', 'typed', 'ask'),
    ],
    ...given,
  })
}
const taken = (name: string, dose: string): VisitLineOut =>
  medicine(name, dose, { answer: gave('paper', name, `${dose} mg`) })

function counted(lines: VisitLineOut[], given: Partial<VisitOut> = {}): VisitOut {
  return visit({ lines, left: lines.filter((l) => l.needs && l.answer === null).length, ...given })
}

/** The Mac, which writes down what it is sent. */
function open(first: VisitOut, extra?: (call: Call) => Reply | undefined) {
  let now = first
  const api = stubApi((call) => {
    const mine = extra?.(call)
    if (mine !== undefined) return mine
    const key = /\/lines\/(.+)$/.exec(call.path)?.[1]
    const body = call.body as { choice: 'stopped' | null; text?: string; dose?: string }
    if (key !== undefined) {
      const lines = now.lines.map((l) => {
        if (l.key !== key) return l
        const offer = l.choices.find((c) => c.choice === body.choice)
        const name = body.text ?? offer?.name
        // A stop has the strength of its row.
        const dose = body.dose ?? offer?.dose ?? (body.choice === 'stopped' && l.paper?.dose)
        return { ...l, answer: body.choice && gave(body.choice, name ?? null, dose || null) }
      })
      now = counted(lines)
    } else if (call.path.endsWith('/lines')) {
      const added = line({
        ...{ key: `added ${body.text}`, part: 'added', needs: false, heard: null, paper: null },
        ...{ answer: gave(body.choice!, body.text), choices: offers('typed', 'stopped') },
      })
      now = counted([added, ...now.lines])
    }
    return { body: now }
  })
  const user = userEvent.setup()
  const view = render(<VisitPage id="doc-visit" />)
  return { api, user, view, set: (next: VisitOut) => (now = next) }
}

const sheet = () => screen.findByRole('region', { name: 'Before you save' })
const rowOf = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`)!
const summaryOf = (key: string) => rowOf(key).querySelector('summary')!
const isOpen = (key: string) => rowOf(key).querySelector('details')!.open
const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET')
/** The note as it is read back: each label with what stands under it. */
const read = () =>
  [...document.querySelectorAll('.visit-read > div')].map((group) =>
    ['dt', 'dd'].map((part) => group.querySelector(part)?.textContent).join(': '),
  )
const nothing = () => screen.getByRole('button', { name: 'Nothing else was stopped or changed' })
const save = () => screen.getByRole('button', { name: 'Save the note' })
const comeBack = () => act(() => void document.dispatchEvent(new Event('visibilitychange')))

describe('its words', () => {
  test('closed, answered, what is left and what was not saved', () => {
    expect(rowName(last())).toBe('Was another medicine stopped or changed?')
    // The question is the row's name: at its right stands the sign alone.
    expect(rowState(last())).toEqual({ tone: 'ask', text: '' })
    const answered = last({ answer: gave('nothing') })
    expect(rowName(answered)).toBe('Was another medicine stopped or changed?')
    expect(rowState(answered)).toEqual({ tone: 'done', text: 'Nothing else' })
    expect(choiceLabel(last(), last().choices[0]!)).toBe('Nothing else was stopped or changed')
    expect(leftWords(counted([taken('Telma', '40'), last()]))).toBe(
      '1 answer left: the last question',
    )
    expect(medicineOf(last())).toBe('the last question')
  })
})

describe('the note, read back', () => {
  test('says each medicine once, as its row does, and always whether one was stopped', async () => {
    const { user } = open(
      counted([
        taken('Telma', '40'),
        taken('Glycomet', '500'),
        medicine('Pan D', '40', { answer: gave('ask') }),
        medicine('Ecosprin', '75', { why: ['doubt'] }),
        medicine('Dolo', '650', { answer: gave('mentioned') }),
        medicine('Shelcal', '500', { paper: null, answer: gave('not_medicine') }),
        last(),
      ]),
    )
    await sheet()
    expect(read()).toEqual([]) // closed it is one line, like every other
    await user.click(summaryOf('last'))
    expect(screen.getByText('So far, the note says:')).toBeVisible()
    expect(read()).toEqual([
      'Taking: Telma 40 mg, Glycomet 500 mg',
      'Stopped: None',
      'To ask the doctor: Pan D',
      'Not answered yet: Ecosprin 75 mg',
    ])
    // Read aloud, what stands under a label belongs to it.
    const [taking, stopped] = document.querySelectorAll('.visit-read > div')
    expect(taking!.parentElement!.tagName).toBe('DL')
    expect(within(taking as HTMLElement).getAllByRole('button')).toHaveLength(2)
    expect(within(stopped as HTMLElement).queryByRole('button')).toBeNull()
  })

  test('names what is only on the paper, until its row has an answer', async () => {
    const onPaper = (name: string | null, given: Partial<VisitLineOut> = {}) =>
      medicine(name ?? 'none', '40', {
        ...{ heard: null, state: 'only_paper', needs: false, paper: printed({ name }) },
        choices: [{ choice: 'paper', name, dose: '40 mg' }, ...offers('stopped', 'ask')],
        ...given,
      })
    const { user, api } = open(
      counted([
        taken('Telma', '40'),
        onPaper('Pan'),
        onPaper('Shelcal'),
        onPaper(null, { why: ['no_name'], choices: [] }),
        medicine('Dolo', '650', { answer: gave('ask') }),
        medicine('Ecosprin', '75', { why: ['doubt'] }),
        last(),
      ]),
    )
    await sheet()
    await user.click(summaryOf('last'))
    expect(read()).toEqual([
      'Taking: Telma 40 mg',
      'Stopped: None',
      'To ask the doctor: Dolo',
      'On the prescription, not heard: Pan 40 mg, Shelcal 40 mg, A medicine 40 mg',
      'Not answered yet: Ecosprin 75 mg',
    ])
    await user.click(screen.getByRole('button', { name: 'Pan 40 mg, look again' }))
    expect(isOpen('Pan')).toBe(true)
    await user.click(within(rowOf('Pan')).getByRole('button', { name: 'Stopped' }))
    await waitFor(() => expect(writes(api.calls)).toHaveLength(1))
    expect(rowState(line({ ...onPaper('Pan'), answer: gave('stopped') })).text).toBe('Stopped')
    if (!isOpen('last')) await user.click(summaryOf('last'))
    expect(read().slice(1, 4)).toEqual([
      'Stopped: Pan 40 mg',
      'To ask the doctor: Dolo',
      'On the prescription, not heard: Shelcal 40 mg, A medicine 40 mg',
    ])
  })

  test('has what was typed for a line, what was added, and what could not be read', async () => {
    const lost = (key: string, given: Partial<VisitLineOut>) =>
      line({ key, part: 'unplaced', state: null, heard: null, paper: null, ...given })
    const { user } = open(
      counted([
        lost('missing', { part: 'missing', choices: offers('ask', 'nothing') }),
        medicine('Telma', '40', {
          ...{ why: ['strength'], heard: said({ doses: ['80'] }) },
        }),
        line({ key: 'by hand', part: 'added', needs: false, answer: gave('stopped', 'Pan', '40') }),
        lost('a', { words: 'Stop the white one.', answer: gave('stopped', 'Clopidogrel') }),
        lost('b', { words: 'Leave that tablet.' }),
        lost('c', { words: 'Mm, yes.', part: 'doubted', needs: false }),
        lost('kft', { part: 'test', words: 'KFT' }),
        last(),
      ]),
    )
    await sheet()
    await user.click(summaryOf('last'))
    expect(read()).toEqual([
      'Stopped: Pan 40, Clopidogrel',
      'Not answered yet: the missing medicines, “Telma, 40 mg or 80?”, “Leave that tablet.”',
    ])
  })

  test('each name leads to its row, and after the answer there it is asked again', async () => {
    const { user, api } = open(counted([taken('Telma', '40'), taken('Glycomet', '500'), last()]))
    await sheet()
    await user.click(summaryOf('last'))
    await user.click(screen.getByRole('button', { name: 'Glycomet 500 mg, look again' }))
    expect(isOpen('Glycomet')).toBe(true)
    expect(isOpen('last')).toBe(false)
    expect(summaryOf('Glycomet')).toHaveFocus()
    expect(writes(api.calls)).toHaveLength(0) // a way, not an answer
    await user.click(within(rowOf('Glycomet')).getByRole('button', { name: 'Stopped' }))
    await waitFor(() => expect(isOpen('last')).toBe(true))
    expect(summaryOf('last')).toHaveFocus()
    expect(read()).toEqual(['Taking: Telma 40 mg', 'Stopped: Glycomet 500 mg'])
  })

  test('a name whose row holds words leads to those words', async () => {
    const { user } = open(counted([taken('Telma', '40'), last()]))
    await sheet()
    await user.click(summaryOf('Telma'))
    await user.click(screen.getByRole('button', { name: 'Something else' }))
    await user.type(screen.getByRole('textbox', { name: 'Strength' }), '80')
    await user.click(summaryOf('last'))
    await user.click(screen.getByRole('button', { name: 'Telma 40 mg, look again' }))
    expect(isOpen('Telma')).toBe(true)
    expect(screen.getByRole('textbox', { name: 'Strength' })).toHaveValue('80')
    expect(within(rowOf('Telma')).getByRole('alert')).toHaveTextContent(
      'You typed 80 but did not use it.',
    )
  })

  test('"Add another medicine" goes to the form for a new one, and the way back is the question', async () => {
    const { user, api } = open(counted([taken('Telma', '40'), last()]))
    await sheet()
    await user.click(summaryOf('last'))
    await user.click(screen.getByRole('button', { name: 'Add another medicine' }))
    const name = screen.getByRole('textbox', { name: 'Name' })
    expect(name).toHaveFocus()
    expect(writes(api.calls)).toHaveLength(0)
    await user.type(name, 'Pan')
    await user.click(
      within(document.querySelector<HTMLElement>('.visit-add')!).getByRole('button', {
        name: 'Stopped',
      }),
    )
    await waitFor(() => expect(summaryOf('last')).toHaveFocus())
    expect(isOpen('last')).toBe(true)
    expect(read()).toEqual(['Taking: Telma 40 mg', 'Stopped: Pan'])
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull()
  })

  test('"Add another medicine" shows the words that are in that form already', async () => {
    const { user } = open(counted([taken('Telma', '40'), last()]))
    await sheet()
    await user.click(screen.getByRole('button', { name: 'Add a medicine' }))
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Pan')
    await user.click(summaryOf('last'))
    await user.click(screen.getByRole('button', { name: 'Add another medicine' }))
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Pan')
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
    expect(
      screen.getByText('You typed Pan but did not add it.', { selector: '.visit-said' }),
    ).toBeVisible()
  })
})

describe('its answer', () => {
  const LINES = ['We change it.', 'You have had enough of it.', 'The other also.']

  test('is one, over the whole width, and says which lines were in sight', async () => {
    const { user, api } = open(counted([taken('Telma', '40'), last({}, LINES)]))
    await sheet()
    expect(save()).toBeDisabled()
    expect(within(await sheet()).getByText('1 left')).toBeVisible()
    await user.click(summaryOf('last'))
    const label = { name: 'These lines may be about one of them.' }
    expect(screen.getByRole('heading', label)).toBeVisible()
    expect([...rowOf('last').querySelectorAll('q')].map((q) => q.textContent)).toEqual(LINES)
    const answers = rowOf('last').querySelectorAll('.visit-answers button')
    expect(answers).toHaveLength(1)
    expect(answers[0]).toHaveAttribute('data-wide')
    await user.click(nothing())
    expect(writes(api.calls)[0]).toMatchObject({
      method: 'PUT',
      path: '/v1/visits/doc-visit/lines/last',
      body: { choice: 'nothing', shown: null, at: [3, 5, 7] },
    })
    await waitFor(() => expect(save()).toHaveFocus())
    expect(save()).toBeEnabled()
    expect(summaryOf('last')).toHaveTextContent('Nothing else')
    expect(within(await sheet()).getByText('Settled')).toBeVisible()
  })

  test('without a line says nothing of lines, and sends none', async () => {
    const { user, api } = open(counted([last()]))
    await sheet()
    await user.click(summaryOf('last'))
    expect(screen.queryByText('These lines may be about one of them.')).toBeNull()
    await user.click(nothing())
    expect(writes(api.calls)[0]!.body).toEqual({ choice: 'nothing', shown: null, at: [] })
  })

  test('is taken back without lines, and then asked again', async () => {
    const { user, api } = open(counted([last({ answer: gave('nothing') }, LINES)]))
    await sheet()
    await user.click(summaryOf('last'))
    await user.click(screen.getByRole('button', { name: 'Take this answer back' }))
    expect(writes(api.calls)[0]!.body).toEqual({ choice: null, shown: gave('nothing').mark })
    await waitFor(() => expect(save()).toBeDisabled())
  })

  test('stands when a row is changed after it', async () => {
    const { user } = open(counted([taken('Telma', '40'), last({ answer: gave('nothing') })]))
    await sheet()
    await user.click(summaryOf('last'))
    await user.click(screen.getByRole('button', { name: 'Telma 40 mg, look again' }))
    await user.click(within(rowOf('Telma')).getByRole('button', { name: 'Stopped' }))
    await waitFor(() => expect(save()).toHaveFocus())
    expect(summaryOf('last')).toHaveTextContent('Nothing else')
    expect(save()).toBeEnabled()
  })

  test('for lines that came up meanwhile is refused, and they are shown', async () => {
    const more = counted([taken('Telma', '40'), last({}, [...LINES, 'Leave them.'])])
    let refused = false
    const { user, api, set } = open(counted([taken('Telma', '40'), last({}, LINES)]), (call) => {
      if (call.method !== 'PUT' || refused) return undefined
      refused = true
      return { status: 409, body: { detail: 'More lines came up meanwhile.' } }
    })
    await sheet()
    await user.click(summaryOf('last'))
    set(more)
    await user.click(nothing())
    const row = within(rowOf('last'))
    expect(await row.findByText('More lines came up meanwhile.')).toBeVisible()
    expect(row.getByText('Leave them.')).toBeVisible()
    expect(
      row.getByText(
        'Your answer for the last question was not saved: Nothing else was stopped or changed.',
      ),
    ).toBeVisible()
    await user.click(nothing())
    expect(writes(api.calls)[1]!.body).toEqual({ choice: 'nothing', shown: null, at: [3, 5, 7, 9] })
    await waitFor(() => expect(save()).toBeEnabled())
    expect(save()).not.toHaveAttribute('aria-disabled')
    expect(screen.queryByText(/came up meanwhile|was not saved/)).toBeNull()
  })

  test('that somebody else gave meanwhile is the same one, and nothing is said', async () => {
    const { user, set } = open(counted([last({}, LINES)]))
    await sheet()
    await user.click(summaryOf('last'))
    set(counted([last({ answer: gave('nothing') }, LINES)]))
    comeBack()
    await waitFor(() => expect(summaryOf('last')).toHaveTextContent('Nothing else'))
    expect(save()).toBeEnabled()
    expect(document.querySelector('.visit-lost')).toBeNull()
  })

  test('is asked for anew with another prescription, without a word about the earlier one', async () => {
    const { user, set } = open(counted([last({ answer: gave('nothing') }, LINES)]))
    await sheet()
    expect(save()).toBeEnabled()
    set(counted([last({}, [...LINES, 'Leave them.'])]))
    comeBack()
    await waitFor(() => expect(save()).toBeDisabled())
    expect(summaryOf('last')).not.toHaveTextContent('Nothing else')
    expect(screen.getByText('1 answer left: the last question')).toBeVisible()
    await user.click(summaryOf('last'))
    expect(screen.queryByText(/Earlier answer/)).toBeNull()
    expect(document.querySelector('.visit-lost')).toBeNull()
  })

  test('that was refused is one of the things that wait, and so Save waits', async () => {
    let holds: ReturnType<typeof useHeld> = {}
    function Watch() {
      holds = useHeld('doc-visit')
      return null
    }
    const now = counted([last({ needs: false }, LINES)])
    const { user } = open(now, (call) =>
      call.method === 'PUT' ? { status: 422, body: { detail: 'Not that.' } } : undefined,
    )
    render(<Watch />)
    await sheet()
    expect(save()).not.toHaveAttribute('aria-disabled')
    await user.click(summaryOf('last'))
    await user.click(nothing())
    await waitFor(() => expect(save()).toHaveAttribute('aria-disabled', 'true'))
    expect(waiting(now, holds, []).map(({ key, kind }) => [key, kind])).toEqual([['last', 'sent']])
    expect(within(await sheet()).getByText('1 to check')).toBeVisible()
    await user.click(
      within(document.querySelector<HTMLElement>('.visit-waits')!).getByRole('button', {
        name: 'Look again',
      }),
    )
    expect(isOpen('last')).toBe(true)
    expect(save()).not.toHaveAttribute('aria-disabled')
  })

  test('is in a note that somebody else saved, whoever gave it', async () => {
    const { user, set } = open(counted([last({}, LINES)]), (call) =>
      call.method === 'PUT' ? { status: 409, body: { detail: 'It is saved.' } } : undefined,
    )
    await sheet()
    await user.click(summaryOf('last'))
    set(visit({ state: 'confirmed', settled: [settled({})] }))
    await user.click(nothing())
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save the note' })).toBeNull())
    expect(document.querySelector('.visit-lost')).toBeNull()
  })
})

type Settled = VisitOut['settled'][number]
function settled(given: Partial<Settled>): Settled {
  return {
    ...{ part: 'last', choice: 'nothing', name: null, dose: null, about: null, words: null },
    ...{ day: null, timing: null, duration: null, heard: null, paper: null, why: [] },
    ...{ by_person: true, order: 1, clips: [] },
    ...given,
  }
}

describe('where it is not asked', () => {
  test('a visit without the part shows nothing of it', async () => {
    open(counted([taken('Telma', '40')]))
    expect(await screen.findByRole('button', { name: 'Save the note' })).toBeEnabled()
    expect(screen.queryByRole('region', { name: 'Before you save' })).toBeNull()
  })

  test('a visit that is somebody else’s offers no answer and no new medicine', async () => {
    const { user } = open(
      counted([taken('Telma', '40'), last()], { locked: 'This is Meera’s recording.' }),
    )
    await sheet()
    await user.click(summaryOf('last'))
    expect(read()).toEqual(['Taking: Telma 40 mg', 'Stopped: None'])
    expect(screen.queryByRole('button', { name: 'Add another medicine' })).toBeNull()
    expect(rowOf('last').querySelector('.visit-answers')).toBeNull()
  })

  test('a saved note does not print it, and keeps its lines within reach', async () => {
    const clips = last({}, ['We change it.', 'The other also.']).clips
    const { user, set } = open(visit({ state: 'confirmed', settled: [settled({ clips })] }))
    const folded = await screen.findByText('Lines that were in sight at the last question')
    expect(folded.closest('details')!.open).toBe(false)
    expect(screen.queryByText(/Nothing else|Before you save|stopped or changed/)).toBeNull()
    await user.click(folded)
    expect([...document.querySelectorAll('q')].map((q) => q.textContent)).toEqual([
      'We change it.',
      'The other also.',
    ])
    set(visit({ state: 'confirmed', settled: [settled({})] }))
    comeBack()
    await waitFor(() => expect(screen.queryByText(/in sight at the last question/)).toBeNull())
  })
})

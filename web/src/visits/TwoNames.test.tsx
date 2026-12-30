// One medicine under two names: what the rows say, and that it cannot be nowhere in the note.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { VisitLineOut, VisitOut } from '../api/types.ts'
import { stubApi, type Call } from '../test/api.ts'
import { clearHeld } from './held.ts'
import { gave, last, line, printed, said, visit } from './testData.ts'
import { VisitPage } from './VisitPage.tsx'
import { waiting } from './waiting.ts'
import { beforeWords, choiceLabel, rowState, saidWords } from './words.ts'

beforeEach(() => {
  // A person is slower than the half second a moved page holds its buttons for.
  let at = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (at += 1000))
  Element.prototype.scrollIntoView = vi.fn<() => void>()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})
afterEach(() => clearHeld())

const MENTIONED = { choice: 'mentioned', name: null, dose: null } as const
const ASK = { choice: 'ask', name: null, dose: null } as const
const heard = (given: Partial<VisitLineOut> = {}): VisitLineOut =>
  line({
    ...{ key: 'heard', state: 'only_heard', why: ['not_on_paper', 'other_name'] },
    ...{ heard: said({ name: 'amlodipine', doses: ['5 mg'] }), paper: null },
    ...{ other_names: ['Amlong 5 mg'], choices: [MENTIONED, ASK] },
    clips: [{ number: 4, start: 1, end: 5, words: 'And amlodipine 5.', heard: true, main: true }],
    ...given,
  })
const onPaper = (given: Partial<VisitLineOut> = {}): VisitLineOut =>
  line({
    ...{ key: 'paper', state: 'only_paper', why: ['other_name'], heard: null },
    ...{ paper: printed({ name: 'Amlong', dose: '5 mg' }), other_names: ['amlodipine 5 mg'] },
    choices: [{ choice: 'paper', name: 'Amlong', dose: '5 mg' }, MENTIONED, ASK],
    ...given,
  })
const same = gave('mentioned')

describe('its words', () => {
  test('the answer names the other one, on its button, on the row, and when it is not saved', () => {
    expect(choiceLabel(heard(), MENTIONED)).toBe('Same as Amlong 5 mg')
    expect(rowState(heard({ answer: same }))).toEqual({ tone: 'done', text: 'Same as Amlong 5 mg' })
    expect(saidWords(heard(), { choice: 'mentioned' })).toBe('Same as Amlong 5 mg')
    const two = { other_names: ['Amlong 5 mg', 'Concor 5 mg'] }
    expect(choiceLabel(heard(two), MENTIONED)).toBe('Same as one of these')
    expect(rowState(heard({ ...two, answer: same })).text).toBe('Same as one of these')
  })

  test('an earlier one too, and on any other row it was only talked about', () => {
    const before = { ...same, name: null }
    expect(beforeWords(before, 'amlodipine', ['Amlong 5 mg'])).toBe(
      'Earlier answer: Same as Amlong 5 mg.',
    )
    expect(beforeWords({ ...before, name: 'Pan', dose: '40 mg' }, 'Pan', ['Amlong 5 mg'])).toBe(
      'Earlier answer: Pan 40 mg, same as Amlong 5 mg.',
    )
    expect(beforeWords(before, 'amlodipine')).toBe('Earlier answer: Only talked about.')
    const plain = heard({ why: ['not_on_paper'], other_names: [] })
    expect(choiceLabel(plain, MENTIONED)).toBe('Only talked about')
    expect(rowState({ ...plain, answer: same }).text).toBe('Only talked about')
  })
})

/** The Mac: it says itself which rows would leave their medicine out. */
function open(lines: VisitLineOut[], nowhere: string[] = []) {
  const now = { visit: visit({ lines, nowhere, left: left(lines) }), refuse: null as string | null }
  const api = stubApi((call) => {
    if (call.path.endsWith('/confirm') && now.refuse !== null)
      return { status: 409, body: { detail: now.refuse } }
    return { body: now.visit }
  })
  const user = userEvent.setup()
  render(<VisitPage id="doc-visit" />)
  return { user, now, api }
}
const left = (lines: VisitLineOut[]) => lines.filter((l) => l.needs && l.answer === null).length
const rowOf = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`)!
const summaryOf = (key: string) => rowOf(key).querySelector('summary')!
const save = () => screen.findByRole('button', { name: 'Save the note' })
const waits = () => document.querySelector<HTMLElement>('.visit-waits')
const sentences = () => [...document.querySelectorAll('.visit-waits p')].map((p) => p.textContent)
const confirms = (calls: Call[]) => calls.filter((c) => c.path.endsWith('/confirm'))

describe('the rows', () => {
  test('one that was only printed opens like any other, without a play button', async () => {
    const { user } = open([heard(), onPaper()])
    await save()
    expect(summaryOf('paper')).toHaveTextContent('Same medicine?')
    await user.click(summaryOf('paper'))
    const row = within(rowOf('paper'))
    expect(
      row.getByText(
        'amlodipine 5 mg was heard and is not printed. It may be the same medicine under another name.',
      ),
    ).toBeVisible()
    expect(row.getByText('On the prescription')).toBeVisible()
    expect(row.queryByText('In the recording')).toBeNull()
    expect(row.queryByRole('button', { name: /Play/ })).toBeNull()
    expect(rowOf('paper').querySelectorAll('.visit-source')).toHaveLength(1)
    expect(row.getByRole('button', { name: 'Same as amlodipine 5 mg' })).toBeVisible()
  })

  test('the other name is sent as "mentioned", and the last question has it in none of its lines', async () => {
    const lines = [heard(), onPaper({ answer: gave('paper', 'Amlong', '5 mg') }), last()]
    const { user, now, api } = open(lines)
    await save()
    await user.click(summaryOf('heard'))
    const answered = lines.with(0, heard({ answer: same }))
    now.visit = visit({ lines: answered, left: 1 })
    await user.click(screen.getByRole('button', { name: 'Same as Amlong 5 mg' }))
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({
      choice: 'mentioned',
      shown: null,
    })
    await waitFor(() => expect(summaryOf('last')).toHaveFocus())
    expect(summaryOf('heard')).toHaveTextContent('Same as Amlong 5 mg')
    const read = [...document.querySelectorAll('.visit-read p')].map((p) => p.textContent)
    expect(read).toEqual(['Taking: Amlong 5 mg.', 'Stopped: none.'])
  })
})

const SAID =
  'may be missing from the note: its row says that it is another one. Keep it on one of the rows.'
describe('a medicine that may be nowhere in the note', () => {
  const both = [heard({ answer: same }), onPaper({ answer: same })]

  test('holds Save, by name, with the way to its row, the printed one first', async () => {
    const { user, now, api } = open(both, ['heard', 'paper'])
    expect(await save()).toHaveAttribute('aria-disabled', 'true')
    expect(sentences()).toEqual([`Amlong 5 mg ${SAID}`])
    const card = within(screen.getByRole('region', { name: 'Medicines' }))
    expect(card.getByText('2 to check')).toBeVisible()
    expect(within(waits()!).queryByRole('button', { name: /Leave|Add/ })).toBeNull()

    await user.click(await save())
    expect(confirms(api.calls)).toHaveLength(0)
    expect(rowOf('paper').querySelector('details')!.open).toBe(true)
    expect(summaryOf('paper')).toHaveFocus()
    // Closed again, it still waits.
    await user.click(summaryOf('paper'))
    expect(await save()).toHaveAttribute('aria-disabled', 'true')
    await user.click(within(waits()!).getByRole('button', { name: 'Look again' }))
    expect(rowOf('paper').querySelector('details')!.open).toBe(true)

    // Kept there, the other row is in order as well.
    const settled = both.with(1, onPaper({ answer: gave('paper', 'Amlong', '5 mg') }))
    now.visit = visit({ lines: settled, nowhere: [] })
    await user.click(within(rowOf('paper')).getByRole('button', { name: 'Amlong 5 mg' }))
    await waitFor(() => expect(waits()).toBeNull())
    expect(await save()).not.toHaveAttribute('aria-disabled')
    expect(card.getByText('Settled')).toBeVisible()
  })

  test('is said of the first one where none of them is printed', async () => {
    const other = heard({ key: 'b', heard: said({ name: 'Stamlo' }), answer: same })
    open([heard({ answer: same }), other], ['heard', 'b'])
    await save()
    expect(sentences()).toEqual([`amlodipine 5 mg ${SAID}`])
  })

  test('one alone is enough', async () => {
    const pantium = onPaper({
      ...{ key: 'pantium', paper: printed({ name: 'Pantium', dose: '40 mg' }) },
      ...{ other_names: ['pantoprazole'], answer: same },
    })
    const { now } = open([...both, pantium], ['pantium'])
    await save()
    expect(sentences()).toEqual([`Pantium 40 mg ${SAID}`])
    expect(screen.getByText('1 to check')).toBeVisible()
    expect(waiting(now.visit, {}, []).map(({ key, id }) => [key, id])).toEqual([
      ['pantium', 'pantium nowhere'],
    ])
  })

  test('is told apart from what was typed there', async () => {
    const typed = { choice: 'typed', name: null, dose: null } as const
    const { user } = open([heard({ answer: same, choices: [MENTIONED, typed] })], ['heard'])
    await save()
    await user.click(summaryOf('heard'))
    await user.click(screen.getByRole('button', { name: 'Something else' }))
    await user.type(screen.getByRole('textbox', { name: 'Strength' }), '10')
    expect(sentences()).toHaveLength(2)
    await user.click(summaryOf('heard'))
    expect(sentences()).toHaveLength(2)
  })

  test('a form with nothing in it closes with its row', async () => {
    const typed = { choice: 'typed', name: null, dose: null } as const
    const { user } = open([heard({ answer: same, choices: [MENTIONED, typed] })], ['heard'])
    await save()
    await user.click(summaryOf('heard'))
    await user.click(screen.getByRole('button', { name: 'Something else' }))
    await user.click(summaryOf('heard'))
    await user.click(summaryOf('heard'))
    expect(screen.queryByRole('textbox', { name: 'Strength' })).toBeNull()
  })

  test('that only the Mac knows of is said like every refused save', async () => {
    const { user, now } = open([heard({ answer: gave('heard', 'amlodipine', '5 mg') })])
    now.refuse = 'A medicine may be missing from the note. Look at its row once more.'
    await user.click(await save())
    expect(await screen.findByRole('alert')).toHaveTextContent(now.refuse)
  })

  test('is not said where nobody can change it here', async () => {
    const lines = both
    stubApi(() => ({
      body: visit({ lines, nowhere: ['heard', 'paper'], locked: 'This is Meera’s recording.' }),
    }))
    render(<VisitPage id="doc-visit" />)
    await screen.findByText('This is Meera’s recording.')
    expect(waits()).toBeNull()
  })
})

test('a saved note does not know the names any more', async () => {
  const settled = {
    ...{ part: 'medicine', choice: 'mentioned', name: 'amlodipine', dose: null, about: null },
    ...{ words: null, day: null, timing: null, duration: null, paper: null, by_person: true },
    ...{ heard: said({ name: 'amlodipine' }), order: 1, why: ['other_name'], clips: [] },
  } as VisitOut['settled'][number]
  stubApi(() => ({ body: visit({ state: 'confirmed', settled: [settled] }) }))
  render(<VisitPage id="doc-visit" />)
  expect(await screen.findByText('Only talked about')).toBeVisible()
})

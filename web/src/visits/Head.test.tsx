import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { VisitOut, VisitPaperOut } from '../api/types.ts'
import { DayUnknown, HearAgain, Prescription } from './Head.tsx'
import { visit } from './testData.ts'

afterEach(() => window.history.replaceState(null, '', '/'))

const paper = (id: string, given: Partial<VisitPaperOut> = {}): VisitPaperOut => ({
  id,
  description: `Prescription ${id}`,
  day: '2026-12-14',
  day_printed: true,
  ...given,
})

function head(given: Partial<VisitOut> = {}, busy = false, problem?: string) {
  const onPick = vi.fn<() => void>()
  const onLeave = vi.fn<() => void>()
  render(
    <Prescription
      visit={visit(given)}
      busy={busy}
      problem={problem}
      onPick={onPick}
      onLeave={onLeave}
    />,
  )
  return { onPick, onLeave, user: userEvent.setup() }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const noButtons = () => expect(screen.queryAllByRole('button')).toHaveLength(0)

describe('choosing the prescription', () => {
  test('the one in use is marked, and another or none can be picked', async () => {
    const { user, onPick } = head({ others: [paper('b', { day: '2026-12-01' })] })
    await user.click(button('Change prescription'))
    const dialog = screen.getByRole('dialog', { name: 'Choose a prescription' })
    expect(
      within(dialog).getByRole('button', { name: /from Dr Iyer, 14 December/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    const other = within(dialog).getByRole('button', { name: /Prescription b, 1 December/ })
    expect(other).toHaveAttribute('aria-pressed', 'false')
    await user.click(other)
    expect(onPick).toHaveBeenLastCalledWith({ doc_id: 'b', none_of_these: false })
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(button('Change prescription'))
    await user.click(button('None of these'))
    expect(onPick).toHaveBeenLastCalledWith({ doc_id: null, none_of_these: true })
  })

  test('Cancel picks nothing and goes back to the button', async () => {
    const { user, onPick } = head()
    await user.click(button('Change prescription'))
    await user.click(button('Cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button('Change prescription')).toHaveFocus()
    expect(onPick).not.toHaveBeenCalled()
  })

  test('two of the day are both offered, each with a way to look at it', async () => {
    const { user, onPick, onLeave } = head({ prescription: null, others: [paper('a'), paper('b')] })
    expect(
      screen.getByText('There are two prescriptions of this day. Which one is from this visit?'),
    ).toBeInTheDocument()
    const look = screen.getByRole('link', { name: 'Look at it: Prescription b, 14 December' })
    expect(look).toHaveAttribute('href', '/doc/b')
    await user.click(look)
    expect(onLeave).toHaveBeenCalledOnce()
    expect(window.location.pathname).toBe('/doc/b')
    expect(onPick).not.toHaveBeenCalled()
    await user.click(button('Prescription b'))
    expect(onPick).toHaveBeenCalledWith({ doc_id: 'b', none_of_these: false })
  })

  test('nothing is picked while the last change is being saved', async () => {
    const { user, onPick } = head({ prescription: null, others: [paper('a'), paper('b')] }, true)
    expect(button('Prescription a')).toHaveAttribute('aria-disabled', 'true')
    await user.click(button('Prescription a'))
    expect(onPick).not.toHaveBeenCalled()
  })

  test('after "None of these" one can still be chosen', async () => {
    const { user } = head({ prescription: null, no_prescription: true, others: [paper('a')] })
    expect(screen.getByText('Not checked against a prescription.')).toBeInTheDocument()
    await user.click(button('Choose a prescription'))
    expect(button('None of these')).toHaveAttribute('aria-pressed', 'true')
  })

  test.each([
    [false, /^No prescription is filed for this visit\./],
    [true, 'Not checked against a prescription.'],
  ])('with no paper to choose there is no button (%s)', (none, words) => {
    head({ prescription: null, no_prescription: none })
    expect(screen.getByText(words)).toBeInTheDocument()
    noButtons()
  })

  test.each<[string, Partial<VisitOut>]>([
    ['saved', { state: 'confirmed' }],
    ['locked', { locked: 'Only Meera can change this.' }],
    ['locked with two of the day', { locked: 'No.', prescription: null }],
  ])('a %s visit offers no change', (_name, given) => {
    head({ others: [paper('a'), paper('b')], ...given })
    noButtons()
    expect(screen.queryByRole('link')).toBeNull()
  })

  test('a change that failed says why', () => {
    head({}, false, 'Not saved.')
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved.')
  })
})

describe('the day of the visit', () => {
  function day(given: Partial<VisitOut> = {}, busy = false, problem?: string) {
    const onSet = vi.fn<() => void>()
    render(
      <DayUnknown
        visit={visit({ day_known: false, ...given })}
        busy={busy}
        problem={problem}
        onSet={onSet}
      />,
    )
    return { onSet, user: userEvent.setup() }
  }

  test('the chosen day is sent, and no day is not', async () => {
    const { user, onSet } = day()
    await user.click(button('Set the day'))
    expect(onSet).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Day of the visit'), '2026-01-10')
    await user.click(button('Set the day'))
    expect(onSet).toHaveBeenCalledExactlyOnceWith('2026-01-10')
  })

  test('nothing is sent while the last change is being saved', async () => {
    const { user, onSet } = day({}, true)
    await user.type(screen.getByLabelText('Day of the visit'), '2026-01-10')
    await user.click(button('Set the day'))
    expect(onSet).not.toHaveBeenCalled()
  })

  test('a locked phone is told and cannot set it, and a failure says why', () => {
    day({ locked: 'Only Meera can change this.' }, false, 'Not saved.')
    expect(screen.getByText(/Day not known/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Day of the visit')).toBeNull()
    noButtons()
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved.')
  })
})

describe('hearing again', () => {
  function again(answers: number, busy = false) {
    const onConfirm = vi.fn<() => void>()
    render(<HearAgain answers={answers} busy={busy} onConfirm={onConfirm} />)
    return { onConfirm, user: userEvent.setup() }
  }
  const inDialog = (name: string) =>
    within(screen.getByRole('dialog')).getByRole('button', { name })

  test('Cancel has the focus, and Cancel and Escape keep the answers', async () => {
    const { user, onConfirm } = again(1)
    await user.click(button('Hear it again'))
    expect(screen.getByText('Your 1 answer will be cleared.')).toBeInTheDocument()
    expect(inDialog('Cancel')).toHaveFocus()
    await user.click(inDialog('Cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(button('Hear it again'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  test('with no answer yet, nothing is said to be cleared', async () => {
    const { user, onConfirm } = again(0)
    await user.click(button('Hear it again'))
    expect(screen.queryByText(/will be cleared/)).toBeNull()
    await user.click(inDialog('Hear it again'))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  test('it is not asked for while the last change is being saved', async () => {
    const { user, onConfirm } = again(2, true)
    await user.click(button('Hear it again'))
    await user.click(inDialog('Hear it again'))
    expect(onConfirm).not.toHaveBeenCalled()
  })
})

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

import { reminderSettings, stubApi } from '../test/api.ts'
import { loadStyles } from '../test/styles.ts'
import { LeadSettings } from './LeadSettings.tsx'

function show(handler: Parameters<typeof stubApi>[0] = () => undefined) {
  const onClose = vi.fn<() => void>()
  const onSaved = vi.fn<() => void>()
  const api = stubApi((call) => {
    const mine = handler(call)
    if (mine !== undefined) return mine
    if (call.method === 'GET') return { body: reminderSettings() }
    return { body: reminderSettings() }
  })
  // The screen's stylesheet starts at its root, so the dialog is drawn inside it, as in the app.
  render(
    <div className="coming-page">
      <LeadSettings open onClose={onClose} onSaved={onSaved} />
    </div>,
  )
  return { onClose, onSaved, ...api }
}

describe('LeadSettings', () => {
  test('says so when the settings cannot be read', async () => {
    show((call) =>
      call.method === 'GET'
        ? { status: 500, body: { detail: 'The settings could not be read.' } }
        : undefined,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('The settings could not be read.')
  })

  test('offers Try again, which reads the settings again', async () => {
    let fail = true
    const { calls } = show((call) =>
      fail && call.method === 'GET'
        ? { status: 500, body: { detail: 'The settings could not be read.' } }
        : undefined,
    )
    const user = userEvent.setup()
    await screen.findByRole('alert')
    fail = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('Show reminders for the next')).toHaveValue(60)
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2)
  })

  test('a lead can change unit, and one can be removed from a rule with several', async () => {
    const { calls, onSaved, onClose } = show()
    const user = userEvent.setup()
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    const unit = await within(dialog).findByLabelText('Insurance policy renewal, reminder 3: unit')
    await user.selectOptions(unit, 'months')
    await user.click(
      within(dialog).getByRole('button', { name: 'Remove reminder 1 of Insurance policy renewal' }),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(onClose).toHaveBeenCalled()
    const put = calls.find((c) => c.method === 'PUT')
    expect(put?.body).toMatchObject({
      leads: { policy_renewal: [{ days: 30 }, { months: 7 }] },
    })
  })

  test('a month lead adds a month lead, and a rule stops at six', async () => {
    show()
    const user = userEvent.setup()
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    const add = await within(dialog).findByRole('button', { name: 'Add a reminder to Passport' })
    await user.click(add)
    expect(within(dialog).getByLabelText('Passport, reminder 2: number')).toHaveValue(1)
    expect(within(dialog).getByLabelText('Passport, reminder 2: unit')).toHaveValue('months')
    for (let i = 0; i < 4; i += 1) {
      await user.click(within(dialog).getByRole('button', { name: 'Add a reminder to Passport' }))
    }
    expect(
      within(dialog).queryByRole('button', { name: 'Add a reminder to Passport' }),
    ).not.toBeInTheDocument()
  })

  test('an empty or too large number is said and nothing is sent', async () => {
    const { calls } = show()
    const user = userEvent.setup()
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    const number = await within(dialog).findByLabelText('Passport, reminder 1: number')
    await user.clear(number)
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Check the numbers')
    await user.type(number, '30')
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Check the numbers')
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  test('an unknown rule is named in plain words', async () => {
    show((call) =>
      call.method === 'GET'
        ? { body: reminderSettings({ leads: { some_new_rule: [{ days: 3 }] } }) }
        : undefined,
    )
    expect(await screen.findByText('some new rule')).toBeInTheDocument()
  })

  test('Cancel closes without saving', async () => {
    const { onClose, calls } = show()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  test('the Save row stays in view while the list of rules scrolls', async () => {
    loadStyles()
    show()
    const dialog = await screen.findByRole('dialog')
    const save = await within(dialog).findByRole('button', { name: 'Save' })
    const row = save.closest('.actions')
    expect(row).not.toBeNull()
    expect(getComputedStyle(row as Element).position).toBe('sticky')
  })

  test('a rule line keeps its number, unit and Remove on one line', async () => {
    loadStyles()
    show()
    const dialog = await screen.findByRole('dialog')
    const remove = (
      await within(dialog.querySelector('form') as HTMLElement).findAllByRole('button', {
        name: /^Remove reminder/,
      })
    )[0]
    const controls = remove?.closest('.lead-controls') as Element
    expect(getComputedStyle(controls).flexWrap).toBe('nowrap')
    expect(controls.querySelectorAll('input, select, button')).toHaveLength(3)
  })

  test('Keep at least one sits after the controls group, on its own line', async () => {
    loadStyles()
    show()
    const dialog = await screen.findByRole('dialog')
    const group = await within(dialog).findByRole('group', { name: 'Passport' })
    const why = within(group).getByText('Keep at least one')
    const controls = group.querySelector('.lead-controls') as Element
    expect(controls.contains(why)).toBe(false)
    expect(why.previousElementSibling).toBe(controls)
    expect(getComputedStyle(why).flexBasis).toBe('100%')
    expect(getComputedStyle(why.parentElement as Element).flexWrap).toBe('wrap')
  })

  test('the last reminder of a rule cannot be removed, and the line says why', async () => {
    show()
    const dialog = await screen.findByRole('dialog')
    const group = await within(dialog).findByRole('group', { name: 'Passport' })
    const remove = within(group).getByRole('button', { name: /^Remove reminder 1/ })
    expect(remove).toBeDisabled()
    expect(remove).toHaveAccessibleDescription('Keep at least one')
    const many = within(
      await within(dialog).findByRole('group', { name: 'Insurance policy renewal' }),
    )
    expect(many.getAllByRole('button', { name: /^Remove reminder/ })[0]).toBeEnabled()
    expect(many.queryByText('Keep at least one')).not.toBeInTheDocument()
  })
})

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

import { stubApi, type Call } from '../test/api.ts'
import { loadStyles } from '../test/styles.ts'
import { ChecklistDialog } from './ChecklistDialog.tsx'

function show(
  extra: (call: Call) => ReturnType<Parameters<typeof stubApi>[0]> = () => undefined,
  onFile?: ReadonlySet<string>,
) {
  const onClose = vi.fn<() => void>()
  const onSaved = vi.fn<() => void>()
  const api = stubApi((call) => {
    const mine = extra(call)
    if (mine !== undefined) return mine
    if (call.path === '/v1/settings/checklist' && call.method === 'GET')
      return { body: { checklist: { p1: ['pan'], p2: ['passport'] } } }
    if (call.path === '/v1/settings/summary' && call.method === 'GET')
      return { body: { window_days: 60 } }
    if (call.method === 'PUT') return { body: {} }
    return undefined
  })
  render(
    <ChecklistDialog
      open
      personId="p1"
      personName="Ravi Kumar Rao"
      onFile={onFile}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
  return { onClose, onSaved, ...api }
}

describe('ChecklistDialog', () => {
  test("lists the kinds as checkboxes grouped by area, the person's own ticked", async () => {
    show()
    const dialog = await screen.findByRole('dialog', { name: 'Expected papers for Ravi Kumar Rao' })
    const identity = await within(dialog).findByRole('group', { name: 'Identity' })
    expect(within(identity).getByRole('checkbox', { name: 'PAN card' })).toBeChecked()
    expect(within(identity).getByRole('checkbox', { name: 'Passport' })).not.toBeChecked()
    expect(within(dialog).getByRole('group', { name: 'Insurance' })).toBeInTheDocument()
    expect(
      within(dialog).getByText('The PDF updates at the next filing or tonight.'),
    ).toBeInTheDocument()
  })

  test("saves this person's kinds, keeps the others, and the window, then refreshes the page", async () => {
    const { calls, onSaved, onClose } = show()
    const user = userEvent.setup()
    const dialog = await screen.findByRole('dialog')
    await user.click(await within(dialog).findByRole('checkbox', { name: 'Passport' }))
    await user.click(within(dialog).getByRole('checkbox', { name: 'PAN card' }))
    const days = within(dialog).getByRole('spinbutton', { name: /running out/i })
    await user.clear(days)
    await user.type(days, '90')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(onClose).toHaveBeenCalled()
    const checklist = calls.find((c) => c.method === 'PUT' && c.path === '/v1/settings/checklist')
    expect(checklist?.body).toEqual({ checklist: { p1: ['passport'], p2: ['passport'] } })
    const window = calls.find((c) => c.method === 'PUT' && c.path === '/v1/settings/summary')
    expect(window?.body).toEqual({ window_days: 90 })
  })

  test('a load error says so and Try again reads it again', async () => {
    let fail = true
    const { calls } = show((call) =>
      fail && call.method === 'GET'
        ? { status: 500, body: { detail: 'The checklist could not be read.' } }
        : undefined,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('The checklist could not be read.')
    fail = false
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('checkbox', { name: 'PAN card' })).toBeChecked()
    expect(calls.filter((c) => c.path === '/v1/settings/checklist')).toHaveLength(2)
  })

  test('a save that is refused shows the sentence and keeps the dialog open', async () => {
    const { onClose, onSaved } = show((call) =>
      call.method === 'PUT' && call.path === '/v1/settings/checklist'
        ? { status: 422, body: { detail: 'There is no document type called nope.' } }
        : undefined,
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'There is no document type called nope.',
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
  })

  test('while saving the button says so and cannot be pressed twice', async () => {
    let release: (() => void) | undefined
    const held = new Promise<{ body: object }>((resolve) => {
      release = () => resolve({ body: {} })
    })
    const { calls } = show((call) =>
      call.method === 'PUT' && call.path === '/v1/settings/checklist' ? held : undefined,
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save' }))
    const saving = await screen.findByRole('button', { name: 'Saving' })
    expect(saving).toBeDisabled()
    release?.()
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT').length).toBeGreaterThan(0))
  })

  test('when the second save fails the page still reloads and the dialog names the part', async () => {
    const { calls, onSaved, onClose } = show((call) =>
      call.method === 'PUT' && call.path === '/v1/settings/summary'
        ? { status: 422, body: { detail: 'The window was refused.' } }
        : undefined,
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The checklist was saved, but the running-out window was not')
    expect(alert).toHaveTextContent('The window was refused.')
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    expect(calls.some((c) => c.method === 'PUT' && c.path === '/v1/settings/checklist')).toBe(true)
  })

  test('when the first save fails the page is not reloaded', async () => {
    const { onSaved } = show((call) =>
      call.method === 'PUT' && call.path === '/v1/settings/checklist'
        ? { status: 422, body: { detail: 'Refused.' } }
        : undefined,
    )
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Refused.')
    expect(onSaved).not.toHaveBeenCalled()
  })

  test('a window outside 7 to 365 is refused before anything is sent', async () => {
    const { calls } = show()
    const user = userEvent.setup()
    const days = await screen.findByRole('spinbutton', { name: /running out/i })
    await user.clear(days)
    await user.type(days, '3')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('between 7 and 365')
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  test('the window box is named by the words beside it, and sits below the checkboxes', async () => {
    show()
    const dialog = await screen.findByRole('dialog')
    const visible = 'Count a paper as running out this many days before its date (for everyone)'
    const days = await within(dialog).findByRole('spinbutton', { name: visible })
    expect(days).not.toHaveAttribute('aria-label')
    const boxes = within(dialog).getAllByRole('checkbox')
    expect(
      boxes.every((box) => box.compareDocumentPosition(days) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true)
  })

  test('the focus lands on a checkbox, not on the setting for everyone', async () => {
    show()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('group', { name: 'Identity' })
    await waitFor(() => expect(document.activeElement).toHaveAttribute('type', 'checkbox'))
  })

  test('the Save row stays in view while the checklist scrolls', async () => {
    loadStyles()
    show()
    const dialog = await screen.findByRole('dialog')
    const save = await within(dialog).findByRole('button', { name: 'Save' })
    expect(getComputedStyle(save.closest('.actions') as Element).position).toBe('sticky')
  })

  test('a person with papers of two kinds and no saved checklist ticks them with On file, saves them, and lets one be unticked', async () => {
    const emptySaved = (call: Call) =>
      call.path === '/v1/settings/checklist' && call.method === 'GET'
        ? { body: { checklist: { p2: ['passport'] } } }
        : undefined
    const { calls, onSaved } = show(emptySaved, new Set(['passport', 'health_policy']))
    const user = userEvent.setup()
    const dialog = await screen.findByRole('dialog')
    const passport = await within(dialog).findByRole('checkbox', { name: 'Passport' })
    const health = within(dialog).getByRole('checkbox', { name: 'Health policy' })
    expect(passport).toBeChecked()
    expect(health).toBeChecked()
    const passportNote = within(passport.closest('label')!).getByText('On file')
    const healthNote = within(health.closest('label')!).getByText('On file')
    expect(passportNote).toHaveClass('hint')
    expect(healthNote).toHaveClass('hint')

    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const firstPut = calls.find((c) => c.method === 'PUT' && c.path === '/v1/settings/checklist')
    expect(firstPut?.body).toEqual({
      checklist: { p1: ['health_policy', 'passport'], p2: ['passport'] },
    })
  })

  test('unticking an on-file kind and saving leaves it out', async () => {
    const emptySaved = (call: Call) =>
      call.path === '/v1/settings/checklist' && call.method === 'GET'
        ? { body: { checklist: {} } }
        : undefined
    const { calls, onSaved } = show(emptySaved, new Set(['passport', 'health_policy']))
    const user = userEvent.setup()
    const dialog = await screen.findByRole('dialog')
    const health = await within(dialog).findByRole('checkbox', { name: 'Health policy' })
    await user.click(health)
    expect(health).not.toBeChecked()
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/v1/settings/checklist')
    expect(put?.body).toEqual({ checklist: { p1: ['passport'] } })
  })
})

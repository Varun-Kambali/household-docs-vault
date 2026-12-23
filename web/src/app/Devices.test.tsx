import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { formatClock, formatWhen } from '../inbox/steps.ts'
import type { DeviceOut } from '../api/types.ts'
import { stubApi, type Call, type Reply } from '../test/api.ts'
import { Devices } from './Devices.tsx'
import { announceMacBack } from './reach.ts'
import { resetSession, saidWhose } from './useSession.ts'

const NOW = new Date('2026-12-07T12:00:00Z')
const THIS: DeviceOut = {
  id: 'd-this',
  name: 'Android phone',
  platform: 'android',
  last_used: '2026-12-07T09:00:00Z',
  this_device: true,
  reveals: [],
  calendar_links: [],
}
const OTHER: DeviceOut = {
  id: 'd-other',
  name: 'iPhone',
  platform: 'iphone',
  last_used: '2026-12-01T09:00:00Z',
  this_device: false,
  reveals: [],
  calendar_links: [],
}

function serve(kind: 'mac' | 'tailnet', devices: DeviceOut[]) {
  let list = devices
  return stubApi((call: Call) => {
    if (call.path === '/v1/session') return { body: { kind, device: kind === 'mac' ? null : THIS } }
    if (call.method === 'GET' && call.path === '/v1/devices') return { body: list }
    if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
    if (call.method === 'DELETE' && call.path.startsWith('/v1/devices/')) {
      list = list.filter((d) => `/v1/devices/${d.id}` !== call.path)
      return { status: 204 }
    }
    if (call.method === 'PATCH') {
      const id = call.path.split('/').at(-1)
      const name = (call.body as { name: string }).name
      list = list.map((d) => (d.id === id ? { ...d, name } : d))
      return { body: list.find((d) => d.id === id) }
    }
    return undefined
  })
}

beforeEach(() => {
  resetSession()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('whose phone each one is', () => {
  const HOUSE = [
    { id: 'p1', name: 'Ravi Kumar Rao', aliases: [], papers: 2, moving: 0 },
    { id: 'p2', name: 'Kavita Rao', aliases: [], papers: 1, moving: 0 },
  ]
  function house(kind: 'mac' | 'tailnet') {
    const mine = { ...THIS, person: 'p1', this_device: kind !== 'mac' }
    return stubApi((call: Call) => {
      if (call.path === '/v1/session')
        return { body: { kind, device: kind === 'mac' ? null : mine } }
      if (call.path === '/v1/people') return { body: HOUSE }
      if (call.method === 'PUT') return { body: { ...OTHER, person: 'p2' } }
      if (call.path === '/v1/devices') return { body: [mine, OTHER] }
      if (call.path === '/v1/calendar-links/earlier') return { body: [] }
      return undefined
    })
  }
  const offers = () =>
    screen.queryAllByRole('button', { name: /^Change whose it is/ }).map((b) => b.ariaLabel)

  test('the list waits for the names, so no button moves under a finger', async () => {
    let give!: (reply: Reply) => void
    const names = new Promise<Reply>((done) => {
      give = done
    })
    stubApi((call: Call) => {
      if (call.path === '/v1/session')
        return { body: { kind: 'tailnet', device: { ...THIS, person: 'p1' } } }
      if (call.path === '/v1/people') return names
      if (call.path === '/v1/devices') return { body: [{ ...THIS, person: 'p1' }, OTHER] }
      if (call.path === '/v1/calendar-links/earlier') return { body: [] }
      return undefined
    })
    render(<Devices />)
    await act(async () => {
      await new Promise((done) => setTimeout(done, 20))
    })
    expect(screen.queryByRole('button', { name: 'Sign out iPhone' })).toBeNull()
    await act(async () => give({ body: HOUSE }))
    expect(await screen.findByRole('button', { name: 'Sign out iPhone' })).toBeVisible()
    expect(screen.getByText("Ravi Kumar Rao's phone")).toBeVisible()
  })

  test('a phone shows whose each one is, and changes only its own', async () => {
    house('tailnet')
    render(<Devices />)
    expect(await screen.findByText("Ravi Kumar Rao's phone")).toBeVisible()
    expect(screen.getByText('Has not said whose it is')).toBeVisible()
    await waitFor(() => expect(offers()).toEqual(['Change whose it is: Android phone']))
  })

  test('an answer given in the question after a sign-in shows on the row under it', async () => {
    stubApi((call: Call) => {
      if (call.path === '/v1/session') return { body: { kind: 'tailnet', device: THIS } }
      if (call.path === '/v1/people') return { body: HOUSE }
      if (call.path === '/v1/devices') return { body: [THIS, OTHER] }
      if (call.path === '/v1/calendar-links/earlier') return { body: [] }
      return undefined
    })
    render(<Devices />)
    expect(await screen.findAllByText('Has not said whose it is')).toHaveLength(2)
    act(() => saidWhose({ ...THIS, person: 'p1' }))
    expect(screen.getByText("Ravi Kumar Rao's phone")).toBeVisible()
    expect(screen.getAllByText('Has not said whose it is')).toHaveLength(1)
  })

  test('the Mac changes any', async () => {
    const { calls } = house('mac')
    render(<Devices />)
    await waitFor(() => expect(offers()).toHaveLength(2))
    await userEvent.click(screen.getByRole('button', { name: 'Change whose it is: iPhone' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Whose phone is iPhone?' }))
    await userEvent.click(sheet.getByRole('button', { name: 'Kavita Rao' }))
    expect(await screen.findByText("Kavita Rao's phone")).toBeVisible()
    expect(screen.getByText("iPhone is now Kavita Rao's phone.")).toBeInTheDocument()
    const put = calls.find((c) => c.method === 'PUT')
    expect([put?.path, put?.body]).toEqual(['/v1/devices/d-other/person', { person: 'p2' }])
  })
})

describe('the signed-in devices list', () => {
  test('lists devices with last use, marks this device, signs another out after a confirm', async () => {
    const user = userEvent.setup()
    const { calls } = serve('tailnet', [THIS, OTHER])
    render(<Devices />)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Signed-in devices' }),
    ).toBeVisible()
    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]!).getByText('Android phone')).toBeVisible()
    expect(within(rows[0]!).getByText('This device')).toBeVisible()
    expect(within(rows[0]!).getByText(/Last used today/)).toBeVisible()
    expect(within(rows[1]!).queryByText('This device')).toBeNull()
    expect(within(rows[1]!).getByText(/Last used 1 Dec 2026/)).toBeVisible()

    await user.click(within(rows[1]!).getByRole('button', { name: 'Sign out iPhone' }))
    // Nothing is ended until the confirm.
    const dialog = await screen.findByRole('dialog')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1))
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
      '/v1/devices/d-other',
    ])
  })

  test('keeping a device in the confirm ends nothing', async () => {
    const user = userEvent.setup()
    const { calls } = serve('tailnet', [THIS, OTHER])
    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Sign out iPhone' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep signed in' }),
    )
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  test('on the Mac (kind mac) the list shows but there is no Sign out for the Mac', async () => {
    // The real Mac lists only phones with a session, none of them this device.
    serve('mac', [
      { ...THIS, this_device: false },
      { ...OTHER, this_device: false },
    ])
    render(<Devices />)
    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(screen.queryByText('This device')).toBeNull()
    for (const row of rows)
      expect(within(row).getByRole('button', { name: /^Sign out / })).toBeVisible()
  })

  test('a row for the Mac itself never gets a Sign out', async () => {
    const mac: DeviceOut = {
      id: 'mac',
      name: 'This Mac',
      platform: 'mac',
      last_used: '2026-12-07T10:00:00Z',
      this_device: true,
      reveals: [],
      calendar_links: [],
    }
    serve('mac', [mac, OTHER])
    render(<Devices />)
    const rows = await screen.findAllByRole('listitem')
    expect(within(rows[0]!).getByText('This Mac')).toBeVisible()
    expect(within(rows[0]!).queryByRole('button', { name: /Sign out/ })).toBeNull()
    expect(within(rows[1]!).getByRole('button', { name: 'Sign out iPhone' })).toBeVisible()
  })

  test('a laptop that signed in over the tailnet can be signed out', async () => {
    serve('mac', [{ ...OTHER, name: 'Mac', platform: 'mac' }])
    render(<Devices />)
    expect(await screen.findByRole('button', { name: 'Sign out Mac' })).toBeVisible()
  })

  test('with no phone signed in the list says so', async () => {
    serve('mac', [])
    render(<Devices />)
    expect(await screen.findByText('No phone is signed in.')).toBeVisible()
    expect(screen.queryByRole('list')).toBeNull()
  })

  test('the sign-out confirm opens on Keep signed in, so a quick Enter ends nothing', async () => {
    const user = userEvent.setup()
    const { calls } = serve('tailnet', [THIS, OTHER])
    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Sign out iPhone' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Keep signed in' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  test('renames a device', async () => {
    const user = userEvent.setup()
    serve('tailnet', [THIS, OTHER])
    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Rename iPhone' }))
    const box = screen.getByLabelText('Name of this device')
    await user.clear(box)
    await user.type(box, 'Rohan iPhone{Enter}')
    expect(await screen.findByText('Rohan iPhone')).toBeVisible()
    expect(screen.queryByLabelText('Name of this device')).toBeNull()
  })

  test('shows the server sentence when the list cannot be read', async () => {
    stubApi((call) => {
      if (call.path === '/v1/calendar-links/earlier') return { body: [] }
      return call.path === '/v1/devices'
        ? { status: 500, body: { detail: 'This could not be read.' } }
        : undefined
    })
    render(<Devices />)
    expect(await screen.findByRole('alert')).toHaveTextContent('This could not be read.')
  })

  test('Escape or Cancel leaves the name as it was and the keyboard on Rename', async () => {
    const user = userEvent.setup()
    const { calls } = serve('tailnet', [THIS, OTHER])
    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Rename iPhone' }))
    await user.type(screen.getByLabelText('Name of this device'), ' two{Escape}')
    expect(screen.queryByLabelText('Name of this device')).toBeNull()
    expect(screen.getByRole('button', { name: 'Rename iPhone' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Rename iPhone' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('iPhone')).toBeVisible()
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  test('a refused rename shows the server sentence and keeps the box open', async () => {
    const user = userEvent.setup()
    stubApi((call) => {
      if (call.path === '/v1/devices' && call.method === 'GET') return { body: [THIS, OTHER] }
      if (call.path === '/v1/calendar-links/earlier' && call.method === 'GET') return { body: [] }
      if (call.method === 'PATCH')
        return { status: 422, body: { detail: 'a device name is 1 to 60 characters' } }
      return undefined
    })
    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Rename iPhone' }))
    await user.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('a device name is 1 to 60')
    expect(screen.getByLabelText('Name of this device')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Save name' })).toBeEnabled()
  })

  test('signing out this device ends the session without asking', async () => {
    const user = userEvent.setup()
    const { calls } = serve('tailnet', [THIS, OTHER])
    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Sign out Android phone' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/session')).toBe(true),
    )
  })

  test('signing out this device with the Mac away says so beside the button (ctx-4)', async () => {
    const user = userEvent.setup()
    stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET')
        return { body: { kind: 'tailnet', device: THIS } }
      if (call.path === '/v1/devices') return { body: [THIS, OTHER] }
      if (call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'DELETE') return { status: 503, body: { detail: 'Not now.' } }
      return undefined
    })
    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Sign out Android phone' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Still signed in.')
    expect(alert.closest('li')).toBe(
      screen.getByRole('button', { name: 'Sign out Android phone' }).closest('li'),
    )
  })

  test('a refused sign-out shows the server sentence in the confirm', async () => {
    const user = userEvent.setup()
    stubApi((call) => {
      if (call.path === '/v1/devices' && call.method === 'GET') return { body: [THIS, OTHER] }
      if (call.path === '/v1/calendar-links/earlier' && call.method === 'GET') return { body: [] }
      if (call.method === 'DELETE')
        return { status: 404, body: { detail: 'That device is not known.' } }
      return undefined
    })
    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Sign out iPhone' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That device is not known.')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  test('says yesterday, and does not guess at a time it cannot read', async () => {
    serve('tailnet', [
      { ...THIS, last_used: '2026-12-06T10:00:00Z' },
      { ...OTHER, last_used: 'not a time' },
    ])
    render(<Devices />)
    expect(await screen.findByText('Last used yesterday')).toBeVisible()
    expect(screen.getByText('Last used at a time that cannot be read')).toBeVisible()
  })

  test('the devices are one list with Rename and Sign out as buttons', async () => {
    serve('tailnet', [THIS, OTHER])
    render(<Devices />)
    const sheet = (
      await screen.findByRole('heading', { level: 2, name: 'Signed-in devices' })
    ).closest('section.group') as HTMLElement
    expect(sheet).not.toBeNull()
    expect(within(sheet).getByText('2')).toHaveClass('group-count')
    const list = within(sheet).getByRole('list')
    expect(list).toHaveClass('group-rows')
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.querySelector('.device-meta')).toHaveTextContent(
      `Last used today, ${formatClock(THIS.last_used)}`,
    )
    expect(rows[0]!.querySelector('.device-icon svg.ic')).not.toBeNull()
    const rename = within(rows[0]!).getByRole('button', { name: 'Rename Android phone' })
    expect(rename).toHaveClass('button')
    expect(rename).not.toHaveClass('link-button')
    const signOut = within(rows[0]!).getByRole('button', { name: 'Sign out Android phone' })
    expect(signOut).toHaveClass('button', 'button-danger')
    expect(signOut).not.toHaveClass('link-button')
  })

  test('the current device carries the This device tag', async () => {
    serve('tailnet', [THIS, OTHER])
    render(<Devices />)
    const rows = await screen.findAllByRole('listitem')
    const tag = within(rows[0]!).getByText('This device').closest('.tag')
    expect(tag).not.toBeNull()
    expect(tag).toHaveClass('device-this')
    expect(within(rows[1]!).queryByText('This device')).toBeNull()
  })

  test('lists card reveals under each device newest first', async () => {
    serve('tailnet', [
      {
        ...THIS,
        reveals: [
          {
            document_id: 'doc-card-2',
            title: 'Card - Axis Bank ending 4242',
            at: '2026-12-07T11:30:00Z',
          },
          {
            document_id: 'doc-card-1',
            title: 'Card - Deccan Trust Bank ending 1111',
            at: '2026-12-07T09:15:00Z',
          },
        ],
      },
      OTHER,
    ])
    render(<Devices />)
    const revealsList = await screen.findByRole('list', { name: 'Card reveals on Android phone' })
    const items = within(revealsList).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent(/^Card - Axis Bank ending 4242, /)
    expect(items[1]).toHaveTextContent(/^Card - Deccan Trust Bank ending 1111, /)
  })

  test('Make a calendar link shows the link once, with Copy, and lists it with Cancel', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const madeUrl = 'https://arca.example.ts.net/cal/synthetic-token-1.ics'
    const madeLink = {
      token_hash: 'a'.repeat(64),
      kind: 'feed' as const,
      created_at: '2026-12-07T12:00:00Z',
      expires_at: null,
    }
    let current = [
      { ...THIS, calendar_links: [] as (typeof madeLink)[] },
      { ...OTHER, calendar_links: [] as (typeof madeLink)[] },
    ]
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: current }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/calendar-links') {
        current = current.map((d) => (d.id === THIS.id ? { ...d, calendar_links: [madeLink] } : d))
        return { body: { url: madeUrl, link: madeLink } }
      }
      if (call.method === 'DELETE' && call.path === `/v1/calendar-links/${madeLink.token_hash}`) {
        current = current.map((d) => (d.id === THIS.id ? { ...d, calendar_links: [] } : d))
        return { status: 204 }
      }
      return undefined
    })

    render(<Devices />)
    const thisRow = (await screen.findByText('Android phone')).closest('li') as HTMLElement
    const otherRow = screen.getByText('iPhone').closest('li') as HTMLElement

    // One polite status region stays mounted from the start.
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('')

    // Only This device has the two link-making buttons.
    expect(within(otherRow).queryByRole('button', { name: 'Make a calendar link' })).toBeNull()
    expect(within(otherRow).queryByRole('button', { name: 'Make an alarm test link' })).toBeNull()
    const makeCal = within(thisRow).getByRole('button', { name: 'Make a calendar link' })
    const makeAlarm = within(thisRow).getByRole('button', { name: 'Make an alarm test link' })
    expect(makeCal).toHaveClass('button')
    expect(makeAlarm).toHaveClass('button')
    expect(makeCal).not.toHaveClass('button-primary')
    expect(makeAlarm).not.toHaveClass('button-primary')

    await user.click(makeCal)
    const addressBlock = await within(thisRow).findByRole('group', { name: 'New calendar address' })
    expect(addressBlock).toHaveTextContent(madeUrl)
    expect(addressBlock).toHaveFocus()
    expect(status).toHaveTextContent('Calendar link made.')
    expect(
      within(thisRow).getByText(
        'Shown once. Anyone who has this address and your Tailscale login can read your reminders.',
      ),
    ).toBeVisible()

    const copyButton = within(thisRow).getByRole('button', { name: 'Copy' })
    await user.click(copyButton)
    expect(writeText).toHaveBeenCalledWith(madeUrl)
    expect(status).toHaveTextContent('Copied')
    // Beside the Copy button too, where the eye is.
    expect(screen.getByRole('group', { name: 'New calendar address' })).toHaveTextContent('Copied')

    const linksList = within(thisRow).getByRole('list', { name: 'Calendar links on Android phone' })
    const linkItems = within(linksList).getAllByRole('listitem')
    expect(linkItems).toHaveLength(1)
    expect(linkItems[0]).toHaveTextContent(/Calendar link/)
    const cancel = within(linkItems[0]!).getByRole('button', {
      name: `Cancel link: calendar, made ${formatWhen(madeLink.created_at)}`,
    })
    // A link's Cancel is a plain button; red is kept for Sign out and the confirm.
    expect(cancel).toHaveClass('button')
    expect(cancel).not.toHaveClass('button-danger')

    await user.click(cancel)
    await waitFor(() =>
      expect(
        within(thisRow).queryByRole('list', { name: 'Calendar links on Android phone' }),
      ).toBeNull(),
    )
    expect(within(thisRow).queryByText(madeUrl)).toBeNull()
    expect(makeCal).toHaveFocus()
    expect(status).toHaveTextContent('Link cancelled.')
  })

  test('Make an alarm test link shows ring time and reports copy failure cleanly', async () => {
    const user = userEvent.setup()
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValue(new Error('denied'))
    vi.stubGlobal('navigator', {
      clipboard: { writeText },
    })
    const alarmUrl = 'https://arca.example.ts.net/cal/synthetic-alarm-1.ics'
    const alarmLink = {
      token_hash: 'b'.repeat(64),
      kind: 'alarm-test' as const,
      created_at: '2026-12-07T12:00:00Z',
      expires_at: '2026-12-07T14:00:00Z',
      rings_at: '2026-12-07T12:15:00Z',
    }
    const ringTime = formatClock('2026-12-07T12:15:00Z')
    const postedBodies: unknown[] = []
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: [THIS, OTHER] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/calendar-links') {
        postedBodies.push(call.body)
        return { body: { url: alarmUrl, link: alarmLink } }
      }
      return undefined
    })

    render(<Devices />)
    const thisRow = (await screen.findByText('Android phone')).closest('li') as HTMLElement
    await user.click(within(thisRow).getByRole('button', { name: 'Make an alarm test link' }))

    expect(postedBodies).toEqual([{ kind: 'alarm-test' }])
    const addressBlock = await within(thisRow).findByRole('group', { name: 'New calendar address' })
    expect(addressBlock).toHaveTextContent(alarmUrl)
    expect(addressBlock).toHaveTextContent(
      `Rings at ${ringTime}. Subscribe within 15 minutes, or make a new link.`,
    )
    const linksList = within(thisRow).getByRole('list', { name: 'Calendar links on Android phone' })
    expect(linksList).toHaveTextContent(/Alarm test link/)
    expect(linksList).toHaveTextContent(`rings at ${ringTime}`)
    expect(linksList).toHaveTextContent(/expires/)
    expect(
      within(linksList).getByRole('button', {
        name: `Cancel link: alarm test, made ${formatWhen(alarmLink.created_at)}`,
      }),
    ).toBeVisible()

    await user.click(within(thisRow).getByRole('button', { name: 'Copy' }))
    expect(await within(thisRow).findByRole('alert')).toHaveTextContent(
      'Could not copy. Select the address above instead.',
    )
  })

  test('Make buttons keep focus with aria-disabled while in flight', async () => {
    const user = userEvent.setup()
    let resolvePost: ((reply: { body: unknown }) => void) | undefined
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: [THIS] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/calendar-links') {
        return new Promise((resolve) => {
          resolvePost = resolve
        })
      }
      return undefined
    })

    render(<Devices />)
    const makeCal = await screen.findByRole('button', { name: 'Make a calendar link' })
    await user.click(makeCal)
    expect(makeCal).toHaveAttribute('aria-disabled', 'true')
    expect(makeCal).not.toBeDisabled()
    expect(makeCal).toHaveFocus()

    const link = {
      token_hash: 'c'.repeat(64),
      kind: 'feed' as const,
      created_at: '2026-12-07T12:00:00Z',
      expires_at: null,
    }
    resolvePost!({ body: { url: 'https://arca.example.ts.net/cal/t.ics', link } })
    expect(await screen.findByRole('group', { name: 'New calendar address' })).toHaveFocus()
  })

  test('Subscribe window minutes come from rings_at minus created_at', async () => {
    const user = userEvent.setup()
    const alarmLink = {
      token_hash: '9'.repeat(64),
      kind: 'alarm-test' as const,
      created_at: '2026-12-07T12:00:00Z',
      expires_at: '2026-12-07T14:00:00Z',
      rings_at: '2026-12-07T12:10:00Z',
    }
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: [THIS] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/calendar-links') {
        return { body: { url: 'https://arca.example.ts.net/cal/t-10.ics', link: alarmLink } }
      }
      return undefined
    })

    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Make an alarm test link' }))
    const addressBlock = await screen.findByRole('group', { name: 'New calendar address' })
    expect(addressBlock).toHaveTextContent(
      `Rings at ${formatClock('2026-12-07T12:10:00Z')}. Subscribe within 10 minutes, or make a new link.`,
    )
  })

  test('failed Cancel keeps focus on its Cancel button with aria-disabled while in flight', async () => {
    const user = userEvent.setup()
    const feedLink = {
      token_hash: 'a'.repeat(64),
      kind: 'feed' as const,
      created_at: '2026-12-07T11:00:00Z',
      expires_at: null,
      rings_at: null,
    }
    let rejectDelete: ((reply: { status: number; body: unknown }) => void) | undefined
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices')
        return { body: [{ ...THIS, calendar_links: [feedLink] }] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'DELETE' && call.path === `/v1/calendar-links/${feedLink.token_hash}`) {
        return new Promise((resolve) => {
          rejectDelete = resolve
        })
      }
      return undefined
    })

    render(<Devices />)
    const cancelButton = await screen.findByRole('button', {
      name: `Cancel link: calendar, made ${formatWhen(feedLink.created_at)}`,
    })
    await user.click(cancelButton)
    expect(cancelButton).toHaveAttribute('aria-disabled', 'true')
    expect(cancelButton).not.toBeDisabled()
    expect(cancelButton).toHaveFocus()

    rejectDelete!({ status: 500, body: { detail: 'Link could not be cancelled.' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Link could not be cancelled.')
    expect(cancelButton).not.toHaveAttribute('aria-disabled')
    expect(cancelButton).toHaveFocus()
  })

  test('cancelling another device link or an earlier link asks first and returns focus', async () => {
    const user = userEvent.setup()
    const otherLink = {
      token_hash: 'd'.repeat(64),
      kind: 'feed' as const,
      created_at: '2026-12-06T09:00:00Z',
      expires_at: null,
    }
    const earlierLinks = [
      {
        token_hash: 'e'.repeat(64),
        kind: 'feed' as const,
        created_at: '2026-11-01T09:00:00Z',
        expires_at: null,
        device_name: 'Old phone',
      },
      {
        token_hash: 'f'.repeat(64),
        kind: 'alarm-test' as const,
        created_at: '2026-12-07T11:30:00Z',
        expires_at: '2026-12-07T13:30:00Z',
        rings_at: '2026-12-07T11:45:00Z',
        device_name: 'Backup tablet',
      },
    ]
    let currentDevices = [THIS, { ...OTHER, calendar_links: [otherLink] }]
    let currentEarlier = [...earlierLinks]
    const deleted: string[] = []
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: currentDevices }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier')
        return { body: currentEarlier }
      if (call.method === 'DELETE' && call.path.startsWith('/v1/calendar-links/')) {
        const hash = call.path.split('/').at(-1)!
        deleted.push(hash)
        currentDevices = currentDevices.map((d) => ({
          ...d,
          calendar_links: d.calendar_links.filter((l) => l.token_hash !== hash),
        }))
        currentEarlier = currentEarlier.filter((l) => l.token_hash !== hash)
        return { status: 204 }
      }
      return undefined
    })

    render(<Devices />)
    const otherCancel = await screen.findByRole('button', {
      name: `Cancel link: calendar, made ${formatWhen(otherLink.created_at)}`,
    })
    await user.click(otherCancel)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading')).toHaveTextContent("Cancel iPhone's calendar link?")
    expect(
      within(dialog).getByText(
        'Its calendar stops updating. A new link would need subscribing again.',
      ),
    ).toBeVisible()
    const keepIt = within(dialog).getByRole('button', { name: 'Keep it' })
    expect(keepIt).toHaveFocus()
    await user.click(keepIt)
    expect(deleted).toEqual([])
    expect(otherCancel).toHaveFocus()

    await user.click(otherCancel)
    const dialog2 = await screen.findByRole('dialog')
    const confirm = within(dialog2).getByRole('button', { name: 'Cancel link' })
    expect(confirm).toHaveClass('button', 'button-danger')
    await user.click(confirm)
    await waitFor(() => expect(deleted).toEqual([otherLink.token_hash]))
    expect(screen.getByRole('button', { name: 'Make a calendar link' })).toHaveFocus()

    // Earlier section shows both rows with device names and ring time on the alarm test.
    const earlierHeading = screen.getByRole('heading', {
      level: 2,
      name: 'Calendar links from earlier sign-ins',
    })
    expect(screen.getByText('These calendars still update. Cancel one to stop it.')).toBeVisible()
    const earlierSection = earlierHeading.closest('section') as HTMLElement
    expect(earlierSection).toHaveTextContent(/Calendar link for Old phone, made /)
    expect(earlierSection).toHaveTextContent(
      new RegExp(
        `Alarm test link for Backup tablet, made .*rings at ${formatClock('2026-12-07T11:45:00Z')}`,
      ),
    )

    const earlierCancel = within(earlierSection).getByRole('button', {
      name: `Cancel link: calendar, made ${formatWhen(earlierLinks[0]!.created_at)}`,
    })
    await user.click(earlierCancel)
    const dialog3 = await screen.findByRole('dialog')
    expect(within(dialog3).getByRole('heading')).toHaveTextContent(
      "Cancel Old phone's calendar link?",
    )
    await user.click(within(dialog3).getByRole('button', { name: 'Cancel link' }))
    await waitFor(() =>
      expect(deleted).toEqual([otherLink.token_hash, earlierLinks[0]!.token_hash]),
    )
    expect(earlierHeading).toHaveFocus()

    // Cancelling the last remaining earlier link removes the section and moves focus to Make a calendar link.
    const lastEarlierCancel = within(earlierSection).getByRole('button', {
      name: `Cancel link: alarm test, made ${formatWhen(earlierLinks[1]!.created_at)}`,
    })
    await user.click(lastEarlierCancel)
    const dialog4 = await screen.findByRole('dialog')
    await user.click(within(dialog4).getByRole('button', { name: 'Cancel link' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { level: 2, name: 'Calendar links from earlier sign-ins' }),
      ).toBeNull(),
    )
    expect(document.activeElement).not.toBe(document.body)
    expect(screen.getByRole('button', { name: 'Make a calendar link' })).toHaveFocus()
  })

  test('a failed earlier-links read shows the problem line', async () => {
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: [THIS] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier')
        return { status: 500, body: { detail: 'Earlier links could not be read.' } }
      return undefined
    })

    render(<Devices />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Earlier links could not be read.')
    expect(screen.getByText('Android phone')).toBeVisible()
  })

  test('second tap on Sign out while the first is in flight does nothing and marks aria-disabled', async () => {
    const user = userEvent.setup()
    let finishDelete!: (reply: { status: number }) => void
    let deleteCount = 0
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: [THIS, OTHER] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'DELETE' && call.path === '/v1/devices/d-other') {
        deleteCount += 1
        return new Promise((resolve) => {
          finishDelete = resolve
        })
      }
      return undefined
    })

    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Sign out iPhone' }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Sign out' })
    await user.click(confirm)
    expect(confirm).toHaveAttribute('aria-disabled', 'true')
    await user.click(confirm)
    expect(deleteCount).toBe(1)

    finishDelete({ status: 204 })
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1))
  })

  test('closing the sign-out confirm clears its error message', async () => {
    const user = userEvent.setup()
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: [THIS, OTHER] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'DELETE')
        return { status: 503, body: { detail: 'Could not reach the Mac.' } }
      return undefined
    })

    render(<Devices />)
    await user.click(await screen.findByRole('button', { name: 'Sign out iPhone' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not reach the Mac.')

    await user.click(within(dialog).getByRole('button', { name: 'Keep signed in' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('initial load failing on both endpoints shows one error box and reloads when the Mac is back', async () => {
    let down = true
    stubApi((call) => {
      if (call.path === '/v1/devices') {
        return down ? { status: 503, body: { detail: 'Devices unavailable.' } } : { body: [THIS] }
      }
      if (call.path === '/v1/calendar-links/earlier') {
        return down ? { status: 503, body: { detail: 'Earlier unavailable.' } } : { body: [] }
      }
      return undefined
    })

    render(<Devices />)
    expect(await screen.findAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent('Devices unavailable.')

    down = false
    act(() => announceMacBack())
    expect(await screen.findByText('Android phone')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('subscribing from the new address', () => {
  const alarmUrl = 'https://arca.example.ts.net/cal/synthetic-alarm-2.ics'
  const alarmLink = {
    token_hash: 'c'.repeat(64),
    kind: 'alarm-test' as const,
    created_at: '2026-12-07T12:00:00Z',
    expires_at: '2026-12-07T14:00:00Z',
    rings_at: '2026-12-07T12:15:00Z',
  }

  function serveAlarm(): void {
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: [THIS, OTHER] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/calendar-links') {
        return { body: { url: alarmUrl, link: alarmLink } }
      }
      return undefined
    })
  }

  async function makeAlarm(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    render(<Devices />)
    const thisRow = (await screen.findByText('Android phone')).closest('li') as HTMLElement
    await user.click(within(thisRow).getByRole('button', { name: 'Make an alarm test link' }))
    return within(thisRow).findByRole('group', { name: 'New calendar address' })
  }

  test('an Android phone is offered no calendar link, because no calendar there follows one', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-S928B) AppleWebKit/537.36',
      platform: 'Linux armv81',
      clipboard: { writeText: vi.fn<(text: string) => Promise<void>>() },
    })
    serveAlarm()
    render(<Devices />)
    const thisRow = (await screen.findByText('Android phone')).closest('li') as HTMLElement
    expect(within(thisRow).queryByRole('button', { name: /^Make/ })).toBeNull()
    expect(thisRow).not.toHaveTextContent(/calendar|alarm|ICSx/i)
    expect(within(thisRow).queryByRole('link')).toBeNull()
    expect(within(thisRow).getByRole('button', { name: /^Sign out/ })).toBeVisible()
  })

  test('an Android phone can still cancel a link it made before', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-S928B) AppleWebKit/537.36',
      platform: 'Linux armv81',
      clipboard: { writeText: vi.fn<(text: string) => Promise<void>>() },
    })
    const old = {
      token_hash: 'old-1',
      kind: 'feed' as const,
      created_at: '2026-12-01T09:00:00Z',
      rings_at: null,
      expires_at: null,
    }
    stubApi((call: Call) => {
      if (call.path === '/v1/session') return { body: { kind: 'tailnet', device: THIS } }
      if (call.method === 'DELETE') return { status: 204 }
      if (call.path === '/v1/devices') return { body: [{ ...THIS, calendar_links: [old] }] }
      if (call.path === '/v1/calendar-links/earlier') return { body: [] }
      return undefined
    })
    render(<Devices />)
    await userEvent.click(await screen.findByRole('button', { name: /^Cancel link: calendar/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Cancel link/ })).toBeNull())
    expect(screen.getByRole('heading', { level: 2, name: 'Signed-in devices' })).toHaveFocus()
  })

  test('an iPhone gets a link that opens Calendar with the address filled in', async () => {
    vi.stubGlobal('navigator', {
      platform: 'iPhone',
      clipboard: { writeText: vi.fn<(text: string) => Promise<void>>() },
    })
    serveAlarm()
    const block = await makeAlarm(userEvent.setup())
    expect(within(block).getByRole('link', { name: 'Add to Calendar' })).toHaveAttribute(
      'href',
      'webcal://arca.example.ts.net/cal/synthetic-alarm-2.ics',
    )
    // iOS strips a feed's alerts unless this one switch is off, so the reminders would never ring.
    expect(block).toHaveTextContent(
      'In Calendar, tap Subscription Details and turn off Remove Alerts, or the reminders will not ring.',
    )
  })

  test('a browser that is neither an iPhone nor Android gets only Copy', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      platform: 'Win32',
      clipboard: { writeText: vi.fn<(text: string) => Promise<void>>() },
    })
    serveAlarm()
    const block = await makeAlarm(userEvent.setup())
    expect(within(block).queryByRole('link')).toBeNull()
    expect(within(block).getByRole('button', { name: 'Copy' })).toBeVisible()
  })

  test('once the ring time passes, the address says so instead of asking for a subscribe', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout'],
      now: NOW,
      shouldAdvanceTime: true,
    })
    serveAlarm()
    const block = await makeAlarm(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }))
    expect(block).toHaveTextContent('Subscribe within 15 minutes')
    await act(async () => {
      vi.advanceTimersByTime(15 * 60_000)
    })
    expect(block).toHaveTextContent(
      'That time has passed. Make a new alarm test link to try again.',
    )
    expect(block).not.toHaveTextContent('Subscribe within')
    // Said once in the polite status line too, for someone waiting on the page with a reader.
    expect(screen.getByRole('status')).toHaveTextContent('The alarm test time has passed.')
  })

  test('a ring time it cannot read never shows as passed', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout'],
      now: NOW,
      shouldAdvanceTime: true,
    })
    stubApi((call) => {
      if (call.method === 'GET' && call.path === '/v1/devices') return { body: [THIS, OTHER] }
      if (call.method === 'GET' && call.path === '/v1/calendar-links/earlier') return { body: [] }
      if (call.method === 'POST' && call.path === '/v1/calendar-links') {
        return { body: { url: alarmUrl, link: { ...alarmLink, rings_at: 'not a time' } } }
      }
      return undefined
    })
    const block = await makeAlarm(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }))
    await act(async () => {
      vi.advanceTimersByTime(60 * 60_000)
    })
    expect(block).not.toHaveTextContent('That time has passed')
  })
})

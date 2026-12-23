import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { resetSession } from '../app/useSession.ts'
import type { PersonOut } from '../api/types.ts'
import { usePersonMarks } from '../common/personColour.ts'
import { stubApi, type Call, type Reply } from '../test/api.ts'
import { HouseholdPage } from './HouseholdPage.tsx'

const RAVI: PersonOut = { id: 'p1', name: 'Ravi Rao', aliases: [], papers: 0, moving: 0 }
const KAVITA: PersonOut = {
  id: 'p2',
  name: 'Kavita Rao',
  aliases: ['Kavitha Rao', 'K Rao'],
  papers: 12,
  moving: 0,
}
const PASSWORD = 'synthetic household words'

// The Mac's half, small: a list, the changes to it, and a password.
function serve(
  start: PersonOut[],
  {
    kind = 'tailnet',
    passwordSet = true,
  }: { kind?: 'mac' | 'tailnet'; passwordSet?: boolean } = {},
  more?: (call: Call) => Reply | undefined,
) {
  const at = { people: start }
  const api = stubApi((call) => {
    const special = more?.(call)
    if (special !== undefined) return special
    if (call.path === '/v1/session')
      return { body: { kind, device: null, password_set: passwordSet } }
    if (call.method === 'GET' && call.path === '/v1/people') return { body: at.people }
    const body = call.body as { password?: string; name: string; aliases: string[]; to: string }
    if (passwordSet && body?.password !== PASSWORD)
      return { status: 403, body: { detail: 'That is not the household password.' } }
    const id = call.path.split('/')[3]
    if (call.method === 'POST' && call.path === '/v1/people') {
      const added = { id: 'p9', name: body.name, aliases: body.aliases, papers: 0, moving: 0 }
      at.people = [...at.people, added]
      return { status: 201, body: added }
    }
    if (call.method === 'PATCH') {
      at.people = at.people.map((p) =>
        p.id === id ? { ...p, name: body.name, aliases: body.aliases, moving: p.papers } : p,
      )
      return { body: at.people.find((p) => p.id === id) }
    }
    if (call.path.endsWith('/move-papers')) {
      const count = at.people.find((p) => p.id === id)!.papers
      at.people = at.people.map((p) => (p.id === id ? { ...p, moving: p.papers } : p))
      return { status: 202, body: { moving: count } }
    }
    if (call.method === 'DELETE') {
      at.people = at.people.filter((p) => p.id !== id)
      return { status: 204 }
    }
    return undefined
  })
  return { ...api, at }
}

const show = (onChanged = vi.fn<() => void>()) => {
  render(<HouseholdPage onChanged={onChanged} />)
  return onChanged
}
const row = async (name: string) =>
  (await screen.findByText(name, { selector: '.household-name' })).closest('li')!
const sheet = (name: string) => screen.findByRole('dialog', { name })

beforeEach(() => resetSession())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the household', () => {
  test('lists each person with their papers and the other names printed on them', async () => {
    serve([RAVI, KAVITA])
    show()
    expect(await screen.findByRole('heading', { level: 1, name: 'Household' })).toBeVisible()
    const kavita = await row('Kavita Rao')
    expect(within(kavita).getByText('12 papers in their folder')).toBeVisible()
    expect(within(kavita).getByText('Also printed as Kavitha Rao, K Rao')).toBeVisible()
    const ravi = await row('Ravi Rao')
    expect(within(ravi).getByText('No papers in their folder')).toBeVisible()
    expect(within(ravi).queryByText(/Also printed/)).toBeNull()
  })

  test('says why the number beside a name in the menu can be higher (blind-5)', async () => {
    serve([RAVI, KAVITA])
    show()
    expect(await screen.findByText(/The menu counts every paper that names someone/)).toBeVisible()
  })

  test('a household with nobody in it says what to do', async () => {
    serve([])
    show()
    expect(await screen.findByText(/Nobody is here yet/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Add someone' })).toBeVisible()
  })

  test('adds someone, with other names one a line', async () => {
    const user = userEvent.setup()
    const { calls } = serve([RAVI])
    const onChanged = show()
    await user.click(await screen.findByRole('button', { name: 'Add someone' }))
    const form = await sheet('Add someone')
    expect(within(form).getByLabelText('Name')).toHaveFocus()
    await user.type(within(form).getByLabelText('Name'), ' Meera Rao ')
    await user.type(
      within(form).getByLabelText('Other names printed on their papers'),
      'Meera R{Enter}{Enter}M Rao',
    )
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await row('Meera Rao')).toBeVisible()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Meera Rao',
      aliases: ['Meera R', 'M Rao'],
      password: PASSWORD,
    })
    expect(screen.getByText('Meera Rao was added.')).toBeVisible()
    expect(onChanged).toHaveBeenCalled()
  })

  test('a new name says how many papers will move, before it is saved', async () => {
    const user = userEvent.setup()
    const { calls } = serve([RAVI, KAVITA])
    show()
    await user.click(await screen.findByRole('button', { name: 'Change Kavita Rao' }))
    const form = await sheet('Change Kavita Rao')
    const name = within(form).getByLabelText('Name')
    expect(name).toHaveValue('Kavita Rao')
    expect(within(form).getByLabelText('Other names printed on their papers')).toHaveValue(
      'Kavitha Rao\nK Rao',
    )
    expect(within(form).queryByText(/will move/)).toBeNull()
    await user.clear(name)
    await user.type(name, 'Kavya Rao')
    expect(
      within(form).getByText('12 papers will move to a folder with the new name.'),
    ).toBeVisible()
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    const kavya = await row('Kavya Rao')
    expect(within(kavya).getByText('12 papers in their folder, 12 still to move')).toBeVisible()
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      path: '/v1/people/p2',
      body: { name: 'Kavya Rao', aliases: ['Kavitha Rao', 'K Rao'] },
    })
  })

  test('one paper is told as one', async () => {
    const user = userEvent.setup()
    serve([{ ...KAVITA, papers: 1 }])
    show()
    expect(within(await row('Kavita Rao')).getByText('1 paper in their folder')).toBeVisible()
    await user.click(await screen.findByRole('button', { name: 'Change Kavita Rao' }))
    const form = await sheet('Change Kavita Rao')
    await user.type(within(form).getByLabelText('Name'), 'x')
    expect(within(form).getByText('1 paper will move to a folder with the new name.')).toBeVisible()
  })

  test('a wrong password keeps what was typed', async () => {
    const user = userEvent.setup()
    serve([RAVI])
    show()
    await user.click(await screen.findByRole('button', { name: 'Add someone' }))
    const form = await sheet('Add someone')
    await user.type(within(form).getByLabelText('Name'), 'Meera Rao')
    const password = within(form).getByLabelText('Household password')
    await user.type(password, 'wrong')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'That is not the household password.',
    )
    expect(within(form).getByLabelText('Name')).toHaveValue('Meera Rao')
    expect(password).toHaveValue('wrong')
    expect(password).toHaveFocus()
    expect(password).toHaveAttribute('aria-invalid', 'true')
  })

  test('a name that cannot be used is said, with the name in focus', async () => {
    const user = userEvent.setup()
    serve([RAVI], {}, (call) =>
      call.method === 'POST'
        ? { status: 409, body: { detail: 'Ravi Rao is in the household already.', field: 'name' } }
        : undefined,
    )
    show()
    await user.click(await screen.findByRole('button', { name: 'Add someone' }))
    const form = await sheet('Add someone')
    await user.type(within(form).getByLabelText('Name'), 'ravi rao')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Ravi Rao is in the household already.',
    )
    expect(within(form).getByLabelText('Name')).toHaveFocus()
    expect(within(form).getByLabelText('Household password')).not.toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  test('the Mac asks for no password before one is set', async () => {
    const user = userEvent.setup()
    const { calls } = serve([], { kind: 'mac', passwordSet: false })
    show()
    await user.click(await screen.findByRole('button', { name: 'Add someone' }))
    const form = await sheet('Add someone')
    expect(within(form).queryByLabelText('Household password')).toBeNull()
    await user.type(within(form).getByLabelText('Name'), 'Ravi Rao')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await row('Ravi Rao')).toBeVisible()
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Ravi Rao',
      aliases: [],
      password: '',
    })
  })

  test('someone with no papers is removed, after it is asked', async () => {
    const user = userEvent.setup()
    const { calls } = serve([RAVI, KAVITA])
    show()
    await user.click(await screen.findByRole('button', { name: 'Remove Ravi Rao' }))
    const form = await sheet('Remove Ravi Rao?')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByText('Ravi Rao')).toBeNull())
    expect(screen.getByText('Ravi Rao was removed.')).toBeVisible()
    expect(calls.find((c) => c.method === 'DELETE')).toMatchObject({
      path: '/v1/people/p1',
      body: { password: PASSWORD },
    })
  })

  test('someone with papers gives them to another person first, and is then removed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { at, calls } = serve([RAVI, KAVITA])
    const onChanged = show()
    await user.click(await screen.findByRole('button', { name: 'Remove Kavita Rao' }))
    const form = await sheet('Remove Kavita Rao?')
    expect(within(form).getByText(/12 papers are in their folder/)).toBeVisible()
    expect(within(form).queryByRole('button', { name: 'Remove' })).toBeNull()
    const to = within(form).getByLabelText('Move all to')
    expect([...to.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Choose who gets them',
      'Ravi Rao',
      'Home (the whole household)',
    ])
    expect(to).toBeRequired()
    const move = within(form).getByRole('button', { name: 'Move 12 papers' })
    await user.selectOptions(to, 'home')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(move)
    expect(await within(form).findByText(/12 papers still to move/)).toBeVisible()
    expect(calls.find((c) => c.path.endsWith('/move-papers'))).toMatchObject({
      path: '/v1/people/p2/move-papers',
      body: { to: 'home', password: PASSWORD },
    })

    at.people = at.people.map((p) => (p.id === 'p2' ? { ...p, papers: 4, moving: 4 } : p))
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(within(form).getByText(/4 papers still to move/)).toBeVisible()
    onChanged.mockClear()
    at.people = at.people.map((p) => (p.id === 'p2' ? { ...p, papers: 0, moving: 0 } : p))
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(onChanged).toHaveBeenCalled() // the counts elsewhere follow
    // blind-10: the sheet asked for the password again and never said the papers had gone.
    expect(
      within(form).getByText(/^12 papers moved to Home\. No paper is Kavita Rao's now\./),
    ).toBeVisible()
    const last = within(form).getByRole('button', { name: 'Remove' })
    const password = within(form).getByLabelText('Household password')
    expect(password).toHaveValue('') // asked for once for each change
    await user.type(password, PASSWORD)
    await user.click(last)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/people/p2')).toBe(true)
  })

  test('papers that could not move are said, and can be moved again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { at } = serve([RAVI, KAVITA])
    show()
    await user.click(await screen.findByRole('button', { name: 'Remove Kavita Rao' }))
    const form = await sheet('Remove Kavita Rao?')
    await user.selectOptions(within(form).getByLabelText('Move all to'), 'p1')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Move 12 papers' }))
    await within(form).findByText(/12 papers still to move/)
    at.people = at.people.map((p) => (p.id === 'p2' ? { ...p, papers: 2, moving: 0 } : p))
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(within(form).getByText(/2 papers could not be moved/)).toBeVisible()
    expect(within(form).getByRole('button', { name: 'Move 2 papers' })).toBeVisible()
  })

  test('a list that cannot be read says so and reads again', async () => {
    const user = userEvent.setup()
    let down = true
    serve([RAVI], {}, (call) =>
      down && call.path === '/v1/people'
        ? { status: 500, body: { detail: 'The people could not be read.' } }
        : undefined,
    )
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent('The people could not be read.')
    down = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await row('Ravi Rao')).toBeVisible()
  })

  test('a new name reaches the names shown elsewhere without a reload', async () => {
    const user = userEvent.setup()
    serve([RAVI])
    function Elsewhere() {
      return <p data-testid="elsewhere">{usePersonMarks().get('p1')?.name}</p>
    }
    render(
      <>
        <Elsewhere />
        <HouseholdPage onChanged={() => undefined} />
      </>,
    )
    await user.click(await screen.findByRole('button', { name: 'Change Ravi Rao' }))
    const form = await sheet('Change Ravi Rao')
    await user.type(within(form).getByLabelText('Name'), ' Kumar')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByTestId('elsewhere')).toHaveTextContent('Ravi Rao Kumar'))
  })

  test('a list that cannot be read after a change is read again by itself', async () => {
    const user = userEvent.setup()
    let reads = 0
    serve([RAVI], {}, (call) => {
      if (call.method !== 'GET' || call.path !== '/v1/people') return undefined
      reads += 1
      return reads === 2 ? { status: 500, body: { detail: 'Busy.' } } : undefined
    })
    show()
    await user.click(await screen.findByRole('button', { name: 'Change Ravi Rao' }))
    const form = await sheet('Change Ravi Rao')
    await user.type(within(form).getByLabelText('Name'), ' Kumar')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await row('Ravi Rao Kumar')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('too many tries: the button waits, and says so', async () => {
    const user = userEvent.setup()
    serve([RAVI], {}, (call) =>
      call.method === 'POST'
        ? { status: 429, body: { detail: 'Too many tries. Wait a moment, then try again.' } }
        : undefined,
    )
    show()
    await user.click(await screen.findByRole('button', { name: 'Add someone' }))
    const form = await sheet('Add someone')
    await user.type(within(form).getByLabelText('Name'), 'Meera Rao')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await within(form).findByRole('alert')).toHaveTextContent('Too many tries.')
    expect(within(form).getByRole('button', { name: 'Add' })).toBeDisabled()
    await waitFor(() => expect(within(form).getByRole('button', { name: 'Add' })).toBeEnabled(), {
      timeout: 2000,
    })
  })

  test('a refusal that comes after the sheet was closed is said on the page', async () => {
    const user = userEvent.setup()
    let refuse: (reply: Reply) => void = () => undefined
    serve([RAVI], {}, (call) =>
      call.method === 'POST'
        ? new Promise<Reply>((resolve) => {
            refuse = resolve
          })
        : undefined,
    )
    show()
    await user.click(await screen.findByRole('button', { name: 'Add someone' }))
    const form = await sheet('Add someone')
    await user.type(within(form).getByLabelText('Name'), 'Ravi Rao')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    refuse({ status: 409, body: { detail: 'Ravi Rao is in the household already.' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('in the household already')
  })

  test('a password set after the page was opened is asked for from then on', async () => {
    const user = userEvent.setup()
    serve([], { kind: 'mac', passwordSet: false }, (call) =>
      call.method === 'POST'
        ? { status: 403, body: { detail: 'That is not the household password.' } }
        : undefined,
    )
    show()
    await user.click(await screen.findByRole('button', { name: 'Add someone' }))
    const form = await sheet('Add someone')
    await user.type(within(form).getByLabelText('Name'), 'Ravi Rao')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await within(form).findByLabelText('Household password')).toHaveFocus()
  })

  test('a change that lands late leaves the sheet that is open now', async () => {
    const user = userEvent.setup()
    let answer: (reply: Reply) => void = () => undefined
    serve([RAVI, KAVITA], {}, (call) =>
      call.method === 'PATCH'
        ? new Promise<Reply>((resolve) => {
            answer = resolve
          })
        : undefined,
    )
    show()
    await user.click(await screen.findByRole('button', { name: 'Change Ravi Rao' }))
    const first = await sheet('Change Ravi Rao')
    await user.type(within(first).getByLabelText('Household password'), PASSWORD)
    await user.click(within(first).getByRole('button', { name: 'Save' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Change Kavita Rao' }))
    const second = await sheet('Change Kavita Rao')
    await user.type(within(second).getByLabelText('Name'), ' Iyer')
    answer({ body: RAVI })
    expect(await screen.findByText('Ravi Rao was saved.')).toBeInTheDocument()
    expect(within(second).getByLabelText('Name')).toHaveValue('Kavita Rao Iyer')
  })

  test('someone removed on another device: the sheet goes and the page says so', async () => {
    const user = userEvent.setup()
    const { at } = serve([RAVI, KAVITA], {}, (call) =>
      call.method === 'PATCH'
        ? { status: 404, body: { detail: 'That person is not in the household any more.' } }
        : undefined,
    )
    show()
    await user.click(await screen.findByRole('button', { name: 'Change Kavita Rao' }))
    const form = await sheet('Change Kavita Rao')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    at.people = [RAVI]
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('not in the household any more')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByText('Kavita Rao')).toBeNull()
  })

  test('names changed on another device are never written over unseen', async () => {
    const user = userEvent.setup()
    const words = 'This was changed on another device. It is now Kavita Iyer.'
    let first = true
    const { at, calls } = serve([RAVI, KAVITA], {}, (call) => {
      if (call.method !== 'PATCH' || !first) return undefined
      first = false
      return { status: 409, body: { detail: words, field: null, changed: true } }
    })
    show()
    await user.click(await screen.findByRole('button', { name: 'Change Kavita Rao' }))
    const form = await sheet('Change Kavita Rao')
    await user.type(within(form).getByLabelText('Name'), ' Bai')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    at.people = [RAVI, { ...KAVITA, name: 'Kavita Iyer', aliases: [] }]
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await within(form).findByRole('alert')).toHaveTextContent(words)
    expect(within(form).getByLabelText('Name')).toHaveValue('Kavita Rao Bai')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await row('Kavita Rao Bai')).toBeVisible()
    const sent = calls
      .filter((c) => c.method === 'PATCH')
      .map((c) => (c.body as { seen: object }).seen)
    expect(sent).toEqual([
      { name: 'Kavita Rao', aliases: ['Kavitha Rao', 'K Rao'] },
      { name: 'Kavita Iyer', aliases: [] },
    ])
  })

  test('a list that stopped answering is not asked again every two seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let reads = 0
    serve([{ ...KAVITA, moving: 3 }], {}, (call) => {
      if (call.method !== 'GET' || call.path !== '/v1/people') return undefined
      reads += 1
      return reads === 1 ? undefined : { status: 500, body: { detail: 'The Mac is away.' } }
    })
    show()
    await row('Kavita Rao')
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(await screen.findByRole('alert')).toHaveTextContent('The Mac is away.')
    await act(() => vi.advanceTimersByTimeAsync(9000))
    expect(reads).toBe(2)
    expect(screen.getByRole('alert')).toHaveTextContent('The Mac is away.')
  })

  test('a refused box is described by the words of the refusal', async () => {
    const user = userEvent.setup()
    let field = 'name'
    serve([RAVI], {}, (call) =>
      call.method === 'POST'
        ? { status: 409, body: { detail: `Not this ${field}.`, field } }
        : undefined,
    )
    show()
    await user.click(await screen.findByRole('button', { name: 'Add someone' }))
    const form = await sheet('Add someone')
    const name = within(form).getByLabelText('Name')
    const others = within(form).getByLabelText('Other names printed on their papers')
    await user.type(name, 'Ravi')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(name).toHaveAccessibleDescription('Not this name.'))
    field = 'aliases'
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    await waitFor(() =>
      expect(others).toHaveAccessibleDescription(/One on each line.*Not this aliases\./),
    )
    expect(name).not.toHaveAccessibleDescription()
  })

  test('the button says what is happening while the Mac works', async () => {
    const user = userEvent.setup()
    let answer: (reply: Reply) => void = () => undefined
    serve([RAVI], {}, (call) =>
      call.method === 'PATCH'
        ? new Promise<Reply>((resolve) => {
            answer = resolve
          })
        : undefined,
    )
    show()
    await user.click(await screen.findByRole('button', { name: 'Change Ravi Rao' }))
    const form = await sheet('Change Ravi Rao')
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(within(form).getByRole('button', { name: 'Saving' })).toBeVisible()
    answer({ status: 409, body: { detail: 'Not now.' } })
    expect(await within(form).findByRole('button', { name: 'Save' })).toBeVisible()
  })

  test('the old name can be kept as a name printed on their papers', async () => {
    const user = userEvent.setup()
    const { calls } = serve([RAVI, KAVITA])
    show()
    await user.click(await screen.findByRole('button', { name: 'Change Kavita Rao' }))
    const form = await sheet('Change Kavita Rao')
    const keep = { name: 'Add Kavita Rao to the other names' }
    expect(within(form).queryByRole('button', keep)).toBeNull()
    await user.clear(within(form).getByLabelText('Name'))
    await user.type(within(form).getByLabelText('Name'), 'Kavita Iyer')
    // Capitals and dots make no other name of it: the Mac reads both as one.
    const typed = within(form).getByLabelText('Other names printed on their papers')
    await user.type(typed, '\nKAVITA  RAO.')
    expect(within(form).queryByRole('button', keep)).toBeNull()
    await user.clear(typed)
    await user.type(typed, 'Kavitha Rao\nK Rao')
    await user.click(within(form).getByRole('button', keep))
    const others = within(form).getByLabelText('Other names printed on their papers')
    expect(others).toHaveValue('Kavitha Rao\nK Rao\nKavita Rao')
    expect(others).toHaveFocus()
    expect(within(form).queryByRole('button', keep)).toBeNull()
    await user.type(within(form).getByLabelText('Household password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await row('Kavita Iyer')
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
      aliases: ['Kavitha Rao', 'K Rao', 'Kavita Rao'],
    })
  })
})

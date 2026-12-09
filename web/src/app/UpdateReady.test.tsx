import { act, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { UpdateReady } from './UpdateReady.tsx'
import { registerUpdates, setUpdateHold, useUpdateReady } from './updates.ts'

type Listener = () => void
function fakeWorker() {
  const listeners: Record<string, Listener[]> = {}
  return {
    state: 'installed',
    postMessage: vi.fn<(message: unknown) => void>(),
    addEventListener: (type: string, fn: Listener) => (listeners[type] ??= []).push(fn),
    fire: (type: string) => listeners[type]?.forEach((fn) => fn()),
  }
}
function fakeContainer(options: { controller: boolean; waiting?: ReturnType<typeof fakeWorker> }) {
  const containerListeners: Record<string, Listener[]> = {}
  const regListeners: Record<string, Listener[]> = {}
  const registration = {
    waiting: options.waiting ?? null,
    installing: null as ReturnType<typeof fakeWorker> | null,
    update: vi.fn<() => Promise<void>>(async () => undefined),
    addEventListener: (type: string, fn: Listener) => (regListeners[type] ??= []).push(fn),
  }
  const container = {
    controller: options.controller ? {} : null,
    register: vi.fn<() => Promise<typeof registration>>(async () => registration),
    addEventListener: (type: string, fn: Listener) => (containerListeners[type] ??= []).push(fn),
    removeEventListener: vi.fn<() => void>(),
  }
  return {
    container: container as unknown as ServiceWorkerContainer,
    registration,
    fireContainer: (type: string) => containerListeners[type]?.forEach((fn) => fn()),
    fireRegistration: (type: string) => regListeners[type]?.forEach((fn) => fn()),
  }
}

let stop: () => void = () => undefined
afterEach(async () => {
  stop()
  setUpdateHold(false)
})

async function start(fake: ReturnType<typeof fakeContainer>, reload = vi.fn<() => void>()) {
  await act(async () => {
    stop = await registerUpdates(fake.container, reload)
  })
  return reload
}

describe('the Update ready line', () => {
  test('shows "Update ready" with a button, never reloads by itself, waits while held', async () => {
    const worker = fakeWorker()
    const fake = fakeContainer({ controller: true, waiting: worker })
    const reload = await start(fake)
    render(<UpdateReady />)
    const line = screen.getByRole('status')
    expect(line).toHaveTextContent('Update ready')
    // A new version is waiting, and nothing has reloaded the page.
    expect(reload).not.toHaveBeenCalled()
    expect(worker.postMessage).not.toHaveBeenCalled()

    // While a send runs the line is not offered, and the button cannot be pressed.
    act(() => setUpdateHold(true))
    expect(screen.queryByRole('status')).toBeNull()
    act(() => setUpdateHold(false))
    expect(screen.getByRole('status')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /reload/i }))
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    // The page reloads when the new worker has taken over, not before.
    expect(reload).not.toHaveBeenCalled()
    act(() => fake.fireContainer('controllerchange'))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  test('a worker taking over without the person asking does not reload the page', async () => {
    const fake = fakeContainer({ controller: false })
    const reload = await start(fake)
    act(() => fake.fireContainer('controllerchange'))
    expect(reload).not.toHaveBeenCalled()
  })

  test('the first install is not an update; a later one is', async () => {
    const first = fakeContainer({ controller: false })
    await start(first)
    const worker = fakeWorker()
    first.registration.installing = worker
    act(() => first.fireRegistration('updatefound'))
    act(() => worker.fire('statechange'))
    const view = render(<UpdateReady />)
    expect(view.container).toBeEmptyDOMElement()
    view.unmount()
    stop()

    const second = fakeContainer({ controller: true })
    await start(second)
    const next = fakeWorker()
    second.registration.installing = next
    second.registration.waiting = next
    act(() => second.fireRegistration('updatefound'))
    act(() => next.fire('statechange'))
    render(<UpdateReady />)
    expect(screen.getByRole('status')).toHaveTextContent('Update ready')
  })

  test('it asks for a newer version when the page comes back to the front', async () => {
    const fake = fakeContainer({ controller: true })
    await start(fake)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(fake.registration.update).toHaveBeenCalled()
  })

  test('a worker that goes on to be active at once is not an update', async () => {
    const fake = fakeContainer({ controller: true })
    await start(fake)
    const next = fakeWorker()
    fake.registration.installing = next
    act(() => fake.fireRegistration('updatefound'))
    // It reports installed while the registration holds nothing waiting: it is already taking over.
    act(() => next.fire('statechange'))
    const { container } = render(<UpdateReady />)
    expect(container).toBeEmptyDOMElement()
  })

  test('an update that is waiting is withdrawn if it stops waiting', async () => {
    const worker = fakeWorker()
    const fake = fakeContainer({ controller: true, waiting: worker })
    await start(fake)
    render(<UpdateReady />)
    expect(screen.getByRole('status')).toBeInTheDocument()
    worker.state = 'activated'
    act(() => worker.fire('statechange'))
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('Reload does nothing when no update waits or while a send holds it', async () => {
    const none = renderHook(() => useUpdateReady())
    act(() => none.result.current.apply())
    expect(none.result.current.ready).toBe(false)
    none.unmount()

    const worker = fakeWorker()
    await start(fakeContainer({ controller: true, waiting: worker }))
    const held = renderHook(() => useUpdateReady())
    act(() => setUpdateHold(true))
    act(() => held.result.current.apply())
    expect(worker.postMessage).not.toHaveBeenCalled()
  })

  test('it asks every hour, and not when the page is sent to the background', async () => {
    vi.useFakeTimers()
    const fake = fakeContainer({ controller: true })
    await start(fake)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(fake.registration.update).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTimeAsync(60 * 60 * 1000))
    expect(fake.registration.update).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  test('with no service worker support or a refused registration, nothing shows', async () => {
    stop = await registerUpdates(undefined)
    const refused = fakeContainer({ controller: true })
    ;(refused.container.register as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('no'))
    stop = await registerUpdates(refused.container, vi.fn())
    const { container } = render(<UpdateReady />)
    expect(container).toBeEmptyDOMElement()
  })

  test('when register resolves undefined (blocked service workers), returns no-op cleanup without throwing', async () => {
    const blocked = fakeContainer({ controller: true })
    ;(blocked.container.register as ReturnType<typeof vi.fn>).mockResolvedValueOnce(undefined)
    const cleanup = await registerUpdates(blocked.container, vi.fn())
    expect(typeof cleanup).toBe('function')
    expect(() => cleanup()).not.toThrow()
    const { container } = render(<UpdateReady />)
    expect(container).toBeEmptyDOMElement()
  })
})

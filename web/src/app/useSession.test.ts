import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { api } from '../api/client.ts'
import { keepShared, sharedFiles } from '../add/sharedStore.ts'
import { pickFilesToTray, useTrayState } from '../add/trayStore.ts'
import type { DeviceOut } from '../api/types.ts'
import { stubApi } from '../test/api.ts'
import { recheckSession, registerSignOutCheck, resetSession, useSession } from './useSession.ts'

const PASSWORD = 'synthetic-household-password'

const PHONE: DeviceOut = {
  id: 'd-phone',
  name: 'Android phone',
  platform: 'android',
  last_used: '2026-12-06T09:30:00Z',
  this_device: true,
  reveals: [],
  calendar_links: [],
}

const SIGN_IN = { status: 401, body: { detail: 'Sign in to use Arca.' } }

beforeEach(() => {
  resetSession()
  window.history.replaceState(null, '', '/area/insurance')
})
afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('useSession', () => {
  test('reads who is asking: the Mac, or a signed-in phone', async () => {
    stubApi((call) =>
      call.path === '/v1/session' ? { body: { kind: 'tailnet', device: PHONE } } : undefined,
    )
    const { result } = renderHook(() => useSession())
    expect(result.current.kind).toBe('unknown')
    await waitFor(() => expect(result.current.kind).toBe('tailnet'))
    expect(result.current.device?.name).toBe('Android phone')
    expect(result.current.needsSignIn).toBe(false)
  })

  test('a laptop that signs in over the tailnet is a device like any other, and is asked', async () => {
    const laptop = { ...PHONE, id: 'd-laptop', name: 'Mac', platform: 'mac' as const, person: null }
    stubApi((call) =>
      call.method === 'POST' ? { body: { kind: 'tailnet', device: laptop } } : SIGN_IN,
    )
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(result.current.needsSignIn).toBe(true))
    await act(() => result.current.signIn(PASSWORD))
    expect(result.current.kind).toBe('tailnet')
    expect(result.current.askingWhose).toBe(true)
  })

  test('any 401 SIGN_IN from the client flips the shell to sign-in, and success restores the screen the person was on', async () => {
    let signedIn = false
    const { calls } = stubApi((call) => {
      if (call.method === 'POST' && call.path === '/v1/session') {
        signedIn = true
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (!signedIn) return SIGN_IN
      return call.path === '/v1/session' ? { body: { kind: 'tailnet', device: PHONE } } : undefined
    })
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(result.current.needsSignIn).toBe(true))

    // A later request from anywhere in the app also lands on the same state.
    await act(async () => {
      await api('/v1/needs-a-look').catch(() => undefined)
    })
    expect(result.current.needsSignIn).toBe(true)

    await act(() => result.current.signIn(PASSWORD))
    expect(result.current.needsSignIn).toBe(false)
    expect(result.current.kind).toBe('tailnet')
    expect(result.current.device?.id).toBe('d-phone')
    // The address was never touched, so the screen the person was on comes back.
    expect(window.location.pathname).toBe('/area/insurance')
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ password: PASSWORD })
  })

  test('a wrong password rejects with the server sentence and stays signed out', async () => {
    stubApi((call) => {
      if (call.method === 'POST')
        return { status: 403, body: { detail: 'That is not the household password.' } }
      return SIGN_IN
    })
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(result.current.needsSignIn).toBe(true))
    await expect(act(() => result.current.signIn('wrong'))).rejects.toThrow(
      'That is not the household password.',
    )
    expect(result.current.needsSignIn).toBe(true)
  })

  test('signing out ends the session, then asks for the password again', async () => {
    const { calls } = stubApi((call) => {
      if (call.method === 'DELETE') return { status: 204 }
      return call.path === '/v1/session' ? { body: { kind: 'tailnet', device: PHONE } } : undefined
    })
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(result.current.kind).toBe('tailnet'))
    await act(() => result.current.signOut())
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/session')).toBe(true)
    expect(result.current.needsSignIn).toBe(true)
    expect(result.current.ended).toBe(false)
    expect(result.current.device).toBeNull()
  })

  test('a session that ends by itself is told apart from signing out (agy-blind-4)', async () => {
    let over = false
    stubApi((call) => {
      if (call.method === 'DELETE') return { status: 204 }
      if (over) return SIGN_IN
      return call.path === '/v1/session' ? { body: { kind: 'tailnet', device: PHONE } } : undefined
    })
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(result.current.kind).toBe('tailnet'))
    over = true
    await act(() => api('/v1/people').catch(() => undefined))
    expect(result.current).toMatchObject({ needsSignIn: true, ended: true })
  })

  test('a phone that was never signed in, or signed out itself, did not have its session end', async () => {
    stubApi((call) => (call.path === '/v1/session' ? SIGN_IN : undefined))
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(result.current.needsSignIn).toBe(true))
    expect(result.current.ended).toBe(false)
  })

  test('a registered check can stop a sign-out, and stops asking once it is removed', async () => {
    const { calls } = stubApi((call) => {
      if (call.method === 'DELETE') return { status: 204 }
      return call.path === '/v1/session' ? { body: { kind: 'tailnet', device: PHONE } } : undefined
    })
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(result.current.kind).toBe('tailnet'))
    const check = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
    const remove = registerSignOutCheck(check)
    await act(() => result.current.signOut())
    expect(check).toHaveBeenCalledTimes(1)
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(result.current.needsSignIn).toBe(false)
    remove()
    await act(() => result.current.signOut())
    expect(check).toHaveBeenCalledTimes(1)
    expect(result.current.needsSignIn).toBe(true)
  })

  test('an answer that is not a session leaves the kind unknown and the app usable', async () => {
    stubApi((call) => (call.path === '/v1/session' ? { body: [] } : undefined))
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(result.current.kind).toBe('unknown'))
    expect(result.current.needsSignIn).toBe(false)
  })

  test('recheckSession re-asks only while kind is unknown and not signed out', async () => {
    let up = false
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        up
          ? Promise.resolve(
              new Response(JSON.stringify({ kind: 'tailnet', device: PHONE }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              }),
            )
          : Promise.reject(new TypeError('Failed to fetch')),
      ),
    )
    const { result } = renderHook(() => useSession())
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(result.current.kind).toBe('unknown')
    expect(result.current.needsSignIn).toBe(false)

    up = true
    act(() => recheckSession())
    await waitFor(() => expect(result.current.kind).toBe('tailnet'))

    // Once known, recheckSession does not call fetch again.
    act(() => recheckSession())
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  test('deliberate sign-out clears the tray while a 401 keeps it', async () => {
    let fail401 = false
    stubApi((call) => {
      if (call.method === 'DELETE') return { status: 204 }
      if (fail401) return SIGN_IN
      return call.path === '/v1/session' ? { body: { kind: 'tailnet', device: PHONE } } : undefined
    })

    const { result: session } = renderHook(() => useSession())
    const { result: tray } = renderHook(() => useTrayState())
    await waitFor(() => expect(session.current.kind).toBe('tailnet'))

    act(() => {
      pickFilesToTray([new File(['a'], 'keep.jpg', { type: 'image/jpeg' })])
    })
    expect(tray.current.tray).toHaveLength(1)

    // Shared from another app and not looked at yet: Add has not been opened since.
    await keepShared([new File(['b'], 'shared.jpg', { type: 'image/jpeg' })])

    // 401 keeps the tray (R53b).
    fail401 = true
    await act(async () => {
      await api('/v1/needs-a-look').catch(() => undefined)
    })
    expect(session.current.needsSignIn).toBe(true)
    expect(tray.current.tray).toHaveLength(1)
    expect(await sharedFiles()).toHaveLength(1)

    // Deliberate sign-out clears the tray, and what was shared to it.
    fail401 = false
    await act(() => session.current.signOut())
    expect(tray.current.tray).toEqual([])
    expect(await sharedFiles()).toEqual([])
  })
})

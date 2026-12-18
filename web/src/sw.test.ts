import { describe, expect, test, vi } from 'vitest'

import { openComingUp, pushNotification, type PushClients } from './swPolicy.ts'

const ORIGIN = 'https://mac.example.ts.net'

describe('push notifications in the service worker', () => {
  test('a push always shows a notification; a click opens /coming-up', async () => {
    // Valid Declarative Web Push payload
    const valid = JSON.stringify({
      web_push: 8030,
      notification: {
        title: 'Arca',
        body: '3 things are due soon.',
        navigate: 'https://evil.example/elsewhere',
      },
    })
    expect(pushNotification(valid)).toEqual({
      title: 'Arca',
      body: '3 things are due soon.',
    })

    // Missing or malformed data still produces a notification (never a silent push)
    for (const bad of [null, undefined, '', 'not json', '{}', '{"notification": 42}']) {
      expect(pushNotification(bad)).toEqual({
        title: 'Arca',
        body: 'Something is due soon.',
      })
    }

    // Click when an Arca window is open: focuses it and navigates to /coming-up on own origin
    const focus = vi.fn().mockResolvedValue(undefined)
    const navigate = vi.fn().mockResolvedValue(undefined)
    const openWindow = vi.fn().mockResolvedValue(undefined)
    const withWindow: PushClients = {
      matchAll: vi.fn().mockResolvedValue([
        { url: 'https://other.example/', focus: vi.fn(), navigate: vi.fn() },
        { url: `${ORIGIN}/`, focus, navigate },
      ]),
      openWindow,
    }
    await openComingUp(withWindow, ORIGIN)
    expect(focus).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/coming-up`)
    expect(openWindow).not.toHaveBeenCalled()

    // Click when no Arca window is open: opens /coming-up on own origin
    const noWindow: PushClients = {
      matchAll: vi.fn().mockResolvedValue([]),
      openWindow: vi.fn().mockResolvedValue(undefined),
    }
    await openComingUp(noWindow, ORIGIN)
    expect(noWindow.openWindow).toHaveBeenCalledWith('/coming-up')
  })
})

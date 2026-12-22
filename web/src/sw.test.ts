import { describe, expect, test, vi } from 'vitest'

import {
  notificationOptions,
  openComingUp,
  pushNotification,
  type PushClients,
} from './swPolicy.ts'

const ORIGIN = 'https://mac.example.ts.net'
const everyWindow = async (): Promise<boolean> => true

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
    const note = pushNotification(valid)
    expect(note).toEqual({
      title: 'Arca',
      body: '3 things are due soon.',
    })
    expect(notificationOptions(note.body)).toEqual({
      body: '3 things are due soon.',
      tag: 'arca-digest',
      icon: '/icons/icon-192.png',
    })

    // Missing or malformed data still produces a notification (never a silent push)
    for (const bad of [null, undefined, '', 'not json', '{}', '{"notification": 42}']) {
      const fallback = pushNotification(bad)
      expect(fallback).toEqual({
        title: 'Arca',
        body: 'Something is due soon.',
      })
      expect(notificationOptions(fallback.body)).toEqual({
        body: 'Something is due soon.',
        tag: 'arca-digest',
        icon: '/icons/icon-192.png',
      })
    }

    // Click when an Arca window is open: focuses it and navigates to /coming-up on own origin
    const focus = vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined)
    const navigate = vi.fn<(url: string) => Promise<unknown>>().mockResolvedValue(undefined)
    const openWindow = vi.fn<(url: string) => Promise<unknown>>().mockResolvedValue(undefined)
    const withWindow: PushClients = {
      matchAll: vi.fn<PushClients['matchAll']>().mockResolvedValue([
        {
          id: 'other',
          url: 'https://other.example/',
          focus: vi.fn<() => Promise<unknown>>(),
          navigate: vi.fn<(url: string) => Promise<unknown>>(),
        },
        { id: 'app', url: `${ORIGIN}/`, focus, navigate },
      ]),
      openWindow,
    }
    await openComingUp(withWindow, ORIGIN, everyWindow)
    expect(focus).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/coming-up`)
    expect(openWindow).not.toHaveBeenCalled()

    // Click when no Arca window is open: opens /coming-up on own origin
    const noWindow: PushClients = {
      matchAll: vi.fn<PushClients['matchAll']>().mockResolvedValue([]),
      openWindow: vi.fn<(url: string) => Promise<unknown>>().mockResolvedValue(undefined),
    }
    await openComingUp(noWindow, ORIGIN, everyWindow)
    expect(noWindow.openWindow).toHaveBeenCalledWith('/coming-up')

    // Click when navigate rejects on an existing window: falls back to openWindow('/coming-up')
    const rejectingOpen = vi.fn<(url: string) => Promise<unknown>>().mockResolvedValue(undefined)
    const failingNavigate: PushClients = {
      matchAll: vi.fn<PushClients['matchAll']>().mockResolvedValue([
        {
          id: 'app',
          url: `${ORIGIN}/`,
          focus: vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined),
          navigate: vi.fn<(url: string) => Promise<unknown>>().mockRejectedValue(new Error('gone')),
        },
      ]),
      openWindow: rejectingOpen,
    }
    await openComingUp(failingNavigate, ORIGIN, everyWindow)
    expect(rejectingOpen).toHaveBeenCalledWith('/coming-up')
  })
})

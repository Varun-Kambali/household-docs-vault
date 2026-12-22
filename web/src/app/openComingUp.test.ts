import { describe, expect, test, vi } from 'vitest'

import { OPEN_COMING_UP } from '../swPolicy.ts'
import { listenForComingUp } from './openComingUp.ts'

describe('listenForComingUp', () => {
  test('navigates to /coming-up and answers on the MessageChannel port, then cleans up', async () => {
    const handlers = new Set<(event: MessageEvent) => void>()
    const container = {
      addEventListener: vi.fn<(type: string, handler: EventListenerOrEventListenerObject) => void>(
        (type, handler) => {
          if (type === 'message' && typeof handler === 'function') {
            handlers.add(handler as (event: MessageEvent) => void)
          }
        },
      ),
      removeEventListener: vi.fn<
        (type: string, handler: EventListenerOrEventListenerObject) => void
      >((type, handler) => {
        if (type === 'message' && typeof handler === 'function') {
          handlers.delete(handler as (event: MessageEvent) => void)
        }
      }),
    }
    const go = vi.fn<(path: string) => void>()
    const stop = listenForComingUp(container, go)

    const other = new MessageEvent('message', { data: { type: 'other' } })
    for (const h of handlers) h(other)
    expect(go).not.toHaveBeenCalled()

    const channel = new MessageChannel()
    const portReply = new Promise<unknown>((resolve) => {
      channel.port1.onmessage = (e) => resolve(e.data)
    })
    const openEvent = new MessageEvent('message', {
      data: { type: OPEN_COMING_UP },
      ports: [channel.port2],
    })
    for (const h of handlers) h(openEvent)
    expect(go).toHaveBeenCalledWith('/coming-up')
    expect(await portReply).toEqual({ ok: true })

    stop()
    expect(handlers.size).toBe(0)
    channel.port1.close()
  })
})

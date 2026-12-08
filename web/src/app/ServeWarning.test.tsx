import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { stubApi } from '../test/api.ts'
import { loadStyles } from '../test/styles.ts'
import { ServeWarning } from './ServeWarning.tsx'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function says(state: string, status = 200) {
  return stubApi((call) =>
    call.path === '/v1/serve-check' ? { status, body: { state } } : undefined,
  )
}

describe('the serve warning', () => {
  test('missing shows one line with what to do; ok and no-tailscale show nothing', async () => {
    says('missing')
    const first = render(<ServeWarning active />)
    const line = await screen.findByRole('status')
    expect(line).toHaveTextContent(/phones can't reach arca/i)
    expect(line).toHaveTextContent(/tailscale serve --bg http:\/\/127\.0\.0\.1:\d+/)
    expect(first.container.querySelectorAll('output')).toHaveLength(1)
    first.unmount()

    for (const state of ['ok', 'no-tailscale']) {
      const { calls } = says(state)
      const view = render(<ServeWarning active />)
      await vi.waitFor(() => expect(calls.some((c) => c.path === '/v1/serve-check')).toBe(true))
      await act(async () => undefined)
      expect(view.container).toBeEmptyDOMElement()
      view.unmount()
    }
  })

  test('on a phone it asks nothing and shows nothing', async () => {
    const { calls } = says('missing')
    const { container } = render(<ServeWarning active={false} />)
    await act(async () => undefined)
    expect(calls).toHaveLength(0)
    expect(container).toBeEmptyDOMElement()
  })

  test('an answer that cannot be read, or a failed request, shows nothing', async () => {
    const { calls } = says('missing', 500)
    const { container } = render(<ServeWarning active />)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => undefined)
    expect(container).toBeEmptyDOMElement()
  })

  test('it asks again every five minutes and clears when serve is back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let state = 'missing'
    stubApi((call) => (call.path === '/v1/serve-check' ? { body: { state } } : undefined))
    render(<ServeWarning active />)
    expect(await screen.findByRole('status')).toBeInTheDocument()
    state = 'ok'
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    })
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('its style uses tokens only, no raw colour or size', () => {
    loadStyles()
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('')
    const rule = /\.serve-warning[^{]*\{[^}]*\}/g
    const found = css.match(rule) ?? []
    expect(found.length).toBeGreaterThan(0)
    for (const text of found) expect(text).not.toMatch(/#[0-9a-f]{3,8}\b|\d+px/i)
  })
})

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

import { MacAway } from './MacAway.tsx'

describe('the Mac-away line', () => {
  test('ok shows nothing', () => {
    const { container } = render(<MacAway reach="ok" heldCount={0} retry={() => undefined} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('three different sentences; mac-away counts held papers and says the papers are still in Drive', () => {
    const said = new Set<string>()
    for (const reach of ['phone-offline', 'mac-away', 'app-stopped'] as const) {
      const view = render(<MacAway reach={reach} heldCount={2} retry={() => undefined} />)
      said.add(screen.getByRole('status').textContent ?? '')
      view.unmount()
    }
    expect(said.size).toBe(3)

    render(<MacAway reach="mac-away" heldCount={2} retry={() => undefined} />)
    const line = screen.getByRole('status')
    expect(line).toHaveTextContent(/2 papers/)
    expect(line).toHaveTextContent(/still in drive/i)
  })

  test('one paper is singular, none says nothing about waiting papers', () => {
    const one = render(<MacAway reach="mac-away" heldCount={1} retry={() => undefined} />)
    expect(screen.getByRole('status')).toHaveTextContent(/1 paper\b/)
    one.unmount()
    render(<MacAway reach="mac-away" heldCount={0} retry={() => undefined} />)
    expect(screen.getByRole('status')).not.toHaveTextContent(/waiting/i)
  })

  test('Try again asks for another probe', async () => {
    const retry = vi.fn<() => void>()
    render(<MacAway reach="mac-away" heldCount={0} retry={retry} />)
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

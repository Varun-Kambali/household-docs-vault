import { renderHook } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { stubApi, type Reply } from '../test/api.ts'
import { usePageImages } from './pages.ts'

const URL_A = '/v1/documents/a/pages/0.png'

function start(handler: () => Reply) {
  const api = stubApi(handler)
  let made = 0
  URL.createObjectURL = vi.fn<() => string>(() => `blob:${(made += 1)}`)
  URL.revokeObjectURL = vi.fn<() => void>()
  const view = renderHook(() => usePageImages())
  return { api, view, load: view.result.current }
}

describe("the prescription's page", () => {
  test('is fetched once and let go when the check screen closes', async () => {
    const { api, view, load } = start(() => ({ body: {} }))
    expect(await load(URL_A)).toBe('blob:1')
    expect(await load(URL_A)).toBe('blob:1')
    expect(api.calls).toHaveLength(1)
    view.unmount()
    await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1'))
  })

  test('one the Mac refused is asked for again the next time', async () => {
    let refuse = true
    const { api, load } = start(() => (refuse ? { status: 404 } : { body: {} }))
    await expect(load(URL_A)).rejects.toThrow('no page')
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    refuse = false
    expect(await load(URL_A)).toBe('blob:1')
    expect(api.calls).toHaveLength(2)
  })

  test('one that fails after the screen closed leaves nothing to let go', async () => {
    let answer: (reply: Reply) => void = () => undefined
    const { view, load } = start(() => new Promise<Reply>((resolve) => (answer = resolve)))
    const page = load(URL_A)
    view.unmount()
    answer({ status: 500 })
    await expect(page).rejects.toThrow('no page')
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })
})

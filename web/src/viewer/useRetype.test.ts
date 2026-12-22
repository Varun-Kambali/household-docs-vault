import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { type Reply, stubApi } from '../test/api.ts'
import { useRetype } from './useRetype.ts'

const READING = {
  doc_type: 'life_policy',
  state: 'reading',
  problem: null,
  fields: [],
  needs: [],
  ahead: 0,
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => {
  vi.useRealTimers()
})

function hook(reply: () => Reply | Promise<Reply>) {
  const gone = vi.fn<() => void>()
  const { calls } = stubApi((call) =>
    call.path === '/v1/documents/doc-a/retype' ? reply() : undefined,
  )
  return { calls, gone, ...renderHook(() => useRetype('doc-a', true, gone)) }
}

test('a paper left while the answer is on its way is not looked at again', async () => {
  let answer: (reply: Reply) => void = () => undefined
  const { calls, gone, result, unmount } = hook(
    () => new Promise<Reply>((resolve) => (answer = resolve)),
  )
  await waitFor(() => expect(calls).toHaveLength(1))
  unmount()
  answer({ status: 404, body: { detail: 'Nothing is waiting.' } })
  await act(async () => vi.advanceTimersByTimeAsync(10_000))
  expect(calls).toHaveLength(1)
  expect(gone).not.toHaveBeenCalled()
  expect(result.current.proposal).toBeNull()
})

test('a look that fails says so and is tried again, and only a 404 means it is gone', async () => {
  let replies: Reply[] = [
    { status: 500, body: { detail: 'The Mac could not answer.' } },
    { body: READING },
    { status: 404, body: { detail: 'Nothing is waiting.' } },
  ]
  const { gone, result } = hook(() => {
    const [next, ...rest] = replies
    replies = rest
    return next!
  })
  await waitFor(() => expect(result.current.error).toBe('The Mac could not answer.'))
  expect(gone).not.toHaveBeenCalled()
  await act(async () => vi.advanceTimersByTimeAsync(2000))
  await waitFor(() => expect(result.current.proposal?.state).toBe('reading'))
  expect(result.current.error).toBeNull()
  await act(async () => vi.advanceTimersByTimeAsync(2000))
  await waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
  expect(result.current.waiting).toBe(false)
})

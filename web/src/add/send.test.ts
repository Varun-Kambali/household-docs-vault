import { describe, expect, test } from 'vitest'

import { ApiError } from '../api/client.ts'
import { stubApi } from '../test/api.ts'
import type { PlannedPaper } from './pick.ts'
import { sendPaper } from './send.ts'

function photo(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' })
}

describe('sendPaper', () => {
  test('posts client_id and page parts through the api client and returns PaperOut', async () => {
    const p1 = photo('front.jpg')
    const p2 = photo('back.jpg')
    const planned: PlannedPaper = {
      clientId: '11111111-1111-4111-8111-111111111111',
      pages: [p1, p2],
      kind: 'photos',
    }
    const { fetchMock } = stubApi(() => ({
      status: 201,
      body: {
        client_id: planned.clientId,
        item_id: 42,
        state: 'reading',
        title: 'front.jpg',
        document_id: null,
        where: null,
        reason: null,
      },
    }))

    const out = await sendPaper(planned)
    expect(out.item_id).toBe(42)
    expect(out.title).toBe('front.jpg')
    expect(out.state).toBe('reading')
    expect(fetchMock.mock.calls[0]![0]).toBe('/v1/papers')
    const init = fetchMock.mock.calls[0]![1]!
    expect(init.method).toBe('POST')
    const form = init.body as FormData
    expect(form).toBeInstanceOf(FormData)
    expect(form.get('client_id')).toBe(planned.clientId)
    expect(form.getAll('page').map((f) => (f as File).name)).toEqual(['front.jpg', 'back.jpg'])
  })

  test('a refusal throws an ApiError with the server sentence', async () => {
    stubApi(() => ({
      status: 413,
      body: { detail: 'That file is too large. Files can be up to 25 MB.' },
    }))
    const planned: PlannedPaper = {
      clientId: '11111111-1111-4111-8111-111111111112',
      pages: [photo('big.jpg')],
      kind: 'photos',
    }

    await expect(sendPaper(planned)).rejects.toThrow(ApiError)
    await expect(sendPaper(planned)).rejects.toThrow(
      'That file is too large. Files can be up to 25 MB.',
    )
  })

  test('rebuilds File objects when given plain held ArrayBuffer pages', async () => {
    const { fetchMock } = stubApi(() => ({
      status: 201,
      body: {
        client_id: 'held-id-1',
        item_id: 9,
        state: 'reading',
        title: 'held.pdf',
        document_id: null,
        where: null,
        reason: null,
      },
    }))

    await sendPaper({
      clientId: 'held-id-1',
      pages: [
        {
          name: 'held.pdf',
          type: 'application/pdf',
          bytes: new Uint8Array([37, 80, 68, 70]).buffer,
        },
      ],
    })
    const form = fetchMock.mock.calls[0]![1]!.body as FormData
    const sentFile = form.getAll('page')[0] as File
    expect(sentFile).toBeInstanceOf(File)
    expect(sentFile.name).toBe('held.pdf')
    expect(sentFile.type).toBe('application/pdf')
  })
})

describe('sendPaper with a recording', () => {
  test('says whose visit it was, also after the paper was held on the phone', async () => {
    const { fetchMock } = stubApi(() => ({ status: 201, body: {} }))
    await sendPaper({
      clientId: '22222222-2222-4222-8222-222222222222',
      pages: [{ name: 'visit.m4a', type: 'audio/mp4', bytes: new ArrayBuffer(4) }],
      person: 'p2',
    })
    expect((fetchMock.mock.calls[0]![1]!.body as FormData).get('person')).toBe('p2')
    await sendPaper({ clientId: '33333333-3333-4333-8333-333333333333', pages: [photo('a.jpg')] })
    expect((fetchMock.mock.calls[1]![1]!.body as FormData).has('person')).toBe(false)
  })
})

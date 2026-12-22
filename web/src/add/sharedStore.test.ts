import { afterEach, describe, expect, test, vi } from 'vitest'

import { MAX_UPLOAD_BYTES } from './pick.ts'
import { clearShared, dropShared, keepShared, sharedFiles } from './sharedStore.ts'

function file(name: string, text = 'img', type = 'image/jpeg'): File {
  return new File([text], name, { type })
}

const names = async () => (await sharedFiles()).map((row) => row.name)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('files shared from another app', () => {
  test('are kept in the order they came, with their bytes, and a second share adds to them', async () => {
    expect(await keepShared([file('one.jpg', 'first'), file('two.jpg')])).toBe('ok')
    expect(await keepShared([file('bill.pdf', '%PDF', 'application/pdf')])).toBe('ok')

    const rows = await sharedFiles()
    expect(rows.map((row) => row.name)).toEqual(['one.jpg', 'two.jpg', 'bill.pdf'])
    expect(rows[2]!.type).toBe('application/pdf')
    expect(new TextDecoder().decode(rows[0]!.bytes!)).toBe('first')
  })

  test('are kept until they are dropped, one by one or all at once', async () => {
    await keepShared([file('one.jpg'), file('two.jpg'), file('three.jpg')])
    const [first] = await sharedFiles()
    await dropShared([first!.id])
    expect(await names()).toEqual(['two.jpg', 'three.jpg'])
    await clearShared()
    expect(await names()).toEqual([])
  })

  test('a file over the limit is remembered by name only, so Add can say why it was left out', async () => {
    const big = file('film.jpg')
    Object.defineProperty(big, 'size', { value: MAX_UPLOAD_BYTES + 1 })
    const read = vi.spyOn(big, 'arrayBuffer')
    expect(await keepShared([big, file('ok.jpg')])).toBe('ok')
    expect(read).not.toHaveBeenCalled()
    const rows = await sharedFiles()
    expect(rows.map((row) => [row.name, row.bytes === null])).toEqual([
      ['film.jpg', true],
      ['ok.jpg', false],
    ])
  })

  test('a full phone keeps none of that share and says so', async () => {
    await keepShared([file('before.jpg')])
    const add = IDBObjectStore.prototype.add
    let calls = 0
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
    ) {
      calls += 1
      if (calls === 2) throw new DOMException('Quota exceeded', 'QuotaExceededError')
      return add.call(this, value)
    })
    expect(await keepShared([file('one.jpg'), file('two.jpg')])).toBe('no-space')
    expect(await names()).toEqual(['before.jpg'])
  })

  test('any other failure is not mistaken for a full phone', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
      throw new DOMException('gone', 'InvalidStateError')
    })
    await expect(keepShared([file('one.jpg')])).rejects.toThrow('gone')
  })
})

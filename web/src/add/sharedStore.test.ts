import { afterEach, describe, expect, test, vi } from 'vitest'

import { MAX_UPLOAD_BYTES } from './pick.ts'
import {
  clearShared,
  dropShared,
  keepShared,
  setSharedPerson,
  sharedBytes,
  sharedFiles,
} from './sharedStore.ts'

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
    expect(new TextDecoder().decode((await sharedBytes(rows[0]!.id))!)).toBe('first')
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
    expect(rows.map((row) => [row.name, row.tooLarge])).toEqual([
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

  test('listing them reads no bytes, and naming a person writes none', async () => {
    await clearShared()
    await keepShared([file('one.jpg')])
    const touched: string[] = []
    for (const method of ['get', 'getAll', 'put'] as const) {
      const real = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest
      vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
        this: IDBObjectStore,
        ...args: unknown[]
      ) {
        touched.push(this.name)
        return real.apply(this, args) as never
      })
    }
    const [row] = await sharedFiles()
    await setSharedPerson([row!.id], 'p2')
    expect((await sharedFiles())[0]!.person).toBe('p2')
    expect(touched).not.toContain('bytes')
  })

  test('dropping a shared file drops its bytes', async () => {
    await clearShared()
    await keepShared([file('one.jpg'), file('two.jpg')])
    const [one, two] = await sharedFiles()
    await dropShared([one!.id])
    expect(await sharedBytes(one!.id)).toBeUndefined()
    expect(await sharedBytes(two!.id)).toBeDefined()
  })

  test('files shared to the older app are still there after the update, bytes and all', async () => {
    await new Promise<void>((resolve) => {
      indexedDB.deleteDatabase('arca-shared').onsuccess = () => resolve()
    })
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('arca-shared', 1)
      open.onupgradeneeded = () => {
        open.result.createObjectStore('files', { keyPath: 'id', autoIncrement: true })
      }
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('files', 'readwrite')
        const bytes = new TextEncoder().encode('old share').buffer
        tx.objectStore('files').add({ share: 's', name: 'a.pdf', type: 'application/pdf', bytes })
        tx.objectStore('files').add({
          share: 's',
          name: 'film.jpg',
          type: 'image/jpeg',
          bytes: null,
        })
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
      }
    })
    const rows = await sharedFiles()
    expect(rows.map((row) => [row.name, row.share, row.tooLarge])).toEqual([
      ['a.pdf', 's', false],
      ['film.jpg', 's', true],
    ])
    expect(rows[0]).not.toHaveProperty('bytes')
    expect(new TextDecoder().decode((await sharedBytes(rows[0]!.id))!)).toBe('old share')
  })
})

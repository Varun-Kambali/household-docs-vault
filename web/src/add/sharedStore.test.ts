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

/** The live app's own calls: version 1 of `arca-shared`, the bytes inside the row. */
function liveShare(name: string, type: string, text: string | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('arca-shared', 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('files', { keyPath: 'id', autoIncrement: true })
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('files', 'readwrite')
      const bytes = text === null ? null : new TextEncoder().encode(text).buffer
      tx.objectStore('files').add({ share: name, name, type, bytes })
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
    }
  })
}

const names = async () => (await sharedFiles()).map((row) => row.name)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('files shared from another app', () => {
  test('a row that cannot be read hides none of the others', async () => {
    await keepShared([file('one.jpg'), file('two.jpg')])
    const get = IDBObjectStore.prototype.get
    let first = true
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      key: IDBValidKey | IDBKeyRange,
    ) {
      if (this.transaction.db.name === 'arca-shared' && first) {
        first = false
        throw new DOMException('cannot read', 'NotReadableError')
      }
      return get.call(this, key)
    })
    const rows = await sharedFiles()
    expect(rows.map((row) => [row.name, row.unreadable === true])).toEqual([
      ['A shared file', true],
      ['two.jpg', false],
    ])
  })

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

  test('a row is read once to be listed, and naming a person writes no bytes', async () => {
    await keepShared([file('one.jpg')])
    const touched: string[] = []
    for (const method of ['get', 'put'] as const) {
      const real = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest
      vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
        this: IDBObjectStore,
        ...args: unknown[]
      ) {
        touched.push(`${method} ${this.transaction.db.name}`)
        return real.apply(this, args) as never
      })
    }
    const [row] = await sharedFiles()
    await setSharedPerson([row!.id], 'p2')
    expect((await sharedFiles())[0]!.person).toBe('p2')
    expect((await sharedFiles())[0]).not.toHaveProperty('bytes')
    expect(touched.filter((call) => call === 'get arca-shared')).toHaveLength(1)
    expect(touched).not.toContain('put arca-shared')
  })

  test("what is shared is kept where the live app looks, in its worker's row shape", async () => {
    await keepShared([file('one.jpg', 'first')])
    const rows = await new Promise<{ name: string; bytes: ArrayBuffer }[]>((resolve) => {
      const open = indexedDB.open('arca-shared', 1)
      open.onsuccess = () => {
        const all = open.result.transaction('files').objectStore('files').getAll()
        all.onsuccess = () => {
          open.result.close()
          resolve(all.result as { name: string; bytes: ArrayBuffer }[])
        }
      }
    })
    expect(rows).toMatchObject([{ name: 'one.jpg', type: 'image/jpeg' }])
    expect(new TextDecoder().decode(rows[0]!.bytes)).toBe('first')
  })

  test('dropping a shared file drops its bytes', async () => {
    await clearShared()
    await keepShared([file('one.jpg'), file('two.jpg')])
    const [one, two] = await sharedFiles()
    await dropShared([one!.id])
    expect(await sharedBytes(one!.id)).toBeUndefined()
    expect(await sharedBytes(two!.id)).toBeDefined()
  })

  test("what the live app's worker kept is taken from where it is, then removed", async () => {
    await liveShare('a.pdf', 'application/pdf', 'old share')
    await liveShare('film.jpg', 'image/jpeg', null)
    await keepShared([file('new.jpg')])

    const rows = await sharedFiles()
    expect(rows.map((row) => [row.name, row.tooLarge])).toEqual([
      ['a.pdf', false],
      ['film.jpg', true],
      ['new.jpg', false],
    ])
    expect(new Set(rows.map((row) => row.id)).size).toBe(3)
    expect(rows[0]).not.toHaveProperty('bytes')
    expect(new TextDecoder().decode((await sharedBytes(rows[0]!.id))!)).toBe('old share')

    await setSharedPerson([rows[0]!.id], 'p2')
    expect((await sharedFiles())[0]!.person).toBe('p2')
    await dropShared([rows[0]!.id])
    expect(await names()).toEqual(['film.jpg', 'new.jpg'])
    // The live app's worker still opens its own store, at its own version.
    await liveShare('late.pdf', 'application/pdf', 'late')
    expect(await names()).toEqual(['film.jpg', 'new.jpg', 'late.pdf'])
    await clearShared()
    expect(await names()).toEqual([])
  })

  test('a browser that only says it gave up is out of space too', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
      throw new DOMException('gave up', 'AbortError')
    })
    expect(await keepShared([file('one.jpg')])).toBe('no-space')
  })

  test('one failed read of what is beside does not write over the person chosen', async () => {
    await keepShared([file('visit.m4a', 'sound', 'audio/mp4')])
    const [row] = await sharedFiles()
    await setSharedPerson([row!.id], 'p2')
    const getAll = IDBObjectStore.prototype.getAll
    let failed = false
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (
      this: IDBObjectStore,
    ) {
      if (this.transaction.db.name === 'arca-shared-list' && !failed) {
        failed = true
        throw new DOMException('cannot read', 'UnknownError')
      }
      return getAll.call(this)
    })
    expect(await names()).toEqual(['visit.m4a'])
    expect(failed).toBe(true)
    expect((await sharedFiles())[0]!.person).toBe('p2')
  })
})

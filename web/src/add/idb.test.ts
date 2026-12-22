import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { isQuotaError, waitForTx } from './idb.ts'

let db: IDBDatabase
let count = 0

beforeEach(async () => {
  count += 1
  db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(`idb-test-${count}`, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('rows')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
})

afterEach(() => db.close())

async function keys(): Promise<IDBValidKey[]> {
  let found: IDBValidKey[] = []
  const tx = db.transaction('rows', 'readonly')
  await waitForTx(tx, () => {
    const request = tx.objectStore('rows').getAllKeys()
    request.onsuccess = () => {
      found = request.result
    }
  })
  return found
}

describe('waiting for a write on this phone', () => {
  test('it is done only once everything is kept', async () => {
    const tx = db.transaction('rows', 'readwrite')
    tx.objectStore('rows').put('one', 'a')
    await waitForTx(tx)
    expect(await keys()).toEqual(['a'])
  })

  test('a step that throws keeps nothing of what was written before it', async () => {
    const tx = db.transaction('rows', 'readwrite')
    const wrong = new Error('not a row')
    const done = waitForTx(tx, () => {
      tx.objectStore('rows').put('one', 'a')
      throw wrong
    })
    await expect(done).rejects.toBe(wrong)
    expect(await keys()).toEqual([])
  })

  test('the first failure is the one that is told, not the abort that follows it', async () => {
    const tx = db.transaction('rows', 'readwrite')
    const first = new Error('the page is gone')
    const done = waitForTx(tx, (fail) => {
      const request = tx.objectStore('rows').put('one', 'a')
      request.onsuccess = () => {
        fail(first)
        fail(new Error('a second one'))
      }
    })
    await expect(done).rejects.toBe(first)
    expect(await keys()).toEqual([])
  })

  test('a row that cannot be kept fails the whole write, and says why', async () => {
    const tx = db.transaction('rows', 'readwrite')
    const done = waitForTx(tx, () => {
      tx.objectStore('rows').add('one', 'a')
      tx.objectStore('rows').add('again', 'a')
    })
    await expect(done).rejects.toMatchObject({ name: 'ConstraintError' })
    expect(await keys()).toEqual([])
  })

  test('a failure noticed after the write was handed over is still told', async () => {
    const tx = db.transaction('rows', 'readwrite')
    const late = new Error('noticed late')
    const done = waitForTx(tx, (fail) => {
      tx.objectStore('rows').put('one', 'a')
      tx.commit()
      fail(late) // too late to take back: the caller must hear of it all the same
    })
    await expect(done).rejects.toBe(late)
  })
})

test('a full phone is known by its name, or by the number older browsers give', () => {
  expect(isQuotaError(new DOMException('full', 'QuotaExceededError'))).toBe(true)
  expect(isQuotaError({ code: 22 })).toBe(true)
  expect(isQuotaError(new Error('other'))).toBe(false)
  expect(isQuotaError(null)).toBe(false)
})

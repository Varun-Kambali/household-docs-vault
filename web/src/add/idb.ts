// The two things every store on this phone needs from IndexedDB. No React here: the service worker
// uses it too.
export function isQuotaError(error: unknown): boolean {
  const err = error as { name?: string; code?: number } | null | undefined
  return err?.name === 'QuotaExceededError' || err?.code === 22
}

// A phone with no room to make or grow a database often says only that it gave up.
export function isOutOfSpace(error: unknown): boolean {
  return isQuotaError(error) || (error as { name?: string } | null)?.name === 'AbortError'
}

export function waitForTx(
  tx: IDBTransaction,
  setup?: (fail: (error: unknown) => void) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      reject(error)
    }
    const abortAndFail = (error: unknown): void => {
      try {
        tx.abort()
      } catch {
        // Ignore abort errors after synchronous request throw.
      }
      fail(error)
    }
    tx.oncomplete = () => {
      if (settled) return
      settled = true
      resolve()
    }
    // A request that fails aborts the transaction, and only then does tx.error say why. The error
    // event comes first, while it is still null: a full phone would not be known as one.
    tx.onabort = () => fail(tx.error)
    if (setup !== undefined) {
      try {
        setup(abortAndFail)
      } catch (error) {
        abortAndFail(error)
      }
    }
  })
}

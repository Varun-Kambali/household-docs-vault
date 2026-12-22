// The two things every store on this phone needs from IndexedDB. No React here: the service worker
// uses it too.
export function isQuotaError(error: unknown): boolean {
  const err = error as { name?: string; code?: number } | null | undefined
  return err?.name === 'QuotaExceededError' || err?.code === 22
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
    tx.onabort = () => fail(tx.error)
    tx.onerror = () => fail(tx.error)
    if (setup !== undefined) {
      try {
        setup(abortAndFail)
      } catch (error) {
        abortAndFail(error)
      }
    }
  })
}

// Sends one planned or held paper to the Mac through the shared api client so session holds and
// Mac-away refusals apply uniformly. Rebuilds File objects from held ArrayBuffer pages.
import { ApiError, api } from '../api/client.ts'
import type { PaperOut } from '../api/types.ts'
import type { HeldPage } from './heldStore.ts'

export type SendablePaper = {
  clientId: string
  pages: readonly (Blob | HeldPage)[]
  person?: string
}

const BASE_TIMEOUT_MS = 60_000
const BYTES_PER_EXTRA_SECOND = 50 * 1024
const UPLOAD_TIMEOUT_MESSAGE = 'The Mac did not answer in time.'

function uploadTimeoutMs(pages: readonly (Blob | HeldPage)[]): number {
  let totalBytes = 0
  for (const page of pages) {
    totalBytes += page instanceof Blob ? page.size : page.bytes.byteLength
  }
  return BASE_TIMEOUT_MS + Math.floor(totalBytes / BYTES_PER_EXTRA_SECOND) * 1000
}

export async function sendPaper(p: SendablePaper): Promise<PaperOut> {
  const form = new FormData()
  form.append('client_id', p.clientId)
  if (p.person !== undefined) form.append('person', p.person)
  for (const page of p.pages) {
    const file =
      page instanceof Blob ? page : new File([page.bytes], page.name, { type: page.type })
    form.append('page', file)
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, uploadTimeoutMs(p.pages))
  try {
    return await api<PaperOut>('/v1/papers', {
      method: 'POST',
      body: form,
      signal: controller.signal,
    })
  } catch (error) {
    if (timedOut) {
      throw new ApiError(UPLOAD_TIMEOUT_MESSAGE, 0)
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

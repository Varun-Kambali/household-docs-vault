// The visits nobody has confirmed, for Home and the Inbox.
import { api, ApiError } from '../api/client.ts'
import type { OpenVisitOut } from '../api/types.ts'

export async function readOpenVisits(signal: AbortSignal): Promise<OpenVisitOut[]> {
  try {
    const found = await api<OpenVisitOut[]>('/v1/visits', { signal })
    return Array.isArray(found) ? found : []
  } catch (error) {
    // An app on the Mac that has no visits yet.
    if (error instanceof ApiError && error.status === 404) return []
    throw error
  }
}

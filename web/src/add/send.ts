// Sends one planned paper to the Mac through the shared api client so session holds and
// Mac-away refusals apply uniformly.
import { api } from '../api/client.ts'
import type { PaperOut } from '../api/types.ts'
import type { PlannedPaper } from './pick.ts'

export function sendPaper(p: PlannedPaper): Promise<PaperOut> {
  const form = new FormData()
  form.append('client_id', p.clientId)
  for (const page of p.pages) form.append('page', page)
  return api<PaperOut>('/v1/papers', { method: 'POST', body: form })
}

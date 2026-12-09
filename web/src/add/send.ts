// Sends one planned or held paper to the Mac through the shared api client so session holds and
// Mac-away refusals apply uniformly.
import { api } from '../api/client.ts'
import type { PaperOut } from '../api/types.ts'

export type SendablePaper = {
  clientId: string
  pages: readonly Blob[]
  names?: readonly string[]
}

export function sendPaper(p: SendablePaper): Promise<PaperOut> {
  const form = new FormData()
  form.append('client_id', p.clientId)
  for (let i = 0; i < p.pages.length; i += 1) {
    const page = p.pages[i]!
    const name =
      p.names?.[i] ??
      ('name' in page && typeof page.name === 'string' && page.name !== ''
        ? page.name
        : `page-${i + 1}`)
    form.append('page', page, name)
  }
  return api<PaperOut>('/v1/papers', { method: 'POST', body: form })
}

// Sends one planned or held paper to the Mac through the shared api client so session holds and
// Mac-away refusals apply uniformly. Rebuilds File objects from held ArrayBuffer pages.
import { api } from '../api/client.ts'
import type { PaperOut } from '../api/types.ts'
import type { HeldPage } from './heldStore.ts'

export type SendablePaper = {
  clientId: string
  pages: readonly (Blob | HeldPage)[]
}

export function sendPaper(p: SendablePaper): Promise<PaperOut> {
  const form = new FormData()
  form.append('client_id', p.clientId)
  for (const page of p.pages) {
    const file =
      page instanceof Blob ? page : new File([page.bytes], page.name, { type: page.type })
    form.append('page', file)
  }
  return api<PaperOut>('/v1/papers', { method: 'POST', body: form })
}

// Show in folder. On the Mac it opens the folder; when Finder cannot be reached the API answers
// 409 and the Drive path is copied for the owner to look up. A phone can never open the Mac's
// Finder, so there the button is Copy Drive path and the copy happens inside the tap itself:
// Safari refuses a copy that waits for a network answer first (tester finding ctx-5).
import { useCallback, useState } from 'react'

import { ApiError, api } from '../api/client.ts'
import { isMacHost } from '../app/macHost.ts'

export type RevealState =
  { kind: 'idle' } | { kind: 'ok'; text: string } | { kind: 'error'; text: string }

export function revealLabel(host: string = window.location.hostname): string {
  return isMacHost(host) ? 'Show in folder' : 'Copy Drive path'
}

async function copyPath(drivePath: string): Promise<RevealState> {
  try {
    await navigator.clipboard.writeText(drivePath)
    return { kind: 'ok', text: 'Drive path copied' }
  } catch {
    return { kind: 'error', text: `Copy this Drive path yourself: ${drivePath}` }
  }
}

export function useReveal(host: string = window.location.hostname): {
  state: RevealState
  reveal: (id: string, drivePath: string) => void
  clear: () => void
} {
  const [state, setState] = useState<RevealState>({ kind: 'idle' })
  const reveal = useCallback(
    (id: string, drivePath: string) => {
      if (!isMacHost(host)) {
        void copyPath(drivePath).then(setState)
        return
      }
      api<void>(`/v1/documents/${encodeURIComponent(id)}/reveal`, { method: 'POST' })
        .then(() => setState({ kind: 'ok', text: 'Opened the folder.' }))
        .catch(async (error: unknown) => {
          if (error instanceof ApiError && error.status === 409) {
            setState(await copyPath(drivePath))
            return
          }
          setState({ kind: 'error', text: (error as Error).message })
        })
    },
    [host],
  )
  const clear = useCallback(() => setState({ kind: 'idle' }), [])
  return { state, reveal, clear }
}

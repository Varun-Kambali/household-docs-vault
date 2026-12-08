// One line on the Mac when Tailscale is no longer serving Arca, so the phones cannot reach it.
// It reads GET /v1/serve-check (the Mac only: a phone is told nothing of how the Mac is set up),
// at start and every five minutes, and shows only for `missing`. `no-tailscale` shows nothing:
// the app on this Mac is fine and the person may not use phones at all.
import { useCallback, useEffect, useState } from 'react'

import { api } from '../api/client.ts'
import type { ServeCheckOut } from '../api/types.ts'
import { useWake } from '../common/useWake.ts'
import { Icon } from './icons.tsx'

const EVERY_MS = 5 * 60 * 1000

export function ServeWarning({ active }: { active: boolean }) {
  const [state, setState] = useState<ServeCheckOut['state'] | null>(null)
  const ask = useCallback(() => {
    if (!active) return
    api<ServeCheckOut>('/v1/serve-check')
      .then((out) => setState(out.state))
      .catch(() => setState(null))
  }, [active])
  useEffect(() => {
    ask()
    const timer = setInterval(ask, EVERY_MS)
    return () => clearInterval(timer)
  }, [ask])
  useWake(ask)
  if (!active || state !== 'missing') return null
  const port = window.location.port || '8710'
  return (
    <output className="serve-warning">
      <Icon name="shield" />
      <span>
        Phones can't reach Arca: Tailscale is not serving it. In Terminal, run{' '}
        <code>tailscale serve --bg http://127.0.0.1:{port}</code>
      </span>
    </output>
  )
}

// Prompts when signing out while papers are still waiting on this phone (registerSignOutCheck):
// Send first (runs the sender, then signs out), Discard (drops them, then signs out), or Cancel.
import { useEffect, useRef, useState } from 'react'

import { registerSignOutCheck } from '../app/useSession.ts'
import { Dialog } from '../common/Dialog.tsx'
import { heldPapers } from './heldStore.ts'
import { discardHeldPaper, sendHeld } from './sender.ts'

type PromptState = {
  /** Null when what is held could not be read. */
  clientIds: string[] | null
  busy: boolean
  error: string | null
}

export function HeldSignOutDialog() {
  const [prompt, setPrompt] = useState<PromptState | null>(null)
  const resolver = useRef<((proceed: boolean) => void) | null>(null)

  function settle(proceed: boolean): void {
    const resolve = resolver.current
    resolver.current = null
    setPrompt(null)
    resolve?.(proceed)
  }

  useEffect(() => {
    const unregister = registerSignOutCheck(async () => {
      if (resolver.current !== null) return false
      // Not knowing is not the same as nothing waiting: then it asks.
      const waiting = await heldPapers().catch(() => null)
      if (waiting?.length === 0) return true
      if (resolver.current !== null) return false
      return new Promise<boolean>((resolve) => {
        resolver.current = resolve
        setPrompt({
          clientIds: waiting?.map((p) => p.clientId) ?? null,
          busy: false,
          error: null,
        })
      })
    })
    return () => {
      unregister()
      const resolve = resolver.current
      resolver.current = null
      resolve?.(false)
    }
  }, [])

  function stillOnPhoneError(remainingCount: number): string {
    return remainingCount === 1
      ? 'The Mac is asleep or out of reach. The paper is still on this phone.'
      : 'The Mac is asleep or out of reach. The papers are still on this phone.'
  }

  async function handleSendFirst(): Promise<void> {
    const clientIds = prompt!.clientIds!
    setPrompt({ clientIds, busy: true, error: null })
    try {
      const result = await sendHeld()
      if (result.stopped === 'sign-in') {
        settle(false)
        return
      }
      const remaining = await heldPapers()
      if (remaining.length === 0) {
        settle(true)
        return
      }
      setPrompt({
        clientIds: remaining.map((p) => p.clientId),
        busy: false,
        error:
          result.stopped === 'retry'
            ? stillOnPhoneError(remaining.length)
            : (remaining[0]!.lastError ?? stillOnPhoneError(remaining.length)),
      })
    } catch (reason) {
      setPrompt({
        clientIds,
        busy: false,
        error: reason instanceof Error ? reason.message : 'Something went wrong.',
      })
    }
  }

  async function handleDiscard(): Promise<void> {
    const clientIds = prompt!.clientIds!
    setPrompt({ clientIds, busy: true, error: null })
    try {
      for (const clientId of clientIds) {
        await discardHeldPaper(clientId)
      }
      const remaining = await heldPapers()
      if (remaining.length > 0) {
        setPrompt({
          clientIds: remaining.map((p) => p.clientId),
          busy: false,
          error: null,
        })
        return
      }
      settle(true)
    } catch (reason) {
      setPrompt({
        clientIds,
        busy: false,
        error: reason instanceof Error ? reason.message : 'Something went wrong.',
      })
    }
  }

  const unknown = prompt !== null && prompt.clientIds === null
  const count = prompt?.clientIds?.length ?? 0
  const title =
    prompt === null
      ? ''
      : unknown
        ? 'Papers may be waiting on this phone'
        : count === 1
          ? '1 paper waiting on this phone'
          : `${count} papers waiting on this phone`

  return (
    <Dialog
      open={prompt !== null}
      title={title}
      onClose={() => {
        if (!prompt?.busy) settle(false)
      }}
    >
      {prompt !== null && (
        <>
          <p>
            {unknown
              ? 'This phone could not check. If there are any, they stay here and are sent when you sign in again.'
              : count === 1
                ? 'Send it before signing out, or discard it from this phone.'
                : 'Send them before signing out, or discard them from this phone.'}
          </p>
          {prompt.error !== null && (
            <p className="region-error" role="alert">
              {prompt.error}
            </p>
          )}
          <div className="actions">
            {unknown ? (
              <button type="button" className="button button-danger" onClick={() => settle(true)}>
                Sign out anyway
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="button button-primary"
                  disabled={prompt.busy}
                  onClick={() => void handleSendFirst()}
                >
                  Send first
                </button>
                <button
                  type="button"
                  className="button button-danger"
                  disabled={prompt.busy}
                  onClick={() => void handleDiscard()}
                >
                  Discard
                </button>
              </>
            )}
            <button
              type="button"
              className="button"
              data-autofocus=""
              disabled={prompt.busy}
              onClick={() => settle(false)}
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}

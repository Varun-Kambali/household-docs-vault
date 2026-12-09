// Sends held papers one at a time, oldest first, inside navigator.locks.request('arca-send')
// where available (or an in-tab queue otherwise). Drops a paper only on Mac confirmation or
// permanent 400/413 refusal, stops on the first retry or sign-in, and holds update prompts.
import { useSyncExternalStore } from 'react'

import { ApiError, SignInNeeded } from '../api/client.ts'
import { setUpdateHold } from '../app/updates.ts'
import { dropPaper, heldPapers, noteAttempt, type HeldPaper } from './heldStore.ts'
import { sendPaper } from './send.ts'
import { addSendRefusal, paperLabel } from './trayStore.ts'

export type SendResult =
  | 'sent'
  | 'retry'
  | 'sign-in'
  | 'refused'
  | { status: 'refused'; reason: string }
  | { status: 'retry'; reason?: string }

export type SendFn = (paper: HeldPaper) => Promise<SendResult>

export type SendRunResult = {
  sent: number
  stopped: 'done' | 'retry' | 'sign-in'
}

let inTabTail: Promise<void> = Promise.resolve()
let activeClientId: string | null = null
const sendingWatchers = new Set<() => void>()
const sentWatchers = new Set<() => void>()

function setActiveClientId(id: string | null): void {
  if (activeClientId === id) return
  activeClientId = id
  for (const watcher of [...sendingWatchers]) watcher()
}

function subscribeSending(onChange: () => void): () => void {
  sendingWatchers.add(onChange)
  return () => {
    sendingWatchers.delete(onChange)
  }
}

const getSendingSnapshot = (): string | null => activeClientId

export function useSendingClientId(): string | null {
  return useSyncExternalStore(subscribeSending, getSendingSnapshot)
}

export function onPapersSent(listener: () => void): () => void {
  sentWatchers.add(listener)
  return () => {
    sentWatchers.delete(listener)
  }
}

function notifyPapersSent(): void {
  for (const listener of [...sentWatchers]) listener()
}

async function withSendLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function') {
    return navigator.locks.request('arca-send', fn)
  }
  const previous = inTabTail
  let release!: () => void
  inTabTail = new Promise<void>((resolve) => {
    release = resolve
  })
  await previous
  try {
    return await fn()
  } finally {
    release()
  }
}

export async function sendPaperOutcome(paper: HeldPaper): Promise<SendResult> {
  try {
    await sendPaper(paper)
    return 'sent'
  } catch (error) {
    if (error instanceof SignInNeeded || (error instanceof ApiError && error.status === 401)) {
      return 'sign-in'
    }
    if (error instanceof ApiError && (error.status === 400 || error.status === 413)) {
      return { status: 'refused', reason: error.message }
    }
    const reason = error instanceof Error ? error.message : 'Will try again.'
    return { status: 'retry', reason }
  }
}

function normalizeOutcome(outcome: SendResult): {
  status: 'sent' | 'retry' | 'sign-in' | 'refused'
  reason?: string
} {
  if (typeof outcome === 'string') return { status: outcome }
  return outcome
}

export async function sendHeld(send: SendFn = sendPaperOutcome): Promise<SendRunResult> {
  return withSendLock(async () => {
    setUpdateHold(true)
    let sent = 0
    try {
      while (true) {
        const queue = await heldPapers()
        const paper = queue[0]
        if (paper === undefined) {
          return { sent, stopped: 'done' }
        }
        setActiveClientId(paper.clientId)
        let outcome: SendResult
        try {
          outcome = await send(paper)
        } catch (error) {
          outcome = {
            status: 'retry',
            reason: error instanceof Error ? error.message : 'Will try again.',
          }
        } finally {
          setActiveClientId(null)
        }
        const normalized = normalizeOutcome(outcome)
        if (normalized.status === 'sent') {
          await dropPaper(paper.clientId)
          sent += 1
          continue
        }
        if (normalized.status === 'refused') {
          await dropPaper(paper.clientId)
          addSendRefusal({
            name: paperLabel(paper.names),
            reason: normalized.reason ?? 'Could not be added.',
            paperClientId: paper.clientId,
          })
          continue
        }
        if (normalized.status === 'sign-in') {
          await noteAttempt(paper.clientId, 'Sign in to use Arca.')
          return { sent, stopped: 'sign-in' }
        }
        await noteAttempt(paper.clientId, normalized.reason ?? 'Will try again.')
        return { sent, stopped: 'retry' }
      }
    } finally {
      setActiveClientId(null)
      setUpdateHold(false)
      if (sent > 0) notifyPapersSent()
    }
  })
}

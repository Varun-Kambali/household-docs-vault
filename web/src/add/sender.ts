// Sends held papers one at a time, oldest first, inside navigator.locks.request('arca-send')
// where available (or an in-tab queue otherwise). Probes the Mac before each run, drops a paper
// on confirmation or any 4xx refusal (except 401/408/429), moves on past 5xx papers after 3
// failed attempts, stops on network drops or 401 sign-in, and holds update prompts while running.
import { useSyncExternalStore } from 'react'

import { ApiError, SignInNeeded } from '../api/client.ts'
import { probeMac, type Reach } from '../app/reach.ts'
import { setUpdateHold } from '../app/updates.ts'
import {
  dropPaper,
  heldRow,
  heldPapers,
  noteAttempt,
  UNREADABLE,
  type HeldPaper,
} from './heldStore.ts'
import { sendPaper } from './send.ts'
import { addSendRefusal, paperLabel } from './trayStore.ts'

export type SendResult =
  | 'sent'
  | 'retry'
  | 'sign-in'
  | 'refused'
  | 'gone'
  | { status: 'refused'; reason: string }
  | { status: 'retry'; reason?: string; kind?: 'network' | 'server' | 'unreadable' }

export type SendFn = (paper: HeldPaper) => Promise<SendResult>
export type ProbeFn = () => Promise<Reach>

export type SendRunResult = {
  sent: number
  stopped: 'done' | 'retry' | 'sign-in'
}

const MOVE_ON_ATTEMPTS = 3

let inTabTail: Promise<void> = Promise.resolve()
let activeClientId: string | null = null
const sendingWatchers = new Set<() => void>()
const sentWatchers = new Set<() => void>()
const stalledWatchers = new Set<() => void>()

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

export function onRunStalled(listener: () => void): () => void {
  stalledWatchers.add(listener)
  return () => {
    stalledWatchers.delete(listener)
  }
}

function notifyRunStalled(): void {
  for (const listener of [...stalledWatchers]) listener()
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
  const { clientId } = paper
  // The bytes are read here, for this one paper, and let go when it has been sent.
  let row: Awaited<ReturnType<typeof heldRow>>
  try {
    row = await heldRow(clientId)
  } catch {
    return { status: 'retry', reason: UNREADABLE, kind: 'unreadable' }
  }
  if (row === null) return 'gone'
  try {
    await sendPaper({ clientId, person: row.person, pages: row.pages })
    return 'sent'
  } catch (error) {
    if (error instanceof SignInNeeded || (error instanceof ApiError && error.status === 401)) {
      return 'sign-in'
    }
    if (
      error instanceof ApiError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408 &&
      error.status !== 429
    ) {
      return { status: 'refused', reason: error.message }
    }
    if (error instanceof ApiError && error.status > 0) {
      return { status: 'retry', reason: error.message, kind: 'server' }
    }
    const reason = error instanceof Error ? error.message : 'Will try again.'
    return { status: 'retry', reason, kind: 'network' }
  }
}

function normalizeOutcome(outcome: SendResult): {
  status: 'sent' | 'retry' | 'sign-in' | 'refused' | 'gone'
  reason?: string
  kind?: 'network' | 'server' | 'unreadable'
} {
  if (typeof outcome === 'string') return { status: outcome }
  return outcome
}

const defaultProbe: ProbeFn = () => probeMac((...args) => fetch(...args))

// Whether the paper was still here to discard. The wait for the lock is where a paper on its way
// arrives on the Mac, and one that has arrived was not discarded.
export async function discardHeldPaper(clientId: string): Promise<boolean> {
  return withSendLock(async () => {
    if (!(await heldPapers()).some((paper) => paper.clientId === clientId)) return false
    await dropPaper(clientId)
    return true
  })
}

export async function sendHeld(
  send: SendFn = sendPaperOutcome,
  probe: ProbeFn = defaultProbe,
): Promise<SendRunResult> {
  const result = await withSendLock(async (): Promise<SendRunResult> => {
    const initial = await heldPapers()
    if (initial.length === 0) return { sent: 0, stopped: 'done' }
    if ((await probe()) !== 'ok') return { sent: 0, stopped: 'retry' }

    setUpdateHold(true)
    const seen = new Set<string>()
    let sent = 0
    try {
      while (true) {
        const queue = await heldPapers()
        const paper = queue.find((p) => !seen.has(p.clientId))
        if (paper === undefined) {
          return { sent, stopped: 'done' }
        }
        seen.add(paper.clientId)
        setActiveClientId(paper.clientId)
        let outcome: SendResult
        try {
          outcome = await send(paper)
        } catch (error) {
          outcome = {
            status: 'retry',
            reason: error instanceof Error ? error.message : 'Will try again.',
            kind: 'network',
          }
        } finally {
          setActiveClientId(null)
        }
        const normalized = normalizeOutcome(outcome)
        if (normalized.status === 'gone') continue
        if (normalized.status === 'sent') {
          await dropPaper(paper.clientId)
          sent += 1
          continue
        }
        if (normalized.status === 'refused') {
          await dropPaper(paper.clientId)
          addSendRefusal({
            name: paperLabel(paper.pages.map((p) => p.name)),
            reason: normalized.reason ?? 'Could not be added.',
            paperClientId: paper.clientId,
          })
          continue
        }
        if (normalized.status === 'sign-in') {
          return { sent, stopped: 'sign-in' }
        }
        let updated: HeldPaper | undefined
        // Nothing is wrong with the Mac: the ones behind it go now, whether or not the reason
        // could be written down.
        if (normalized.kind === 'unreadable') {
          await noteAttempt(paper.clientId, UNREADABLE).catch(() => undefined)
          continue
        }
        try {
          updated = await noteAttempt(paper.clientId, normalized.reason ?? 'Will try again.')
        } catch {
          return { sent, stopped: 'retry' }
        }
        if (normalized.kind === 'server' && (updated?.attempts ?? 0) >= MOVE_ON_ATTEMPTS) {
          continue
        }
        return { sent, stopped: 'retry' }
      }
    } finally {
      setActiveClientId(null)
      setUpdateHold(false)
      if (sent > 0) notifyPapersSent()
    }
  })
  // Notify only after arca-send unlocks so listeners (such as useReach().retry -> onGood) never wait on this lock.
  if (result.stopped === 'retry') notifyRunStalled()
  return result
}

// Who is asking: the Mac itself, or a phone signed in over the tailnet. The state is one store for
// the whole page, so the sign-in screen, the shell and the devices list all see the same answer.
// It starts as `unknown` and is read once from GET /v1/session. Any request that the sign-in gate
// refuses (the client calls onSignInNeeded) flips `needsSignIn`, wherever in the app it came from;
// the address is never touched, so a successful sign-in puts the person back on the screen they
// were on. The password goes to the API and nowhere else: it is not stored, logged or kept here.
import { useEffect, useSyncExternalStore } from 'react'

import { clearShared } from '../add/sharedStore.ts'
import { resetTrayStore } from '../add/trayStore.ts'
import {
  SignInNeeded,
  api,
  holdUntilSessionKnown,
  onSignInNeeded,
  releaseHeldRequests,
} from '../api/client.ts'
import type { DeviceOut, SessionOut, SessionStatusOut } from '../api/types.ts'
import { clearHeld } from '../visits/held.ts'

export type SessionKind = 'mac' | 'tailnet' | 'unknown'

// `ended` is a session that stopped by itself (it ran out, or another device ended it), which the
// sign-in screen explains; signing out here is what the person just did and needs no reason.
type State = {
  kind: SessionKind
  device: DeviceOut | null
  needsSignIn: boolean
  ended: boolean
  // Whether the household has a password yet. Until it does, the Mac itself is asked for none.
  passwordSet: boolean
  // "Whose phone is this?" is open.
  askingWhose: boolean
  // Goes up each time this phone says whose it is, so every screen reads again what it may change.
  saidRound: number
}

const START: State = {
  kind: 'unknown',
  device: null,
  needsSignIn: false,
  ended: false,
  passwordSet: true,
  askingWhose: false,
  saidRound: 0,
}
let state: State = START
let asked = false
const watchers = new Set<() => void>()

function set(next: Partial<State>): void {
  state = { ...state, ...next }
  for (const watcher of [...watchers]) watcher()
}

function subscribe(onChange: () => void): () => void {
  watchers.add(onChange)
  return () => {
    watchers.delete(onChange)
  }
}

// Registered once, for the life of the page: the client reports every sign-in refusal here.
onSignInNeeded(() => {
  if (!state.needsSignIn) set({ device: null, needsSignIn: true, ended: state.kind === 'tailnet' })
})

// A phone is asked whose it is once after a sign-in. "Not now" is remembered for that sign-in (each
// one is a new device to the Mac), so opening the app again does not ask again.
const NOT_NOW = 'arca-whose-not-now'

function saidNotNow(device: DeviceOut): boolean {
  try {
    return window.localStorage.getItem(NOT_NOW) === device.id
  } catch {
    return false
  }
}

function unsaid(kind: SessionKind, device: DeviceOut | null): device is DeviceOut {
  return kind === 'tailnet' && device !== null && (device.person ?? null) === null
}

// What the status route answered, kept only if it has the shape of one.
function readStatus(answer: unknown): void {
  const status = answer as Partial<SessionStatusOut> | null
  if (status?.kind === 'mac' || status?.kind === 'tailnet') {
    const device = status.device ?? null
    set({
      kind: status.kind,
      device,
      askingWhose: unsaid(status.kind, device) && !saidNotNow(device),
      needsSignIn: false,
      ended: false,
      passwordSet: status.password_set !== false,
    })
  }
}

// The page starts the question before it draws anything (main.tsx): the screens' own reads start in
// effects that run before the App's, so holding from there would be too late.
export function ask(): void {
  if (asked) return
  asked = true
  // Every other request waits for this answer (see api/client.ts): a signed-out phone sends none.
  const answered = api<SessionStatusOut>('/v1/session')
    .then((status) => {
      readStatus(status)
      return true
    })
    // A refusal to sign in has been heard by the listener above. Any other failure leaves the kind
    // unknown and the app as it was: the server is the gate, this is only the screen.
    .catch((reason: unknown) => !(reason instanceof SignInNeeded))
  holdUntilSessionKnown(answered)
  void answered.then((open) => {
    if (open) releaseHeldRequests()
  })
}

export function recheckSession(): void {
  if (state.kind !== 'unknown' || state.needsSignIn) return
  asked = false
  ask()
}

// Whose phone this is can change while the app is in the background: said on the Mac, or that
// person taken out of the household. Read when the app wakes; only a change makes the screens read
// again. The Mac being away is no news here, the screens say so themselves.
export async function refreshSession(): Promise<void> {
  const was = state.device
  if (state.kind !== 'tailnet' || was === null) return
  const now = await api<SessionStatusOut>('/v1/session').catch(() => null)
  const device = now?.device ?? null
  if (device === null || state.device !== was) return
  if ((device.person ?? null) === (was.person ?? null)) return
  set({
    device,
    askingWhose: unsaid(state.kind, device) && !saidNotNow(device),
    saidRound: state.saidRound + 1,
  })
}

const signOutChecks = new Set<() => Promise<boolean>>()

// A screen that holds something the person would lose by signing out (papers waiting to be sent,
// say) registers a check. It answers true to go ahead or false to stay signed in, and asks the
// person itself. Returns the way to remove the check.
export function registerSignOutCheck(check: () => Promise<boolean>): () => void {
  signOutChecks.add(check)
  return () => {
    signOutChecks.delete(check)
  }
}

export async function signIn(password: string): Promise<void> {
  const out = await api<SessionOut>('/v1/session', {
    method: 'POST',
    body: JSON.stringify({ password }),
  })
  releaseHeldRequests()
  set({
    kind: out.kind,
    device: out.device,
    askingWhose: unsaid(out.kind, out.device),
    needsSignIn: false,
    ended: false,
  })
}

export async function signOut(): Promise<void> {
  for (const check of [...signOutChecks]) {
    if (!(await check())) return
  }
  await api<void>('/v1/session', { method: 'DELETE' })
  resetTrayStore()
  clearHeld() // what was typed on a visit and not sent is this person's
  await clearShared().catch(() => undefined) // shared to Arca, but never looked at in Add
  set({ device: null, needsSignIn: true, ended: false, askingWhose: false })
}

export function askWhosePhone(): void {
  set({ askingWhose: true })
}

export function closeWhosePhone(): void {
  try {
    if (unsaid(state.kind, state.device)) window.localStorage.setItem(NOT_NOW, state.device.id)
  } catch {
    // Without storage it is asked again the next time the app opens.
  }
  set({ askingWhose: false })
}

// Nobody is in the household yet, so there is nobody to be: the question goes away unanswered.
export function dropWhosePhone(): void {
  set({ askingWhose: false })
}

export function saidWhose(device: DeviceOut): void {
  set({ device, askingWhose: false, saidRound: state.saidRound + 1 })
}

// This is a phone that has not said whose it is, so it may look and add papers only.
export function usePhoneUnsaid(): boolean {
  const current = useSyncExternalStore(subscribe, snapshot)
  return unsaid(current.kind, current.device)
}

// For a test: back to the start, so the next hook reads the status again.
export function resetSession(): void {
  releaseHeldRequests()
  state = START
  asked = false
  signOutChecks.clear()
  for (const watcher of [...watchers]) watcher()
}

const snapshot = (): State => state

export function useSession(): State & {
  signIn: (password: string) => Promise<void>
  signOut: () => Promise<void>
} {
  const current = useSyncExternalStore(subscribe, snapshot)
  useEffect(ask, [])
  return { ...current, signIn, signOut }
}

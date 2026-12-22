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
import type { DeviceOut, SessionStatusOut } from '../api/types.ts'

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
}

const START: State = {
  kind: 'unknown',
  device: null,
  needsSignIn: false,
  ended: false,
  passwordSet: true,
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

// What the status route answered, kept only if it has the shape of one.
function readStatus(answer: unknown): void {
  const status = answer as Partial<SessionStatusOut> | null
  if (status?.kind === 'mac' || status?.kind === 'tailnet') {
    set({
      kind: status.kind,
      device: status.device ?? null,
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
  const out = await api<{ device: DeviceOut }>('/v1/session', {
    method: 'POST',
    body: JSON.stringify({ password }),
  })
  releaseHeldRequests()
  set({
    kind: out.device.platform === 'mac' ? 'mac' : 'tailnet',
    device: out.device,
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
  await clearShared().catch(() => undefined) // shared to Arca, but never looked at in Add
  set({ device: null, needsSignIn: true, ended: false })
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

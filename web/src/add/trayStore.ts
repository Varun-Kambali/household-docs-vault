// In-memory store for the unsent Add tray and send-time refusals, held above the sign-in gate
// (R53b) so picked pages and their object URLs survive signing in again in the same tab.
import { useSyncExternalStore } from 'react'

import {
  RECORDING_TOO_LARGE,
  TOO_LARGE,
  addFilesToTray,
  fileKindOf,
  removeEntryFromTray,
  type RefusedPick,
  type TrayPaper,
} from './pick.ts'
import { dropShared, sharedFiles } from './sharedStore.ts'

export type TraySnapshot = {
  tray: TrayPaper[]
  refused: RefusedPick[]
}

let state: TraySnapshot = { tray: [], refused: [] }
const watchers = new Set<() => void>()

// Which files in the tray came from another app, by their number in sharedStore, and every number
// this page has already taken in.
const sharedIds = new WeakMap<File, number>()
const taken = new Set<number>()

function sharedIn(tray: readonly TrayPaper[]): number[] {
  return tray.flatMap((paper) =>
    paper.entries.flatMap(({ file }) => {
      const id = sharedIds.get(file)
      return id === undefined ? [] : [id]
    }),
  )
}

function forget(ids: readonly number[]): void {
  // One that could not be dropped is only offered again the next time Add opens.
  if (ids.length > 0) void dropShared(ids).catch(() => undefined)
}

function update(next: TraySnapshot): void {
  // A shared file stays on the phone exactly as long as it is in the tray: once it is held for
  // sending, taken out or refused, its copy goes.
  const still = new Set(sharedIn(next.tray))
  forget(sharedIn(state.tray).filter((id) => !still.has(id)))
  state = next
  for (const watcher of [...watchers]) watcher()
}

function subscribe(onChange: () => void): () => void {
  watchers.add(onChange)
  return () => {
    watchers.delete(onChange)
  }
}

function getSnapshot(): TraySnapshot {
  return state
}

export function paperLabel(names: readonly string[]): string {
  const first = names[0] ?? 'paper'
  const rest = names.length - 1
  return rest > 0 ? `${first} and ${rest} more` : first
}

export function pickFilesToTray(files: File[], apart = false): void {
  const next = addFilesToTray(state.tray, files, apart)
  update({
    tray: next.tray,
    // Drop earlier pick-time refusals, keep server refusals.
    refused: [...state.refused.filter((r) => r.paperClientId !== undefined), ...next.refused],
  })
}

/** Bring in what other apps shared since this page was opened. */
export async function takeShared(): Promise<void> {
  const rows = (await sharedFiles()).filter((row) => !taken.has(row.id))
  if (rows.length === 0) return
  // One bill shared after another is another paper, often another person's: only the files that
  // were shared together are pages of one paper.
  const shares = new Map<string, File[]>()
  const refused: RefusedPick[] = []
  for (const { id, share, name, type, bytes } of rows) {
    taken.add(id)
    if (bytes === null) {
      const recording = fileKindOf({ name, type }) === 'recording'
      refused.push({ name, reason: recording ? RECORDING_TOO_LARGE : TOO_LARGE })
      continue
    }
    const file = new File([bytes], name, { type })
    sharedIds.set(file, id)
    shares.set(share, [...(shares.get(share) ?? []), file])
  }
  for (const files of shares.values()) {
    pickFilesToTray(files, true)
    refused.push(...state.refused.filter((r) => r.paperClientId === undefined))
  }
  if (refused.length > 0) {
    setRefused([...refused, ...state.refused.filter((r) => r.paperClientId !== undefined)])
  }
  const still = new Set(sharedIn(state.tray))
  forget(rows.map((row) => row.id).filter((id) => !still.has(id)))
}

export function removeTrayEntry(entryId: string): void {
  const next = removeEntryFromTray(state.tray, entryId)
  update({
    tray: next.tray,
    refused: state.refused.filter(
      (r) => r.paperClientId !== undefined && !next.changedClientIds.has(r.paperClientId),
    ),
  })
}

export function choosePerson(clientId: string, person: string): void {
  setTray(state.tray.map((p) => (p.clientId === clientId ? { ...p, person } : p)))
}

export function setTray(tray: TrayPaper[]): void {
  update({ ...state, tray })
}

export function clearTray(): void {
  update({ ...state, tray: [] })
}

export function setRefused(refused: RefusedPick[]): void {
  update({ ...state, refused })
}

export function addSendRefusal(item: RefusedPick): void {
  update({ ...state, refused: [...state.refused, item] })
}

export function useTrayState(): TraySnapshot {
  return useSyncExternalStore(subscribe, getSnapshot)
}

export function resetTrayStore(): void {
  taken.clear()
  update({ tray: [], refused: [] })
}

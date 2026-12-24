// In-memory store for the unsent Add tray and send-time refusals, held above the sign-in gate
// (R53b) so picked pages and their object URLs survive signing in again in the same tab.
import { useSyncExternalStore } from 'react'

import {
  RECORDING_TOO_LARGE,
  UNSUPPORTED_PICK,
  TOO_LARGE,
  addFilesToTray,
  fileKindOf,
  removeEntryFromTray,
  type RefusedPick,
  type TrayPaper,
} from './pick.ts'
import {
  dropShared,
  setSharedPerson,
  sharedBytes,
  sharedFiles,
  type SharedFile,
} from './sharedStore.ts'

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

const SHARE_UNREADABLE = 'This phone could not read it. Share it again.'

/** Bring in what other apps shared since this page was opened. */
export async function takeShared(): Promise<void> {
  const found = (await sharedFiles()).filter((row) => !taken.has(row.id))
  const loaded: [SharedFile, ArrayBuffer | undefined][] = []
  for (const row of found) {
    const read =
      row.tooLarge || row.unreadable ? undefined : sharedBytes(row.id).catch(() => undefined)
    loaded.push([row, await read])
  }
  // Another call may have taken some of these while the bytes were read.
  const fresh = loaded.filter(([row]) => !taken.has(row.id))
  if (fresh.length === 0) return
  const rows = fresh.map(([row]) => row)
  // One bill shared after another is another paper, often another person's: only the files that
  // were shared together are pages of one paper.
  const shares = new Map<string, File[]>()
  const refused: RefusedPick[] = []
  const chosen = new Map<File, string>()
  for (const [{ id, share, name, type, tooLarge, person, unreadable }, bytes] of fresh) {
    taken.add(id)
    if (unreadable) {
      refused.push({ name, reason: SHARE_UNREADABLE })
      continue
    }
    // What it is comes before how large it is, as for a picked file.
    const kind = fileKindOf({ name, type })
    if (kind === null) {
      refused.push({ name, reason: UNSUPPORTED_PICK })
      continue
    }
    if (tooLarge) {
      refused.push({ name, reason: kind === 'recording' ? RECORDING_TOO_LARGE : TOO_LARGE })
      continue
    }
    if (bytes === undefined) {
      refused.push({ name, reason: SHARE_UNREADABLE })
      continue
    }
    const file = new File([bytes], name, { type })
    sharedIds.set(file, id)
    if (person !== undefined) chosen.set(file, person)
    shares.set(share, [...(shares.get(share) ?? []), file])
  }
  for (const files of shares.values()) {
    pickFilesToTray(files, true)
    refused.push(...state.refused.filter((r) => r.paperClientId === undefined))
  }
  if (chosen.size > 0) {
    setTray(
      state.tray.map((paper) => {
        const person = paper.entries.map((entry) => chosen.get(entry.file)).find(Boolean)
        return person === undefined ? paper : { ...paper, person }
      }),
    )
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
  // Android's next share replaces the page, and a choice held only here would go with it.
  const shared = sharedIn(state.tray.filter((p) => p.clientId === clientId))
  if (shared.length > 0) void setSharedPerson(shared, person).catch(() => undefined)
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

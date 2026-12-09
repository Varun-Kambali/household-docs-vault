// In-memory store for the unsent Add tray and send-time refusals, held above the sign-in gate
// (R53b) so picked pages and their object URLs survive signing in again in the same tab.
import { useSyncExternalStore } from 'react'

import { addFilesToTray, removeEntryFromTray, type RefusedPick, type TrayPaper } from './pick.ts'

export type TraySnapshot = {
  tray: TrayPaper[]
  refused: RefusedPick[]
}

let state: TraySnapshot = { tray: [], refused: [] }
const watchers = new Set<() => void>()

function update(next: TraySnapshot): void {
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

export function pickFilesToTray(files: File[]): void {
  const next = addFilesToTray(state.tray, files)
  update({
    tray: next.tray,
    // Drop earlier pick-time refusals, keep server refusals.
    refused: [...state.refused.filter((r) => r.paperClientId !== undefined), ...next.refused],
  })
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
  update({ tray: [], refused: [] })
}

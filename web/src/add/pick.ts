// Plans picked files into papers to upload, enforcing the same limits the Mac API does so an
// oversized or unsupported pick is refused before anything is kept or sent, and preserves
// clientIds across retries once a paper has been tried.

export type PlannedPaper = { clientId: string; pages: File[]; kind: 'photos' | 'pdf' }

export type TrayEntry = { id: string; file: File }

export type TrayPaper = {
  clientId: string
  kind: 'photos' | 'pdf'
  entries: TrayEntry[]
  tried: boolean
}

export type RefusedPick = { name: string; reason: string; paperClientId?: string }

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
export const MAX_PAGES_PER_PAPER = 20
export const MAX_PAPER_BYTES = 100 * 1024 * 1024

export const TOO_LARGE = 'That file is too large. Files can be up to 25 MB.'
export const EMPTY_FILE = 'That file is empty. Open it in its own app, then add it again.'
export const TOO_MANY_PAGES = 'A paper can have at most 20 pages.'
export const PAPER_TOO_LARGE = 'That paper is too large. Papers can be up to 100 MB.'
export const UNSUPPORTED_PICK = 'Arca can add photos and PDFs.'

const PHOTO_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/heic', 'image/heif'])
const PHOTO_EXT = /\.(jpe?g|png|heic|heif)$/i
const PDF_MIME = 'application/pdf'
const PDF_EXT = /\.pdf$/i

export function fileKindOf(file: File): 'photo' | 'pdf' | null {
  const mime = file.type.toLowerCase().trim()
  const fallback = mime === '' || mime === 'application/octet-stream'
  if (mime === PDF_MIME || (fallback && PDF_EXT.test(file.name))) return 'pdf'
  if (PHOTO_MIMES.has(mime) || (fallback && PHOTO_EXT.test(file.name))) return 'photo'
  return null
}

/** Photos join the last paper of photos not sent yet, unless they are `apart`: a paper of their own. */
export function addFilesToTray(
  current: TrayPaper[],
  files: File[],
  apart = false,
): { tray: TrayPaper[]; refused: RefusedPick[] } {
  const next: TrayPaper[] = current.map((paper) => ({
    ...paper,
    entries: [...paper.entries],
  }))
  const refused: RefusedPick[] = []
  const untriedIdx = apart ? -1 : next.findLastIndex((p) => p.kind === 'photos' && !p.tried)
  let untriedPhotos = untriedIdx >= 0 ? next[untriedIdx]! : null
  let photoBytes = untriedPhotos?.entries.reduce((total, entry) => total + entry.file.size, 0) ?? 0
  let photosAppended = false

  for (const file of files) {
    // One that is still in the cloud can be handed over with only its name.
    if (file.size === 0) {
      refused.push({ name: file.name, reason: EMPTY_FILE })
      continue
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      refused.push({ name: file.name, reason: TOO_LARGE })
      continue
    }
    const kind = fileKindOf(file)
    if (kind === null) {
      refused.push({ name: file.name, reason: UNSUPPORTED_PICK })
      continue
    }
    if (kind === 'pdf') {
      next.push({
        clientId: crypto.randomUUID(),
        kind: 'pdf',
        entries: [{ id: crypto.randomUUID(), file }],
        tried: false,
      })
      continue
    }
    if (untriedPhotos !== null && untriedPhotos.entries.length >= MAX_PAGES_PER_PAPER) {
      refused.push({ name: file.name, reason: TOO_MANY_PAGES })
      continue
    }
    if (photoBytes + file.size > MAX_PAPER_BYTES) {
      refused.push({ name: file.name, reason: PAPER_TOO_LARGE })
      continue
    }
    if (untriedPhotos === null) {
      untriedPhotos = {
        clientId: crypto.randomUUID(),
        kind: 'photos',
        entries: [],
        tried: false,
      }
      next.push(untriedPhotos)
    }
    untriedPhotos.entries.push({ id: crypto.randomUUID(), file })
    photoBytes += file.size
    photosAppended = true
  }

  // Renew the untried photo paper's id only when its existing pages changed before any send try.
  if (untriedIdx >= 0 && photosAppended && untriedPhotos !== null) {
    untriedPhotos.clientId = crypto.randomUUID()
  }

  return { tray: next, refused }
}

export function removeEntryFromTray(
  current: TrayPaper[],
  entryId: string,
): { tray: TrayPaper[]; changedClientIds: Set<string> } {
  const next: TrayPaper[] = []
  const changedClientIds = new Set<string>()
  for (const paper of current) {
    if (!paper.entries.some((e) => e.id === entryId)) {
      next.push(paper)
      continue
    }
    changedClientIds.add(paper.clientId)
    const remaining = paper.entries.filter((e) => e.id !== entryId)
    if (remaining.length > 0) {
      next.push({
        clientId: crypto.randomUUID(),
        kind: paper.kind,
        entries: remaining,
        tried: false,
      })
    }
  }
  return { tray: next, changedClientIds }
}

export function planPapers(files: File[]): { papers: PlannedPaper[]; refused: RefusedPick[] } {
  const { tray, refused } = addFilesToTray([], files)
  return {
    papers: tray.map((paper) => ({
      clientId: paper.clientId,
      pages: paper.entries.map((e) => e.file),
      kind: paper.kind,
    })),
    refused,
  }
}

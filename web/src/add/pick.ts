// Plans picked files into papers to upload, enforcing the same limits the Mac API does so an
// oversized or unsupported pick is refused before anything is kept or sent.

export type PlannedPaper = { clientId: string; pages: File[]; kind: 'photos' | 'pdf' }

export type RefusedPick = { name: string; reason: string }

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
export const MAX_PAGES_PER_PAPER = 20
export const MAX_PAPER_BYTES = 100 * 1024 * 1024

export const TOO_LARGE = 'That file is too large. Files can be up to 25 MB.'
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

export function planPapers(files: File[]): { papers: PlannedPaper[]; refused: RefusedPick[] } {
  const papers: PlannedPaper[] = []
  const refused: RefusedPick[] = []
  let photosPaper: PlannedPaper | null = null
  let photoBytes = 0

  for (const file of files) {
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
      papers.push({ clientId: crypto.randomUUID(), pages: [file], kind: 'pdf' })
      continue
    }
    if (photosPaper !== null && photosPaper.pages.length >= MAX_PAGES_PER_PAPER) {
      refused.push({ name: file.name, reason: TOO_MANY_PAGES })
      continue
    }
    if (photoBytes + file.size > MAX_PAPER_BYTES) {
      refused.push({ name: file.name, reason: PAPER_TOO_LARGE })
      continue
    }
    if (photosPaper === null) {
      photosPaper = { clientId: crypto.randomUUID(), pages: [], kind: 'photos' }
      papers.push(photosPaper)
    }
    photosPaper.pages.push(file)
    photoBytes += file.size
  }

  return { papers, refused }
}

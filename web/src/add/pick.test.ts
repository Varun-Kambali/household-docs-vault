import { describe, expect, test } from 'vitest'

import { addFilesToTray, planPapers, removeEntryFromTray } from './pick.ts'

const MB = 1024 * 1024

function makeFile(name: string, type = '', size = 3): File {
  const bytes = new Uint8Array(size)
  return new File([bytes], name, { type })
}

describe('planPapers', () => {
  test('three photos are one paper in the order picked', () => {
    const a = makeFile('first.jpg', 'image/jpeg')
    const b = makeFile('second.png', 'image/png')
    const c = makeFile('third.jpg', 'image/jpeg')
    const result = planPapers([a, b, c])
    expect(result.refused).toEqual([])
    expect(result.papers).toHaveLength(1)
    expect(result.papers[0]!.kind).toBe('photos')
    expect(result.papers[0]!.pages).toEqual([a, b, c])
    expect(result.papers[0]!.clientId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
  })

  test('two PDFs and three photos plan as 3 papers', () => {
    const pdf1 = makeFile('one.pdf', 'application/pdf')
    const pdf2 = makeFile('two.pdf', 'application/pdf')
    const p1 = makeFile('p1.jpg', 'image/jpeg')
    const p2 = makeFile('p2.png', 'image/png')
    const p3 = makeFile('p3.jpg', 'image/jpeg')
    const result = planPapers([pdf1, p1, pdf2, p2, p3])
    expect(result.refused).toEqual([])
    expect(result.papers).toHaveLength(3)
    expect(result.papers.filter((p) => p.kind === 'pdf').map((p) => p.pages)).toEqual([
      [pdf1],
      [pdf2],
    ])
    expect(result.papers.filter((p) => p.kind === 'photos').map((p) => p.pages)).toEqual([
      [p1, p2, p3],
    ])
    expect(new Set(result.papers.map((p) => p.clientId)).size).toBe(3)
  })

  test('a 26 MB file is refused before anything is kept, with the 25 MB sentence', () => {
    const huge = makeFile('huge.jpg', 'image/jpeg', 26 * MB)
    const result = planPapers([huge])
    expect(result.papers).toEqual([])
    expect(result.refused).toEqual([
      { name: 'huge.jpg', reason: 'That file is too large. Files can be up to 25 MB.' },
    ])
  })

  test('HEIC and HEIF are accepted by MIME type or extension', () => {
    const byMime = makeFile('a.heic', 'image/heic')
    const byHeifMime = makeFile('b.heif', 'image/heif')
    const byExt = makeFile('c.HEIC', '')
    const result = planPapers([byMime, byHeifMime, byExt])
    expect(result.refused).toEqual([])
    expect(result.papers).toHaveLength(1)
    expect(result.papers[0]!.pages).toEqual([byMime, byHeifMime, byExt])
  })

  test('21 photos are refused beyond 20 pages', () => {
    const photos = Array.from({ length: 21 }, (_, i) => makeFile(`p${i + 1}.jpg`, 'image/jpeg'))
    const result = planPapers(photos)
    expect(result.papers).toHaveLength(1)
    expect(result.papers[0]!.pages).toHaveLength(20)
    expect(result.refused).toEqual([
      { name: 'p21.jpg', reason: 'A paper can have at most 20 pages.' },
    ])
  })

  test('an unsupported file is refused with the Arca sentence', () => {
    const doc = makeFile(
      'notes.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    )
    const result = planPapers([doc])
    expect(result.papers).toEqual([])
    expect(result.refused).toEqual([
      { name: 'notes.docx', reason: 'Arca can add photos, PDFs and recordings.' },
    ])
  })

  test('a large file of no known kind is told the kind, not the size', () => {
    const film = makeFile('film.mkv', 'video/x-matroska', 300 * MB)
    expect(planPapers([film]).refused).toEqual([
      { name: 'film.mkv', reason: 'Arca can add photos, PDFs and recordings.' },
    ])
  })

  test('photos totalling over 100 MB are refused with the 100 MB paper sentence', () => {
    const photos = Array.from({ length: 5 }, (_, i) =>
      makeFile(`big${i + 1}.jpg`, 'image/jpeg', 22 * MB),
    )
    const result = planPapers(photos)
    expect(result.papers).toHaveLength(1)
    expect(result.papers[0]!.pages).toHaveLength(4)
    expect(result.refused).toEqual([
      { name: 'big5.jpg', reason: 'That paper is too large. Papers can be up to 100 MB.' },
    ])
  })
})

describe('tray client ids', () => {
  test('PDF ids stay fixed, untried photo id renews on change, and tried papers stay fixed', () => {
    const pdf1 = makeFile('one.pdf', 'application/pdf')
    const p1 = makeFile('p1.jpg', 'image/jpeg')
    const p2 = makeFile('p2.jpg', 'image/jpeg')
    const p3 = makeFile('p3.jpg', 'image/jpeg')

    const first = addFilesToTray([], [pdf1, p1])
    expect(first.tray).toHaveLength(2)
    const pdfId = first.tray[0]!.clientId
    const photoIdBefore = first.tray[1]!.clientId

    // Adding another photo renews the untried photo paper's id while keeping the PDF id.
    const second = addFilesToTray(first.tray, [p2])
    expect(second.tray).toHaveLength(2)
    expect(second.tray[0]!.clientId).toBe(pdfId)
    expect(second.tray[1]!.clientId).not.toBe(photoIdBefore)
    const triedPhotoId = second.tray[1]!.clientId

    // Once Send is tried for the photo paper, its id and pages stay fixed when new photos arrive.
    const markedTried = second.tray.map((p) => (p.kind === 'photos' ? { ...p, tried: true } : p))
    const third = addFilesToTray(markedTried, [p3])
    expect(third.tray).toHaveLength(3)
    expect(third.tray[1]!.clientId).toBe(triedPhotoId)
    expect(third.tray[1]!.entries.map((e) => e.file)).toEqual([p1, p2])
    expect(third.tray[2]!.entries.map((e) => e.file)).toEqual([p3])

    // Removing a page from the tried photo paper starts a new untried paper with a new id.
    const removed = removeEntryFromTray(third.tray, third.tray[1]!.entries[0]!.id)
    expect(removed.changedClientIds.has(triedPhotoId)).toBe(true)
    expect(removed.tray[1]!.clientId).not.toBe(triedPhotoId)
    expect(removed.tray[1]!.tried).toBe(false)
    expect(removed.tray[1]!.entries.map((e) => e.file)).toEqual([p2])
  })
})

test('a file with nothing in it is refused by its name, and the others are taken', () => {
  const blank = new File([], 'scan.pdf', { type: 'application/pdf' })
  const page = new File(['img'], 'page.jpg', { type: 'image/jpeg' })
  const { tray, refused } = addFilesToTray([], [blank, page])
  expect(refused).toEqual([
    { name: 'scan.pdf', reason: 'That file is empty. Open it in its own app, then add it again.' },
  ])
  expect(tray.map((paper) => paper.kind)).toEqual(['photos'])
})

describe('recordings', () => {
  test.each([
    ['Voice 001.m4a', 'audio/mp4'],
    ['Voice 001.m4a', 'audio/x-m4a'],
    ['Voice 001.m4a', 'video/mp4'],
    ['visit.3gp', 'video/3gpp'],
    ['visit.m4a', 'video/quicktime'],
    ['visit.m4a', ''],
    ['visit.opus', 'application/octet-stream'],
    ['visit.amr', ''],
  ])('%s of type "%s" is a recording, a paper of its own', (name, type) => {
    const photo = makeFile('bill.jpg', 'image/jpeg')
    const result = planPapers([photo, makeFile(name, type), photo])
    expect(result.refused).toEqual([])
    expect(result.papers.map((p) => [p.kind, p.pages.length])).toEqual([
      ['photos', 2],
      ['recording', 1],
    ])
  })

  test.each([
    ['clip.mp4', 'video/mp4'],
    ['clip.mov', 'video/quicktime'],
    ['clip.webm', 'audio/webm'],
    ['clip.mp4', ''],
  ])('%s of type "%s" is not taken', (name, type) => {
    expect(planPapers([makeFile(name, type)]).refused).toEqual([
      { name, reason: 'Arca can add photos, PDFs and recordings.' },
    ])
  })

  test('a recording can be far larger than a paper, up to what a phone can hold', () => {
    const sized = (bytes: number) => {
      const file = makeFile('visit.m4a', 'audio/mp4')
      Object.defineProperty(file, 'size', { value: bytes })
      return file
    }
    expect(planPapers([sized(119 * MB)]).refused).toEqual([])
    expect(planPapers([sized(120 * MB)]).refused).toEqual([])
    expect(planPapers([sized(121 * MB)]).refused).toEqual([
      {
        name: 'visit.m4a',
        reason:
          'Recordings from a phone can be up to 120 MB, about two hours. Put a longer one in the Inbox folder.',
      },
    ])
  })
})

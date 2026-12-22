import { describe, expect, test, vi } from 'vitest'

import { SHARE_FIELD, shareProblem, takeShare } from './share.ts'

type Keep = (files: File[]) => Promise<'ok' | 'no-space'>

const photo = new File(['img'], 'page.jpg', { type: 'image/jpeg' })
const asked = (form: () => Promise<FormData>) => ({ formData: form })
const formOf = (...parts: [string, File | string][]) => {
  const form = new FormData()
  for (const [name, value] of parts) form.append(name, value)
  return asked(async () => form)
}

describe('what the service worker does with a share', () => {
  test('keeps every shared file, then opens Add', async () => {
    const keep = vi.fn<Keep>().mockResolvedValue('ok')
    const second = new File(['pdf'], 'bill.pdf', { type: 'application/pdf' })
    expect(await takeShare(formOf([SHARE_FIELD, photo], [SHARE_FIELD, second]), keep)).toBe('/add')
    expect(keep.mock.calls[0]![0].map((file) => file.name)).toEqual(['page.jpg', 'bill.pdf'])
  })

  test('a share with no file in it is said, not opened as an empty screen', async () => {
    const keep = vi.fn<Keep>()
    expect(await takeShare(formOf(), keep)).toBe('/add?share=empty')
    expect(await takeShare(formOf([SHARE_FIELD, 'just text'], ['other', photo]), keep)).toBe(
      '/add?share=empty',
    )
    expect(keep).not.toHaveBeenCalled()
  })

  test('the nameless entry a form sends when no file was chosen is not a paper', async () => {
    const keep = vi.fn<Keep>().mockResolvedValue('ok')
    const none = new File([], '', { type: 'application/octet-stream' })
    expect(await takeShare(formOf([SHARE_FIELD, none]), keep)).toBe('/add?share=empty')
    expect(keep).not.toHaveBeenCalled()
    // A named file with nothing in it is a paper that Add refuses by its name.
    const blank = new File([], 'scan.pdf', { type: 'application/pdf' })
    expect(await takeShare(formOf([SHARE_FIELD, none], [SHARE_FIELD, blank]), keep)).toBe('/add')
    expect(keep.mock.calls[0]![0].map((file) => file.name)).toEqual(['scan.pdf'])
  })

  test('a full phone, a store that fails and a form that cannot be read each open Add with a reason', async () => {
    const full = vi.fn<Keep>().mockResolvedValue('no-space')
    expect(await takeShare(formOf([SHARE_FIELD, photo]), full)).toBe('/add?share=full')
    const broken = vi.fn<Keep>().mockRejectedValue(new Error('no database'))
    expect(await takeShare(formOf([SHARE_FIELD, photo]), broken)).toBe('/add?share=again')
    const unread = asked(() => Promise.reject(new TypeError('bad body')))
    expect(await takeShare(unread, full)).toBe('/add?share=again')
  })
})

describe('what Add says about a share that did not arrive', () => {
  test('each reason has its own words, and anything else says nothing', () => {
    expect(shareProblem('?share=empty')?.reason).toBe(
      'It did not arrive. Share it again, or choose it here.',
    )
    expect(shareProblem('?share=full')?.reason).toBe(
      'This phone is out of space, so it was not kept. It is still in the app you shared it from.',
    )
    expect(shareProblem('?share=again')?.reason).toBe('Arca was not ready for it. Share it again.')
    expect(shareProblem('?share=empty')?.name).toBe('Shared paper')
    expect(shareProblem('')).toBeNull()
    expect(shareProblem('?share=toString')).toBeNull()
  })
})

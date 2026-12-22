// A paper shared to Arca from another app (Android only). Android sends the files as a form post to
// SHARE_PATH and shows whatever page answers. The service worker keeps the files on the phone and
// opens Add, so a share works with the Mac asleep; if no worker is running, the server answers the
// same address (api/share.py) and Add says to share it again.
import type { RefusedPick } from './pick.ts'

export const SHARE_PATH = '/share'
export const SHARE_FIELD = 'papers'

// What went wrong travels to Add in the address, because the page is loaded anew.
const PROBLEMS = {
  empty: 'It did not arrive. Share it again, or choose it here.',
  full: 'This phone is out of space, so it was not kept. It is still in the app you shared it from.',
  again: 'Arca was not ready for it. Share it again.',
}

const addWith = (problem: keyof typeof PROBLEMS): string => `/add?share=${problem}`

/** Keep what was shared and say which page to open. */
export async function takeShare(
  request: { formData(): Promise<FormData> },
  keep: (files: File[]) => Promise<'ok' | 'no-space'>,
): Promise<string> {
  try {
    const parts = (await request.formData()).getAll(SHARE_FIELD)
    // A form with no file chosen still sends one entry, with no name and nothing in it.
    const files = parts.filter(
      (part): part is File => typeof part !== 'string' && (part.size > 0 || part.name !== ''),
    )
    // Chrome 153 on Android delivered every share without its files; an empty Add screen would
    // leave the person guessing.
    if (files.length === 0) return addWith('empty')
    return (await keep(files)) === 'ok' ? '/add' : addWith('full')
  } catch {
    return addWith('again')
  }
}

/** The words for a share that did not arrive, from Add's own address. */
export function shareProblem(search: string): RefusedPick | null {
  const problem = new URLSearchParams(search).get('share')
  if (problem === null || !Object.hasOwn(PROBLEMS, problem)) return null
  return { name: 'Shared paper', reason: PROBLEMS[problem as keyof typeof PROBLEMS] }
}

// Whether the window is at the phone width: the same `max-width: 47.5rem` the stylesheets use for
// the phone, plus a touch screen with little height (a phone on its side, Ruling R47). Without
// matchMedia (a test) the window counts as wide, so the phone-only parts (the bottom bar, the Back
// control, the Menu sheet) are left out of every test that does not ask.
import { useMedia } from './useMedia.ts'

export const usePhone = (): boolean =>
  useMedia('(max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)')

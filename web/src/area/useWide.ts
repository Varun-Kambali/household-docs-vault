// Whether the window is wide enough for the details pane to sit beside the list. The same width
// area.css shows the pane at; without matchMedia (a test) the window counts as narrow.
import { useMedia } from '../common/useMedia.ts'

export const useWide = (): boolean => useMedia('(min-width: 64rem)')

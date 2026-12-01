// Asks the sidebar to read the Coming up count again. App provides the real one; a screen that
// changes reminders (Remind me on a list row) calls it. The default does nothing, so a list drawn
// on its own, as in a test, needs no provider.
import { createContext } from 'react'

export const DueRefresh = createContext<() => void>(() => undefined)

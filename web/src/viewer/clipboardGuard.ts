// One shared clipboard-clear timer per tab so closing the sheet or navigating to another page
// cannot orphan a copied card number or CVV on the clipboard.
//
// Arca never calls navigator.clipboard.readText() to compare before clearing: readText shows a
// paste-permission prompt on Chromium and a paste callout on Safari on every clear.

type ClearState = {
  timer: ReturnType<typeof setTimeout> | null
  cleanupGesture: (() => void) | null
}

const state: ClearState = {
  timer: null,
  cleanupGesture: null,
}

function writeEmpty(): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard
  if (!clipboard?.writeText) return Promise.resolve()
  try {
    return Promise.resolve(clipboard.writeText(''))
  } catch {
    return Promise.reject(new Error('clipboard write failed'))
  }
}

function detachGesture(): void {
  state.cleanupGesture?.()
  state.cleanupGesture = null
}

function attachGestureFallback(): void {
  // WebKit only allows clipboard writes during a user gesture, so a timer writeText('') rejects
  // on iPhone; clear on the very next tap or key press in Arca and detach both listeners at once.
  detachGesture()
  const onGesture = () => {
    detachGesture()
    void writeEmpty().catch(() => undefined)
  }
  document.addEventListener('pointerdown', onGesture, { capture: true })
  document.addEventListener('keydown', onGesture, { capture: true })
  state.cleanupGesture = () => {
    document.removeEventListener('pointerdown', onGesture, { capture: true })
    document.removeEventListener('keydown', onGesture, { capture: true })
  }
}

export function armClear(ms: number): void {
  if (state.timer !== null) clearTimeout(state.timer)
  detachGesture()
  state.timer = setTimeout(() => {
    state.timer = null
    void writeEmpty().catch(() => attachGestureFallback())
  }, ms)
}

export function resetClipboardGuardForTest(): void {
  if (state.timer !== null) clearTimeout(state.timer)
  state.timer = null
  detachGesture()
}

// One shared clipboard-clear timer per tab so closing the sheet or navigating to another page
// cannot orphan a copied card number or CVV on the clipboard.
//
// Arca never calls navigator.clipboard.readText() to compare before clearing: readText asks for
// permission on Chromium and shows a Paste button on Safari. When a timed writeText('') is
// refused outside a user gesture (as Safari does on iPhone), Arca listens with capture for
// pointerup, touchend, click and keydown (a touch's pointerdown gives no user activation under
// the HTML standard, whereas pointerup, touchend, click and keydown do) and keeps the listeners
// until a write succeeds.

type ClearState = {
  timer: ReturnType<typeof setTimeout> | null
  cleanupGesture: (() => void) | null
}

const GESTURE_EVENTS = ['pointerup', 'touchend', 'click', 'keydown'] as const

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
  detachGesture()
  const onGesture = () => {
    void writeEmpty().then(detachGesture, () => undefined)
  }
  for (const event of GESTURE_EVENTS) {
    document.addEventListener(event, onGesture, { capture: true })
  }
  state.cleanupGesture = () => {
    for (const event of GESTURE_EVENTS) {
      document.removeEventListener(event, onGesture, { capture: true })
    }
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

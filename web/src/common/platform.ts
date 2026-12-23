// Client platform helpers for keyboard shortcut hints (⌘ on Apple devices, Ctrl elsewhere).
// Uses userAgentData.platform when present, then navigator.platform (iPadOS reports MacIntel),
// then navigator.userAgent.
type NavigatorWithUAData = Navigator & {
  userAgentData?: { platform?: string }
}

const APPLE_PLATFORM = /Mac|iPhone|iPad|iPod/i

export function isApple(): boolean {
  const nav = navigator as NavigatorWithUAData
  const raw = nav.userAgentData?.platform || nav.platform || nav.userAgent
  return APPLE_PLATFORM.test(raw)
}

// Android: its settings are found in other places, and no calendar there follows a private link.
export function isAndroid(): boolean {
  const nav = navigator as NavigatorWithUAData
  return /Android/i.test(nav.userAgentData?.platform || nav.userAgent)
}

// iPhone or iPad, not a Mac. iPadOS 13+ reports MacIntel, so tell it apart by touch points.
export function isIOS(): boolean {
  const nav = navigator as NavigatorWithUAData
  const platform = nav.userAgentData?.platform || nav.platform
  if (/iPhone|iPad/i.test(platform)) return true
  if (platform === 'MacIntel' && nav.maxTouchPoints > 1) return true
  return /iPhone|iPad/i.test(nav.userAgent)
}

// Brave on Android. It refuses most push services, and its settings are its own, so what helps in
// Chrome does not help there. Brave adds `navigator.brave`; its user agent is Chrome's.
export function isBraveOnAndroid(): boolean {
  return isAndroid() && 'brave' in navigator
}

export function modKey(): '⌘' | 'Ctrl' {
  return isApple() ? '⌘' : 'Ctrl'
}

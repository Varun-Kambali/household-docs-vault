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

// Android, for the one link only its calendar app (ICSx5) opens.
export function isAndroid(): boolean {
  const nav = navigator as NavigatorWithUAData
  return /Android/i.test(nav.userAgentData?.platform || nav.userAgent)
}

export function modKey(): '⌘' | 'Ctrl' {
  return isApple() ? '⌘' : 'Ctrl'
}

// How long the palette stays on screen for its exit.
const LEAVE_FALLBACK_MS = 180 // used only where the token cannot be read (a test without CSS)
const LEAVE_SLACK_MS = 10 // a little over the close, so the last frame is not cut

// The close takes --dur-palette-out; reading it keeps the stylesheet the one place it is set.
export function leaveMs(): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--dur-palette-out')
  const time = /^\s*([\d.]+)(ms|s)\s*$/.exec(value)
  const ms = time === null ? LEAVE_FALLBACK_MS : Number(time[1]) * (time[2] === 's' ? 1000 : 1)
  return ms + LEAVE_SLACK_MS
}

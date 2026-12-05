// A duration token from the stylesheet, in milliseconds. Timers that wait for a transition read
// it here, so the stylesheet stays the one place the time is set. `fallback` is used only where
// the token cannot be read (a test with no CSS loaded) or is not a time in ms or s.
export function cssMs(token: string, fallback: number): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token)
  const time = /^\s*([\d.]+)(ms|s)\s*$/.exec(value)
  return time === null ? fallback : Number(time[1]) * (time[2] === 's' ? 1000 : 1)
}

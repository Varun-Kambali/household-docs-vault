// Whether this page is the Mac's own: its address is a loopback name. It is the page's side of the
// server's check for a request from the Mac, and it works when the API cannot answer, which is
// exactly when a stopped app is worth noticing. Anything else (the tailnet name) is a phone.
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export function isMacHost(hostname: string): boolean {
  return LOOPBACK.has(hostname.toLowerCase())
}

import { expect, test } from 'vitest'

import { isMacHost } from './macHost.ts'

test('loopback names are the Mac, a tailnet name is a phone', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]', '::1', 'LOCALHOST'])
    expect(isMacHost(host)).toBe(true)
  for (const host of ['vault.test.ts.net', 'phone.localhost', '192.168.1.5', ''])
    expect(isMacHost(host)).toBe(false)
})

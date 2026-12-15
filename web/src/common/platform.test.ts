import { afterEach, describe, expect, test, vi } from 'vitest'

import { isApple, modKey } from './platform.ts'

afterEach(() => vi.unstubAllGlobals())

function stubNav(values: {
  userAgentData?: { platform?: string }
  platform?: string
  userAgent?: string
}) {
  vi.stubGlobal('navigator', {
    userAgentData: values.userAgentData,
    platform: values.platform ?? '',
    userAgent: values.userAgent ?? '',
  })
}

describe('platform helpers', () => {
  test('prefers navigator.userAgentData.platform when present', () => {
    stubNav({ userAgentData: { platform: 'macOS' }, platform: 'Win32' })
    expect(isApple()).toBe(true)
    expect(modKey()).toBe('⌘')

    stubNav({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })
    expect(isApple()).toBe(false)
    expect(modKey()).toBe('Ctrl')

    stubNav({ userAgentData: { platform: 'Linux' } })
    expect(isApple()).toBe(false)
    expect(modKey()).toBe('Ctrl')
  })

  test('falls back to navigator.platform for Mac, iPadOS MacIntel, iPhone, iPad and iPod', () => {
    for (const platform of ['MacIntel', 'MacPPC', 'iPhone', 'iPad', 'iPod']) {
      stubNav({ platform })
      expect(isApple()).toBe(true)
      expect(modKey()).toBe('⌘')
    }
    for (const platform of ['Win32', 'Linux x86_64']) {
      stubNav({ platform })
      expect(isApple()).toBe(false)
      expect(modKey()).toBe('Ctrl')
    }
  })

  test('falls back to navigator.userAgent when userAgentData and platform are empty', () => {
    stubNav({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' })
    expect(isApple()).toBe(true)
    expect(modKey()).toBe('⌘')

    stubNav({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })
    expect(isApple()).toBe(false)
    expect(modKey()).toBe('Ctrl')
  })
})

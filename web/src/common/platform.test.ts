import { afterEach, describe, expect, test, vi } from 'vitest'

import { isAndroid, isApple, isIOS, modKey } from './platform.ts'

afterEach(() => vi.unstubAllGlobals())

function stubNav(values: {
  userAgentData?: { platform?: string }
  platform?: string
  userAgent?: string
  maxTouchPoints?: number
}) {
  vi.stubGlobal('navigator', {
    userAgentData: values.userAgentData,
    platform: values.platform ?? '',
    userAgent: values.userAgent ?? '',
    maxTouchPoints: values.maxTouchPoints ?? 0,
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

  test('isAndroid reads userAgentData.platform, then the user agent', () => {
    stubNav({ userAgentData: { platform: 'Android' }, platform: 'Linux armv81' })
    expect(isAndroid()).toBe(true)
    stubNav({ userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-S928B) AppleWebKit/537.36' })
    expect(isAndroid()).toBe(true)
    stubNav({ userAgentData: { platform: 'Windows' }, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })
    expect(isAndroid()).toBe(false)
    stubNav({
      platform: 'iPhone',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)',
    })
    expect(isAndroid()).toBe(false)
  })

  test('isIOS detects iPhone and iPad, including iPadOS MacIntel with touch points, but not Mac', () => {
    stubNav({ platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' })
    expect(isIOS()).toBe(true)

    stubNav({ platform: 'iPad', userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0)' })
    expect(isIOS()).toBe(true)

    stubNav({
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      maxTouchPoints: 5,
    })
    expect(isIOS()).toBe(true)

    stubNav({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    })
    expect(isIOS()).toBe(true)

    stubNav({
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)',
      maxTouchPoints: 0,
    })
    expect(isIOS()).toBe(false)

    stubNav({
      userAgentData: { platform: 'Android' },
      platform: 'Linux armv8l',
      userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9)',
    })
    expect(isIOS()).toBe(false)

    stubNav({ userAgentData: { platform: 'Windows' }, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })
    expect(isIOS()).toBe(false)
  })
})

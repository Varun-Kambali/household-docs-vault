import { describe, expect, test } from 'vitest'

import { activityEntry, listOut, row } from '../test/api.ts'
import { buildRecent } from './useRecent.ts'

describe('the day a filing is counted on', () => {
  test('is the local day, not the day in the timestamp text', () => {
    // 00:30 local on the 29th: in a zone ahead of UTC the text still says the 28th.
    const time = new Date(2026, 10, 29, 0, 30).toISOString()
    const recent = buildRecent(
      [activityEntry({ id: 1, document_id: 'doc-a', time })],
      listOut({ rows: [row({ document_id: 'doc-a' })] }),
      '2026-11-29',
    )
    expect(recent.cards[0]?.when).toBe('filed today')
  })
})

import { describe, expect, test } from 'vitest'

import { reminder } from '../test/api.ts'
import { addDays, addMonths, groupReminders, statusOf } from './dates.ts'

const TODAY = '2026-11-29'

function due(day: string, over = {}) {
  return reminder({ key: `k-${day}`, due: day, ...over })
}

describe('groupReminders', () => {
  test('yesterday is Overdue, today and today+6 are This week, today+7 is in its month', () => {
    const groups = groupReminders(
      [due('2026-12-06'), due('2026-12-05'), due('2026-11-29'), due('2026-11-28')],
      TODAY,
    )
    expect(groups.map((g) => [g.heading, g.items.map((r) => r.due)])).toEqual([
      ['Overdue', ['2026-11-28']],
      ['This week', ['2026-11-29', '2026-12-05']],
      ['December', ['2026-12-06']],
    ])
  })

  test('a month in another year carries the year, and empty groups are left out', () => {
    const groups = groupReminders([due('2027-01-10'), due('2026-12-20')], TODAY)
    expect(groups.map((g) => g.heading)).toEqual(['December', 'January 2027'])
  })

  test('rows run soonest first, then by title', () => {
    const groups = groupReminders(
      [
        due('2026-12-20', { title: 'B' }),
        due('2026-12-10', { title: 'Z' }),
        due('2026-12-20', { title: 'A' }),
      ],
      TODAY,
    )
    expect(groups[0]?.items.map((r) => r.title)).toEqual(['Z', 'A', 'B'])
  })
})

describe('dates', () => {
  test('a month is added by calendar and clamped to the shorter month', () => {
    expect(addMonths('2026-11-29', 1)).toBe('2026-12-29')
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
  })
  test('days are added across a month end', () => {
    expect(addDays('2026-11-29', 7)).toBe('2026-12-06')
  })
})

describe('statusOf', () => {
  test.each([
    // Coming up shows the date in its own column, so a past row says how long ago, not the date.
    [{ due: '2026-10-01' }, 'Expired 59 days ago'],
    [{ due: '2026-11-28' }, 'Expired 1 day ago'],
    [{ due: '2026-11-29' }, 'Runs out today'],
    [{ due: '2026-12-24' }, 'Runs out in 25 days'],
    [{ due: '2026-11-30' }, 'Runs out in 1 day'],
    [{ due: '2026-11-20', custom: true }, 'Was due 9 days ago'],
    [{ due: '2026-11-29', custom: true }, 'Due today'],
    [{ due: '2026-12-04', custom: true }, 'Due in 5 days'],
    // Things that fall due rather than run out say so too (M12).
    [{ due: '2026-12-04', rule: 'premium_due' }, 'Due in 5 days'],
    [{ due: '2026-12-04', rule: 'card_payment_due' }, 'Due in 5 days'],
    [{ due: '2026-11-25', rule: 'next_checkup' }, 'Was due 4 days ago'],
    [{ due: '2026-12-04', rule: 'policy_renewal' }, 'Runs out in 5 days'],
  ])('%j reads %s', (over, words) => {
    expect(statusOf(reminder(over), TODAY).text).toBe(words)
  })

  test('past is flagged so the icon can change', () => {
    expect(statusOf(reminder({ due: '2026-10-01' }), TODAY).past).toBe(true)
    expect(statusOf(reminder({ due: '2026-12-24' }), TODAY).past).toBe(false)
  })
})

import { describe, expect, test } from 'vitest'

import {
  formatClock,
  formatDay,
  formatTimelineDay,
  formatWhen,
  stepLabel,
  stepStatus,
  whereFiled,
} from './steps.ts'

describe('steps', () => {
  test('a step is named in words, and one it does not know is still readable', () => {
    expect(stepLabel('needs_a_look')).toBe('Needs a look')
    expect(stepLabel('kept_both')).toBe('Kept both')
    expect(stepLabel('some_new_step')).toBe('some new step')
  })

  test('a time reads as day, month and time; text that is not a time is left as it is', () => {
    expect(formatWhen('2026-11-26T08:53:07+05:30')).toMatch(/26 Nov/)
    expect(formatWhen('not a time')).toBe('not a time')
  })

  test('a day and a clock time are written apart', () => {
    expect(formatDay('2026-11-26T08:53:07+05:30')).toMatch(/^\d{1,2} Nov$/)
    expect(formatClock('2026-11-26T08:53:07+05:30')).toMatch(/\d{1,2}:\d{2}/)
    expect(formatDay('not a time')).toBe('not a time')
    expect(formatClock('not a time')).toBe('not a time')
  })

  test('where a file went is its folders, and nothing for a file with none', () => {
    expect(whereFiled('Kavita Rao/Health/2026-09-20 Prescription.pdf')).toBe('Kavita Rao / Health')
    expect(whereFiled('Prescription.pdf')).toBeNull()
    expect(whereFiled(null)).toBeNull()
  })

  test('timeline days read Today, Yesterday, or Mon, 7 Dec', () => {
    expect(formatTimelineDay('2026-12-09', '2026-12-09')).toBe('Today')
    expect(formatTimelineDay('2026-12-08', '2026-12-09')).toBe('Yesterday')
    expect(formatTimelineDay('2026-12-07', '2026-12-09')).toBe('Mon, 7 Dec')
    // Another year is named, or a day from last December reads as this one.
    expect(formatTimelineDay('2025-12-07', '2026-12-09')).toBe('Sun, 7 Dec 2025')
    expect(formatTimelineDay('bad', '2026-12-09')).toBe('bad')
  })

  test('stepStatus maps steps to their status words and meaning tones', () => {
    expect(stepStatus('filed')).toMatchObject({ label: 'Filed', tone: 'done' })
    expect(stepStatus('needs_a_look')).toMatchObject({ label: 'Needs you', tone: 'answer' })
    expect(stepStatus('waiting')).toMatchObject({ label: 'Waiting', tone: 'answer' })
    expect(stepStatus('error')).toMatchObject({ label: 'Problem', tone: 'expired' })
    expect(stepStatus('undone')).toMatchObject({ label: 'Undone', tone: 'missing' })
    expect(stepStatus('discarded')).toMatchObject({ label: 'Discarded', tone: 'missing' })
    expect(stepStatus('kept_both')).toMatchObject({ label: 'Kept both', tone: 'missing' })
    expect(stepStatus('answered')).toMatchObject({ label: 'Answered', tone: 'missing' })
    expect(stepStatus('noticed')).toMatchObject({ label: 'Found', tone: 'missing' })
    expect(stepStatus('read')).toMatchObject({ label: 'Read', tone: 'missing' })
    expect(stepStatus('checked')).toMatchObject({ label: 'Checked', tone: 'missing' })
  })
})

import { describe, expect, it } from 'vitest'
import { planOccurrences } from '../../src/domain/schedule'
import { statusOf } from '../../src/domain/status'
import { at, item, occurrence, user } from './builders'

const days = (
  overrides: Parameters<typeof item>[0],
  from: string,
  through: string,
  notBefore = 0,
) => planOccurrences(item(overrides), user(), from, through, notBefore).map(({ date }) => date)

describe('planOccurrences', () => {
  it('repeats on the chosen weekdays', () => {
    expect(days({ repeat: { days: [1, 5] } }, '2027-01-04', '2027-01-15')).toEqual([
      '2027-01-04',
      '2027-01-08',
      '2027-01-11',
      '2027-01-15',
    ])
  })

  it('happens once for a dated reminder', () => {
    expect(days({ repeat: { date: '2027-01-06' } }, '2027-01-04', '2027-01-15')).toEqual([
      '2027-01-06',
    ])
  })

  it('leaves out a day whose deadline had already passed', () => {
    const rule = { deadline: '18:00' }
    expect(days(rule, '2027-01-04', '2027-01-05', at('2027-01-04 18:00'))).toEqual(['2027-01-05'])
    expect(days(rule, '2027-01-04', '2027-01-05', at('2027-01-04 17:59'))).toHaveLength(2)
  })

  it('never starts after it is too late', () => {
    const early = occurrence('2027-01-04', { start: { slot: 'anytime' }, deadline: '11:00' })
    expect(early.startsAt).toBeLessThan(early.deadlineAt)
  })
})

describe('statusOf', () => {
  const morning = occurrence('2027-01-04')

  it('stays open past the morning and is missed only when the day ends', () => {
    expect(statusOf(morning, at('2027-01-04 07:00'))).toBe('upcoming')
    expect(statusOf(morning, at('2027-01-04 08:00'))).toBe('open')
    expect(statusOf(morning, at('2027-01-04 21:00'))).toBe('open')
    expect(statusOf(morning, at('2027-01-05 02:59'))).toBe('open')
    expect(statusOf(morning, at('2027-01-05 03:00'))).toBe('missed')
  })

  it('is missed at its own deadline when it has one', () => {
    const call = occurrence('2027-01-04', { start: { time: '17:30' }, deadline: '18:30' })
    expect(statusOf(call, at('2027-01-04 18:29'))).toBe('open')
    expect(statusOf(call, at('2027-01-04 18:30'))).toBe('missed')
  })

  it('keeps an answer after the deadline', () => {
    const later = at('2027-02-01 12:00')
    expect(statusOf({ ...morning, resolution: 'done' }, later)).toBe('done')
    expect(statusOf({ ...morning, resolution: 'skipped' }, later)).toBe('skipped')
  })

  it('is snoozed until the snooze ends', () => {
    const snoozed = { ...morning, snoozedUntil: at('2027-01-04 10:00') }
    expect(statusOf(snoozed, at('2027-01-04 09:59'))).toBe('snoozed')
    expect(statusOf(snoozed, at('2027-01-04 10:00'))).toBe('open')
  })
})

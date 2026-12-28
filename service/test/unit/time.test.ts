import { describe, expect, it } from 'vitest'
import {
  addDays,
  dayOf,
  endOfDay,
  instantInDay,
  isTimeZone,
  localTimeAt,
  toInstant,
  weekdayOf,
} from '../../src/domain/time'

const iso = (at: number) => new Date(at).toISOString()
const TORONTO = 'America/Toronto'

describe('toInstant', () => {
  it('uses the offset in force on that date', () => {
    expect(iso(toInstant('2027-01-15', '08:00', TORONTO))).toBe('2027-01-15T13:00:00.000Z')
    expect(iso(toInstant('2027-07-15', '08:00', TORONTO))).toBe('2027-07-15T12:00:00.000Z')
  })

  it('moves a time that never happens later by the gap', () => {
    // Clocks jump from 02:00 to 03:00 on 2027-03-14.
    expect(iso(toInstant('2027-03-14', '02:30', TORONTO))).toBe('2027-03-14T07:30:00.000Z')
    expect(localTimeAt(toInstant('2027-03-14', '02:30', TORONTO), TORONTO)).toBe('03:30')
  })

  it('takes the first of a time that happens twice', () => {
    // Clocks go back from 02:00 to 01:00 on 2027-11-07.
    expect(iso(toInstant('2027-11-07', '01:30', TORONTO))).toBe('2027-11-07T05:30:00.000Z')
  })

  it('is right on both sides of a clock change', () => {
    expect(iso(toInstant('2027-03-14', '01:59', TORONTO))).toBe('2027-03-14T06:59:00.000Z')
    expect(iso(toInstant('2027-03-14', '03:00', TORONTO))).toBe('2027-03-14T07:00:00.000Z')
    expect(iso(toInstant('2027-11-07', '02:00', TORONTO))).toBe('2027-11-07T07:00:00.000Z')
  })

  it('handles half-hour and far-ahead zones', () => {
    expect(iso(toInstant('2027-01-15', '08:00', 'Asia/Kolkata'))).toBe('2027-01-15T02:30:00.000Z')
    expect(iso(toInstant('2027-01-15', '08:00', 'Pacific/Kiritimati'))).toBe(
      '2027-01-14T18:00:00.000Z',
    )
  })

  it('round-trips every hour of a year in several zones', () => {
    for (const zone of [TORONTO, 'Europe/London', 'Australia/Lord_Howe', 'Asia/Tokyo']) {
      const start = Date.UTC(2027, 0, 1)
      for (let hour = 0; hour < 365 * 24; hour += 1) {
        const at = start + hour * 3_600_000
        const time = localTimeAt(at, zone)
        const day = dayOf(at, zone, '00:00')
        // A repeated hour maps to its first occurrence, at most one hour earlier.
        const drift = at - toInstant(day, time, zone)
        expect(drift === 0 || drift === 3_600_000 || drift === 1_800_000).toBe(true)
      }
    }
  })
})

describe('days', () => {
  it('keeps times before the day ends in the previous day', () => {
    expect(dayOf(toInstant('2027-01-16', '00:30', TORONTO), TORONTO, '03:00')).toBe('2027-01-15')
    expect(dayOf(toInstant('2027-01-16', '02:59', TORONTO), TORONTO, '03:00')).toBe('2027-01-15')
    expect(dayOf(toInstant('2027-01-16', '03:00', TORONTO), TORONTO, '03:00')).toBe('2027-01-16')
  })

  it('puts an early-hours time at the end of its day', () => {
    expect(instantInDay('2027-01-15', '01:00', TORONTO, '03:00')).toBe(
      toInstant('2027-01-16', '01:00', TORONTO),
    )
  })

  it('ends 23 and 25 hour days at the right moment', () => {
    const length = (day: string) =>
      (endOfDay(day, TORONTO, '03:00') - endOfDay(addDays(day, -1), TORONTO, '03:00')) / 3_600_000
    expect(length('2027-03-13')).toBe(23)
    expect(length('2027-11-06')).toBe(25)
    expect(length('2027-06-01')).toBe(24)
  })

  it('counts weekdays from Monday and crosses month ends', () => {
    expect(weekdayOf('2027-01-04')).toBe(1)
    expect(weekdayOf('2027-01-03')).toBe(7)
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
})

it('recognizes time zones', () => {
  expect(isTimeZone(TORONTO)).toBe(true)
  expect(isTimeZone('Mars/Base')).toBe(false)
})

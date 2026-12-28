import type { Instant, LocalDate, LocalTime, Weekday } from './types'

const MINUTE = 60_000
const DAY = 86_400_000

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

export function isTimeZone(value: string): boolean {
  try {
    formatterFor(value)
    return true
  } catch {
    return false
  }
}

/** The wall clock reading in a time zone, encoded as if it were UTC. */
function wallClock(at: Instant, timeZone: string): number {
  const parts: Record<string, number> = {}
  for (const { type, value } of formatterFor(timeZone).formatToParts(at)) {
    parts[type] = Number(value)
  }
  return Date.UTC(
    parts.year ?? 0,
    (parts.month ?? 1) - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  )
}

function offsetAt(at: Instant, timeZone: string): number {
  const wholeSeconds = Math.floor(at / 1000) * 1000
  return wallClock(wholeSeconds, timeZone) - wholeSeconds
}

/**
 * The moment a wall clock shows this date and time. When clocks go back and the
 * time happens twice, this is the first one. When clocks go forward and the
 * time never happens, it moves later by the size of the gap.
 */
export function toInstant(date: LocalDate, time: LocalTime, timeZone: string): Instant {
  const wall = Date.parse(`${date}T${time}:00Z`)
  const before = offsetAt(wall - DAY, timeZone)
  const after = offsetAt(wall + DAY, timeZone)
  const matches = [wall - before, wall - after].filter((at) => at + offsetAt(at, timeZone) === wall)
  return matches.length > 0 ? Math.min(...matches) : wall - before
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

export function weekdayOf(date: LocalDate): Weekday {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() || 7) as Weekday
}

export function localTimeAt(at: Instant, timeZone: string): LocalTime {
  return new Date(wallClock(at, timeZone)).toISOString().slice(11, 16)
}

/** The day a moment belongs to, when days end at `dayEndsAt` instead of midnight. */
export function dayOf(at: Instant, timeZone: string, dayEndsAt: LocalTime): LocalDate {
  const wall = new Date(wallClock(at, timeZone)).toISOString()
  const date = wall.slice(0, 10)
  return wall.slice(11, 16) < dayEndsAt ? addDays(date, -1) : date
}

/** A time within a day. Times before `dayEndsAt` fall on the next calendar date. */
export function instantInDay(
  day: LocalDate,
  time: LocalTime,
  timeZone: string,
  dayEndsAt: LocalTime,
): Instant {
  return toInstant(time < dayEndsAt ? addDays(day, 1) : day, time, timeZone)
}

export function endOfDay(day: LocalDate, timeZone: string, dayEndsAt: LocalTime): Instant {
  return toInstant(addDays(day, 1), dayEndsAt, timeZone)
}

export const minutes = (count: number): number => count * MINUTE

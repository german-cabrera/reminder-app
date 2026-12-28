/** "YYYY-MM-DD" in the user's time zone. */
export type LocalDate = string
/** "HH:MM", 24-hour. */
export type LocalTime = string
/** Milliseconds since the Unix epoch, UTC. */
export type Instant = number

/** ISO weekday: 1 is Monday, 7 is Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

export type Slot = 'morning' | 'anytime' | 'evening'

/** When pings begin. It says nothing about when it is too late. */
export type Start = { slot: Slot } | { time: LocalTime }

export type PingStyle = 'urgent' | 'normal' | 'check_in'

export type Repeat = { days: Weekday[] } | { date: LocalDate }

export interface Rule {
  repeat: Repeat
  start: Start
  /** Too late after this time. Null means the end of the day. */
  deadline: LocalTime | null
  pingStyle: PingStyle
  /** Minutes between pings. Null uses the default for the ping style. */
  pingEveryMinutes: number | null
}

export interface Item extends Rule {
  id: string
  title: string
  createdAt: Instant
  archivedAt: Instant | null
  /** Occurrences exist for every matching day up to and including this one. */
  filledThrough: LocalDate | null
}

export interface Settings {
  morningStartsAt: LocalTime
  anytimeStartsAt: LocalTime
  eveningStartsAt: LocalTime
  checkInAt: LocalTime
  /** Times before this belong to the previous day. */
  dayEndsAt: LocalTime
  /** Repeat pings stop between these times. A first ping is always sent. */
  quietFrom: LocalTime
  quietUntil: LocalTime
}

export interface User {
  id: string
  timeZone: string
  settings: Settings
}

export type Resolution = 'done' | 'skipped'

/** One item on one day. Its times are saved, so later edits never rewrite history. */
export interface Occurrence {
  id: string
  itemId: string
  title: string
  date: LocalDate
  startsAt: Instant
  deadlineAt: Instant
  checkInAt: Instant
  pingStyle: PingStyle
  pingEveryMinutes: number
  resolution: Resolution | null
  resolvedAt: Instant | null
  snoozedUntil: Instant | null
}

export type Status = 'upcoming' | 'open' | 'snoozed' | 'done' | 'skipped' | 'missed'

export const DEFAULT_SETTINGS: Settings = {
  morningStartsAt: '08:00',
  anytimeStartsAt: '12:00',
  eveningStartsAt: '20:00',
  checkInAt: '21:00',
  dayEndsAt: '03:00',
  quietFrom: '23:00',
  quietUntil: '07:00',
}

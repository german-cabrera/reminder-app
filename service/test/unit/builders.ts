import { planOccurrence } from '../../src/domain/schedule'
import { toInstant } from '../../src/domain/time'
import { DEFAULT_SETTINGS } from '../../src/domain/types'
import type { Item, Occurrence, User } from '../../src/domain/types'

export const TORONTO = 'America/Toronto'

export const user = (overrides: Partial<User> = {}): User => ({
  id: 'user',
  timeZone: TORONTO,
  settings: DEFAULT_SETTINGS,
  ...overrides,
})

export const item = (overrides: Partial<Item> = {}): Item => ({
  id: 'plants',
  title: 'Water the plants',
  repeat: { days: [1, 2, 3, 4, 5, 6, 7] },
  start: { slot: 'morning' },
  deadline: null,
  pingStyle: 'normal',
  pingEveryMinutes: null,
  createdAt: 0,
  archivedAt: null,
  filledThrough: null,
  ...overrides,
})

export const occurrence = (
  day: string,
  itemOverrides: Partial<Item> = {},
  state: Partial<Occurrence> = {},
  owner: User = user(),
): Occurrence => ({
  ...planOccurrence(item(itemOverrides), day, owner),
  resolution: null,
  resolvedAt: null,
  snoozedUntil: null,
  ...state,
})

/** Toronto wall clock time, as in at('2027-03-01 08:00'). */
export const at = (local: string, timeZone = TORONTO): number =>
  toInstant(local.slice(0, 10), local.slice(11), timeZone)

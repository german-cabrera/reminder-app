import { addDays, endOfDay, instantInDay, minutes, weekdayOf } from './time'
import type { Instant, Item, LocalDate, Occurrence, PingStyle, Rule, User } from './types'

export const DEFAULT_PING_MINUTES: Record<PingStyle, number> = {
  urgent: 5,
  normal: 30,
  check_in: 30,
}

export type PlannedOccurrence = Omit<Occurrence, 'resolution' | 'resolvedAt' | 'snoozedUntil'>

export function occursOn(rule: Rule, day: LocalDate): boolean {
  return 'date' in rule.repeat
    ? rule.repeat.date === day
    : rule.repeat.days.includes(weekdayOf(day))
}

/** Works out the saved times for one item on one day. */
export function planOccurrence(item: Item, day: LocalDate, user: User): PlannedOccurrence {
  const { settings, timeZone } = user
  const at = (time: string) => instantInDay(day, time, timeZone, settings.dayEndsAt)
  const slotTimes = {
    morning: settings.morningStartsAt,
    anytime: settings.anytimeStartsAt,
    evening: settings.eveningStartsAt,
  }
  const startsAt = at('time' in item.start ? item.start.time : slotTimes[item.start.slot])
  const deadlineAt = item.deadline ? at(item.deadline) : endOfDay(day, timeZone, settings.dayEndsAt)
  return {
    id: `${item.id}:${day}`,
    itemId: item.id,
    title: item.title,
    date: day,
    // A slot can start after an early deadline, such as "anytime, by 11:00".
    startsAt: Math.min(startsAt, deadlineAt - minutes(1)),
    deadlineAt,
    checkInAt: at(settings.checkInAt),
    pingStyle: item.pingStyle,
    pingEveryMinutes: item.pingEveryMinutes ?? DEFAULT_PING_MINUTES[item.pingStyle],
  }
}

/** Every occurrence from `from` to `through`, skipping any already over at `notBefore`. */
export function planOccurrences(
  item: Item,
  user: User,
  from: LocalDate,
  through: LocalDate,
  notBefore: Instant,
): PlannedOccurrence[] {
  const planned: PlannedOccurrence[] = []
  for (let day = from; day <= through; day = addDays(day, 1)) {
    if (!occursOn(item, day)) continue
    const occurrence = planOccurrence(item, day, user)
    if (occurrence.deadlineAt > notBefore) planned.push(occurrence)
  }
  return planned
}

import { localTimeAt, minutes } from './time'
import type { Instant, LocalTime, Occurrence, Settings, User } from './types'

export interface Ping {
  at: Instant
  kind: 'item' | 'check_in'
  occurrenceIds: string[]
}

function isQuiet(time: LocalTime, { quietFrom, quietUntil }: Settings): boolean {
  if (quietFrom === quietUntil) return false
  return quietFrom < quietUntil
    ? time >= quietFrom && time < quietUntil
    : time >= quietFrom || time < quietUntil
}

/** A check-in item whose deadline comes before the check-in gets one ping just before it. */
function lastCall(occurrence: Occurrence): Instant {
  return Math.max(occurrence.startsAt, occurrence.deadlineAt - minutes(15))
}

function itemPings(occurrence: Occurrence, user: User, from: Instant, until: Instant): Instant[] {
  const first = Math.max(occurrence.startsAt, occurrence.snoozedUntil ?? 0)
  if (occurrence.pingStyle === 'check_in') {
    // A snooze is a request to be pinged again, whatever the style.
    if (occurrence.snoozedUntil !== null) return [first]
    return occurrence.checkInAt < occurrence.deadlineAt ? [] : [lastCall(occurrence)]
  }
  const step = minutes(occurrence.pingEveryMinutes)
  const end = Math.min(occurrence.deadlineAt, until)
  const skipped = Math.max(0, Math.ceil((from - first) / step))
  const times: Instant[] = []
  for (let at = first + skipped * step; at < end; at += step) {
    if (at === first || !isQuiet(localTimeAt(at, user.timeZone), user.settings)) times.push(at)
  }
  return times
}

/** Every ping due in [from, until) if nothing else is answered, soonest first. */
export function planPings(
  occurrences: Occurrence[],
  user: User,
  from: Instant,
  until: Instant,
): Ping[] {
  const unanswered = occurrences.filter((occurrence) => !occurrence.resolution)
  const pings: Ping[] = []
  const checkIns = new Map<Instant, string[]>()

  for (const occurrence of unanswered) {
    for (const at of itemPings(occurrence, user, from, until)) {
      if (at < occurrence.deadlineAt) {
        pings.push({ at, kind: 'item', occurrenceIds: [occurrence.id] })
      }
    }
    // The check-in asks about everything that has started and is still open.
    const { checkInAt } = occurrence
    const openAtCheckIn = occurrence.startsAt <= checkInAt && checkInAt < occurrence.deadlineAt
    if (openAtCheckIn && (occurrence.snoozedUntil ?? 0) <= checkInAt) {
      checkIns.set(checkInAt, [...(checkIns.get(checkInAt) ?? []), occurrence.id])
    }
  }
  for (const [at, occurrenceIds] of checkIns) {
    pings.push({ at, kind: 'check_in', occurrenceIds })
  }
  return pings
    .filter((ping) => ping.at >= from && ping.at < until)
    .sort((a, b) => a.at - b.at || a.kind.localeCompare(b.kind))
}

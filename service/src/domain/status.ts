import type { Instant, Occurrence, Status } from './types'

/**
 * "Missed" is never stored. It follows from an unanswered occurrence whose
 * deadline has passed, so a late sync corrects it without undoing anything.
 */
export function statusOf(occurrence: Occurrence, now: Instant): Status {
  if (occurrence.resolution) return occurrence.resolution
  if (now >= occurrence.deadlineAt) return 'missed'
  if (occurrence.snoozedUntil !== null && now < occurrence.snoozedUntil) return 'snoozed'
  return now < occurrence.startsAt ? 'upcoming' : 'open'
}

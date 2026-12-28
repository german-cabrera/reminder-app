import type { Ping } from './pings'
import type { Occurrence } from './types'

/**
 * The occurrences to ask about now, each once: repeats missed during a delay become
 * one, and so do a repeat and the evening check-in falling together.
 */
export function dueOccurrences<T extends Occurrence>(pings: Ping[], occurrences: T[]): T[] {
  const due = new Set(pings.flatMap((ping) => ping.occurrenceIds))
  return occurrences.filter(({ id }) => due.has(id))
}

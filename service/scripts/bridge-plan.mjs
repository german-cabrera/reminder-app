import { createHash } from 'node:crypto'

const GROUP = 'check-in:'
/** Long enough for Reminders to notice an alert before it is due. */
const SOON = 5_000

/** The same tap always gets the same ID, so sending it twice is harmless. */
export function eventId(key, completedAt) {
  const hex = createHash('sha256').update(`${key}|${completedAt}`).digest('hex')
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Compares the service with the Reminders list and says what to change in each.
 * `reminders` are { key, completedAt, alertAt }. Pure, so it can be tested without a Mac.
 */
export function planBridge({ now, pings, occurrences }, reminders) {
  const byId = new Map(occurrences.map((occurrence) => [occurrence.id, occurrence]))
  const byKey = new Map(reminders.map((reminder) => [reminder.key, reminder]))
  const events = []
  const changes = []

  const isAnswered = ({ status }) => status === 'done' || status === 'skipped'

  for (const reminder of reminders) {
    const occurrence = byId.get(reminder.key)
    // A check-in is only a nudge. Ticking it does not answer the items it asks about.
    if (!occurrence) continue
    if (reminder.completedAt !== null) {
      // Ticked here, unless the service has heard something newer, such as an undo.
      if (!isAnswered(occurrence) && reminder.completedAt > (occurrence.lastEventAt ?? 0)) {
        events.push({
          id: eventId(reminder.key, reminder.completedAt),
          occurrenceId: occurrence.id,
          type: 'done',
          occurredAt: reminder.completedAt,
        })
      }
    } else if (isAnswered(occurrence) || occurrence.status === 'missed' || occurrence.removed) {
      changes.push({ action: 'complete', key: reminder.key })
    }
  }

  const answeredNow = new Set(events.map((event) => event.occurrenceId))
  // The first ping for each key, and the first still ahead. An alert set in the past never goes off.
  const next = new Map()
  const ahead = new Map()
  for (const ping of pings) {
    const key = ping.kind === 'item' ? ping.occurrenceIds[0] : `${GROUP}${ping.at}`
    if (answeredNow.has(key)) continue
    if (!next.has(key)) next.set(key, ping)
    if (ping.at > now && !ahead.has(key)) ahead.set(key, ping.at)
  }

  for (const [key, ping] of next) {
    const reminder = byKey.get(key)
    const occurrence = byId.get(key)
    const names = ping.occurrenceIds.map((id) => byId.get(id)?.title ?? 'Reminder')
    const title = ping.kind === 'item' ? names[0] : `Still open: ${names.join(', ')}`
    const alertAt = ahead.get(key) ?? null
    const soonest = Math.max(ping.at, now + SOON)
    if (!reminder) {
      changes.push({ action: 'add', key, title, alertAt: soonest })
    } else if (reminder.completedAt !== null) {
      const undone = occurrence && (occurrence.lastEventAt ?? 0) >= reminder.completedAt
      if (undone) {
        changes.push({ action: 'alert', key, title, alertAt: soonest, reopen: true })
      }
    } else if (alertAt === null) {
      // No more pings within reach. The next check may find one.
      continue
    } else if (reminder.alertAt === null || reminder.alertAt <= now || alertAt < reminder.alertAt) {
      // Its last alert has gone off unanswered, or the item now starts sooner.
      changes.push({ action: 'alert', key, title, alertAt })
    }
  }
  return { events, changes }
}

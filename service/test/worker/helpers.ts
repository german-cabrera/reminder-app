import { env } from 'cloudflare:test'
import { toInstant } from '../../src/domain/time'
import { Reminders } from '../../src/service/reminders'
import { newItem } from '../../src/service/schemas'
import type { NewEvent } from '../../src/service/schemas'

export const TORONTO = 'America/Toronto'

export const at = (local: string, timeZone = TORONTO) =>
  toInstant(local.slice(0, 10), local.slice(11), timeZone)

/** A new person with their own clock, so tests never share data. */
export async function person(startingAt: string, userId: string = crypto.randomUUID()) {
  const clock = { now: at(startingAt) }
  const reminders = new Reminders(env.DB, userId, 'test', () => clock.now)
  await reminders.updateUser({ timeZone: TORONTO })
  return {
    userId,
    reminders,
    goTo: (local: string) => {
      clock.now = at(local)
    },
    add: (input: Record<string, unknown>) =>
      reminders.addItem(
        newItem.parse({
          title: 'Water the plants',
          repeat: { days: [1, 2, 3, 4, 5, 6, 7] },
          start: { slot: 'morning' },
          ...input,
        }),
      ),
    statuses: async (month: string) => (await reminders.history(month)).items[0]?.days ?? {},
  }
}

export const event = (
  occurrenceId: string,
  type: NewEvent['type'],
  local: string,
  extra: Partial<NewEvent> = {},
): NewEvent => ({
  id: crypto.randomUUID(),
  occurrenceId,
  type,
  occurredAt: at(local),
  ...extra,
})

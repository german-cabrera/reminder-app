import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { minutes } from '../domain/time'
import { SNOOZE_MINUTES } from '../pings/ntfy'
import { Reminders } from '../service/reminders'
import { answerId } from './answer-id'

const form = z.object({ answer: z.enum(['done', 'skipped', 'snoozed']) })

/**
 * Where a ping's buttons send their answer. The ping's long random ID is the only key
 * needed. It works for that one reminder, for two days.
 */
export const answer = new Hono<{ Bindings: Env }>()

answer.use(bodyLimit({ maxSize: 4096 }))

answer.post('/:id', async (c) => {
  const now = Date.now()
  const id = c.req.param('id')
  const ping = await Reminders.findPing(c.env.DB, id, now)
  if (!ping) return c.text('This ping has expired', 404)
  const input = form.safeParse(await c.req.parseBody())
  if (!input.success) return c.text('Unknown answer', 400)

  const type = input.data.answer
  const { results } = await new Reminders(c.env.DB, ping.userId, 'ping').record([
    {
      // Tapping an old button twice counts once, even if it was undone in between.
      id: await answerId(id, type),
      occurrenceId: ping.occurrenceId,
      type,
      occurredAt: now,
      ...(type === 'snoozed' ? { snoozeUntil: now + minutes(SNOOZE_MINUTES) } : {}),
    },
  ])
  const [result] = results
  return result && !result.accepted ? c.text(result.reason, 409) : c.text('Saved')
})

import { dueOccurrences } from '../domain/messages'
import { minutes } from '../domain/time'
import type { Instant } from '../domain/types'
import { Reminders } from '../service/reminders'
import { ntfyMessage, sendNtfy } from './ntfy'

/** After a longer outage, old pings are dropped. The next repeat is never far off. */
const LATEST = minutes(10)

/** Sends whatever has come due. Runs every minute. */
export async function sendDuePings(env: Env, userId: string, now: Instant): Promise<number> {
  if (!env.NTFY_TOPIC) return 0
  const channel = { topic: env.NTFY_TOPIC, token: env.NTFY_TOKEN }
  const reminders = new Reminders(env.DB, userId, 'ping', () => now)

  const until = Math.floor(now / minutes(1)) * minutes(1) + minutes(1)
  const claim = await reminders.claimPings(until, LATEST)
  if (!claim) return 0

  const { pings, occurrences } = await reminders.pingsBetween(claim.from, until)
  const due = dueOccurrences(pings, occurrences)
  const results = await Promise.allSettled(
    due.map(async (occurrence) => {
      const link = `${env.PUBLIC_URL}/p/${await reminders.openPing(occurrence.id)}`
      const message = ntfyMessage(occurrence, channel.topic, link, now)
      // One quick retry, because a check-in has no later repeat to fall back on.
      const send = () => sendNtfy(env.NTFY_URL, channel, message)
      await send().catch(send)
    }),
  )
  const failed = results.filter((result) => result.status === 'rejected')
  if (failed.length > 0) {
    // With nothing delivered, try again in a minute. Otherwise that would repeat the others.
    if (failed.length === due.length) await reminders.releasePings(claim, until)
    throw new Error(`${failed.length} of ${due.length} pings failed: ${failed[0]?.reason}`)
  }
  return due.length
}

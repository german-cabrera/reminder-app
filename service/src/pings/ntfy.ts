import { minutes } from '../domain/time'
import type { Instant, Occurrence } from '../domain/types'

export const SNOOZE_MINUTES = 30

export interface Channel {
  topic: string
  token?: string | undefined
}

/** High, not 5. At 5, ntfy can sound through silent mode and Focus. */
const PRIORITY = { urgent: 4, normal: 3, check_in: 3 }

/** One ping with its buttons, which answer in the background. Tapping the ping opens ntfy. */
export function ntfyMessage(occurrence: Occurrence, topic: string, link: string, now: Instant) {
  const button = (label: string, answer: string) => ({
    action: 'http',
    label,
    url: link,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `answer=${answer}`,
    clear: true,
  })
  const canSnooze = now + minutes(SNOOZE_MINUTES) < occurrence.deadlineAt
  return {
    topic,
    title: occurrence.title,
    message: 'Did you do it?',
    priority: PRIORITY[occurrence.pingStyle],
    actions: [
      button('Done', 'done'),
      ...(canSnooze ? [button(`Snooze ${SNOOZE_MINUTES} min`, 'snoozed')] : []),
      button('Skip', 'skipped'),
    ],
  }
}

export async function sendNtfy(server: string, channel: Channel, body: unknown): Promise<void> {
  const response = await fetch(server, {
    method: 'POST',
    headers: channel.token ? { Authorization: `Bearer ${channel.token}` } : {},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })
  // The body can repeat the channel name, so only the status goes in the log.
  await response.body?.cancel()
  if (!response.ok) throw new Error(`ntfy answered ${response.status}`)
}

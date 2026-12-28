import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'
import { localTimeAt, minutes } from '../domain/time'
import type { Item, User } from '../domain/types'
import { RequestError } from '../service/errors'
import type { OccurrenceView, Reminders } from '../service/reminders'
import { itemChanges, localDate, month, newItem, userChanges } from '../service/schemas'

const INSTRUCTIONS = `Reminders and a daily checklist that ping the user until they answer.
An item is the repeating rule or one-off reminder. Each day it applies to has its own occurrence,
which is what gets marked done or skipped. Unanswered occurrences become missed once it is too late.
Times are in the user's own time zone. A day runs past midnight, until the user's day end.`

const describeItem = ({ id, title, repeat, start, deadline, pingStyle, archivedAt }: Item) => ({
  id,
  title,
  repeat,
  start,
  tooLateAfter: deadline ?? 'end of day',
  pingStyle,
  ...(archivedAt ? { stopped: true } : {}),
})

const describeOccurrence = (occurrence: OccurrenceView, { timeZone }: User) => ({
  occurrenceId: occurrence.id,
  title: occurrence.title,
  date: occurrence.date,
  status: occurrence.status,
  pingsFrom: localTimeAt(occurrence.startsAt, timeZone),
  tooLateAfter: localTimeAt(occurrence.deadlineAt, timeZone),
  ...(occurrence.resolvedAt ? { answeredAt: localTimeAt(occurrence.resolvedAt, timeZone) } : {}),
  ...(occurrence.status === 'snoozed' && occurrence.snoozedUntil
    ? { snoozedUntil: localTimeAt(occurrence.snoozedUntil, timeZone) }
    : {}),
})

async function reply(work: () => Promise<unknown>) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await work()) }] }
  } catch (error) {
    if (!(error instanceof RequestError)) throw error
    return { isError: true, content: [{ type: 'text' as const, text: error.message }] }
  }
}

const reads = { readOnlyHint: true, openWorldHint: false }
const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

function createServer(reminders: Reminders): McpServer {
  const server = new McpServer(
    { name: 'reminder-app', version: '0.1.0' },
    { instructions: INSTRUCTIONS },
  )

  server.registerTool(
    'get_day',
    {
      title: 'See a day',
      description: 'The checklist for one day with each status. Leave the date out for today.',
      inputSchema: { date: localDate.optional() },
      annotations: reads,
    },
    ({ date }) =>
      reply(async () => {
        const user = await reminders.user()
        const day = await reminders.day(date)
        return {
          date: day.date,
          timeZone: user.timeZone,
          reminders: day.occurrences.map((occurrence) => describeOccurrence(occurrence, user)),
        }
      }),
  )

  server.registerTool(
    'list_items',
    {
      title: 'List items',
      description:
        'Every repeating item and upcoming one-off reminder. Check here before adding, to avoid duplicates.',
      inputSchema: {
        includeOld: z.boolean().default(false).describe('Also stopped items and past one-offs'),
      },
      annotations: reads,
    },
    ({ includeOld }) =>
      reply(async () => {
        const today = reminders.today(await reminders.user())
        const items = await reminders.items({ archived: includeOld })
        return items
          .filter(({ repeat }) => includeOld || !('date' in repeat) || repeat.date >= today)
          .map(describeItem)
      }),
  )

  server.registerTool(
    'add_item',
    {
      title: 'Add an item',
      description: 'Adds a repeating checklist item, or a one-off reminder for a single date.',
      inputSchema: newItem.omit({ id: true }).shape,
      annotations: writes,
    },
    (input) => reply(async () => describeItem(await reminders.addItem(input))),
  )

  server.registerTool(
    'update_item',
    {
      title: 'Change an item',
      description:
        'Changes an item from today on. Past days keep their history. Send only what changes.',
      inputSchema: { id: z.string(), changes: itemChanges },
      annotations: { ...writes, idempotentHint: true },
    },
    ({ id, changes }) => reply(async () => describeItem(await reminders.updateItem(id, changes))),
  )

  server.registerTool(
    'stop_item',
    {
      title: 'Stop an item',
      description: 'Stops an item from today on. Its history is kept. This cannot be undone.',
      inputSchema: { id: z.string() },
      annotations: { ...writes, destructiveHint: true, idempotentHint: true },
    },
    ({ id }) => reply(async () => describeItem(await reminders.archiveItem(id))),
  )

  server.registerTool(
    'answer_reminder',
    {
      title: 'Mark a reminder',
      description:
        'Marks one occurrence done or skipped, snoozes it, or reopens it to undo an answer. ' +
        'Works for past days too, to correct them. Only mark what the user says they did.',
      inputSchema: {
        occurrenceId: z.string().describe('From get_day'),
        answer: z.enum(['done', 'skipped', 'snoozed', 'reopened']),
        snoozeMinutes: z.int().min(1).max(1440).optional().describe('Needed to snooze'),
      },
      annotations: writes,
    },
    ({ occurrenceId, answer, snoozeMinutes }) =>
      reply(async () => {
        if (answer === 'snoozed' && !snoozeMinutes) {
          throw new RequestError(400, 'Say how many minutes to snooze for')
        }
        const occurredAt = Date.now()
        const { results, occurrences } = await reminders.record([
          {
            id: crypto.randomUUID(),
            occurrenceId,
            type: answer,
            occurredAt,
            ...(answer === 'snoozed' && snoozeMinutes
              ? { snoozeUntil: occurredAt + minutes(snoozeMinutes) }
              : {}),
          },
        ])
        const [result] = results
        if (result && !result.accepted) throw new RequestError(400, result.reason)
        const user = await reminders.user()
        return occurrences.map((occurrence) => describeOccurrence(occurrence, user))
      }),
  )

  server.registerTool(
    'get_history',
    {
      title: 'See a month',
      description:
        'What was done, skipped and missed on each day of a month, with totals per item. ' +
        'Days still ahead show as upcoming and are not in the totals.',
      inputSchema: { month },
      annotations: reads,
    },
    ({ month }) => reply(() => reminders.history(month)),
  )

  server.registerTool(
    'get_settings',
    {
      title: 'See settings',
      description: 'The time zone, when each part of the day starts, and quiet hours.',
      inputSchema: {},
      annotations: reads,
    },
    () => reply(() => reminders.user()),
  )

  server.registerTool(
    'update_settings',
    {
      title: 'Change settings',
      description: 'Changes the time zone or daily times. Applies from today on.',
      inputSchema: userChanges.shape,
      annotations: { ...writes, idempotentHint: true },
    },
    (changes) => reply(() => reminders.updateUser(changes)),
  )

  return server
}

/** Answers one request. Nothing is kept between requests, so any Worker can take the next. */
export async function handleMcp(request: Request, reminders: Reminders): Promise<Response> {
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
  await createServer(reminders).connect(transport)
  return transport.handleRequest(request)
}

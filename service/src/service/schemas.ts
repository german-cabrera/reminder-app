import { z } from 'zod'
import { isTimeZone } from '../domain/time'
import { DEFAULT_SETTINGS } from '../domain/types'

export const localDate = z.iso.date().describe('A date, YYYY-MM-DD')
export const localTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 17:30')
  .describe('A 24-hour time, HH:MM')
const id = z.uuid()

const weekday = z.union(
  [1, 2, 3, 4, 5, 6, 7].map((day) => z.literal(day as 1 | 2 | 3 | 4 | 5 | 6 | 7)),
)

const repeat = z
  .union([
    z.strictObject({
      days: z
        .array(weekday)
        .min(1)
        .transform((days) => [...new Set(days)].sort((a, b) => a - b))
        .describe('Weekdays it repeats on. 1 is Monday, 7 is Sunday.'),
    }),
    z.strictObject({ date: localDate.describe('The one date it happens') }),
  ])
  .describe('Either weekdays to repeat on, or a single date')

const start = z
  .union([
    z.strictObject({ slot: z.enum(['morning', 'anytime', 'evening']) }),
    z.strictObject({ time: localTime }),
  ])
  .describe('When pings begin. It can still be done later, up to the deadline.')

const itemFields = {
  title: z.string().trim().min(1).max(120),
  repeat,
  start,
  deadline: localTime
    .nullable()
    .describe('Too late after this time. Null means the end of the day.'),
  pingStyle: z
    .enum(['urgent', 'normal', 'check_in'])
    .describe(
      'urgent pings every 5 minutes, normal every 30, check_in only asks once in the evening',
    ),
  pingEveryMinutes: z
    .int()
    .min(1)
    .max(720)
    .nullable()
    .describe('Overrides the minutes between pings. Null uses the default for the style.'),
}

export const newItem = z.strictObject({
  id: id.optional().describe('Made by the client, so that a retry does not add it twice'),
  title: itemFields.title,
  repeat: itemFields.repeat,
  start: itemFields.start.default({ slot: 'anytime' }),
  deadline: itemFields.deadline.default(null),
  pingStyle: itemFields.pingStyle.default('normal'),
  pingEveryMinutes: itemFields.pingEveryMinutes.default(null),
})

export const itemChanges = z.strictObject(itemFields).partial()

export const settings = z.strictObject({
  morningStartsAt: localTime,
  anytimeStartsAt: localTime,
  eveningStartsAt: localTime,
  checkInAt: localTime,
  dayEndsAt: localTime.refine((time) => time < '12:00', 'The day must end before noon'),
  quietFrom: localTime,
  quietUntil: localTime,
})

/** Settings saved before a new one was added still load. */
export const storedSettings = z
  .object(settings.shape)
  .partial()
  .transform((saved) => ({
    ...DEFAULT_SETTINGS,
    ...saved,
  }))

export const userChanges = z.strictObject({
  timeZone: z.string().refine(isTimeZone, 'Unknown time zone').optional(),
  settings: settings.partial().optional(),
})

export const newEvent = z
  .strictObject({
    id: id.describe('Made by the client, so that a retry does not count twice'),
    occurrenceId: z.string().min(1).max(80),
    type: z.enum(['done', 'skipped', 'snoozed', 'reopened']),
    occurredAt: z.int().positive().describe('When it was tapped, in milliseconds since 1970'),
    snoozeUntil: z.int().positive().optional(),
  })
  .refine((event) => (event.type === 'snoozed') === (event.snoozeUntil !== undefined), {
    message: 'snoozeUntil goes with snoozed events, and only those',
    path: ['snoozeUntil'],
  })

export const eventBatch = z.strictObject({
  events: z
    .array(newEvent)
    .min(1)
    .max(100)
    .refine((events) => new Set(events.map((event) => event.id)).size === events.length, {
      message: 'Every event needs its own ID',
    }),
})

export const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month such as 2027-01')
  .describe('A month, YYYY-MM')

export type NewItem = z.infer<typeof newItem>
export type ItemChanges = z.infer<typeof itemChanges>
export type UserChanges = z.infer<typeof userChanges>
export type NewEvent = z.infer<typeof newEvent>

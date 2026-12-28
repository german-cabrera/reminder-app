import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { RequestError } from '../service/errors'
import { Reminders } from '../service/reminders'
import { eventBatch, itemChanges, localDate, month, newItem, userChanges } from '../service/schemas'
import { matchesSecret } from './secrets'

/** One owner for now. Sign-in will replace this with the signed-in user's ID. */
export const OWNER_ID = 'owner'

interface ApiEnv {
  Bindings: Env
  Variables: { reminders: Reminders }
}

const hours = z.coerce.number().int().min(1).max(168).default(24)
const cursor = z.coerce.number().int().min(0).default(0)

/** The REST API. Apps use this, and it does everything without Claude. */
export const api = new Hono<ApiEnv>()

api.use(async (c, next) => {
  const token = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1]
  if (!token || !(await matchesSecret(token, c.env.API_TOKEN))) {
    return c.json({ error: 'Sign in first' }, 401, { 'WWW-Authenticate': 'Bearer' })
  }
  c.header('Cache-Control', 'no-store')
  c.set('reminders', new Reminders(c.env.DB, OWNER_ID, 'api'))
  return next()
})
api.use(
  bodyLimit({
    maxSize: 256 * 1024,
    onError: (c) => c.json({ error: 'That request is too large' }, 413),
  }),
)

api.get('/me', async (c) => c.json(await c.var.reminders.user()))
api.patch('/me', async (c) =>
  c.json(await c.var.reminders.updateUser(userChanges.parse(await c.req.json()))),
)

api.get('/items', async (c) =>
  c.json({ items: await c.var.reminders.items({ archived: c.req.query('archived') === 'true' }) }),
)
api.post('/items', async (c) =>
  c.json(await c.var.reminders.addItem(newItem.parse(await c.req.json())), 201),
)
api.get('/items/:id', async (c) => c.json(await c.var.reminders.item(c.req.param('id'))))
api.patch('/items/:id', async (c) =>
  c.json(
    await c.var.reminders.updateItem(c.req.param('id'), itemChanges.parse(await c.req.json())),
  ),
)
api.delete('/items/:id', async (c) => c.json(await c.var.reminders.archiveItem(c.req.param('id'))))

api.get('/days/today', async (c) => c.json(await c.var.reminders.day()))
api.get('/days/:date', async (c) =>
  c.json(await c.var.reminders.day(localDate.parse(c.req.param('date')))),
)
api.get('/history/:month', async (c) =>
  c.json(await c.var.reminders.history(month.parse(c.req.param('month')))),
)

api.post('/events', async (c) =>
  c.json(await c.var.reminders.record(eventBatch.parse(await c.req.json()).events)),
)
api.get('/pings', async (c) =>
  c.json(await c.var.reminders.pings(hours.parse(c.req.query('hours')))),
)
api.get('/sync', async (c) =>
  c.json(await c.var.reminders.sync(cursor.parse(c.req.query('cursor')))),
)

api.notFound((c) => c.json({ error: 'Not found' }, 404))
api.onError((error, c) => {
  if (error instanceof RequestError) return c.json({ error: error.message }, error.status)
  if (error instanceof z.ZodError) {
    return c.json({ error: 'Check the request', details: z.flattenError(error) }, 400)
  }
  if (error instanceof SyntaxError) return c.json({ error: 'The body must be JSON' }, 400)
  console.error(error)
  return c.json({ error: 'Something went wrong' }, 500)
})

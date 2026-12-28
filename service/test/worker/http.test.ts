import { SELF } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

const ORIGIN = 'http://localhost:8787'
const call = (path: string, method = 'GET', body?: unknown, token?: string | null) =>
  SELF.fetch(`${ORIGIN}/v1${path}`, {
    method,
    headers:
      token === null
        ? {}
        : { Authorization: `Bearer ${token ?? 'test-api-token-that-is-long-enough-000'}` },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })

const everyDay = { days: [1, 2, 3, 4, 5, 6, 7] }

describe('the REST API', () => {
  it('needs the token', async () => {
    expect((await call('/items', 'GET', undefined, null)).status).toBe(401)
    expect((await call('/items', 'GET', undefined, 'wrong')).status).toBe(401)
    expect((await call('/nothing', 'GET', undefined, null)).status).toBe(401)
    expect((await call('/items')).status).toBe(200)
  })

  it('goes from adding an item to a history without Claude', async () => {
    const id = crypto.randomUUID()
    const input = { id, title: 'Water the plants', repeat: everyDay }
    const added = await call('/items', 'POST', input)
    expect(added.status).toBe(201)
    expect(await (await call('/items', 'POST', input)).json()).toEqual(await added.json())

    const today = await (
      await call('/days/today')
    ).json<{
      date: string
      occurrences: { id: string; itemId: string }[]
    }>()
    const occurrenceId = today.occurrences.find(({ itemId }) => itemId === id)?.id
    expect(occurrenceId).toBeDefined()

    const answer = { id: crypto.randomUUID(), occurrenceId, type: 'done', occurredAt: Date.now() }
    const recorded = await call('/events', 'POST', { events: [answer] })
    expect(await recorded.json()).toMatchObject({ results: [{ accepted: true }] })

    const history = await (
      await call(`/history/${today.date.slice(0, 7)}`)
    ).json<{
      items: { itemId: string; done: number }[]
    }>()
    expect(history.items.find(({ itemId }) => itemId === id)?.done).toBe(1)

    expect((await call(`/items/${id}`, 'PATCH', { title: 'Water the garden' })).status).toBe(200)
    expect((await call('/pings?hours=48')).status).toBe(200)
    expect((await call('/sync?cursor=0')).status).toBe(200)
    expect((await call(`/items/${id}`, 'DELETE')).status).toBe(200)
  })

  it.each([
    ['/items', 'POST', 'not json'],
    ['/items', 'POST', { title: '', repeat: everyDay }],
    ['/items', 'POST', { title: 'x', repeat: { days: [] } }],
    ['/items', 'POST', { title: 'x', repeat: { days: [8] } }],
    ['/items', 'POST', { title: 'x', repeat: { date: '2027-02-30' } }],
    ['/items', 'POST', { title: 'x', repeat: everyDay, deadline: '25:00' }],
    ['/items', 'POST', { title: 'x', repeat: everyDay, surprise: true }],
    ['/me', 'PATCH', { timeZone: 'Mars/Base' }],
    ['/me', 'PATCH', { settings: { dayEndsAt: '15:00' } }],
    ['/events', 'POST', { events: [] }],
    ['/days/yesterday', 'GET', undefined],
    ['/history/2027-13', 'GET', undefined],
    ['/pings?hours=9999', 'GET', undefined],
  ])('turns down a bad request: %s %s %j', async (path, method, body) => {
    const response = await call(path, method, body)
    expect(response.status).toBe(400)
    expect(await response.json()).toHaveProperty('error')
  })

  it('says so when something does not exist', async () => {
    expect((await call(`/items/${crypto.randomUUID()}`)).status).toBe(404)
    expect((await call('/nothing')).status).toBe(404)
  })

  it('limits the size of a request', async () => {
    expect((await call('/items', 'POST', 'x'.repeat(300 * 1024))).status).toBe(413)
  })
})

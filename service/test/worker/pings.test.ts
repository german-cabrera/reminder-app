import { env, SELF } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendDuePings } from '../../src/pings/send'
import { at, event, person } from './helpers'

interface Sent {
  title: string
  actions: { label: string; url: string; body?: string }[]
}

let sent: Sent[] = []
let authorization: string | null = null
let status = 200

beforeEach(() => {
  sent = []
  status = 200
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init)
    if (new URL(request.url).host !== 'ntfy.sh') throw new Error(`Unexpected ${request.url}`)
    authorization = request.headers.get('Authorization')
    if (status === 200) sent.push(await request.json())
    return new Response(null, { status })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const testEnv: Env = { ...(env as Env), NTFY_TOPIC: 'test-topic', NTFY_TOKEN: 'test-token' }

async function setUp() {
  const someone = await person('2027-01-04 07:00')
  const tick = (local: string) => {
    vi.setSystemTime(at(local))
    someone.goTo(local)
    return sendDuePings(testEnv, someone.userId, at(local))
  }
  const status = async (itemId: string) =>
    (await someone.reminders.day('2027-01-04')).occurrences.find((one) => one.itemId === itemId)
      ?.status
  return { ...someone, tick, status }
}

const press = (label: string, message = sent.at(-1)) => {
  const button = message?.actions.find((action) => action.label === label)
  if (!button?.body) throw new Error(`No button called ${label}`)
  return SELF.fetch(button.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: button.body,
  })
}

describe('sending', () => {
  it('sends each ping once, and again until answered', async () => {
    const { add, tick } = await setUp()
    await add({})
    expect(await tick('2027-01-04 07:59')).toBe(0)
    expect(await tick('2027-01-04 08:00')).toBe(1)
    expect(await tick('2027-01-04 08:00')).toBe(0)
    expect(await tick('2027-01-04 08:01')).toBe(0)
    expect(await tick('2027-01-04 08:30')).toBe(1)
    expect(authorization).toBe('Bearer test-token')
    await press('Done')
    expect(await tick('2027-01-04 09:00')).toBe(0)
  })

  it('never sends twice when two runs overlap', async () => {
    const { add, tick } = await setUp()
    await add({})
    const runs = await Promise.all([tick('2027-01-04 08:00'), tick('2027-01-04 08:00')])
    expect(runs.toSorted()).toEqual([0, 1])
  })

  it('catches up after a short gap, but not a long one', async () => {
    const { add, tick } = await setUp()
    await add({})
    await tick('2027-01-04 07:58')
    expect(await tick('2027-01-04 08:06')).toBe(1)
    expect(await tick('2027-01-04 11:15')).toBe(0)
  })

  it('tries again after a failure', async () => {
    const { add, tick } = await setUp()
    await add({})
    status = 503
    await expect(tick('2027-01-04 08:00')).rejects.toThrow('503')
    status = 200
    expect(await tick('2027-01-04 08:01')).toBe(1)
  })

  it('stays quiet without a channel', async () => {
    const { add, userId } = await setUp()
    await add({})
    const { NTFY_TOPIC: _, ...rest } = testEnv
    expect(await sendDuePings(rest, userId, at('2027-01-04 08:00'))).toBe(0)
    expect(sent).toEqual([])
  })
})

describe('buttons', () => {
  it('snoozes and skips', async () => {
    const { add, tick, status } = await setUp()
    const { id } = await add({})
    await tick('2027-01-04 08:00')
    expect((await press('Snooze 30 min')).status).toBe(200)
    expect(await status(id)).toBe('snoozed')
    await tick('2027-01-04 08:30')
    await press('Skip')
    expect(await status(id)).toBe('skipped')
  })

  it('asks about each item separately', async () => {
    const { add, tick, status } = await setUp()
    const plants = await add({})
    const dishes = await add({ title: 'Do the dishes' })
    expect(await tick('2027-01-04 08:00')).toBe(2)
    const ping = sent.find(({ title }) => title === 'Do the dishes')
    await press('Done', ping)
    expect(await status(dishes.id)).toBe('done')
    expect(await status(plants.id)).toBe('open')
  })

  it('does not bring an answer back when an old button is tapped again', async () => {
    const { reminders, add, tick, status } = await setUp()
    const { id } = await add({})
    await tick('2027-01-04 08:00')
    await press('Done')
    await tick('2027-01-04 08:05')
    await reminders.record([event(`${id}:2027-01-04`, 'reopened', '2027-01-04 08:05')])
    await tick('2027-01-04 08:06')
    expect((await press('Done')).status).toBe(200)
    expect(await status(id)).toBe('open')
  })

  it('turns down anything but a real button', async () => {
    const { add, tick, status } = await setUp()
    const { id } = await add({})
    await tick('2027-01-04 08:00')
    const link = sent[0]?.actions[0]?.url ?? ''
    const post = (url: string, answer: string) =>
      SELF.fetch(url, { method: 'POST', body: new URLSearchParams({ answer }) })
    expect((await post(link, 'delete')).status).toBe(400)
    expect((await post(`${link.slice(0, -1)}x`, 'done')).status).toBe(404)
    // There is no page to open.
    expect((await SELF.fetch(link)).status).toBe(404)
    expect(await status(id)).toBe('open')
  })

  it('stops working after two days', async () => {
    const { add, tick } = await setUp()
    await add({})
    await tick('2027-01-04 08:00')
    vi.setSystemTime(at('2027-01-06 08:00'))
    expect((await press('Done')).status).toBe(404)
  })
})

import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { at, event, person } from './helpers'

describe('a day', () => {
  it('counts a morning item done late, and misses one left alone', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    const plants = await add({})
    await add({ title: 'Call the dentist', start: { time: '17:30' }, deadline: '18:30' })

    goTo('2027-01-04 21:10')
    await reminders.record([event(`${plants.id}:2027-01-04`, 'done', '2027-01-04 21:10')])

    const { occurrences } = await reminders.day()
    expect(occurrences.map(({ title, status }) => [title, status])).toEqual([
      ['Water the plants', 'done'],
      ['Call the dentist', 'missed'],
    ])
  })

  it('belongs to the day before until 3 am', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    const { id } = await add({})
    goTo('2027-01-05 00:30')
    expect((await reminders.day()).date).toBe('2027-01-04')
    await reminders.record([event(`${id}:2027-01-04`, 'done', '2027-01-05 00:30')])
    expect((await reminders.day('2027-01-04')).occurrences[0]?.status).toBe('done')
  })
})

describe('days ahead', () => {
  it('has a week ready for offline pings', async () => {
    const { reminders, add } = await person('2027-01-04 07:00')
    await add({})
    const { occurrences } = await reminders.sync(0)
    expect(occurrences).toHaveLength(8)
    expect(occurrences.at(-1)?.date).toBe('2027-01-11')
  })

  it('fills in days when nothing connected and shows them as missed', async () => {
    const { add, goTo, statuses } = await person('2027-01-04 07:00')
    await add({})
    goTo('2027-01-29 12:00')
    const days = await statuses('2027-01')
    expect(Object.keys(days)).toHaveLength(28)
    expect(days['2027-01-20']).toBe('missed')
    expect(days['2027-01-29']).toBe('open')
  })

  it('copes with years away', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    await add({})
    goTo('2031-01-04 07:00')
    expect((await reminders.day()).occurrences).toHaveLength(1)
    expect((await reminders.day('2029-05-05')).occurrences[0]?.status).toBe('missed')
  })
})

describe('changing an item', () => {
  it('leaves past days as they were', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    const { id } = await add({ deadline: '18:00' })
    goTo('2027-01-06 12:00')
    await reminders.updateItem(id, { title: 'Water the garden', deadline: '20:00' })

    const past = (await reminders.day('2027-01-05')).occurrences[0]
    const today = (await reminders.day()).occurrences[0]
    expect(past).toMatchObject({ title: 'Water the plants', deadlineAt: at('2027-01-05 18:00') })
    expect(today).toMatchObject({ title: 'Water the garden', deadlineAt: at('2027-01-06 20:00') })
  })

  it('saves days nobody opened the app under the old rule', async () => {
    const { reminders, add, goTo, statuses } = await person('2027-01-04 07:00')
    const { id } = await add({})
    goTo('2027-01-25 12:00')
    await reminders.updateItem(id, { repeat: { days: [7] } })
    const days = await statuses('2027-01')
    expect(days['2027-01-22']).toBe('missed')
    expect(days['2027-01-26']).toBeUndefined()
    expect(days['2027-01-31']).toBe('upcoming')
  })

  it('brings a day back when it is added again', async () => {
    const { reminders, add, statuses } = await person('2027-01-04 07:00')
    const { id } = await add({})
    await reminders.updateItem(id, { repeat: { days: [1] } })
    expect(Object.keys(await statuses('2027-01'))).toEqual(['2027-01-04', '2027-01-11'])
    await reminders.updateItem(id, { repeat: { days: [1, 2] } })
    expect(Object.keys(await statuses('2027-01'))).toEqual([
      '2027-01-04',
      '2027-01-05',
      '2027-01-11',
    ])
  })

  it('keeps an answer already given today', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    const { id } = await add({})
    goTo('2027-01-04 09:00')
    await reminders.record([event(`${id}:2027-01-04`, 'done', '2027-01-04 09:00')])
    await reminders.updateItem(id, { repeat: { days: [7] } })
    expect((await reminders.day()).occurrences[0]?.status).toBe('done')
  })

  it('keeps today when the new deadline has already passed', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    const { id } = await add({})
    goTo('2027-01-04 15:00')
    await reminders.updateItem(id, { deadline: '14:00' })
    expect((await reminders.day()).occurrences[0]).toMatchObject({
      status: 'open',
      deadlineAt: at('2027-01-05 03:00'),
    })
    expect((await reminders.day('2027-01-05')).occurrences[0]?.deadlineAt).toBe(
      at('2027-01-05 14:00'),
    )
  })

  it('stops an item but keeps its history', async () => {
    const { reminders, add, goTo, statuses } = await person('2027-01-04 07:00')
    const { id } = await add({})
    goTo('2027-01-06 12:00')
    await reminders.archiveItem(id)
    expect(await reminders.items()).toEqual([])
    expect(Object.keys(await statuses('2027-01'))).toEqual(['2027-01-04', '2027-01-05'])
    goTo('2027-01-20 12:00')
    expect((await reminders.day()).occurrences).toEqual([])
  })
})

describe('one-off reminders', () => {
  it('happens on its date and can be planned far ahead', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    await add({ repeat: { date: '2027-03-01' } })
    expect((await reminders.sync(0)).occurrences).toEqual([])
    goTo('2027-03-01 09:00')
    expect((await reminders.day()).occurrences[0]?.status).toBe('open')
  })

  it('moves with the calendar', async () => {
    const { reminders, add } = await person('2027-01-04 07:00')
    const { id } = await add({ repeat: { date: '2027-01-05' }, start: { time: '17:30' } })
    await reminders.updateItem(id, { repeat: { date: '2027-01-06' } })
    expect((await reminders.day('2027-01-05')).occurrences).toEqual([])
    expect((await reminders.day('2027-01-06')).occurrences).toHaveLength(1)
  })

  it('cannot be set in the past', async () => {
    const { add } = await person('2027-01-04 19:00')
    await expect(add({ repeat: { date: '2027-01-03' } })).rejects.toThrow('already passed')
    await expect(add({ repeat: { date: '2027-01-04' }, deadline: '18:00' })).rejects.toThrow(
      'already passed',
    )
  })
})

describe('answers', () => {
  const ready = async () => {
    const someone = await person('2027-01-04 07:00')
    const { id } = await someone.add({})
    someone.goTo('2027-01-04 12:00')
    const occurrenceId = `${id}:2027-01-04`
    const status = async () => (await someone.reminders.day('2027-01-04')).occurrences[0]?.status
    return { ...someone, occurrenceId, status }
  }

  it('counts a retried answer once', async () => {
    const { reminders, occurrenceId, userId } = await ready()
    const done = event(occurrenceId, 'done', '2027-01-04 11:00')
    const first = await reminders.record([done])
    const { cursor } = await reminders.sync(0)
    expect(await reminders.record([done])).toEqual(first)
    expect((await reminders.sync(cursor)).occurrences).toEqual([])
    const saved = await env.DB.prepare('SELECT COUNT(*) AS total FROM events WHERE user_id = ?')
      .bind(userId)
      .first('total')
    expect(saved).toBe(1)
  })

  it('corrects a missed day from an offline phone, without undoing anything', async () => {
    const { reminders, occurrenceId, status, goTo } = await ready()
    goTo('2027-01-05 10:00')
    expect(await status()).toBe('missed')
    await reminders.record([event(occurrenceId, 'done', '2027-01-04 20:00')])
    expect(await status()).toBe('done')
  })

  it('goes by when things were tapped, not when they arrived', async () => {
    const { reminders, occurrenceId, status, goTo } = await ready()
    await reminders.record([event(occurrenceId, 'reopened', '2027-01-04 11:30')])
    goTo('2027-01-04 12:05')
    await reminders.record([event(occurrenceId, 'done', '2027-01-04 11:00')])
    expect(await status()).toBe('open')
  })

  it('can be changed and undone, keeping the full log', async () => {
    const { reminders, occurrenceId, status, userId } = await ready()
    await reminders.record([event(occurrenceId, 'skipped', '2027-01-04 10:00')])
    expect(await status()).toBe('skipped')
    await reminders.record([event(occurrenceId, 'done', '2027-01-04 10:30')])
    expect(await status()).toBe('done')
    await reminders.record([event(occurrenceId, 'reopened', '2027-01-04 11:00')])
    expect(await status()).toBe('open')
    const { results } = await env.DB.prepare(
      'SELECT type FROM events WHERE user_id = ? ORDER BY occurred_at',
    )
      .bind(userId)
      .all()
    expect(results.map((row) => row.type)).toEqual(['skipped', 'done', 'reopened'])
  })

  it('snoozes, and a snooze never undoes an answer', async () => {
    const { reminders, occurrenceId, status, goTo } = await ready()
    const snooze = (tapped: string, until: string) =>
      event(occurrenceId, 'snoozed', tapped, { snoozeUntil: at(until) })
    await reminders.record([snooze('2027-01-04 12:00', '2027-01-04 13:00')])
    expect(await status()).toBe('snoozed')
    expect((await reminders.pings(3)).pings[0]?.at).toBe(at('2027-01-04 13:00'))
    goTo('2027-01-04 13:30')
    expect(await status()).toBe('open')
    await reminders.record([event(occurrenceId, 'done', '2027-01-04 13:20')])
    await reminders.record([snooze('2027-01-04 13:25', '2027-01-04 14:00')])
    expect(await status()).toBe('done')
  })

  it('turns down bad answers one by one', async () => {
    const { reminders, occurrenceId, status } = await ready()
    const tomorrow = occurrenceId.replace('2027-01-04', '2027-01-05')
    const { results } = await reminders.record([
      event('nothing:2027-01-04', 'done', '2027-01-04 11:00'),
      event(tomorrow, 'done', '2027-01-04 11:00'),
      event(occurrenceId, 'done', '2027-01-04 18:00'),
      event(occurrenceId, 'snoozed', '2027-01-04 12:00', { snoozeUntil: at('2027-01-05 04:00') }),
      event(occurrenceId, 'done', '2027-01-04 11:00'),
    ])
    expect(results.map((result) => (result.accepted ? 'ok' : result.reason))).toEqual([
      'No reminder with that ID',
      'That day has not started yet',
      'That time is in the future',
      'It would be too late by then',
      'ok',
    ])
    expect(await status()).toBe('done')
  })
})

describe('time zones', () => {
  it('moves today and later when the user travels, not the past', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    await add({})
    goTo('2027-01-06 07:00')
    await reminders.updateUser({ timeZone: 'America/Los_Angeles' })
    const startOf = async (day: string) => (await reminders.day(day)).occurrences[0]?.startsAt
    expect(await startOf('2027-01-05')).toBe(at('2027-01-05 08:00'))
    expect(await startOf('2027-01-07')).toBe(at('2027-01-07 08:00', 'America/Los_Angeles'))
  })

  it('applies new daily times from today', async () => {
    const { reminders, add } = await person('2027-01-04 07:00')
    await add({})
    await reminders.updateUser({ settings: { morningStartsAt: '09:15' } })
    expect((await reminders.day()).occurrences[0]?.startsAt).toBe(at('2027-01-04 09:15'))
  })
})

describe('sync', () => {
  it('sends only what changed', async () => {
    const { reminders, add, goTo } = await person('2027-01-04 07:00')
    const plants = await add({})
    await add({ title: 'Take out the bins', repeat: { days: [1] } })
    const first = await reminders.sync(0)
    expect(first.items).toHaveLength(2)
    expect(first.user?.timeZone).toBe('America/Toronto')

    expect(await reminders.sync(first.cursor)).toMatchObject({
      user: null,
      items: [],
      occurrences: [],
    })
    goTo('2027-01-04 09:00')
    await reminders.record([event(`${plants.id}:2027-01-04`, 'done', '2027-01-04 09:00')])
    const second = await reminders.sync(first.cursor)
    expect(second.items).toEqual([])
    expect(second.occurrences.map(({ status }) => status)).toEqual(['done'])
  })

  it('tells a device which days were removed', async () => {
    const { reminders, add } = await person('2027-01-04 07:00')
    const { id } = await add({ repeat: { date: '2027-01-05' } })
    const { cursor } = await reminders.sync(0)
    await reminders.archiveItem(id)
    const { items, occurrences } = await reminders.sync(cursor)
    expect(items[0]?.archivedAt).not.toBeNull()
    expect(occurrences[0]?.removed).toBe(true)
  })
})

describe('separate people', () => {
  it('cannot see or touch each other', async () => {
    const one = await person('2027-01-04 07:00')
    const two = await person('2027-01-04 07:00')
    const { id } = await one.add({})
    const occurrenceId = `${id}:2027-01-04`

    await expect(two.reminders.item(id)).rejects.toThrow('No item')
    await expect(two.reminders.updateItem(id, { title: 'Mine' })).rejects.toThrow('No item')
    await expect(two.reminders.archiveItem(id)).rejects.toThrow('No item')
    await expect(two.add({ id })).rejects.toThrow('already in use')
    expect((await two.reminders.day()).occurrences).toEqual([])
    const { results } = await two.reminders.record([
      event(occurrenceId, 'done', '2027-01-04 07:00'),
    ])
    expect(results[0]?.accepted).toBe(false)
    expect((await one.reminders.day()).occurrences).toHaveLength(1)
    expect((await one.reminders.item(id)).title).toBe('Water the plants')
  })
})

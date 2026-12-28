import { describe, expect, it } from 'vitest'
import { planPings } from '../../src/domain/pings'
import { localTimeAt } from '../../src/domain/time'
import type { Occurrence } from '../../src/domain/types'
import { at, TORONTO, occurrence, user } from './builders'

const DAY = '2027-01-04'
const times = (
  occurrences: Occurrence[],
  kind: 'item' | 'check_in' = 'item',
  from = at(`${DAY} 03:00`),
  until = at('2027-01-05 03:00'),
) =>
  planPings(occurrences, user(), from, until)
    .filter((ping) => ping.kind === kind)
    .map((ping) => localTimeAt(ping.at, TORONTO))

describe('item pings', () => {
  it('repeats an urgent item every 5 minutes until it is too late', () => {
    const call = occurrence(DAY, {
      pingStyle: 'urgent',
      start: { time: '17:30' },
      deadline: '17:50',
    })
    expect(times([call])).toEqual(['17:30', '17:35', '17:40', '17:45'])
  })

  it('repeats a normal item every 30 minutes and goes quiet at night', () => {
    const all = times([occurrence(DAY)])
    expect(all.slice(0, 3)).toEqual(['08:00', '08:30', '09:00'])
    expect(all.at(-1)).toBe('22:30')
  })

  it('still sends a first ping during quiet hours', () => {
    const late = occurrence(DAY, { start: { time: '23:30' } })
    expect(times([late])).toEqual(['23:30'])
  })

  it('uses a custom interval', () => {
    const custom = occurrence(DAY, { pingEveryMinutes: 120, deadline: '13:00' })
    expect(times([custom])).toEqual(['08:00', '10:00', '12:00'])
  })

  it('stops once answered', () => {
    expect(times([occurrence(DAY, {}, { resolution: 'done' })])).toEqual([])
    expect(times([occurrence(DAY, {}, { resolution: 'skipped' })], 'check_in')).toEqual([])
  })

  it('starts again when a snooze ends', () => {
    const snoozed = occurrence(DAY, { deadline: '11:00' }, { snoozedUntil: at(`${DAY} 10:10`) })
    expect(times([snoozed])).toEqual(['10:10', '10:40'])
  })

  it('keeps the same rhythm when asked from the middle of the day', () => {
    const from = at(`${DAY} 09:10`)
    expect(times([occurrence(DAY, { deadline: '10:30' })], 'item', from)).toEqual([
      '09:30',
      '10:00',
    ])
  })
})

describe('the evening check-in', () => {
  it('asks once about everything still open', () => {
    const quiet = occurrence(DAY, { id: 'read', pingStyle: 'check_in' })
    const normal = occurrence(DAY, { id: 'plants' })
    const done = occurrence(DAY, { id: 'dishes' }, { resolution: 'done' })
    const notYet = occurrence(DAY, { id: 'lights', start: { time: '22:00' } })
    const checkIns = planPings(
      [quiet, normal, done, notYet],
      user(),
      at(`${DAY} 03:00`),
      at('2027-01-05 03:00'),
    ).filter((ping) => ping.kind === 'check_in')
    expect(checkIns).toEqual([
      { at: at(`${DAY} 21:00`), kind: 'check_in', occurrenceIds: [quiet.id, normal.id] },
    ])
    expect(times([quiet])).toEqual([])
  })

  it('gives a check-in item with an early deadline one last call', () => {
    const early = occurrence(DAY, { pingStyle: 'check_in', deadline: '18:00' })
    expect(times([early])).toEqual(['17:45'])
    expect(times([early], 'check_in')).toEqual([])
  })

  it('pings a check-in item again after a snooze', () => {
    const snoozed = occurrence(DAY, { pingStyle: 'check_in' }, { snoozedUntil: at(`${DAY} 21:30`) })
    expect(times([snoozed])).toEqual(['21:30'])
    expect(times([snoozed], 'check_in')).toEqual([])
  })
})

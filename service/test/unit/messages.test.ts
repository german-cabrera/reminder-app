import { describe, expect, it } from 'vitest'
import { dueOccurrences } from '../../src/domain/messages'
import { planPings } from '../../src/domain/pings'
import { ntfyMessage } from '../../src/pings/ntfy'
import { at, occurrence, user } from './builders'

const DAY = '2027-01-04'
const LINK = 'https://example.com/p/key'
const plants = occurrence(DAY, { id: 'plants' })
const dishes = occurrence(DAY, { id: 'dishes', title: 'Do the dishes' })
const call = occurrence(DAY, { id: 'call', title: 'Call the dentist', pingStyle: 'urgent' })
const read = occurrence(DAY, { id: 'read', title: 'Read a chapter', pingStyle: 'check_in' })

const due = (from: string, until: string, all = [plants, dishes, call, read]) =>
  dueOccurrences(planPings(all, user(), at(`${DAY} ${from}`), at(`${DAY} ${until}`)), all).map(
    ({ itemId }) => itemId,
  )

describe('dueOccurrences', () => {
  it('asks about each item due now', () => {
    expect(due('08:00', '08:01')).toEqual(['plants', 'dishes', 'call'])
  })

  it('asks once for repeats missed during a delay', () => {
    expect(due('08:05', '08:15')).toEqual(['call'])
  })

  it('does not ask twice when the check-in and a repeat fall together', () => {
    expect(due('21:00', '21:01')).toEqual(['plants', 'dishes', 'call', 'read'])
  })

  it('asks nothing when nothing is due', () => {
    expect(due('08:01', '08:05')).toEqual([])
  })
})

describe('ntfyMessage', () => {
  const now = at(`${DAY} 08:00`)
  const labels = (message: ReturnType<typeof ntfyMessage>) =>
    message.actions.map(({ label }) => label)

  it('has buttons that answer in the background, and no page to open', () => {
    const message = ntfyMessage(call, 'topic', LINK, now)
    expect(message).toMatchObject({ title: 'Call the dentist', priority: 4 })
    expect(message).not.toHaveProperty('click')
    expect(labels(message)).toEqual(['Done', 'Snooze 30 min', 'Skip'])
    expect(message.actions.map(({ action }) => action)).toEqual(['http', 'http', 'http'])
  })

  it('leaves out a snooze that would end too late', () => {
    const soon = occurrence(DAY, { deadline: '08:20' })
    expect(labels(ntfyMessage(soon, 'topic', LINK, now))).toEqual(['Done', 'Skip'])
  })
})

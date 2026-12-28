import { describe, expect, it } from 'vitest'
import { eventId, planBridge } from '../../scripts/bridge-plan.mjs'

const KEY = 'plants:2027-01-04'
const NOW = 1_000_000
const service = (occurrence: Record<string, unknown> = {}, pingAt: number | null = NOW + 500) => ({
  now: NOW,
  pings: pingAt === null ? [] : [{ at: pingAt, kind: 'item', occurrenceIds: [KEY] }],
  occurrences: [
    { id: KEY, title: 'Water the plants', status: 'open', lastEventAt: null, ...occurrence },
  ],
})
const reminder = (overrides: Record<string, unknown> = {}) => ({
  key: KEY,
  completedAt: null,
  alertAt: NOW + 500,
  ...overrides,
})

describe('planBridge', () => {
  it('adds a reminder for the next ping, once', () => {
    expect(planBridge(service(), []).changes).toEqual([
      { action: 'add', key: KEY, title: 'Water the plants', alertAt: NOW + 5000 },
    ])
    expect(planBridge(service(), [reminder()])).toEqual({ events: [], changes: [] })
  })

  it('alerts again when the last one went unanswered', () => {
    expect(planBridge(service(), [reminder({ alertAt: NOW - 500 })]).changes).toMatchObject([
      { action: 'alert', alertAt: NOW + 500 },
    ])
  })

  it('never sets an alert in the past', () => {
    const due = service({}, NOW - 20)
    expect(planBridge(due, []).changes).toMatchObject([{ action: 'add', alertAt: NOW + 5000 }])
    // Its alert has gone off and the next ping is ahead, although this minute's is listed first.
    const pings = [NOW - 20, NOW + 60_000].map((at) => ({ ...due.pings[0], at }))
    expect(planBridge({ ...due, pings }, [reminder({ alertAt: NOW - 60_000 })]).changes).toEqual([
      { action: 'alert', key: KEY, title: 'Water the plants', alertAt: NOW + 60_000 },
    ])
  })

  it('leaves an alert alone until it has gone off', () => {
    expect(planBridge(service({}, NOW + 900), [reminder()]).changes).toEqual([])
  })

  it('marks it done when ticked, with the time it was ticked', () => {
    const { events, changes } = planBridge(service(), [reminder({ completedAt: NOW - 10 })])
    expect(events).toEqual([
      {
        id: eventId(KEY, NOW - 10),
        occurrenceId: KEY,
        type: 'done',
        occurredAt: NOW - 10,
      },
    ])
    expect(events[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-/)
    expect(changes).toEqual([])
  })

  it('ticks a reminder answered or missed elsewhere', () => {
    for (const status of ['done', 'skipped', 'missed']) {
      expect(planBridge(service({ status }, null), [reminder()]).changes).toEqual([
        { action: 'complete', key: KEY },
      ])
    }
  })

  it('unticks after an undo instead of marking it done again', () => {
    const undone = planBridge(service({ lastEventAt: NOW - 5 }), [
      reminder({ completedAt: NOW - 10 }),
    ])
    expect(undone.events).toEqual([])
    expect(undone.changes).toMatchObject([{ action: 'alert', reopen: true }])
  })

  it('ignores anything else in the list', () => {
    expect(planBridge(service({}, null), [reminder({ key: 'milk', completedAt: 5 })])).toEqual({
      events: [],
      changes: [],
    })
  })
})

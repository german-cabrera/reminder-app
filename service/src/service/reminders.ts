import { planPings } from '../domain/pings'
import { planOccurrences } from '../domain/schedule'
import { statusOf } from '../domain/status'
import { addDays, dayOf, minutes } from '../domain/time'
import { DEFAULT_SETTINGS } from '../domain/types'
import type { Instant, Item, LocalDate, Status, User } from '../domain/types'
import { notFound, RequestError } from './errors'
import type { ItemChanges, NewEvent, NewItem, UserChanges } from './schemas'
import { Store } from './store'
import type { StoredOccurrence } from './store'

/** How many days ahead occurrences exist, so a phone can ping while offline. */
export const DAYS_AHEAD = 7
/** How far back a first sync goes. Older months come from the history. */
const FIRST_SYNC_DAYS = 62
/** Phones and laptops can disagree with the server clock by a little. */
const CLOCK_SLACK = minutes(5)

/** A button still works the next day, for a late correction. */
const PING_LASTS = minutes(2 * 24 * 60)

export interface PingClaim {
  from: Instant
  mark: Instant
}

/** 128 random bits, safe to put in a link. */
function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export type OccurrenceView = StoredOccurrence & { status: Status }

export type EventResult = { id: string } & (
  { accepted: true } | { accepted: false; reason: string }
)

/** Everything a person can do, shared by the REST API and the Claude connection. */
export class Reminders {
  readonly #store: Store
  readonly #userId: string
  readonly #source: string
  readonly #now: () => Instant

  constructor(db: D1Database, userId: string, source: string, now: () => Instant = Date.now) {
    this.#store = new Store(db, userId)
    this.#userId = userId
    this.#source = source
    this.#now = now
  }

  async user(): Promise<User> {
    const { id, timeZone, settings } = await this.#user()
    return { id, timeZone, settings }
  }

  async #user() {
    const existing = await this.#store.user()
    if (existing) return existing
    await this.#store.createUser('UTC', DEFAULT_SETTINGS, this.#now())
    const created = await this.#store.user()
    if (!created) throw new Error(`User ${this.#userId} could not be created`)
    return created
  }

  today(user: User): LocalDate {
    return dayOf(this.#now(), user.timeZone, user.settings.dayEndsAt)
  }

  /**
   * Creates any missing occurrences up to a week ahead, including days when
   * nothing connected. It must run before an item changes, so that days already
   * gone are saved under the old rule.
   */
  async #fill(user: User): Promise<Item[]> {
    const items = await this.#store.items()
    const today = this.today(user)
    const through = addDays(today, DAYS_AHEAD)
    const behind = items.filter(
      (item) => !item.archivedAt && (item.filledThrough === null || item.filledThrough < through),
    )
    if (behind.length === 0) return items

    const planned = behind.flatMap((item) => {
      const from = item.filledThrough
        ? addDays(item.filledThrough, 1)
        : dayOf(item.createdAt, user.timeZone, user.settings.dayEndsAt)
      return planOccurrences(item, user, from, through, item.createdAt)
    })
    const filled = this.#store.markFilled(
      behind.map((item) => item.id),
      through,
    )
    await this.#store.write([...this.#store.addOccurrences(planned, false), filled])
    return items.map((item) => (behind.includes(item) ? { ...item, filledThrough: through } : item))
  }

  /** Statements that bring today and later in line with an item. Past days are left alone. */
  #reschedule(item: Item, user: User): D1PreparedStatement[] {
    const today = this.today(user)
    const through = addDays(today, DAYS_AHEAD)
    const now = this.#now()
    const planned = item.archivedAt ? [] : planOccurrences(item, user, today, through, now)
    // Today's occurrence keeps its old times if the new ones have already passed.
    const wanted = item.archivedAt ? [] : planOccurrences(item, user, today, through, 0)
    const keep = wanted.map((occurrence) => occurrence.id)
    return [
      this.#store.removeOccurrences(item.id, today, keep, now),
      ...this.#store.addOccurrences(planned, true),
    ]
  }

  async updateUser(changes: UserChanges): Promise<User> {
    const user = await this.#user()
    const items = await this.#fill(user)
    const updated: User = {
      id: user.id,
      timeZone: changes.timeZone ?? user.timeZone,
      settings: { ...user.settings, ...changes.settings },
    }
    const through = addDays(this.today(updated), DAYS_AHEAD)
    const active = items.filter((item) => !item.archivedAt)
    await this.#store.write([
      this.#store.saveUser(updated),
      ...active.flatMap((item) => this.#reschedule(item, updated)),
      this.#store.markFilled(
        active.map((item) => item.id),
        through,
      ),
    ])
    return updated
  }

  async items({ archived = false } = {}): Promise<Item[]> {
    const items = await this.#fill(await this.#user())
    return archived ? items : items.filter((item) => !item.archivedAt)
  }

  async item(id: string): Promise<Item> {
    const item = await this.#store.item(id)
    if (!item) throw notFound('item')
    return item
  }

  #checkDate({ repeat }: ItemChanges, today: LocalDate): void {
    if (repeat && 'date' in repeat && repeat.date < today) {
      throw new RequestError(400, 'That date has already passed')
    }
  }

  async addItem(input: NewItem): Promise<Item> {
    const user = await this.#user()
    const id = input.id ?? crypto.randomUUID()
    const existing = await this.#store.item(id)
    if (existing) return existing

    const today = this.today(user)
    this.#checkDate(input, today)
    const item: Item = {
      ...input,
      id,
      createdAt: this.#now(),
      archivedAt: null,
      filledThrough: addDays(today, DAYS_AHEAD),
    }
    const planned = planOccurrences(item, user, today, addDays(today, DAYS_AHEAD), item.createdAt)
    if ('date' in item.repeat && item.repeat.date === today && planned.length === 0) {
      throw new RequestError(400, 'That time has already passed today')
    }
    await this.#store.write([
      this.#store.addItem(item),
      ...this.#store.addOccurrences(planned, false),
    ])
    const saved = await this.#store.item(id)
    if (!saved) throw new RequestError(409, 'That ID is already in use')
    return saved
  }

  async updateItem(id: string, changes: ItemChanges): Promise<Item> {
    const user = await this.#user()
    await this.#fill(user)
    const item = await this.item(id)
    if (item.archivedAt) throw new RequestError(409, 'That item is archived')
    this.#checkDate(changes, this.today(user))
    const updated: Item = {
      ...item,
      ...changes,
      filledThrough: addDays(this.today(user), DAYS_AHEAD),
    }
    await this.#store.write([this.#store.saveItem(updated), ...this.#reschedule(updated, user)])
    return updated
  }

  /** Stops an item from today on. Its history stays. */
  async archiveItem(id: string): Promise<Item> {
    const user = await this.#user()
    await this.#fill(user)
    const item = await this.item(id)
    if (item.archivedAt) return item
    const archived: Item = { ...item, archivedAt: this.#now() }
    await this.#store.write([this.#store.saveItem(archived), ...this.#reschedule(archived, user)])
    return archived
  }

  async day(date?: LocalDate): Promise<{ date: LocalDate; occurrences: OccurrenceView[] }> {
    const user = await this.#user()
    await this.#fill(user)
    const day = date ?? this.today(user)
    return { date: day, occurrences: this.#view(await this.#store.occurrencesBetween(day, day)) }
  }

  #view(occurrences: StoredOccurrence[]): OccurrenceView[] {
    const now = this.#now()
    return occurrences.map((occurrence) => ({ ...occurrence, status: statusOf(occurrence, now) }))
  }

  /** Records answers. One bad event never blocks the rest of a batch. */
  async record(
    events: NewEvent[],
  ): Promise<{ results: EventResult[]; occurrences: OccurrenceView[] }> {
    const user = await this.#user()
    await this.#fill(user)
    const ids = [...new Set(events.map((event) => event.occurrenceId))]
    const [found, known] = await Promise.all([
      this.#store.occurrencesById(ids),
      this.#store.eventOwners(events.map((event) => event.id)),
    ])
    const byId = new Map(found.map((occurrence) => [occurrence.id, occurrence]))
    const today = this.today(user)
    const latest = this.#now() + CLOCK_SLACK

    const problemWith = (event: NewEvent): string | null => {
      const occurrence = byId.get(event.occurrenceId)
      if (!occurrence) return 'No reminder with that ID'
      const recordedFor = known.get(event.id)
      if (recordedFor !== undefined) {
        return recordedFor === event.occurrenceId ? null : 'That event ID is already in use'
      }
      if (event.occurredAt > latest) return 'That time is in the future'
      if (occurrence.date > today) return 'That day has not started yet'
      if (event.snoozeUntil !== undefined) {
        if (event.snoozeUntil <= event.occurredAt) return 'A snooze must end after it starts'
        if (event.snoozeUntil >= occurrence.deadlineAt) return 'It would be too late by then'
      }
      return null
    }

    const results = events.map((event): EventResult => {
      const reason = problemWith(event)
      return reason ? { id: event.id, accepted: false, reason } : { id: event.id, accepted: true }
    })
    const accepted = events.filter(
      (event, index) => results[index]?.accepted && !known.has(event.id),
    )
    if (accepted.length > 0) {
      const touched = [...new Set(accepted.map((event) => event.occurrenceId))]
      await this.#store.write([
        this.#store.addEvents(accepted, this.#source, this.#now()),
        this.#store.applyEvents(touched),
      ])
    }
    return { results, occurrences: this.#view(await this.#store.occurrencesById(ids)) }
  }

  /** Pings due in the coming hours if nothing else is answered. */
  async pings(hours: number) {
    const now = this.#now()
    const from = Math.floor(now / minutes(1)) * minutes(1)
    return { now, ...(await this.pingsBetween(from, from + minutes(hours * 60))) }
  }

  async pingsBetween(from: Instant, until: Instant) {
    const user = await this.#user()
    await this.#fill(user)
    const today = this.today(user)
    const occurrences = await this.#store.occurrencesBetween(
      addDays(today, -1),
      addDays(today, DAYS_AHEAD),
    )
    return {
      pings: planPings(occurrences, user, from, until),
      occurrences: this.#view(occurrences),
    }
  }

  /** Takes charge of sending pings up to `until`, so that no two runs send the same ones. */
  async claimPings(until: Instant, latest: number): Promise<PingClaim | null> {
    const { pingedThrough } = await this.#user()
    if (pingedThrough >= until) return null
    const claimed = await this.#store.movePingMark(pingedThrough, until)
    return claimed ? { from: Math.max(pingedThrough, until - latest), mark: pingedThrough } : null
  }

  async releasePings(claim: PingClaim, until: Instant): Promise<void> {
    await this.#store.movePingMark(until, claim.mark)
  }

  /** Makes the key to a ping's buttons. */
  async openPing(occurrenceId: string): Promise<string> {
    const id = randomKey()
    const now = this.#now()
    await this.#store.addPing(id, occurrenceId, now, now + PING_LASTS)
    return id
  }

  static findPing(db: D1Database, id: string, now: Instant) {
    return Store.ping(db, id, now)
  }

  /** A month as a grid: items down, days across. */
  async history(month: string) {
    const user = await this.#user()
    const items = await this.#fill(user)
    const last = addDays(addDays(`${month}-28`, 4).slice(0, 8) + '01', -1)
    const occurrences = this.#view(await this.#store.occurrencesBetween(`${month}-01`, last))
    const rows = items.flatMap((item) => {
      const own = occurrences.filter((occurrence) => occurrence.itemId === item.id)
      if (own.length === 0) return []
      const count = (status: Status) => own.filter((one) => one.status === status).length
      return [
        {
          itemId: item.id,
          title: item.title,
          days: Object.fromEntries(own.map((one) => [one.date, one.status])),
          done: count('done'),
          skipped: count('skipped'),
          missed: count('missed'),
        },
      ]
    })
    return { month, today: this.today(user), items: rows }
  }

  /** Everything that changed since a cursor, for a device keeping its own copy. */
  async sync(cursor: number) {
    await this.#fill(await this.#user())
    // Read the cursor before the changes. Anything written in between is sent twice, never lost.
    const user = await this.#user()
    if (cursor > user.seq) throw new RequestError(409, 'Unknown cursor. Start again from 0.')
    const today = this.today(user)
    const from = cursor === 0 ? addDays(today, -FIRST_SYNC_DAYS) : '0000-01-01'
    const [items, occurrences] = await Promise.all([
      this.#store.itemsSince(cursor),
      this.#store.occurrencesSince(cursor, from),
    ])
    return {
      cursor: user.seq,
      today,
      user:
        cursor === 0 || user.updatedSeq > cursor
          ? { timeZone: user.timeZone, settings: user.settings }
          : null,
      items,
      occurrences: this.#view(occurrences),
    }
  }
}

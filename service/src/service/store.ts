import type { PlannedOccurrence } from '../domain/schedule'
import type { Instant, Item, LocalDate, Occurrence, User } from '../domain/types'
import { storedSettings } from './schemas'
import type { NewEvent } from './schemas'

export type StoredOccurrence = Occurrence & { lastEventAt: Instant | null; removed: boolean }

interface UserRow {
  id: string
  time_zone: string
  settings: string
  seq: number
  updated_seq: number
  pinged_through: number
}

interface ItemRow {
  id: string
  title: string
  repeat: string
  start: string
  deadline: string | null
  ping_style: Item['pingStyle']
  ping_every_minutes: number | null
  created_at: number
  archived_at: number | null
  filled_through: string | null
}

interface OccurrenceRow {
  id: string
  item_id: string
  title: string
  date: string
  starts_at: number
  deadline_at: number
  check_in_at: number
  ping_style: Item['pingStyle']
  ping_every_minutes: number
  resolution: Occurrence['resolution']
  resolved_at: number | null
  snoozed_until: number | null
  last_event_at: number | null
  removed: number
}

const toItem = (row: ItemRow): Item => ({
  id: row.id,
  title: row.title,
  repeat: JSON.parse(row.repeat) as Item['repeat'],
  start: JSON.parse(row.start) as Item['start'],
  deadline: row.deadline,
  pingStyle: row.ping_style,
  pingEveryMinutes: row.ping_every_minutes,
  createdAt: row.created_at,
  archivedAt: row.archived_at,
  filledThrough: row.filled_through,
})

const toOccurrence = (row: OccurrenceRow): StoredOccurrence => ({
  id: row.id,
  itemId: row.item_id,
  title: row.title,
  date: row.date,
  startsAt: row.starts_at,
  deadlineAt: row.deadline_at,
  checkInAt: row.check_in_at,
  pingStyle: row.ping_style,
  pingEveryMinutes: row.ping_every_minutes,
  resolution: row.resolution,
  resolvedAt: row.resolved_at,
  snoozedUntil: row.snoozed_until,
  lastEventAt: row.last_event_at,
  removed: row.removed === 1,
})

/**
 * All SQL lives here, and every query is limited to one user. Writes go through
 * `write`, which runs them as one transaction under a new sequence number.
 */
export class Store {
  readonly #db: D1Database
  readonly #userId: string

  constructor(db: D1Database, userId: string) {
    this.#db = db
    this.#userId = userId
  }

  async write(statements: D1PreparedStatement[]): Promise<void> {
    if (statements.length === 0) return
    const next = this.#db.prepare('UPDATE users SET seq = seq + 1 WHERE id = ?1').bind(this.#userId)
    await this.#db.batch([next, ...statements])
  }

  async createUser(timeZone: string, settings: User['settings'], now: Instant): Promise<void> {
    await this.#db
      .prepare(
        `INSERT OR IGNORE INTO users (id, time_zone, settings, created_at) VALUES (?1, ?2, ?3, ?4)`,
      )
      .bind(this.#userId, timeZone, JSON.stringify(settings), now)
      .run()
  }

  async user(): Promise<
    (User & { seq: number; updatedSeq: number; pingedThrough: Instant }) | null
  > {
    const row = await this.#db
      .prepare('SELECT * FROM users WHERE id = ?1')
      .bind(this.#userId)
      .first<UserRow>()
    return (
      row && {
        id: row.id,
        timeZone: row.time_zone,
        settings: storedSettings.parse(JSON.parse(row.settings)),
        seq: row.seq,
        updatedSeq: row.updated_seq,
        pingedThrough: row.pinged_through,
      }
    )
  }

  saveUser(user: User): D1PreparedStatement {
    return this.#db
      .prepare('UPDATE users SET time_zone = ?2, settings = ?3, updated_seq = seq WHERE id = ?1')
      .bind(this.#userId, user.timeZone, JSON.stringify(user.settings))
  }

  async items(): Promise<Item[]> {
    const { results } = await this.#db
      .prepare('SELECT * FROM items WHERE user_id = ?1 ORDER BY created_at, id')
      .bind(this.#userId)
      .all<ItemRow>()
    return results.map(toItem)
  }

  async item(id: string): Promise<Item | null> {
    const row = await this.#db
      .prepare('SELECT * FROM items WHERE user_id = ?1 AND id = ?2')
      .bind(this.#userId, id)
      .first<ItemRow>()
    return row && toItem(row)
  }

  async itemsSince(seq: number): Promise<Item[]> {
    const { results } = await this.#db
      .prepare('SELECT * FROM items WHERE user_id = ?1 AND seq > ?2 ORDER BY created_at, id')
      .bind(this.#userId, seq)
      .all<ItemRow>()
    return results.map(toItem)
  }

  addItem(item: Item): D1PreparedStatement {
    return this.#db
      .prepare(
        `INSERT INTO items (id, user_id, title, repeat, start, deadline, ping_style,
           ping_every_minutes, created_at, archived_at, filled_through, seq)
         VALUES (?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, (SELECT seq FROM users WHERE id = ?1))
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(
        this.#userId,
        item.id,
        item.title,
        JSON.stringify(item.repeat),
        JSON.stringify(item.start),
        item.deadline,
        item.pingStyle,
        item.pingEveryMinutes,
        item.createdAt,
        item.archivedAt,
        item.filledThrough,
      )
  }

  saveItem(item: Item): D1PreparedStatement {
    return this.#db
      .prepare(
        `UPDATE items SET title = ?3, repeat = ?4, start = ?5, deadline = ?6, ping_style = ?7,
           ping_every_minutes = ?8, archived_at = ?9, filled_through = ?10,
           seq = (SELECT seq FROM users WHERE id = ?1)
         WHERE user_id = ?1 AND id = ?2`,
      )
      .bind(
        this.#userId,
        item.id,
        item.title,
        JSON.stringify(item.repeat),
        JSON.stringify(item.start),
        item.deadline,
        item.pingStyle,
        item.pingEveryMinutes,
        item.archivedAt,
        item.filledThrough,
      )
  }

  /** Not a change anyone needs to hear about, so the sequence number stays. */
  markFilled(itemIds: string[], through: LocalDate): D1PreparedStatement {
    return this.#db
      .prepare(
        `UPDATE items SET filled_through = ?2
         WHERE user_id = ?1 AND id IN (SELECT value FROM json_each(?3))`,
      )
      .bind(this.#userId, through, JSON.stringify(itemIds))
  }

  /**
   * Adds occurrences, a thousand to a statement to stay under D1's size limit. With `replace`,
   * unanswered ones that already exist take on the new times.
   */
  addOccurrences(planned: PlannedOccurrence[], replace: boolean): D1PreparedStatement[] {
    const conflict = replace
      ? `DO UPDATE SET title = excluded.title, starts_at = excluded.starts_at,
           deadline_at = excluded.deadline_at, check_in_at = excluded.check_in_at,
           ping_style = excluded.ping_style, ping_every_minutes = excluded.ping_every_minutes,
           removed = 0, seq = excluded.seq
         WHERE occurrences.user_id = excluded.user_id AND occurrences.resolution IS NULL`
      : 'DO NOTHING'
    const insert = this.#db.prepare(
      `INSERT INTO occurrences (id, user_id, item_id, title, date, starts_at, deadline_at,
           check_in_at, ping_style, ping_every_minutes, seq)
         SELECT value ->> 'id', ?1, value ->> 'itemId', value ->> 'title', value ->> 'date',
           value ->> 'startsAt', value ->> 'deadlineAt', value ->> 'checkInAt',
           value ->> 'pingStyle', value ->> 'pingEveryMinutes',
           (SELECT seq FROM users WHERE id = ?1)
         FROM json_each(?2)
         WHERE EXISTS (SELECT 1 FROM items WHERE id = value ->> 'itemId' AND user_id = ?1)
         ON CONFLICT (id) ${conflict}`,
    )
    const statements: D1PreparedStatement[] = []
    for (let start = 0; start < planned.length; start += 1000) {
      const chunk = planned.slice(start, start + 1000)
      statements.push(insert.bind(this.#userId, JSON.stringify(chunk)))
    }
    return statements
  }

  /** Hides unanswered occurrences still ahead of `now` that the item no longer calls for. */
  removeOccurrences(itemId: string, from: LocalDate, keep: string[], now: Instant) {
    return this.#db
      .prepare(
        `UPDATE occurrences SET removed = 1, seq = (SELECT seq FROM users WHERE id = ?1)
         WHERE user_id = ?1 AND item_id = ?2 AND date >= ?3 AND removed = 0
           AND resolution IS NULL AND deadline_at > ?5
           AND id NOT IN (SELECT value FROM json_each(?4))`,
      )
      .bind(this.#userId, itemId, from, JSON.stringify(keep), now)
  }

  async #occurrences(where: string, ...values: unknown[]): Promise<StoredOccurrence[]> {
    const { results } = await this.#db
      .prepare(
        `SELECT * FROM occurrences WHERE user_id = ?1 AND ${where} ORDER BY starts_at, title, id`,
      )
      .bind(this.#userId, ...values)
      .all<OccurrenceRow>()
    return results.map(toOccurrence)
  }

  occurrencesBetween(from: LocalDate, through: LocalDate): Promise<StoredOccurrence[]> {
    return this.#occurrences('removed = 0 AND date BETWEEN ?2 AND ?3', from, through)
  }

  occurrencesSince(seq: number, from: LocalDate): Promise<StoredOccurrence[]> {
    return this.#occurrences('seq > ?2 AND date >= ?3', seq, from)
  }

  occurrencesById(ids: string[]): Promise<StoredOccurrence[]> {
    return this.#occurrences('id IN (SELECT value FROM json_each(?2))', JSON.stringify(ids))
  }

  addEvents(events: NewEvent[], source: string, now: Instant): D1PreparedStatement {
    return this.#db
      .prepare(
        `INSERT INTO events (id, user_id, occurrence_id, type, occurred_at, snooze_until, source,
           recorded_at)
         SELECT value ->> 'id', ?1, value ->> 'occurrenceId', value ->> 'type',
           value ->> 'occurredAt', value ->> 'snoozeUntil', ?3, ?4
         FROM json_each(?2)
         WHERE true
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(this.#userId, JSON.stringify(events), source, now)
  }

  /**
   * Works out each occurrence's state from its whole event log, ordered by when
   * things were tapped. Events can arrive late and in any order.
   */
  applyEvents(occurrenceIds: string[]): D1PreparedStatement {
    return this.#db
      .prepare(
        `WITH answers AS (
           SELECT occurrence_id, type, occurred_at, ROW_NUMBER() OVER (
             PARTITION BY occurrence_id ORDER BY occurred_at DESC, recorded_at DESC, id DESC
           ) AS place
           FROM events
           WHERE user_id = ?1 AND type <> 'snoozed'
             AND occurrence_id IN (SELECT value FROM json_each(?2))
         ), state AS (
           SELECT o.id,
             CASE WHEN a.type IN ('done', 'skipped') THEN a.type END AS resolution,
             CASE WHEN a.type IN ('done', 'skipped') THEN a.occurred_at END AS resolved_at,
             (SELECT e.snooze_until FROM events e
              WHERE e.occurrence_id = o.id AND e.type = 'snoozed'
                AND e.occurred_at > COALESCE(a.occurred_at, 0)
              ORDER BY e.occurred_at DESC, e.recorded_at DESC, e.id DESC LIMIT 1) AS snoozed_until,
             (SELECT MAX(occurred_at) FROM events e WHERE e.occurrence_id = o.id) AS last_event_at
           FROM occurrences o
           LEFT JOIN answers a ON a.occurrence_id = o.id AND a.place = 1
           WHERE o.user_id = ?1 AND o.id IN (SELECT value FROM json_each(?2))
         )
         UPDATE occurrences SET
           resolution = state.resolution,
           resolved_at = state.resolved_at,
           snoozed_until = CASE WHEN state.resolution IS NULL THEN state.snoozed_until END,
           last_event_at = state.last_event_at,
           seq = (SELECT seq FROM users WHERE id = ?1)
         FROM state WHERE occurrences.id = state.id`,
      )
      .bind(this.#userId, JSON.stringify(occurrenceIds))
  }

  /** Moves the mark for sent pings forward. False if another run got there first. */
  async movePingMark(from: Instant, to: Instant): Promise<boolean> {
    const { meta } = await this.#db
      .prepare('UPDATE users SET pinged_through = ?3 WHERE id = ?1 AND pinged_through = ?2')
      .bind(this.#userId, from, to)
      .run()
    return meta.changes === 1
  }

  async addPing(id: string, occurrenceId: string, now: Instant, expires: Instant) {
    await this.#db.batch([
      this.#db.prepare('DELETE FROM pings WHERE expires_at <= ?1').bind(now),
      this.#db
        .prepare(
          `INSERT INTO pings (id, user_id, occurrence_id, sent_at, expires_at)
           VALUES (?1, ?2, ?3, ?4, ?5)`,
        )
        .bind(id, this.#userId, occurrenceId, now, expires),
    ])
  }

  /** The one lookup not tied to a user: the ping's random ID says whose it is. */
  static async ping(db: D1Database, id: string, now: Instant) {
    const row = await db
      .prepare('SELECT user_id, occurrence_id FROM pings WHERE id = ?1 AND expires_at > ?2')
      .bind(id, now)
      .first<{ user_id: string; occurrence_id: string }>()
    return row && { userId: row.user_id, occurrenceId: row.occurrence_id }
  }

  async eventOwners(ids: string[]): Promise<Map<string, string>> {
    const { results } = await this.#db
      .prepare(
        'SELECT id, user_id, occurrence_id FROM events WHERE id IN (SELECT value FROM json_each(?1))',
      )
      .bind(JSON.stringify(ids))
      .all<{ id: string; user_id: string; occurrence_id: string }>()
    return new Map(
      results.map((row) => [row.id, row.user_id === this.#userId ? row.occurrence_id : '']),
    )
  }
}

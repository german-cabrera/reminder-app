-- Times are milliseconds since the Unix epoch, UTC. Dates are the user's local "YYYY-MM-DD".

CREATE TABLE users (
  id         TEXT PRIMARY KEY,
  time_zone  TEXT NOT NULL,
  settings   TEXT NOT NULL,           -- JSON, checked against the settings schema
  seq        INTEGER NOT NULL DEFAULT 0, -- goes up with every change; the sync cursor
  updated_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE items (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users (id),
  title              TEXT NOT NULL,
  repeat             TEXT NOT NULL,   -- JSON: {"days":[1,2]} or {"date":"2027-01-04"}
  start              TEXT NOT NULL,   -- JSON: {"slot":"morning"} or {"time":"17:30"}
  deadline           TEXT,            -- null means the end of the day
  ping_style         TEXT NOT NULL CHECK (ping_style IN ('urgent', 'normal', 'check_in')),
  ping_every_minutes INTEGER,
  created_at         INTEGER NOT NULL,
  archived_at        INTEGER,
  filled_through     TEXT,
  seq                INTEGER NOT NULL
) STRICT;

CREATE INDEX items_by_user ON items (user_id, seq);

-- One item on one day. The times are saved here so that editing an item never changes the past.
CREATE TABLE occurrences (
  id                 TEXT PRIMARY KEY, -- "<item id>:<date>", so creating one twice is harmless
  user_id            TEXT NOT NULL REFERENCES users (id),
  item_id            TEXT NOT NULL REFERENCES items (id),
  title              TEXT NOT NULL,
  date               TEXT NOT NULL,
  starts_at          INTEGER NOT NULL,
  deadline_at        INTEGER NOT NULL,
  check_in_at        INTEGER NOT NULL,
  ping_style         TEXT NOT NULL,
  ping_every_minutes INTEGER NOT NULL,
  -- Worked out from the events table in the same transaction that adds an event.
  resolution         TEXT CHECK (resolution IN ('done', 'skipped')),
  resolved_at        INTEGER,
  snoozed_until      INTEGER,
  last_event_at      INTEGER,
  removed            INTEGER NOT NULL DEFAULT 0, -- kept so that synced copies hear about it
  seq                INTEGER NOT NULL
) STRICT;

CREATE INDEX occurrences_by_date ON occurrences (user_id, date);
CREATE INDEX occurrences_by_seq ON occurrences (user_id, seq);
CREATE INDEX occurrences_by_item ON occurrences (item_id, date);

-- Append-only. A correction is a new event, never an edit.
CREATE TABLE events (
  id            TEXT PRIMARY KEY,     -- made by the client, so a retry is harmless
  user_id       TEXT NOT NULL REFERENCES users (id),
  occurrence_id TEXT NOT NULL REFERENCES occurrences (id),
  type          TEXT NOT NULL CHECK (type IN ('done', 'skipped', 'snoozed', 'reopened')),
  occurred_at   INTEGER NOT NULL,
  snooze_until  INTEGER,
  source        TEXT NOT NULL,
  recorded_at   INTEGER NOT NULL
) STRICT;

CREATE INDEX events_by_occurrence ON events (occurrence_id, occurred_at);

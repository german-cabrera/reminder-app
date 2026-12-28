-- Pings before this moment have been sent, or were too old to be worth sending.
ALTER TABLE users ADD COLUMN pinged_through INTEGER NOT NULL DEFAULT 0;

-- One sent ping. Its random ID is the key to its buttons, and only works for this occurrence.
CREATE TABLE pings (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users (id),
  occurrence_id TEXT NOT NULL REFERENCES occurrences (id),
  sent_at       INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
) STRICT;

CREATE INDEX pings_by_expiry ON pings (expires_at);

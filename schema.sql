-- Life v2 schema. Every table is scoped by user_id; the owner is 'owner'.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT,
  email TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS identities (      -- OAuth logins
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL,
  login TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE TABLE IF NOT EXISTS tokens (          -- per-user API / feed / MCP tokens, stored as sha256 hex
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'api',         -- api | feed | mcp
  label TEXT,
  created_at TEXT NOT NULL,
  last_used TEXT
);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('thing', 'task', 'event', 'log')),
  form TEXT,                                 -- field preset (meal, course, assignment, gym, food, ...); NULL = plain
  title TEXT NOT NULL,
  status TEXT,
  date TEXT,                                 -- event start / task due / thing next date / log time; floating local
  minutes INTEGER,                           -- length (events, sessions, task estimates, cook time)
  rrule TEXT,                                -- events only: RFC 5545 RRULE, DTSTART = date
  notes TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS entries_user_type ON entries(user_id, type, form);
CREATE INDEX IF NOT EXISTS entries_user_date ON entries(user_id, date);

CREATE TABLE IF NOT EXISTS entry_tags (
  entry_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tag TEXT NOT NULL,                         -- slash path, e.g. 'school/CS 374'
  PRIMARY KEY (entry_id, tag)
);
CREATE INDEX IF NOT EXISTS entry_tags_tag ON entry_tags(user_id, tag);

CREATE TABLE IF NOT EXISTS tags (            -- optional metadata per tag path (areas are tile: true)
  user_id TEXT NOT NULL,
  path TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, path)
);

CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  to_occ TEXT,                               -- optional: one occurrence (YYYY-MM-DD) of a recurring to_id; NULL = the whole entry
  type TEXT NOT NULL,                        -- before | during | after | part-of | about | session-of | <custom>
  offset_min INTEGER,                        -- optional: from is due this many minutes relative to to
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS links_from ON links(user_id, from_id);
CREATE INDEX IF NOT EXISTS links_to ON links(user_id, to_id);

CREATE TABLE IF NOT EXISTS settings (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS transit_cache (   -- compacted MTD responses (stop list, stop schedules)
  key TEXT PRIMARY KEY,
  val TEXT NOT NULL,
  expires INTEGER NOT NULL                    -- epoch ms
);

-- Life v3 schema. Every table is scoped by user_id; the original owner is 'owner'.
-- Accounts
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, email TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS identities (provider TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL, login TEXT, created_at TEXT NOT NULL, PRIMARY KEY (provider, subject));
CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'api', label TEXT, created_at TEXT NOT NULL, last_used TEXT);
CREATE TABLE IF NOT EXISTS settings (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key));

-- The three primitives live in one table.
--   task:  title, due            (+ done_at)
--   event: title, start, end     (all day: start/end are YYYY-MM-DD, end inclusive)
--   info:  title, body
-- Anything else is optional: body on any kind, rrule (events and tasks), fields (free-form properties), tags, relations.
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('task', 'event', 'info')),
  title TEXT NOT NULL,
  body TEXT,
  start_at TEXT,                           -- event start
  end_at TEXT,                             -- event end
  due_at TEXT,                             -- task due
  done_at TEXT,                            -- task done (a repeating task keeps this per occurrence in occ)
  rrule TEXT,
  occ TEXT NOT NULL DEFAULT '{}',          -- per-occurrence changes of a repeating item: {"YYYY-MM-DD": {skip, start, end, done_at}}
  fields TEXT NOT NULL DEFAULT '{}',       -- optional properties: {"status": "applied", "kcal": 600}
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS items_user_kind ON items(user_id, kind);

CREATE TABLE IF NOT EXISTS item_tags (item_id TEXT NOT NULL, user_id TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (item_id, tag));
CREATE INDEX IF NOT EXISTS item_tags_tag ON item_tags(user_id, tag);

-- Relations: from -> to. before | during | after (task -> event), requires (task -> task), with | for (anything -> info).
CREATE TABLE IF NOT EXISTS rels (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  to_occ TEXT,                              -- one occurrence (YYYY-MM-DD) of a repeating to_id; NULL = all of it
  type TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS rels_from ON rels(user_id, from_id);
CREATE INDEX IF NOT EXISTS rels_to ON rels(user_id, to_id);

-- Optional metadata per tag path: {color, order, fields: [{key, label, type, options}]}
CREATE TABLE IF NOT EXISTS tagdefs (user_id TEXT NOT NULL, path TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (user_id, path));

-- Saved views: {layout: table|list|board, filter, sort, group, columns}
CREATE TABLE IF NOT EXISTS views (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);

-- Widgets: small HTML/JS programs run in a sandboxed frame against the API. config: {place: 'home' | 'tag:<path>', height}
CREATE TABLE IF NOT EXISTS widgets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

-- People who can see each other's items (one row each way). Items under a tag marked private, or with fields.private, stay hidden.
CREATE TABLE IF NOT EXISTS friends (user_id TEXT NOT NULL, friend_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (user_id, friend_id));
-- Unique @handles, and pending friend requests (from asks to).
CREATE TABLE IF NOT EXISTS handles (handle TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS friend_requests (from_id TEXT NOT NULL, to_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (from_id, to_id));
-- One-time codes: kind 'friend' (an invite link: makes an account or adds a friend) or 'link' (attach a Google/GitHub login to an account).
CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'friend', created_at TEXT NOT NULL, expires INTEGER NOT NULL, used_by TEXT);

-- The v2 tables (entries, entry_tags, tags, links) are left alone and unused.

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,          -- task, app, jobevent, startup, person, class, assignment, project, pantry, shop, meal, lift, weigh
  title TEXT NOT NULL,
  status TEXT,
  date TEXT,                   -- 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM' (local, floating)
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS items_kind ON items(kind);
CREATE INDEX IF NOT EXISTS items_date ON items(date);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

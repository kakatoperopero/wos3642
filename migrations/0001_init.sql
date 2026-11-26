PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS migration_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_month TEXT NOT NULL UNIQUE,
  total_quota INTEGER NOT NULL DEFAULT 0 CHECK (total_quota >= 0),
  special_quota INTEGER NOT NULL DEFAULT 0 CHECK (special_quota >= 0),
  normal_quota INTEGER NOT NULL DEFAULT 0 CHECK (normal_quota >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS migration_boxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  alliance_tag TEXT NOT NULL DEFAULT '',
  capacity INTEGER NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS migration_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_id INTEGER NOT NULL REFERENCES migration_periods(id),
  game_name TEXT NOT NULL,
  source_server TEXT NOT NULL DEFAULT '',
  power TEXT NOT NULL DEFAULT '',
  invite_type TEXT NOT NULL CHECK (invite_type IN ('special','normal')),
  slot_count INTEGER NOT NULL DEFAULT 1 CHECK (slot_count > 0),
  slot_consumed INTEGER NOT NULL DEFAULT 0 CHECK (slot_consumed IN (0,1)),
  box_id INTEGER REFERENCES migration_boxes(id),
  status TEXT NOT NULL DEFAULT 'inquiry' CHECK (status IN ('inquiry','reviewing','approved','invited','migrated','declined','cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_candidates_period ON migration_candidates(period_id);
CREATE INDEX IF NOT EXISTS idx_candidates_box ON migration_candidates(box_id);
CREATE INDEX IF NOT EXISTS idx_candidates_slot ON migration_candidates(period_id, invite_type, slot_consumed);

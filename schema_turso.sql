
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sources (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  url          TEXT NOT NULL UNIQUE,
  type         TEXT NOT NULL DEFAULT 'rss',
  kind         TEXT NOT NULL DEFAULT 'provincial',
  enabled      INTEGER NOT NULL DEFAULT 1,
  added_at     TEXT NOT NULL DEFAULT (datetime('now')),
  last_run_at  TEXT,
  last_status  TEXT,
  last_error   TEXT
);

CREATE TABLE IF NOT EXISTS news (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  slug           TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  alt_title      TEXT,
  summary        TEXT NOT NULL DEFAULT '',
  body_excerpt   TEXT NOT NULL DEFAULT '',
  content        TEXT,
  url            TEXT NOT NULL,
  canonical      TEXT NOT NULL DEFAULT '',
  image_url      TEXT,
  image_source   TEXT,
  source_name    TEXT NOT NULL DEFAULT '',
  source_id      INTEGER REFERENCES sources(id) ON DELETE SET NULL,
  published_at   TEXT,
  fetched_at     TEXT NOT NULL DEFAULT (datetime('now')),
  primary_section TEXT NOT NULL DEFAULT 'sociedad',
  sections       TEXT NOT NULL DEFAULT '[]',
  tags           TEXT NOT NULL DEFAULT '[]',
  status         TEXT NOT NULL DEFAULT 'pending',
  featured       INTEGER NOT NULL DEFAULT 0,
  is_demo        INTEGER NOT NULL DEFAULT 0,
  ai_processed   INTEGER NOT NULL DEFAULT 0,
  ai_provider    TEXT,
  fingerprint    TEXT NOT NULL,
  views          INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_news_canonical ON news(canonical) WHERE canonical != '';
CREATE INDEX IF NOT EXISTS idx_news_status ON news(status);
CREATE INDEX IF NOT EXISTS idx_news_section ON news(primary_section);
CREATE INDEX IF NOT EXISTS idx_news_published ON news(published_at);
CREATE INDEX IF NOT EXISTS idx_news_fingerprint ON news(fingerprint);

CREATE TABLE IF NOT EXISTS search_history (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT,
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  query        TEXT,
  provider     TEXT,
  sources_total INTEGER DEFAULT 0,
  items_found  INTEGER DEFAULT 0,
  new_added    INTEGER DEFAULT 0,
  duplicates   INTEGER DEFAULT 0,
  rejected     INTEGER DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'running',
  message      TEXT
);

CREATE TABLE IF NOT EXISTS errors_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        TEXT NOT NULL DEFAULT (datetime('now')),
  module    TEXT NOT NULL DEFAULT 'error',
  level     TEXT NOT NULL DEFAULT 'error',
  message   TEXT NOT NULL,
  detail    TEXT
);

CREATE TABLE IF NOT EXISTS config (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agenda (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  description TEXT,
  event_date  TEXT NOT NULL,
  event_time  TEXT,
  location    TEXT,
  section     TEXT,
  url         TEXT,
  is_demo     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recipes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  origin        TEXT,
  ingredients   TEXT,
  steps         TEXT,
  source_name   TEXT,
  source_url    TEXT,
  image_url     TEXT,
  status        TEXT NOT NULL DEFAULT 'approved',
  is_demo       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  news_slug   TEXT NOT NULL,
  author      TEXT NOT NULL,
  content     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

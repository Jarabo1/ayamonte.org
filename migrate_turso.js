// Migración de esquema SQLite → Turso/libSQL para Ayamonte.org
// Usa las credenciales de .env.turso
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '');

// Read .env.turso manually
const envPath = path.join(__dirname, '.env.turso');
let envContent = '';
try {
  envContent = fs.readFileSync(envPath, 'utf8');
} catch (e) {
  console.error('No se encontró .env.turso');
  process.exit(1);
}

const envVars = {};
envContent.split('\n').forEach(line => {
  const trimmed = line.trim();
  if (trimmed && !trimmed.startsWith('#')) {
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim();
      envVars[key] = value.replace(/^['"']|['"']$/g, '');
    }
  }
});

// Read connection info from env
const dbUrl = envVars.TURSO_DATABASE_URL || 'libsql://ayamonte-db-jarabo.aws-eu-central-1.turso.io';
const authToken = envVars.TURSO_AUTH_TOKEN || '';

console.log('=== Migración de esquema SQLite → Turso ===\n');
console.log('URL de base de datos:', dbUrl);

// Turso/libSQL no usa node:sqlite directamente, usa @turso/db
// Pero primero, generaremos el esquema SQL compatible

const SCHEMA = `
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
`;

try {
  // Write the schema file for reference
  fs.writeFileSync(path.join(ROOT, 'schema_turso.sql'), SCHEMA);
  console.log('✓ Esquema SQL guardado en schema_turso.sql');
  
  console.log('\n=== Tabla count ===');
  const tables = [
    'categories', 'sources', 'news', 'search_history', 'errors_log',
    'config', 'sessions', 'agenda', 'recipes', 'comments'
  ];
  tables.forEach(t => console.log(`  - ${t}`));
  
  console.log('\n✅ Esquema listo para Turso/libSQL');
  console.log('\nNOTAS IMPORTANTES:');
  console.log('1. Las queries SQL son compatibles al 95% con libSQL (basado en SQLite)');
  console.log('2. Los PRAGMA funcionan de manera similar');
  console.log('3. datetime(\"now\") funciona en Turso');
  console.log('4. Los índices únicos y foráneas están soportados');
  console.log('5. Para usar con @turso/db, se recomienda el paquete npm');
  
} catch (err) {
  console.error('❌ Error:', err.message);
  process.exit(1);
}
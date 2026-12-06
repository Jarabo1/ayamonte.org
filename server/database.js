'use strict';
/**
 * Capa de datos: libSQL / Turso (@libsql/client), compatible con:
 * - Turso en la nube (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN)
 * - Archivo SQLite local (file:data/ayamonte.db cuando no hay TURSO_DATABASE_URL)
 *
 * Todas las operaciones de consulta son asíncronas.
 */
const path = require('path');
const fs = require('fs');
const { createClient } = require('@libsql/client');
const {
  slugify,
  fingerprint,
  textSimilarity,
  canonicalUrl
} = require('./utils');

const ROOT = path.join(__dirname, '..');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(path.join(ROOT, '.env'))) {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (e) {}
}
const CONFIG_PATH = path.join(ROOT, 'config', 'sources.json');

let client = null;
let initPromise = null;

function dbPath() {
  const p = process.env.DB_PATH || path.join('data', 'ayamonte.db');
  return path.isAbsolute(p) ? p : path.join(ROOT, p);
}

function getClient() {
  if (client) return client;
  const tursoUrl = (process.env.TURSO_DATABASE_URL || '').trim();
  const tursoToken = (process.env.TURSO_AUTH_TOKEN || '').trim();

  if (tursoUrl) {
    client = createClient({
      url: tursoUrl,
      authToken: tursoToken || undefined
    });
  } else {
    const file = dbPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    client = createClient({
      url: `file:${file.replace(/\\/g, '/')}`
    });
  }
  return client;
}

function loadConfigFile() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    console.error('[db] No se pudo leer config/sources.json:', err.message);
    return { sections: [], sources: [], searchQueries: [], nearbyPlaces: ['Ayamonte'] };
  }
}

/* ------------------------------------------------------------------ */
/* Helpers libSQL                                                      */
/* ------------------------------------------------------------------ */

function plainRow(row) {
  if (!row) return null;
  const out = {};
  for (const k of Object.keys(row)) {
    const v = row[k];
    out[k] = typeof v === 'bigint' ? Number(v) : v;
  }
  return out;
}

async function queryOne(sql, args = []) {
  const c = await init();
  const res = await c.execute({ sql, args });
  return res.rows.length ? plainRow(res.rows[0]) : null;
}

async function queryAll(sql, args = []) {
  const c = await init();
  const res = await c.execute({ sql, args });
  return res.rows.map(plainRow);
}

async function execSql(sql, args = []) {
  const c = await init();
  return c.execute({ sql, args });
}

/* ------------------------------------------------------------------ */
/* Esquema                                                            */
/* ------------------------------------------------------------------ */

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS categories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    slug        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    position    INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sources (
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
  )`,
  `CREATE TABLE IF NOT EXISTS news (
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
    primary_section TEXT NOT NULL DEFAULT 'ayamonte',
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
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_news_canonical ON news(canonical) WHERE canonical != ''`,
  `CREATE INDEX IF NOT EXISTS idx_news_status ON news(status)`,
  `CREATE INDEX IF NOT EXISTS idx_news_section ON news(primary_section)`,
  `CREATE INDEX IF NOT EXISTS idx_news_published ON news(published_at)`,
  `CREATE INDEX IF NOT EXISTS idx_news_fingerprint ON news(fingerprint)`,
  `CREATE TABLE IF NOT EXISTS search_history (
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
  )`,
  `CREATE TABLE IF NOT EXISTS errors_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        TEXT NOT NULL DEFAULT (datetime('now')),
    module    TEXT NOT NULL,
    level     TEXT NOT NULL DEFAULT 'error',
    message   TEXT NOT NULL,
    detail    TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS config (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    username   TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS agenda (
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
  )`,
  `CREATE TABLE IF NOT EXISTS recipes (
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
  )`,
  `CREATE TABLE IF NOT EXISTS comments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    news_slug   TEXT NOT NULL,
    author      TEXT NOT NULL,
    content     TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'pending',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  )`
];

/* ------------------------------------------------------------------ */
/* Inicialización                                                      */
/* ------------------------------------------------------------------ */

async function init() {
  const c = getClient();
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const check = await c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='categories'");
    if (!check.rows.length) {
      await c.batch(SCHEMA_STATEMENTS, 'write');
      await seedConfig(c);
      await seedCategories(c);
      await seedSources(c);
    }
    return c;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

function getDb() {
  return getClient();
}

async function close() {
  if (!client) return;
  try {
    client.close();
  } finally {
    client = null;
    initPromise = null;
  }
}

async function seedConfig(c) {
  const cfg = loadConfigFile();
  const defaults = {
    publication_mode: process.env.PUBLICATION_MODE === 'auto' ? 'auto' : 'manual',
    auto_collect_minutes: String(process.env.AUTO_COLLECT_MINUTES || 30),
    search_provider: process.env.SEARCH_PROVIDER || 'none',
    ai_provider: process.env.AI_PROVIDER || 'none',
    ai_model: process.env.AI_MODEL || '',
    search_queries: (cfg.searchQueries || []).join(', '),
    demo_mode: cfg.demoMode === false ? '0' : '1',
    last_collect_at: '',
    site_name: process.env.SITE_NAME || 'Ayamonte.org'
  };
  const stmts = Object.entries(defaults).map(([k, v]) => ({
    sql: 'INSERT OR IGNORE INTO config(key, value) VALUES (?, ?)',
    args: [k, String(v)]
  }));
  if (stmts.length) await c.batch(stmts, 'write');
}

async function seedCategories(c) {
  const cfg = loadConfigFile();
  const stmts = (cfg.sections || []).map((s, i) => ({
    sql: 'INSERT OR IGNORE INTO categories(slug, name, position) VALUES (?, ?, ?)',
    args: [s.slug, s.name, i]
  }));
  if (stmts.length) await c.batch(stmts, 'write');
}

async function seedSources(c) {
  const cfg = loadConfigFile();
  const stmts = (cfg.sources || []).map((s) => ({
    sql: 'INSERT OR IGNORE INTO sources(name, url, type, kind, enabled) VALUES (?, ?, ?, ?, ?)',
    args: [s.name, s.url, s.type || 'rss', s.kind || 'provincial', s.enabled ? 1 : 0]
  }));
  if (stmts.length) await c.batch(stmts, 'write');
}

/* ------------------------------------------------------------------ */
/* Configuración                                                       */
/* ------------------------------------------------------------------ */

async function getConfig(key, fallback = null) {
  const row = await queryOne('SELECT value FROM config WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

async function setConfig(key, value) {
  await execSql(
    'INSERT INTO config(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, String(value)]
  );
}

async function getAllConfig() {
  const rows = await queryAll('SELECT key, value FROM config');
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

/* ------------------------------------------------------------------ */
/* Categorías y fuentes                                                */
/* ------------------------------------------------------------------ */

async function getCategories() {
  return queryAll('SELECT * FROM categories ORDER BY position');
}

async function getSources() {
  return queryAll('SELECT * FROM sources ORDER BY name');
}

async function addSource({ name, url, type = 'rss', kind = 'provincial', enabled = 1 }) {
  await execSql(
    'INSERT INTO sources(name, url, type, kind, enabled) VALUES (?, ?, ?, ?, ?)',
    [name, url, type, kind, enabled ? 1 : 0]
  );
}

async function updateSource(id, fields) {
  const allowed = ['name', 'url', 'type', 'kind', 'enabled'];
  const sets = [];
  const vals = [];
  for (const k of allowed) {
    if (fields[k] !== undefined) {
      sets.push(`${k} = ?`);
      vals.push(k === 'enabled' ? (fields[k] ? 1 : 0) : fields[k]);
    }
  }
  if (!sets.length) return;
  vals.push(id);
  await execSql(`UPDATE sources SET ${sets.join(', ')} WHERE id = ?`, vals);
}

async function deleteSource(id) {
  await execSql('DELETE FROM sources WHERE id = ?', [id]);
}

async function markSourceResult(id, status, error) {
  await execSql(
    "UPDATE sources SET last_run_at = datetime('now'), last_status = ?, last_error = ? WHERE id = ?",
    [status, error || null, id]
  );
}

/* ------------------------------------------------------------------ */
/* Noticias                                                            */
/* ------------------------------------------------------------------ */

function safeJson(str, fallback) {
  try {
    const v = JSON.parse(str);
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

function rowToNews(row) {
  if (!row) return null;
  const r = plainRow(row);
  return {
    ...r,
    sections: Array.isArray(r.sections) ? r.sections : safeJson(r.sections, []),
    tags: Array.isArray(r.tags) ? r.tags : safeJson(r.tags, []),
    featured: !!r.featured,
    is_demo: !!r.is_demo,
    ai_processed: !!r.ai_processed
  };
}

async function insertNews(item) {
  const canonical = canonicalUrl(item.url);
  const fp = item.fingerprint || fingerprint(item);

  if (canonical) {
    const byUrl = await queryOne('SELECT id FROM news WHERE canonical = ?', [canonical]);
    if (byUrl) return { inserted: false, reason: 'url', id: byUrl.id };
  }

  const byFp = await queryOne('SELECT id FROM news WHERE fingerprint = ?', [fp]);
  if (byFp) return { inserted: false, reason: 'fingerprint', id: byFp.id };

  const recent = await queryAll(
    "SELECT id, title FROM news WHERE created_at >= datetime('now', '-15 days') LIMIT 400"
  );
  for (const r of recent) {
    if (textSimilarity(r.title, item.title) > 0.72) {
      return { inserted: false, reason: 'similar-title', id: r.id };
    }
  }

  const sections = Array.isArray(item.sections) && item.sections.length ? item.sections : ['ayamonte'];
  const primary = item.primary_section || sections[0];
  const slugBase = slugify(item.alt_title || item.title);
  let slug = slugBase;
  let n = 2;
  while (await queryOne('SELECT 1 AS ok FROM news WHERE slug = ?', [slug])) {
    slug = `${slugBase}-${n++}`;
  }

  const res = await execSql(
    `INSERT INTO news
      (slug, title, alt_title, summary, body_excerpt, url, canonical, image_url, image_source,
       source_name, source_id, published_at, primary_section, sections, tags, status, featured,
       is_demo, ai_processed, ai_provider, fingerprint)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      slug,
      item.title,
      item.alt_title || null,
      item.summary || '',
      item.body_excerpt || '',
      item.url,
      canonical,
      item.image_url || null,
      item.image_source || null,
      item.source_name || '',
      item.source_id || null,
      item.published_at || null,
      primary,
      JSON.stringify(sections),
      JSON.stringify(item.tags || []),
      item.status || 'pending',
      item.featured ? 1 : 0,
      item.is_demo ? 1 : 0,
      item.ai_processed ? 1 : 0,
      item.ai_provider || null,
      fp
    ]
  );
  return { inserted: true, id: Number(res.lastInsertRowid || 0) };
}

async function listNews({
  status = 'approved',
  section = null,
  q = null,
  from = null,
  to = null,
  featured = null,
  isDemo = null,
  page = 1,
  perPage = 12,
  sort = 'published'
} = {}) {
  const where = [];
  const params = [];

  if (status === 'all') {
    /* sin filtro */
  } else if (status === 'pending-or-approved') {
    where.push("status IN ('pending','approved')");
  } else {
    where.push('status = ?');
    params.push(status);
  }

  if (section) {
    where.push('(primary_section = ? OR sections LIKE ?)');
    params.push(section, `%"${section}"%`);
  }

  if (q) {
    const like = `%${q.replace(/[%_]/g, '')}%`;
    where.push('(title LIKE ? OR summary LIKE ? OR tags LIKE ? OR body_excerpt LIKE ?)');
    params.push(like, like, like, like);
  }

  if (from) {
    where.push('published_at >= ?');
    params.push(from);
  }
  if (to) {
    where.push('published_at <= ?');
    params.push(to + 'T23:59:59');
  }
  if (featured === true) where.push('featured = 1');
  if (isDemo === true) where.push('is_demo = 1');
  if (isDemo === false) where.push('is_demo = 0');

  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const order =
    sort === 'fetched'
      ? 'ORDER BY fetched_at DESC, id DESC'
      : sort === 'views'
        ? 'ORDER BY views DESC, id DESC'
        : 'ORDER BY COALESCE(published_at, fetched_at) DESC, id DESC';

  const countRow = await queryOne(`SELECT COUNT(*) AS c FROM news ${whereSql}`, params);
  const total = Number(countRow ? countRow.c : 0);
  const per = Math.min(Math.max(1, perPage), 60);
  const pages = Math.max(1, Math.ceil(total / per));
  const p = Math.min(Math.max(1, page), pages);
  const rows = await queryAll(
    `SELECT * FROM news ${whereSql} ${order} LIMIT ? OFFSET ?`,
    [...params, per, (p - 1) * per]
  );

  return { items: rows.map(rowToNews), total, page: p, pages, perPage: per };
}

async function getNewsBySlug(slug, { incrementViews = false } = {}) {
  const row = await queryOne('SELECT * FROM news WHERE slug = ?', [slug]);
  if (!row) return null;
  if (incrementViews) {
    await execSql('UPDATE news SET views = views + 1 WHERE id = ?', [row.id]);
    row.views = Number(row.views || 0) + 1;
  }
  return rowToNews(row);
}

async function getNewsById(id) {
  return rowToNews(await queryOne('SELECT * FROM news WHERE id = ?', [id]));
}

async function updateNews(id, fields) {
  const allowed = [
    'title', 'alt_title', 'summary', 'body_excerpt', 'primary_section',
    'sections', 'tags', 'status', 'featured', 'image_url', 'published_at'
  ];
  const sets = [];
  const vals = [];
  for (const k of allowed) {
    if (fields[k] === undefined) continue;
    let v = fields[k];
    if (k === 'sections' || k === 'tags') v = JSON.stringify(v || []);
    if (k === 'featured') v = v ? 1 : 0;
    sets.push(`${k} = ?`);
    vals.push(v);
  }
  if (!sets.length) return false;
  sets.push("updated_at = datetime('now')");
  vals.push(id);
  await execSql(`UPDATE news SET ${sets.join(', ')} WHERE id = ?`, vals);
  return true;
}

async function deleteNews(id) {
  await execSql('DELETE FROM news WHERE id = ?', [id]);
}

async function getPopularNews(limit = 6) {
  const rows = await queryAll(
    "SELECT * FROM news WHERE status = 'approved' ORDER BY views DESC, published_at DESC LIMIT ?",
    [limit]
  );
  return rows.map(rowToNews);
}

async function getLatestNews(limit = 8, excludeSlugs = []) {
  const rows = await queryAll(
    "SELECT * FROM news WHERE status = 'approved' ORDER BY fetched_at DESC, id DESC LIMIT ?",
    [limit + excludeSlugs.length]
  );
  return rows.map(rowToNews).filter((n) => !excludeSlugs.includes(n.slug)).slice(0, limit);
}

async function getRelatedNews(news, limit = 4) {
  const tags = news.tags || [];
  const rows = (
    await queryAll(
      `SELECT * FROM news
       WHERE status = 'approved' AND id != ?
         AND (primary_section = ? OR sections LIKE ?)
       ORDER BY published_at DESC LIMIT 25`,
      [news.id, news.primary_section, `%"${news.primary_section}"%`]
    )
  ).map(rowToNews);

  const scored = rows.map((r) => {
    const shared = (r.tags || []).filter((t) => tags.includes(t)).length;
    return { r, score: shared };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.r);
}

async function getRecentTitles(days = 30, limit = 500) {
  const rows = await queryAll(
    `SELECT title FROM news WHERE created_at >= datetime('now', ?) LIMIT ?`,
    [`-${days} days`, limit]
  );
  return rows.map((r) => r.title);
}

async function getNewsCounts() {
  const pub = await queryOne("SELECT COUNT(*) AS c FROM news WHERE status='approved'");
  const pen = await queryOne("SELECT COUNT(*) AS c FROM news WHERE status='pending'");
  return {
    published: Number(pub ? pub.c : 0),
    pending: Number(pen ? pen.c : 0)
  };
}

async function getSectionCounts() {
  const rows = await queryAll(
    "SELECT primary_section AS s, COUNT(*) AS c FROM news WHERE status='approved' GROUP BY primary_section"
  );
  const counts = {};
  for (const r of rows) counts[r.s] = Number(r.c || 0);
  return counts;
}

async function getSitemapRows(limit = 1000) {
  return queryAll(
    "SELECT slug, updated_at, primary_section FROM news WHERE status='approved' ORDER BY published_at DESC LIMIT ?",
    [limit]
  );
}

async function countAllNews() {
  const row = await queryOne('SELECT COUNT(*) AS c FROM news');
  return Number(row ? row.c : 0);
}

async function deleteDemoNews() {
  const res = await execSql('DELETE FROM news WHERE is_demo = 1');
  return Number(res.rowsAffected || 0);
}

/* ------------------------------------------------------------------ */
/* Historial, errores, agenda                                          */
/* ------------------------------------------------------------------ */

async function startHistory({ triggerType = 'manual', query = null, provider = null }) {
  const res = await execSql(
    'INSERT INTO search_history(trigger_type, query, provider) VALUES (?, ?, ?)',
    [triggerType, query, provider]
  );
  return Number(res.lastInsertRowid || 0);
}

async function finishHistory(id, data) {
  await execSql(
    `UPDATE search_history SET finished_at = datetime('now'), sources_total = ?, items_found = ?,
      new_added = ?, duplicates = ?, rejected = ?, status = ?, message = ? WHERE id = ?`,
    [
      data.sourcesTotal || 0,
      data.itemsFound || 0,
      data.newAdded || 0,
      data.duplicates || 0,
      data.rejected || 0,
      data.status || 'ok',
      data.message || null,
      id
    ]
  );
}

async function listHistory(limit = 30) {
  return queryAll('SELECT * FROM search_history ORDER BY id DESC LIMIT ?', [limit]);
}

async function logError(moduleName, message, detail, level = 'error') {
  try {
    await execSql(
      'INSERT INTO errors_log(module, level, message, detail) VALUES (?, ?, ?, ?)',
      [moduleName, level, String(message).slice(0, 500), detail ? String(detail).slice(0, 4000) : null]
    );
  } catch (e) {
    console.error('[db] error al registrar log:', e.message);
  }
}

async function listErrors(limit = 100) {
  return queryAll('SELECT * FROM errors_log ORDER BY id DESC LIMIT ?', [limit]);
}

async function getAgenda(limit = 10) {
  return queryAll(
    "SELECT * FROM agenda WHERE event_date >= date('now', '-1 day') ORDER BY event_date, event_time LIMIT ?",
    [limit]
  );
}

async function getAllAgenda(limit = 200) {
  return queryAll('SELECT * FROM agenda ORDER BY event_date DESC, event_time ASC LIMIT ?', [limit]);
}

async function addAgenda(item) {
  await execSql(
    'INSERT INTO agenda(title, description, event_date, event_time, location, section, url, is_demo) VALUES (?,?,?,?,?,?,?,?)',
    [item.title, item.description || null, item.event_date, item.event_time || null, item.location || null, item.section || null, item.url || null, item.is_demo ? 1 : 0]
  );
}

async function deleteAgenda(id) {
  await execSql('DELETE FROM agenda WHERE id = ?', [id]);
}

/* ------------------------------------------------------------------ */
/* Recetas gastronómicas                                               */
/* ------------------------------------------------------------------ */

async function getRecipes(limit = 50, onlyApproved = true) {
  if (onlyApproved) {
    return queryAll('SELECT * FROM recipes WHERE status = ? ORDER BY created_at DESC LIMIT ?', ['approved', limit]);
  }
  return queryAll('SELECT * FROM recipes ORDER BY created_at DESC LIMIT ?', [limit]);
}

async function addRecipe(item) {
  await execSql(
    'INSERT INTO recipes(title, origin, ingredients, steps, source_name, source_url, image_url, status, is_demo) VALUES (?,?,?,?,?,?,?,?,?)',
    [item.title, item.origin || null, item.ingredients || null, item.steps || null, item.source_name || null, item.source_url || null, item.image_url || null, item.status || 'approved', item.is_demo ? 1 : 0]
  );
}

async function updateRecipe(id, fields) {
  const sets = [];
  const vals = [];
  const allowed = ['title', 'origin', 'ingredients', 'steps', 'source_name', 'source_url', 'image_url', 'status'];
  for (const k of allowed) {
    if (fields[k] !== undefined) {
      sets.push(`${k} = ?`);
      vals.push(fields[k]);
    }
  }
  if (!sets.length) return;
  vals.push(id);
  await execSql(`UPDATE recipes SET ${sets.join(', ')} WHERE id = ?`, vals);
}

async function deleteRecipe(id) {
  await execSql('DELETE FROM recipes WHERE id = ?', [id]);
}

/* ------------------------------------------------------------------ */
/* Comentarios                                                         */
/* ------------------------------------------------------------------ */

async function getComments(slug, onlyApproved = true) {
  if (onlyApproved) {
    return queryAll('SELECT * FROM comments WHERE news_slug = ? AND status = ? ORDER BY created_at DESC', [slug, 'approved']);
  }
  return queryAll('SELECT * FROM comments WHERE news_slug = ? ORDER BY created_at DESC', [slug]);
}

async function addComment(item) {
  await execSql(
    'INSERT INTO comments(news_slug, author, content, status) VALUES (?,?,?,?)',
    [item.news_slug, item.author, item.content, item.status || 'pending']
  );
}

async function updateComment(id, fields) {
  const sets = [];
  const vals = [];
  if (fields.status !== undefined) {
    sets.push('status = ?');
    vals.push(fields.status);
  }
  if (!sets.length) return;
  vals.push(id);
  await execSql(`UPDATE comments SET ${sets.join(', ')} WHERE id = ?`, vals);
}

async function deleteComment(id) {
  await execSql('DELETE FROM comments WHERE id = ?', [id]);
}

async function getAllComments(limit = 100, status = null) {
  if (status) {
    return queryAll('SELECT * FROM comments WHERE status = ? ORDER BY created_at DESC LIMIT ?', [status, limit]);
  }
  return queryAll('SELECT * FROM comments ORDER BY created_at DESC LIMIT ?', [limit]);
}

/* ------------------------------------------------------------------ */
/* Sesiones                                                            */
/* ------------------------------------------------------------------ */

async function createSession(token, username, hours = 12) {
  await execSql(
    "INSERT INTO sessions(token, username, expires_at) VALUES (?, ?, datetime('now', ?))",
    [token, username, `+${hours} hours`]
  );
}

async function getSession(token) {
  if (!token) return null;
  return queryOne(
    "SELECT * FROM sessions WHERE token = ? AND expires_at > datetime('now')",
    [token]
  );
}

async function deleteSession(token) {
  await execSql('DELETE FROM sessions WHERE token = ?', [token]);
}

/* ------------------------------------------------------------------ */
/* Semillas de demostración                                            */
/* ------------------------------------------------------------------ */

async function seedDemoNews() {
  const demo = [
    {
      title: '[DEMO] El Ayuntamiento de Ayamonte presenta su plan de mejora de calzadas para el próximo ejercicio',
      summary: 'Noticia de demostración generada para ilustrar el diseño de la portada.',
      section: 'ayamonte',
      tags: ['ayuntamiento', 'urbanismo', 'demo'],
      hoursAgo: 2,
      source: 'Datos de demostración'
    },
    {
      title: '[DEMO] Isla Cristina y Ayamonte coordinan acciones turísticas para la temporada de primavera',
      summary: 'Noticia de demostración de Noticias comarcales sobre la Costa Occidental de Huelva.',
      section: 'comarca',
      tags: ['comarca', 'turismo', 'demo'],
      hoursAgo: 12,
      source: 'Datos de demostración'
    }
  ];

  let added = 0;
  for (const d of demo) {
    const published = new Date(Date.now() - d.hoursAgo * 3600 * 1000).toISOString();
    const res = await insertNews({
      title: d.title,
      alt_title: null,
      summary: d.summary,
      body_excerpt: d.summary,
      url: `https://demo.ayamonte.org/${slugify(d.title)}`,
      image_url: `/assets/images/placeholder-${d.section}.svg`,
      image_source: 'Imagen genérica de demostración',
      source_name: d.source,
      published_at: published,
      primary_section: d.section,
      sections: [d.section],
      tags: d.tags,
      status: 'approved',
      featured: d.hoursAgo === 2 ? 1 : 0,
      is_demo: 1,
      ai_processed: 1,
      ai_provider: 'demo'
    });
    if (res.inserted) added++;
  }
  return added;
}

if (require.main === module) {
  init()
    .then(() => {
      console.log('[db] Base de datos inicializada correctamente.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[db] Error inicializando base de datos:', err);
      process.exit(1);
    });
}

module.exports = {
  init,
  getDb,
  close,
  dbPath,
  getConfig,
  setConfig,
  getAllConfig,
  getCategories,
  getSources,
  addSource,
  updateSource,
  deleteSource,
  markSourceResult,
  insertNews,
  listNews,
  getNewsBySlug,
  getNewsById,
  updateNews,
  deleteNews,
  getPopularNews,
  getLatestNews,
  getRelatedNews,
  getRecentTitles,
  getNewsCounts,
  getSectionCounts,
  getSitemapRows,
  countAllNews,
  deleteDemoNews,
  startHistory,
  finishHistory,
  listHistory,
  logError,
  listErrors,
  getAgenda,
  getAllAgenda,
  addAgenda,
  deleteAgenda,
  getRecipes,
  addRecipe,
  updateRecipe,
  deleteRecipe,
  getComments,
  addComment,
  updateComment,
  deleteComment,
  getAllComments,
  createSession,
  getSession,
  deleteSession,
  seedDemoNews,
  loadConfigFile
};

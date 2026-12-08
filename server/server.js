'use strict';
/**
 * server.js — Servidor HTTP y handler serverless de Ayamonte.org.
 * Funciona tanto en local/VPS (node server/server.js) como en Vercel (api/index.js).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const ROOT = path.join(__dirname, '..');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(path.join(ROOT, '.env'))) {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (e) {}
}

const db = require('./database');
const auth = require('./auth');
const collector = require('./newsCollector');
const scheduler = require('./scheduler');
const searchProvider = require('./searchProvider');
const aiProcessor = require('./aiProcessor');
const { parseAgendaText } = require('./agendaParser');
const { escapeHtml, rateLimiter, isSafeUrl } = require('./utils');

let vercelWaitUntil = null;
try {
  ({ waitUntil: vercelWaitUntil } = require('@vercel/functions'));
} catch (e) {}

const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';

let shuttingDown = false;
let activeRequests = 0;
let lastBgCheckMs = 0;

const apiLimiter = rateLimiter(180, 60000); // 180 req/min por IP

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

/* ------------------------------------------------------------------ */
/* Helpers HTTP                                                        */
/* ------------------------------------------------------------------ */

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(html);
}

function readBody(req, limit = 1024 * 512) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return Promise.resolve(req.body ? JSON.parse(req.body) : {});
      } catch (e) {
        return Promise.reject(new Error('JSON no válido'));
      }
    }
    if (Buffer.isBuffer(req.body)) {
      try {
        const raw = req.body.toString('utf8');
        return Promise.resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        return Promise.reject(new Error('JSON no válido'));
      }
    }
    return Promise.resolve(req.body || {});
  }

  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Cuerpo demasiado grande'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('JSON no válido'));
      }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket?.remoteAddress || 'local';
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
}

function errorPage(res, status, title, message) {
  sendHtml(
    res,
    status,
    `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Ayamonte.org</title>
<style>body{font-family:Georgia,serif;background:#fff;color:#111;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center}
.box{max-width:520px;padding:2rem}h1{font-size:3rem;margin:0;color:#0f4c81}p{line-height:1.6}a{color:#0f4c81}</style></head>
<body><div class="box"><h1>${status}</h1><h2>${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p>
<p><a href="/">← Volver a la portada</a></p></div></body></html>`
  );
}

/* ------------------------------------------------------------------ */
/* Ficheros estáticos (para servidor local/VPS)                        */
/* ------------------------------------------------------------------ */

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';

  let cleanRel = rel.replace(/\\/g, '/');
  if (cleanRel.length > 1 && cleanRel.endsWith('/')) {
    cleanRel = cleanRel.slice(0, -1);
  }

  if (cleanRel.includes('..')) {
    return errorPage(res, 403, 'Acceso denegado', 'Ruta no permitida.');
  }

  const staticMap = {
    '/admin': 'admin.html',
    '/noticias': 'noticias.html',
    '/aviso-legal': 'aviso-legal.html',
    '/privacidad': 'privacidad.html',
    '/recorrido-3d': 'recorrido-3d.html',
    '/recorrido': 'recorrido-3d.html',
    '/resumen': 'resumen.html',
    '/en-2-minutos': 'resumen.html',
    '/tiempo': 'tiempo.html',
    '/tiempo-y-mareas': 'tiempo.html',
    '/recetas': 'recetas.html'
  };

  if (staticMap[cleanRel]) {
    return serveFile(res, path.join(PUBLIC_DIR, staticMap[cleanRel]), '.html');
  }

  const dynamicMatch = cleanRel.match(/^\/(seccion|noticia)\/(.+)$/);
  if (dynamicMatch) {
    return serveFile(res, path.join(PUBLIC_DIR, `${dynamicMatch[1]}.html`), '.html');
  }

  const directFile = path.join(PUBLIC_DIR, cleanRel);
  fs.stat(directFile, (err, stat) => {
    if (!err && stat.isFile()) {
      const ext = path.extname(directFile).toLowerCase();
      return serveFile(res, directFile, ext);
    }
    const htmlFile = directFile + '.html';
    fs.stat(htmlFile, (e2, stat2) => {
      if (!e2 && stat2.isFile()) {
        return serveFile(res, htmlFile, '.html');
      }
      return notFound(res);
    });
  });
}

function serveFile(res, filePath, ext) {
  fs.readFile(filePath, (err, buf) => {
    if (err) return notFound(res);
    const mime = MIME[ext] || 'application/octet-stream';
    const immutable = ext !== '.html' && !['.js', '.css'].includes(ext) && ['/assets/'].some((p) => filePath.includes(p));
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': immutable ? 'public, max-age=3600' : 'no-cache'
    });
    res.end(buf);
  });
}

function notFound(res) {
  errorPage(res, 404, 'Página no encontrada', 'La dirección solicitada no existe o ha cambiado.');
}

/* ------------------------------------------------------------------ */
/* API pública                                                         */
/* ------------------------------------------------------------------ */

async function publicStatus() {
  const [site, lastCollect, demoMode, publicationMode, autoMinutes, counts] = await Promise.all([
    db.getConfig('site_name', 'Ayamonte.org'),
    db.getConfig('last_collect_at', ''),
    db.getConfig('demo_mode', '1'),
    db.getConfig('publication_mode', 'auto'),
    db.getConfig('auto_collect_minutes', 30),
    db.getNewsCounts()
  ]);

  return {
    site,
    lastCollect,
    demoMode: demoMode === '1',
    publicationMode,
    autoMinutes: Number(autoMinutes),
    searchProvider: searchProvider.status(),
    aiProvider: aiProcessor.status(),
    counts
  };
}

function newsJson(n, { detail = false } = {}) {
  const base = {
    slug: n.slug,
    title: n.title,
    altTitle: n.alt_title,
    summary: n.summary,
    imageUrl: n.image_url,
    imageSource: n.image_source,
    source: n.source_name,
    url: n.url,
    publishedAt: n.published_at,
    fetchedAt: n.fetched_at,
    section: n.primary_section,
    sections: n.sections,
    tags: n.tags,
    featured: !!n.featured,
    isDemo: !!n.is_demo,
    views: n.views
  };
  if (detail) base.bodyExcerpt = n.body_excerpt;
  return base;
}

async function maybeRunAutoCollect() {
  try {
    if (collector.isRunning()) return;
    const now = Date.now();
    if (now - lastBgCheckMs < 60 * 1000) return;
    lastBgCheckMs = now;

    const [autoMinRaw, lastAtStr, lastAttemptStr] = await Promise.all([
      db.getConfig('auto_collect_minutes', process.env.AUTO_COLLECT_MINUTES || 30),
      db.getConfig('last_collect_at', ''),
      db.getConfig('last_collect_attempt_at', '')
    ]);
    const intervalMin = Number(autoMinRaw);
    if (!Number.isFinite(intervalMin) || intervalMin <= 0) return;

    const intervalMs = intervalMin * 60 * 1000;
    const lastAt = Math.max(Date.parse(lastAtStr || '') || 0, Date.parse(lastAttemptStr || '') || 0);
    if (now - lastAt < intervalMs) return;

    await db.setConfig('last_collect_attempt_at', new Date(now).toISOString());
    await collector.collect({ trigger: 'auto' });
  } catch (err) {
    console.error('[auto-collect] Error:', err.message);
  }
}

async function handleApi(req, res, parsed) {
  const pathname = parsed.pathname;
  const q = parsed.searchParams;

  if (!apiLimiter(clientIp(req))) {
    return sendJson(res, 429, { error: 'Demasiadas peticiones' });
  }

  // ---------- cron / recopilación automática segura ----------
  if (pathname === '/api/cron/collect' && (req.method === 'GET' || req.method === 'POST')) {
    const expected = (process.env.CRON_SECRET || '').trim();
    const authHeader = req.headers.authorization || '';
    const tokenParam = q.get('secret') || '';
    if (!expected || (authHeader !== `Bearer ${expected}` && tokenParam !== expected)) {
      return sendJson(res, 401, { error: 'No autorizado' });
    }
    const result = await collector.collect({ trigger: 'auto' });
    return sendJson(res, 200, result);
  }

  // ---------- públicas ----------
  if (pathname === '/api/status' && req.method === 'GET') {
    if (process.env.VERCEL && typeof vercelWaitUntil === 'function') {
      vercelWaitUntil(maybeRunAutoCollect());
    }
    return sendJson(res, 200, await publicStatus());
  }

  if (pathname === '/api/sections' && req.method === 'GET') {
    const [cats, counts] = await Promise.all([db.getCategories(), db.getSectionCounts()]);
    return sendJson(res, 200, cats.map((c) => ({ ...c, count: counts[c.slug] || 0 })));
  }

  if (pathname === '/api/news' && req.method === 'GET') {
    if (process.env.VERCEL && typeof vercelWaitUntil === 'function') {
      vercelWaitUntil(maybeRunAutoCollect());
    }
    const result = await db.listNews({
      status: 'approved',
      section: q.get('section') || null,
      q: q.get('q') ? q.get('q').slice(0, 120) : null,
      from: q.get('from') || null,
      to: q.get('to') || null,
      featured: q.get('featured') === '1' ? true : null,
      page: Number(q.get('page') || 1),
      perPage: Number(q.get('per') || 12),
      sort: q.get('sort') || 'published'
    });
    return sendJson(res, 200, {
      ...result,
      items: result.items.map((n) => newsJson(n))
    });
  }

  if (pathname === '/api/search' && req.method === 'GET') {
    const term = (q.get('q') || '').slice(0, 120);
    if (!term) return sendJson(res, 200, { items: [], total: 0, page: 1, pages: 0 });
    const result = await db.listNews({
      status: 'approved',
      q: term,
      page: Number(q.get('page') || 1),
      perPage: Number(q.get('per') || 12)
    });
    return sendJson(res, 200, { ...result, items: result.items.map((n) => newsJson(n)) });
  }

  if (pathname === '/api/popular' && req.method === 'GET') {
    const items = await db.getPopularNews(Number(q.get('limit') || 6));
    return sendJson(res, 200, items.map((n) => newsJson(n)));
  }

  if (pathname === '/api/latest' && req.method === 'GET') {
    const items = await db.getLatestNews(Number(q.get('limit') || 8));
    return sendJson(res, 200, items.map((n) => newsJson(n)));
  }

  if (pathname === '/api/agenda' && req.method === 'GET') {
    return sendJson(res, 200, await db.getAgenda(Number(q.get('limit') || 8)));
  }

  if (pathname === '/api/pending' && req.method === 'GET') {
    const [commentsList, recipesList] = await Promise.all([
      db.getAllComments(1000, 'pending'),
      db.getRecipes(1000, false)
    ]);
    const comments = commentsList.length;
    const recipes = recipesList.filter((r) => r.status === 'pending').length;
    return sendJson(res, 200, { comments, recipes, total: comments + recipes });
  }

  if (pathname === '/api/recipes' && req.method === 'GET') {
    return sendJson(res, 200, await db.getRecipes(Number(q.get('limit') || 50), true));
  }

  if (pathname === '/api/recipes' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body.title || !body.ingredients || !body.steps) {
      return sendJson(res, 400, { error: 'Título, ingredientes y elaboración obligatorios' });
    }
    await db.addRecipe({ ...body, status: 'pending', is_demo: 0 });
    return sendJson(res, 200, { ok: true, message: 'Receta enviada para revisión' });
  }

  // ---- comentarios (públicos) ----
  if (pathname === '/api/comments' && req.method === 'GET') {
    const slug = q.get('slug');
    if (!slug) return sendJson(res, 400, { error: 'slug obligatorio' });
    return sendJson(res, 200, await db.getComments(slug, true));
  }

  if (pathname === '/api/comments' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body.news_slug || !body.author || !body.content) {
      return sendJson(res, 400, { error: 'slug, autor y contenido obligatorios' });
    }
    await db.addComment({
      news_slug: body.news_slug,
      author: String(body.author).slice(0, 80),
      content: String(body.content).slice(0, 1000),
      status: 'approved'
    });
    return sendJson(res, 200, { ok: true, message: 'Comentario publicado' });
  }

  const detailMatch = pathname.match(/^\/api\/news\/([^/]+)$/);
  if (detailMatch && req.method === 'GET') {
    const slug = decodeURIComponent(detailMatch[1]);
    const news = await db.getNewsBySlug(slug, { incrementViews: true });
    if (!news) return sendJson(res, 404, { error: 'Noticia no encontrada' });
    const related = await db.getRelatedNews(news, 4);
    return sendJson(res, 200, {
      news: newsJson(news, { detail: true }),
      related: related.map((n) => newsJson(n))
    });
  }

  // ---------- administración ----------
  if (pathname.startsWith('/api/admin/')) {
    return handleAdminApi(req, res, parsed);
  }

  return sendJson(res, 404, { error: 'Ruta no encontrada' });
}

/* ------------------------------------------------------------------ */
/* API administración                                                   */
/* ------------------------------------------------------------------ */

async function handleAdminApi(req, res, parsed) {
  const pathname = parsed.pathname;
  const sub = pathname.replace('/api/admin/', '');
  const method = req.method;

  // ---- login / logout (sin sesión) ----
  if (sub === 'login' && method === 'POST') {
    const body = await readBody(req);
    const result = await auth.login(body.username, body.password, clientIp(req));
    if (!result.ok) return sendJson(res, 401, { error: result.error });
    return sendJson(res, 200, { ok: true, user: body.username }, {
      'Set-Cookie': auth.buildSessionCookie(result.token)
    });
  }

  if (sub === 'logout' && method === 'POST') {
    const session = await auth.getSession(req);
    if (session) await auth.logout(session.token);
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie() });
  }

  // ---- resto: requieren sesión ----
  const session = await auth.requireAuth(req, res);
  if (!session) return;

  if (sub === 'me' && method === 'GET') {
    return sendJson(res, 200, { user: session.username });
  }

  if (sub === 'status' && method === 'GET') {
    const [statusData, histList, sourcesList] = await Promise.all([
      publicStatus(),
      db.listHistory(1),
      db.getSources()
    ]);
    return sendJson(res, 200, {
      ...statusData,
      collectorRunning: collector.isRunning(),
      scheduler: scheduler.status(),
      lastHistory: histList[0] || null,
      sources: sourcesList.map((s) => ({
        id: s.id,
        name: s.name,
        url: s.url,
        enabled: !!s.enabled,
        lastRunAt: s.last_run_at,
        lastStatus: s.last_status,
        lastError: s.last_error
      }))
    });
  }

  if (sub === 'collect' && method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    const result = await collector.collect({
      trigger: 'manual',
      query: body.query ? String(body.query).slice(0, 200) : null
    });
    return sendJson(res, 200, result);
  }

  if (sub === 'history' && method === 'GET') {
    return sendJson(res, 200, await db.listHistory(50));
  }

  if (sub === 'errors' && method === 'GET') {
    return sendJson(res, 200, await db.listErrors(150));
  }

  // ---- noticias ----
  if (sub === 'news' && method === 'GET') {
    const result = await db.listNews({
      status: parsed.searchParams.get('status') || 'pending',
      section: parsed.searchParams.get('section') || null,
      q: parsed.searchParams.get('q') || null,
      isDemo: parsed.searchParams.get('demo') === '1' ? true : null,
      page: Number(parsed.searchParams.get('page') || 1),
      perPage: Number(parsed.searchParams.get('per') || 20),
      sort: parsed.searchParams.get('sort') || 'fetched'
    });
    return sendJson(res, 200, result);
  }

  const newsMatch = sub.match(/^news\/(\d+)$/);
  if (newsMatch && method === 'GET') {
    const news = await db.getNewsById(Number(newsMatch[1]));
    return news ? sendJson(res, 200, news) : sendJson(res, 404, { error: 'No encontrada' });
  }
  if (newsMatch && method === 'PATCH') {
    const id = Number(newsMatch[1]);
    const body = await readBody(req);
    const fields = {};
    const allow = ['title', 'alt_title', 'summary', 'primary_section', 'sections', 'tags', 'status', 'featured', 'image_url', 'published_at'];
    for (const k of allow) if (body[k] !== undefined) fields[k] = body[k];
    if (fields.status && !['pending', 'approved', 'rejected'].includes(fields.status)) {
      return sendJson(res, 400, { error: 'Estado no válido' });
    }
    if (fields.sections && !Array.isArray(fields.sections)) {
      return sendJson(res, 400, { error: 'Secciones no válidas' });
    }
    const ok = await db.updateNews(id, fields);
    return ok ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: 'No encontrada' });
  }

  if (newsMatch && method === 'DELETE') {
    await db.deleteNews(Number(newsMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // ---- fuentes ----
  if (sub === 'sources' && method === 'GET') {
    return sendJson(res, 200, await db.getSources());
  }
  if (sub === 'sources' && method === 'POST') {
    const body = await readBody(req);
    if (!body.name || !isSafeUrl(body.url)) {
      return sendJson(res, 400, { error: 'Nombre y URL (http/https) obligatorios' });
    }
    try {
      await db.addSource({
        name: String(body.name).slice(0, 120),
        url: body.url,
        type: body.type || 'rss',
        kind: body.kind || 'provincial',
        enabled: 1
      });
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 400, { error: e.message.includes('UNIQUE') ? 'Esa URL ya existe' : e.message });
    }
  }
  const srcMatch = sub.match(/^sources\/(\d+)$/);
  if (srcMatch && method === 'PATCH') {
    const body = await readBody(req);
    if (body.url && !isSafeUrl(body.url)) return sendJson(res, 400, { error: 'URL no válida' });
    await db.updateSource(Number(srcMatch[1]), body);
    return sendJson(res, 200, { ok: true });
  }
  if (srcMatch && method === 'DELETE') {
    await db.deleteSource(Number(srcMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // ---- configuración ----
  if (sub === 'config' && method === 'GET') {
    const cfg = await db.getAllConfig();
    delete cfg.SEARCH_API_KEY;
    delete cfg.AI_API_KEY;
    return sendJson(res, 200, {
      config: cfg,
      env: {
        searchProvider: searchProvider.status(),
        aiProvider: aiProcessor.status()
      }
    });
  }
  if (sub === 'config' && method === 'PUT') {
    const body = await readBody(req);
    if (body.publication_mode && !['auto', 'manual'].includes(body.publication_mode)) {
      return sendJson(res, 400, { error: 'Modo de publicación no válido' });
    }
    const editable = ['publication_mode', 'auto_collect_minutes', 'search_queries', 'demo_mode', 'site_name'];
    for (const k of editable) {
      if (body[k] !== undefined) await db.setConfig(k, String(body[k]).slice(0, 4000));
    }
    if (!process.env.VERCEL) await scheduler.restart();
    return sendJson(res, 200, { ok: true, config: await db.getAllConfig() });
  }

  // ---- agenda ----
  if (sub === 'agenda' && method === 'GET') {
    return sendJson(res, 200, await db.getAllAgenda(250));
  }
  if (sub === 'agenda' && method === 'POST') {
    const body = await readBody(req);
    if (!body.title || !body.event_date) return sendJson(res, 400, { error: 'Título y fecha obligatorios' });
    await db.addAgenda({ ...body, is_demo: 0 });
    return sendJson(res, 200, { ok: true });
  }
  if (sub === 'agenda/parse-text' && method === 'POST') {
    const body = await readBody(req, 1024 * 1024);
    if (!body.text || !String(body.text).trim()) {
      return sendJson(res, 400, { error: 'Texto del boletín obligatorio' });
    }
    const events = parseAgendaText(String(body.text), {
      defaultYear: body.defaultYear ? Number(body.defaultYear) : undefined,
      defaultMonth: body.defaultMonth ? Number(body.defaultMonth) : undefined
    });
    return sendJson(res, 200, { ok: true, events });
  }
  if (sub === 'agenda/bulk' && method === 'POST') {
    const body = await readBody(req, 1024 * 1024);
    const list = Array.isArray(body.events) ? body.events : [];
    if (!list.length) return sendJson(res, 400, { error: 'No hay eventos seleccionados' });

    const existing = await db.getAllAgenda(500);
    const seen = new Set(existing.map((e) => `${e.event_date}|${String(e.title || '').toLowerCase().trim()}`));
    let added = 0;
    let skipped = 0;
    for (const ev of list.slice(0, 250)) {
      const title = String(ev.title || '').trim().slice(0, 180);
      const eventDate = String(ev.event_date || '').trim().slice(0, 10);
      if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
        skipped++;
        continue;
      }
      const key = `${eventDate}|${title.toLowerCase()}`;
      if (seen.has(key)) {
        skipped++;
        continue;
      }
      await db.addAgenda({
        title,
        description: ev.description ? String(ev.description).trim().slice(0, 400) : null,
        event_date: eventDate,
        event_time: ev.event_time ? String(ev.event_time).trim().slice(0, 10) : null,
        location: ev.location ? String(ev.location).trim().slice(0, 160) : null,
        section: ev.section ? String(ev.section).trim().slice(0, 40) : 'cultura',
        is_demo: 0
      });
      seen.add(key);
      added++;
    }
    return sendJson(res, 200, { ok: true, added, skipped });
  }
  const agMatch = sub.match(/^agenda\/(\d+)$/);
  if (agMatch && method === 'DELETE') {
    await db.deleteAgenda(Number(agMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // ---- recetas ----
  if (sub === 'recipes' && method === 'GET') {
    const rq = parsed.searchParams;
    return sendJson(res, 200, await db.getRecipes(Number(rq.get('limit') || 50), false));
  }
  if (sub === 'recipes' && method === 'POST') {
    const body = await readBody(req);
    if (!body.title) return sendJson(res, 400, { error: 'Título obligatorio' });
    await db.addRecipe({ ...body, is_demo: 0 });
    return sendJson(res, 200, { ok: true });
  }
  const recipeMatch = sub.match(/^recipes\/(\d+)$/);
  if (recipeMatch && method === 'PATCH') {
    const body = await readBody(req);
    await db.updateRecipe(Number(recipeMatch[1]), body);
    return sendJson(res, 200, { ok: true });
  }
  if (recipeMatch && method === 'DELETE') {
    await db.deleteRecipe(Number(recipeMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // ---- comentarios (admin) ----
  if (sub === 'comments' && method === 'GET') {
    const status = (parsed.searchParams.get('status') || '').trim() || null;
    const cq = parsed.searchParams;
    return sendJson(res, 200, await db.getAllComments(Number(cq.get('limit') || 100), status));
  }
  const commentMatch = sub.match(/^comments\/(\d+)$/);
  if (commentMatch && method === 'PATCH') {
    const body = await readBody(req);
    if (body.status && !['pending', 'approved', 'rejected'].includes(body.status)) {
      return sendJson(res, 400, { error: 'Estado no válido' });
    }
    await db.updateComment(Number(commentMatch[1]), body);
    return sendJson(res, 200, { ok: true });
  }
  if (commentMatch && method === 'DELETE') {
    await db.deleteComment(Number(commentMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: 'Ruta no encontrada' });
}

/* ------------------------------------------------------------------ */
/* SEO: sitemap.xml y robots.txt                                        */
/* ------------------------------------------------------------------ */

function siteOrigin(req) {
  const host = req.headers.host || `localhost:${PORT}`;
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

async function serveSitemap(req, res) {
  const origin = siteOrigin(req);
  const [rows, sections] = await Promise.all([db.getSitemapRows(1000), db.getCategories()]);

  const urls = [
    { loc: `${origin}/`, priority: '1.0', changefreq: 'hourly' },
    { loc: `${origin}/noticias`, priority: '0.8', changefreq: 'hourly' },
    ...sections.map((s) => ({ loc: `${origin}/seccion/${s.slug}`, priority: '0.7', changefreq: 'daily' })),
    { loc: `${origin}/privacidad`, priority: '0.2', changefreq: 'monthly' },
    { loc: `${origin}/recorrido-3d`, priority: '0.5', changefreq: 'monthly' },
    { loc: `${origin}/resumen`, priority: '0.7', changefreq: 'daily' },
    { loc: `${origin}/tiempo`, priority: '0.6', changefreq: 'daily' },
    { loc: `${origin}/recetas`, priority: '0.6', changefreq: 'weekly' },
    { loc: `${origin}/aviso-legal`, priority: '0.2', changefreq: 'monthly' },
    ...rows.map((n) => ({
      loc: `${origin}/noticia/${n.slug}`,
      lastmod: (n.updated_at || '').slice(0, 10),
      priority: '0.6',
      changefreq: 'weekly'
    }))
  ];

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls
      .map(
        (u) =>
          `  <url>\n    <loc>${escapeHtml(u.loc)}</loc>\n` +
          (u.lastmod ? `    <lastmod>${u.lastmod}</lastmod>\n` : '') +
          `    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
      )
      .join('\n') +
    `\n</urlset>\n`;

  res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  res.end(xml);
}

function serveRobots(req, res) {
  const origin = siteOrigin(req);
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`);
}

let noticiaTemplateCache = null;
function getNoticiaTemplate() {
  if (!noticiaTemplateCache) {
    noticiaTemplateCache = fs.readFileSync(path.join(PUBLIC_DIR, 'noticia.html'), 'utf8');
  }
  return noticiaTemplateCache;
}

async function serveNoticiaSsr(req, res, slug) {
  const template = getNoticiaTemplate();
  const news = await db.getNewsBySlug(slug, { incrementViews: false });
  if (!news) {
    return sendHtml(res, 404, template.replace('<title>Noticia — Ayamonte.org</title>', '<title>Noticia no encontrada — Ayamonte.org</title>'));
  }

  const origin = siteOrigin(req);
  const articleUrl = `${origin}/noticia/${encodeURIComponent(news.slug)}`;
  const title = news.title || 'Noticia';
  const desc = (news.summary || news.body_excerpt || title).replace(/\s+/g, ' ').trim().slice(0, 160);
  const img = news.image_url && /^https?:\/\//i.test(news.image_url) ? news.image_url : '';
  const sectionLabel = news.primary_section === 'ayamonte' ? 'Noticias de Ayamonte' : 'Noticias comarcales';

  const ldJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: title,
    description: desc,
    datePublished: news.published_at || news.fetched_at,
    dateModified: news.updated_at || news.published_at || news.fetched_at,
    mainEntityOfPage: articleUrl,
    ...(img ? { image: [img] } : {}),
    author: { '@type': 'Organization', name: news.source_name || 'Ayamonte.org' },
    publisher: { '@type': 'Organization', name: 'Ayamonte.org', url: origin }
  }).replace(/</g, '\\u003c');

  const ssrBody = `
    <article class="article-view">
      <div class="article-head">
        <span class="kicker">${escapeHtml(sectionLabel)}</span>
        <h1 class="article-headline">${escapeHtml(title)}</h1>
        ${news.summary ? `<p class="article-lead">${escapeHtml(news.summary)}</p>` : ''}
      </div>
      ${img ? `<figure class="article-hero media is-visible"><img src="${escapeHtml(img)}" alt="${escapeHtml(title)}"></figure>` : ''}
      <div class="article-body">
        <div class="article-paragraphs"><p>${escapeHtml(news.body_excerpt || news.summary || '')}</p></div>
        ${news.url ? `<p><a href="${escapeHtml(news.url)}" rel="noopener nofollow">Leer en ${escapeHtml(news.source_name || 'la fuente original')}</a></p>` : ''}
      </div>
    </article>`;

  let html = template
    .replace('<title>Noticia — Ayamonte.org</title>', `<title>${escapeHtml(title)} — Ayamonte.org</title>`)
    .replace('<meta name="description" content="Noticia de Ayamonte.org.">', `<meta name="description" content="${escapeHtml(desc)}">`)
    .replace('<link rel="canonical" href="https://www.ayamonte.org/">', `<link rel="canonical" href="${escapeHtml(articleUrl)}">`)
    .replace('<meta property="og:url" content="https://www.ayamonte.org/">', `<meta property="og:url" content="${escapeHtml(articleUrl)}">`)
    .replace('<meta property="og:title" id="og-title" content="Noticia">', `<meta property="og:title" id="og-title" content="${escapeHtml(title)}">`)
    .replace('<meta property="og:description" id="og-desc" content="">', `<meta property="og:description" id="og-desc" content="${escapeHtml(desc)}">`)
    .replace('<meta property="og:image" id="og-image" content="">', `<meta property="og:image" id="og-image" content="${escapeHtml(img)}">`)
    .replace('</head>', `  <script type="application/ld+json">${ldJson}</script>\n</head>`)
    .replace('<div class="loading">Cargando noticia…</div>', ssrBody);

  return sendHtml(res, 200, html);
}

/* ------------------------------------------------------------------ */
/* Handler unificado (Node local + Vercel Serverless)                   */
/* ------------------------------------------------------------------ */

async function handleRequest(req, res, { serveStaticFiles = true } = {}) {
  securityHeaders(res);
  activeRequests++;
  res.on('close', () => {
    activeRequests = Math.max(0, activeRequests - 1);
  });
  if (shuttingDown) {
    sendJson(res, 503, { error: 'Servidor en cierre' });
    return;
  }

  try {
    await db.init();
    const parsed = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const routeOverride = parsed.searchParams.get('__route');
    const pathname = routeOverride || parsed.pathname;

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, parsed);
    }
    if (pathname === '/sitemap.xml') return await serveSitemap(req, res);
    if (pathname === '/robots.txt') return serveRobots(req, res);
    const noticiaMatch = pathname.match(/^\/noticia\/([^/]+)$/);
    if (noticiaMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      return await serveNoticiaSsr(req, res, decodeURIComponent(noticiaMatch[1]));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Método no permitido' });
    }
    if (!serveStaticFiles) {
      return notFound(res);
    }
    return serveStatic(req, res, pathname);
  } catch (err) {
    await db.logError('server', 'Error interno', `${req.method} ${req.url} — ${err.message}`).catch(() => {});
    if (!res.headersSent) sendJson(res, 500, { error: 'Error interno del servidor', details: err.message });
  }
}

/* ------------------------------------------------------------------ */
/* Arranque local / VPS                                                 */
/* ------------------------------------------------------------------ */

async function bootstrap() {
  await db.init();

  const demoMode = (await db.getConfig('demo_mode', '1')) === '1';
  const count = await db.countAllNews();
  if (count === 0 && demoMode) {
    const added = await db.seedDemoNews();
    console.log(`[server] Base de datos vacía: insertadas ${added} noticias de demostración.`);
  }
  if (!demoMode) {
    const removed = await db.deleteDemoNews();
    if (removed > 0) console.log(`[server] Eliminadas ${removed} noticias de demostración.`);
  }

  const server = http.createServer((req, res) => handleRequest(req, res));

  const pubMode = await db.getConfig('publication_mode', 'auto');
  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('  ┌─────────────────────────────────────────────┐');
    console.log('  │   Ayamonte.org — periódico digital          │');
    console.log(`  │   http://${HOST}:${PORT}                     │`);
    console.log(`  │   Panel admin: http://${HOST}:${PORT}/admin    │`);
    console.log('  └─────────────────────────────────────────────┘');
    console.log(`  [server] Modo publicación: ${pubMode}`);
    console.log(`  [server] Proveedor búsqueda: ${searchProvider.getProvider()} · IA: ${aiProcessor.getProvider()}`);
    console.log('');
    scheduler.start();
  });

  const shutdown = () => {
    console.log('\n[server] Cerrando...');
    shuttingDown = true;
    scheduler.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('uncaughtException', (err) => {
    db.logError('server', 'Excepción no capturada', err.stack || err.message).catch(() => {});
    console.error('[server] Excepción no capturada:', err.message);
  });
  process.on('unhandledRejection', (err) => {
    db.logError('server', 'Rechazo de promesa no capturado', String((err && err.stack) || err)).catch(() => {});
    console.error('[server] Rechazo no capturado:', err);
  });

  return server;
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('[server] Error al arrancar:', err);
    process.exit(1);
  });
}

module.exports = { handleRequest, bootstrap };

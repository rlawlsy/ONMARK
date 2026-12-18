// 선착(Seonchak) — 학생회 행사 선착순 신청 서비스. 설정은 모두 환경 변수로 받는다.
'use strict';
const http = require('http');
const crypto = require('crypto');
const { log, INSTANCE } = require('./lib/log');
const { pool, migrate } = require('./lib/db');
const cache = require('./lib/cache');
const events = require('./lib/events');
const registrations = require('./lib/registrations');
const files = require('./lib/static');

const PORT = Number(process.env.PORT || 8080);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const STATUS = { OK: 200, SOLD_OUT: 409, DUPLICATE: 409, NOT_OPEN: 403, WRONG_PIN: 403, NOT_FOUND: 404, LOCKED: 429 };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function send(res, code, body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  res.writeHead(code, {
    'content-type': 'application/json', 'cache-control': 'no-store',
    'x-instance': INSTANCE, 'x-content-type-options': 'nosniff', ...headers,
  });
  res.end(raw ? body : JSON.stringify(body));
}

async function readBody(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 10_000) throw new HttpError(413, '요청이 너무 큽니다');
  }
  let body;
  try { body = JSON.parse(data || '{}'); } catch { throw new HttpError(400, 'JSON 형식이 아닙니다'); }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'JSON 형식이 아닙니다');
  return body;
}

async function readStudent(req) {
  const { studentId, pin } = await readBody(req);
  if (!/^\d{8}$/.test(String(studentId ?? ''))) throw new HttpError(400, '학번은 숫자 8자리입니다');
  if (!/^\d{4}$/.test(String(pin ?? ''))) throw new HttpError(400, '비밀번호는 숫자 4자리입니다');
  return [String(studentId), String(pin)];
}

function requireAdmin(req) {
  const given = Buffer.from(String(req.headers['x-admin-token'] || ''));
  const want = Buffer.from(ADMIN_TOKEN);
  if (!want.length || given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    throw new HttpError(401, '관리자 토큰이 맞지 않습니다');
  }
}

// [방법, 주소, 처리]. 주소의 (\d+)는 행사 번호로 넘어간다.
const ROUTES = [
  ['GET', /^\/healthz$/, async (req, res) => send(res, 200, { ok: true, instance: INSTANCE })],
  ['GET', /^\/readyz$/, async (req, res) => {
    await pool.query('SELECT 1');
    send(res, 200, { db: 'ok', redis: cache.isReady() ? 'ok' : 'down', instance: INSTANCE });
  }],
  ['GET', /^\/api\/stats$/, async (req, res) => {
    const { cacheHit, cacheMiss } = events.stats;
    const total = cacheHit + cacheMiss;
    send(res, 200, { cacheHit, cacheMiss, hitRatio: total ? +(cacheHit / total).toFixed(4) : 0,
      cacheEnabled: cache.CACHE_ENABLED, redisGate: cache.REDIS_GATE, instance: INSTANCE });
  }],

  // 학생
  ['GET', /^\/api\/events$/, async (req, res) => {
    const r = await events.listEvents();
    send(res, 200, { events: r.events, now: Date.now() }, { 'x-cache': r.cache });
  }],
  ['POST', /^\/api\/events\/(\d{1,9})\/register$/, async (req, res, id) => {
    const result = await registrations.register(id, ...await readStudent(req));
    send(res, result === 'OK' ? 201 : STATUS[result], { result });
  }],
  ['POST', /^\/api\/events\/(\d{1,9})\/cancel$/, async (req, res, id) => {
    const r = await registrations.cancel(id, ...await readStudent(req));
    send(res, STATUS[r.result], r);
  }],
  ['POST', /^\/api\/my$/, async (req, res) => {
    const r = await registrations.findMine(...await readStudent(req));
    send(res, STATUS[r.result], r);
  }],

  // 학생회
  ['GET', /^\/api\/admin\/events$/, async (req, res) => {
    requireAdmin(req);
    send(res, 200, { events: await events.listEventsFresh(), now: Date.now() });
  }],
  ['POST', /^\/api\/admin\/events$/, async (req, res) => {
    requireAdmin(req);
    const r = await events.createEvent(await readBody(req));
    send(res, r.error ? 400 : 201, r);
  }],
  ['GET', /^\/api\/admin\/events\/(\d{1,9})\/registrations$/, async (req, res, id) => {
    requireAdmin(req);
    const r = await events.listRegistrations(id);
    send(res, r ? 200 : 404, r || { error: '없는 행사입니다' });
  }],
  ['POST', /^\/admin\/reset$/, async (req, res) => {
    requireAdmin(req);
    await events.reset(Number((await readBody(req)).seats || 300));
    send(res, 200, { reset: true });
  }],
];

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const started = Date.now();
  try {
    for (const [method, pattern, handle] of ROUTES) {
      const m = req.method === method && pathname.match(pattern);
      if (m) return await handle(req, res, Number(m[1]));
    }
    const file = req.method === 'GET' && files.find(pathname);
    if (file) return send(res, 200, file.body, file.headers);
    send(res, 404, { error: 'not_found' });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    log('request_error', { path: pathname, msg: e.message });
    send(res, 503, { error: 'unavailable' });
  } finally {
    if (Date.now() - started > 1000) log('slow_request', { path: pathname, ms: Date.now() - started });
  }
});
server.keepAliveTimeout = 65_000; // ALB idle timeout(60s)보다 길게
server.headersTimeout = 66_000;

async function start() {
  if (!registrations.hasSecret()) {
    log('config_error', { msg: 'PIN_SECRET(16자 이상)이 필요합니다' });
    process.exit(1);
  }
  for (let i = 1; ; i++) {
    try { await migrate(); break; } catch (e) {
      log('migrate_retry', { attempt: i, msg: e.message });
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  server.listen(PORT, process.env.HOST, () => log('listening', { port: PORT, cache: cache.CACHE_ENABLED, gate: cache.REDIS_GATE }));
}

process.on('SIGTERM', () => { log('sigterm'); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 10_000); });
if (require.main === module) start();
module.exports = { server };

// 온마크(Onmark) — 학생회 행사 선착순 신청 서비스. 설정은 모두 환경 변수로 받는다.
'use strict';
const http = require('http');
const crypto = require('crypto');
const { log, INSTANCE, VERSION } = require('./lib/log');
const { pool, migrate, warm } = require('./lib/db');
const cache = require('./lib/cache');
const events = require('./lib/events');
const registrations = require('./lib/registrations');
const stats = require('./lib/stats');
const files = require('./lib/static');

const PORT = Number(process.env.PORT || 8080);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const STATUS = {
  OK: 200, WAITING: 201, SOLD_OUT: 409, WAIT_FULL: 409, DUPLICATE: 409, ALREADY_WAITING: 409,
  NOT_OPEN: 403, CLOSED: 403, WRONG_PIN: 403, NOT_FOUND: 404, LOCKED: 429,
};
// 상황판 그래프에 세는 결과. 중복·오픈 전처럼 자리와 상관없는 거절은 세지 않는다.
const COUNTED = { OK: 'ok', SOLD_OUT: 'full', WAIT_FULL: 'full', WAITING: 'full' };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function send(res, code, body, headers = {}) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  res.writeHead(code, {
    'content-type': 'application/json', 'cache-control': 'no-store',
    'content-length': data.length, // 길이를 알려 주지 않으면 CloudFront가 압축하지 않는다.
    'x-instance': INSTANCE, 'x-content-type-options': 'nosniff', ...headers,
  });
  res.end(data);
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

// 신청과 대기는 결과를 초 단위로 센다.
async function apply(req, res, id, action) {
  const student = await readStudent(req);
  let r;
  try { r = await action(id, ...student); } catch (e) { stats.add(`${id}:fail`); throw e; }
  if (COUNTED[r.result]) stats.add(`${id}:${COUNTED[r.result]}`);
  send(res, r.result === 'OK' ? 201 : STATUS[r.result], r);
}

// DB가 멈춰도 상황판은 떠야 하므로 오래 기다리지 않는다.
const soon = (promise) => Promise.race([
  promise.then((value) => ({ ok: true, value }), () => ({ ok: false })),
  new Promise((r) => setTimeout(r, 1500, { ok: false })),
]);

// [방법, 주소, 처리]. 주소의 (\d+)는 행사 번호로 넘어간다.
const ROUTES = [
  ['GET', /^\/healthz$/, async (req, res) => send(res, 200, { ok: true, instance: INSTANCE, version: VERSION })],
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
    send(res, 200, { events: r.value, now: Date.now() }, { 'x-cache': r.cache });
  }],
  ['GET', /^\/api\/events\/(\d{1,9})$/, async (req, res, id) => {
    const r = await events.getEvent(id);
    if (!r.value) return send(res, 404, { error: '없는 행사입니다' });
    send(res, 200, { event: r.value, now: Date.now() }, { 'x-cache': r.cache });
  }],
  ['POST', /^\/api\/events\/(\d{1,9})\/register$/, (req, res, id) => apply(req, res, id, registrations.register)],
  ['POST', /^\/api\/events\/(\d{1,9})\/wait$/, (req, res, id) => apply(req, res, id, registrations.joinWaitlist)],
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
    const { status, ...r } = await events.createEvent(await readBody(req));
    send(res, status, r);
  }],
  ['PUT', /^\/api\/admin\/events\/(\d{1,9})$/, async (req, res, id) => {
    requireAdmin(req);
    const { status, ...r } = await events.updateEvent(id, await readBody(req));
    send(res, status, r);
  }],
  ['DELETE', /^\/api\/admin\/events\/(\d{1,9})$/, async (req, res, id) => {
    requireAdmin(req);
    const { status, ...r } = await events.removeEvent(id);
    send(res, status, r);
  }],
  ['POST', /^\/api\/admin\/events\/(\d{1,9})\/close$/, async (req, res, id) => {
    requireAdmin(req);
    const { status, ...r } = await events.setClosed(id, (await readBody(req)).closed !== false);
    send(res, status, r);
  }],
  ['GET', /^\/api\/admin\/events\/(\d{1,9})\/live$/, async (req, res, id) => {
    requireAdmin(req);
    const [db, live] = await Promise.all([soon(events.getEventFresh(id)), stats.live(id)]);
    if (db.ok && !db.value) return send(res, 404, { error: '없는 행사입니다' });
    send(res, 200, { now: Date.now(), dbOk: db.ok, event: db.value || null, ...live });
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
  const method = req.method === 'HEAD' ? 'GET' : req.method; // HEAD는 GET과 같은 답에서 내용만 뺀다(Node가 뺀다).
  const started = Date.now();
  try {
    for (const [allowed, pattern, handle] of ROUTES) {
      const m = method === allowed && pathname.match(pattern);
      if (!m) continue;
      if (pathname.startsWith('/api/events') || pathname === '/api/my') stats.add('all');
      return await handle(req, res, Number(m[1]));
    }
    const file = method === 'GET' && files.find(pathname);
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
  await warm();
  server.listen(PORT, process.env.HOST, () => log('listening', { port: PORT, cache: cache.CACHE_ENABLED, gate: cache.REDIS_GATE }));
}

process.on('SIGTERM', () => { log('sigterm'); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 10_000); });
if (require.main === module) start();
module.exports = { server };

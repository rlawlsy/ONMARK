// Redis: 행사 정보 캐시와 자리 선차감. 둘 다 DB 앞의 거름망이라 Redis가 죽으면 건너뛰고 DB로 간다.
'use strict';
const { createClient } = require('redis');
const { pool } = require('./db');
const { log } = require('./log');

const CACHE_ENABLED = process.env.CACHE_ENABLED !== 'false'; // 행사 캐시(전/후 비교용 스위치)
const REDIS_GATE = process.env.REDIS_GATE !== 'false';       // 자리 선차감(전/후 비교용 스위치)
const CACHE_TTL_SEC = Number(process.env.CACHE_TTL_SEC || 2);
const SEAT_TTL_SEC = Number(process.env.SEAT_TTL_SEC || 10); // Redis 자리 수를 DB 값으로 다시 맞추는 주기

let redis = null;
let ready = false;
if (process.env.REDIS_URL) {
  redis = createClient({
    url: process.env.REDIS_URL,
    socket: { connectTimeout: 2000, reconnectStrategy: (n) => Math.min(n * 200, 2000) },
  });
  redis.on('ready', () => { ready = true; log('redis_ready'); });
  redis.on('end', () => { ready = false; });
  redis.on('error', (e) => { ready = false; log('redis_error', { msg: e.message }); });
  redis.connect().catch((e) => log('redis_connect_fail', { msg: e.message }));
}

// 같은 것을 동시에 여럿이 찾으면 한 번만 찾아 나눠 쓴다. 값이 만료된 순간이나 오픈 순간에 모두가 DB로 몰리지 않게 한다.
const running = new Map();
function once(key, load) {
  if (!running.has(key)) running.set(key, load().finally(() => running.delete(key)));
  return running.get(key);
}

// ---------- 행사 캐시 ----------
const LIST = 'cache:events';
const eventKey = (id) => `cache:event:${id}`;
const cacheOn = () => CACHE_ENABLED && ready;

async function getJson(key) {
  if (!cacheOn()) return null;
  try {
    const hit = await redis.get(key);
    return hit ? JSON.parse(hit) : null;
  } catch (e) { log('cache_get_fail', { msg: e.message }); return null; }
}

function setJson(key, value) {
  if (cacheOn()) redis.set(key, JSON.stringify(value), { EX: CACHE_TTL_SEC }).catch(() => {});
}

// ---------- 자리 선차감 ----------
// seats:<행사>는 남은 자리, waits:<행사>는 남은 대기 자리다. 받을 수 없는 상태면 숫자 대신 그 이유
// (NOT_OPEN, CLOSED)를 넣는다. 만료되면 DB 값으로 다시 채우므로 서버가 자리를 잡은 채 죽어도
// SEAT_TTL_SEC 안에 되돌아온다. 확인과 차감은 한 번에 해야 그 사이에 키가 만료돼 만료 시간 없는
// -1이 남는 일이 없으므로 Lua로 묶는다.
const KINDS = {
  seats: { full: 'SOLD_OUT', left: 'remaining' },
  // 남은 자리도 더한다. 빈자리가 생긴 순간에 대기를 누르면 DB가 바로 신청으로 바꿔 주기 때문이다. 남은 자리만 넣으면
  // 안 된다. 마지막 자리들이 DB에 저장되는 중일 수 있어, 대기 자리가 있는데도 마감이라고 답하게 된다.
  waits: { full: 'WAIT_FULL', left: `(remaining
    + greatest(wait_limit - (SELECT count(*) FROM waitlist w WHERE w.event_id = events.id), 0))::int` },
};
const TAKE = `local v = redis.call('GET', KEYS[1])
if not v then return 'EMPTY' end
local n = tonumber(v)
if not n then return v end
if n <= 0 then return ARGV[1] end
redis.call('DECR', KEYS[1])
return 'OK'`;
const GIVE_BACK = `local v = redis.call('GET', KEYS[1])
if v and tonumber(v) then redis.call('INCR', KEYS[1]) end
return 1`;

const gateOn = () => REDIS_GATE && ready;

// DB 값으로 키를 채운다. 없는 행사면 false.
async function fill(kind, eventId) {
  const { rows } = await pool.query(
    `SELECT ${KINDS[kind].left} AS left_n, closed_at IS NOT NULL AS closed,
       ceil(extract(epoch FROM opens_at - now()) * 1000)::float8 AS wait_ms
     FROM events WHERE id=$1`, [eventId]);
  if (!rows.length) return false;
  const { left_n: left, closed, wait_ms: waitMs } = rows[0];
  const ttl = SEAT_TTL_SEC * 1000;
  // 오픈 전 표시는 오픈 시각까지만 남겨, 열리는 순간 자리 수로 바뀌게 한다.
  const [value, px] = closed ? ['CLOSED', ttl] : waitMs > 0 ? ['NOT_OPEN', Math.min(waitMs, ttl)] : [String(left), ttl];
  await redis.set(`${kind}:${eventId}`, value, { NX: true, PX: px });
  return true;
}

async function take(kind, eventId) {
  const key = `${kind}:${eventId}`;
  for (let i = 0; i < 3; i++) {
    const r = await redis.eval(TAKE, { keys: [key], arguments: [KINDS[kind].full] });
    if (r !== 'EMPTY') return r;
    if (!await once(key, () => fill(kind, eventId))) return 'NOT_FOUND';
  }
  return 'OK'; // 키가 계속 비면 DB 판정에 맡긴다.
}

async function giveBack(kind, eventId) {
  // 실패해도 자리는 SEAT_TTL_SEC 안에 DB 값으로 맞춰진다.
  await redis.eval(GIVE_BACK, { keys: [`${kind}:${eventId}`] }).catch((e) => log('give_back_fail', { msg: e.message }));
}

// 행사를 고쳤을 때 예전 값이 남지 않게 지운다. 실패해도 모두 만료 시간이 있어 곧 사라진다.
async function dropEvent(id) {
  if (!ready) return;
  await redis.del([LIST, eventKey(id), `seats:${id}`, `waits:${id}`]).catch((e) => log('cache_del_fail', { msg: e.message }));
}

async function dropAll() {
  if (!ready) return;
  const found = await Promise.all(['seats:*', 'waits:*', 'cache:event:*'].map((p) => redis.keys(p)));
  await redis.del([LIST, ...found.flat()]);
}

module.exports = {
  CACHE_ENABLED, REDIS_GATE, KINDS, LIST, eventKey, client: () => redis, isReady: () => ready,
  getJson, setJson, once, gateOn, take, giveBack, dropEvent, dropAll,
};

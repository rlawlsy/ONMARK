// Redis: 행사 목록 캐시와 좌석 선차감. 둘 다 DB 앞의 거름망이라 Redis가 죽으면 건너뛰고 DB로 간다.
'use strict';
const { createClient } = require('redis');
const { pool } = require('./db');
const { log } = require('./log');

const CACHE_ENABLED = process.env.CACHE_ENABLED !== 'false'; // 목록 캐시(전/후 비교용 스위치)
const REDIS_GATE = process.env.REDIS_GATE !== 'false';       // 좌석 선차감(전/후 비교용 스위치)
const CACHE_TTL_SEC = Number(process.env.CACHE_TTL_SEC || 2);
const SEAT_TTL_SEC = Number(process.env.SEAT_TTL_SEC || 10); // Redis 좌석 수를 DB 값으로 다시 맞추는 주기
const LIST_KEY = 'cache:events';
const seatKey = (eventId) => `seats:${eventId}`;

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

// ---------- 목록 캐시 ----------
const listOn = () => CACHE_ENABLED && ready;

async function getList() {
  if (!listOn()) return null;
  try {
    const hit = await redis.get(LIST_KEY);
    return hit ? JSON.parse(hit) : null;
  } catch (e) { log('cache_get_fail', { msg: e.message }); return null; }
}

function setList(events) {
  if (listOn()) redis.set(LIST_KEY, JSON.stringify(events), { EX: CACHE_TTL_SEC }).catch(() => {});
}

async function dropList() {
  if (ready) await redis.del(LIST_KEY).catch((e) => log('cache_del_fail', { msg: e.message }));
}

// ---------- 좌석 선차감 ----------
// seats:<행사> 값은 남은 자리 수 또는 'closed'(오픈 전)이고, 만료되면 DB 값으로 다시 채운다.
// 그래서 서버가 자리를 잡은 채 죽어도 SEAT_TTL_SEC 안에 되돌아온다. 확인과 차감은 한 번에 해야
// 그 사이에 키가 만료돼 만료 시간 없는 -1이 남는 일이 없으므로 Lua로 묶는다.
const TAKE = `local v = redis.call('GET', KEYS[1])
if not v then return 'EMPTY' end
if v == 'closed' then return 'NOT_OPEN' end
if tonumber(v) <= 0 then return 'SOLD_OUT' end
redis.call('DECR', KEYS[1])
return 'OK'`;
const GIVE_BACK = `local v = redis.call('GET', KEYS[1])
if v and tonumber(v) then redis.call('INCR', KEYS[1]) end
return 1`;

const gateOn = () => REDIS_GATE && ready;

async function takeSeat(eventId) {
  const key = seatKey(eventId);
  for (let i = 0; i < 3; i++) {
    const r = await redis.eval(TAKE, { keys: [key] });
    if (r !== 'EMPTY') return r;
    const { rows } = await pool.query(
      `SELECT remaining, ceil(extract(epoch FROM opens_at - now()) * 1000)::float8 AS wait_ms
       FROM events WHERE id=$1`, [eventId]);
    if (!rows.length) return 'NOT_FOUND';
    const { remaining, wait_ms: waitMs } = rows[0];
    const ttl = SEAT_TTL_SEC * 1000;
    // 오픈 전이면 'closed'를 오픈 시각까지만 남겨, 열리는 순간 자리 수로 바뀌게 한다.
    if (waitMs > 0) await redis.set(key, 'closed', { NX: true, PX: Math.min(waitMs, ttl) });
    else await redis.set(key, String(remaining), { NX: true, PX: ttl });
  }
  return 'OK'; // 키가 계속 비면 DB 판정에 맡긴다.
}

async function giveBackSeat(eventId) {
  // 실패해도 자리는 SEAT_TTL_SEC 안에 DB 값으로 맞춰진다.
  await redis.eval(GIVE_BACK, { keys: [seatKey(eventId)] }).catch((e) => log('give_back_fail', { msg: e.message }));
}

async function dropAll() {
  if (!ready) return;
  const keys = await redis.keys('seats:*');
  if (keys.length) await redis.del(keys);
  await redis.del(LIST_KEY);
}

module.exports = {
  CACHE_ENABLED, REDIS_GATE, isReady: () => ready,
  getList, setList, dropList, gateOn, takeSeat, giveBackSeat, dropAll,
};

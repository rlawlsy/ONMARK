// 오픈 상황판에 쓰는 초 단위 집계와 서버 생존 신호. 서버마다 1초에 한 번 Redis에 모은다.
// 신청을 처리하는 길에서는 메모리의 숫자만 올리므로, Redis가 느려도 신청이 늦어지지 않는다.
'use strict';
const cache = require('./cache');
const { log, INSTANCE, VERSION } = require('./log');

const KEEP_SEC = 60;
const ALIVE_MS = 3000;
const FORGET_MS = 600_000;
const SERVERS = 'servers';

const own = new Map(); // 초 → { 항목: 개수 }. 이 서버 것만. Redis가 없을 때 대신 보여 준다.
const unsent = new Map();

function bump(map, sec, field) {
  const b = map.get(sec) || {};
  b[field] = (b[field] || 0) + 1;
  map.set(sec, b);
}

function add(field) {
  const sec = Math.floor(Date.now() / 1000);
  bump(own, sec, field);
  bump(unsent, sec, field);
}

async function flush() {
  const now = Date.now();
  const sec = Math.floor(now / 1000);
  for (const s of own.keys()) if (s < sec - KEEP_SEC - 5) own.delete(s);
  const batch = [...unsent];
  unsent.clear();
  if (!cache.isReady()) return;
  const m = cache.client().multi();
  for (const [s, fields] of batch) {
    for (const [f, n] of Object.entries(fields)) m.hIncrBy(`stat:${s}`, f, n);
    m.expire(`stat:${s}`, KEEP_SEC * 2);
  }
  m.zAdd(SERVERS, { score: now, value: INSTANCE });
  m.zRemRangeByScore(SERVERS, 0, now - FORGET_MS);
  m.set(`load:${INSTANCE}`, `${own.get(sec - 1)?.all || 0} ${VERSION}`, { EX: 5 });
  await m.exec().catch((e) => log('stats_flush_fail', { msg: e.message }));
}
setInterval(flush, 1000).unref();

// 최근 60초의 신청 결과와 서버 상태. 마지막 1초는 아직 덜 모였을 수 있어 뺀다.
async function live(eventId) {
  const now = Date.now();
  const end = Math.floor(now / 1000) - 2;
  const secs = Array.from({ length: KEEP_SEC }, (_, i) => end - KEEP_SEC + 1 + i);
  let buckets = secs.map((s) => own.get(s) || {});
  let servers = [{ id: INSTANCE, alive: true, lastSeenMs: 0, load: own.get(end)?.all || 0, version: VERSION }];
  let shared = false; // false면 이 서버가 처리한 것만 센 값이다.
  if (cache.isReady()) {
    try {
      const r = cache.client();
      const m = r.multi();
      for (const s of secs) m.hGetAll(`stat:${s}`);
      const [all, seen] = await Promise.all([m.exec(), r.zRangeWithScores(SERVERS, 0, -1)]);
      const loads = seen.length ? await r.mGet(seen.map((x) => `load:${x.value}`)) : [];
      buckets = all;
      servers = seen.map((x, i) => {
        const age = Math.max(now - x.score, 0);
        const alive = age < ALIVE_MS;
        const [load, version = ''] = (loads[i] || '0').split(' ');
        return { id: x.value, alive, lastSeenMs: age, load: alive ? Number(load) : 0, version };
      }).sort((a, b) => a.id.localeCompare(b.id));
      shared = true;
    } catch (e) { log('stats_read_fail', { msg: e.message }); }
  }
  const n = (b, k) => Number(b[`${eventId}:${k}`] || 0);
  return {
    shared, servers,
    seconds: secs.map((s, i) => ({ t: s * 1000, ok: n(buckets[i], 'ok'), full: n(buckets[i], 'full'), fail: n(buckets[i], 'fail') })),
  };
}

module.exports = { add, live };

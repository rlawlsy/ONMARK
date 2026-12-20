// DB·Redis 장애와 서버 중단 뒤에도 남은 자리가 사라지지 않는지 본다.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFile } = require('child_process');
const { setup, sid, sleep, tally, until } = require('./support/harness');

const SEAT_TTL_SEC = 2;
let env; let app;
before(async () => { env = await setup(2); app = await env.startApp({ SEAT_TTL_SEC: String(SEAT_TTL_SEC) }); });
after(() => env.close());

const many = (ev, from, n) => Promise.all(Array.from({ length: n }, (_, i) => app.register(ev, sid(from + i))));

test('DB가 끊긴 동안 실패한 신청은 자리를 없애지 않는다', async () => {
  const ev = await env.createEvent(10);
  assert.deepEqual(tally(await many(ev, 0, 2)), { OK: 2 });

  env.dbProxy.cut();
  const during = await many(ev, 100, 5);
  env.dbProxy.restore();
  assert.deepEqual(during.map((r) => r.status), [503, 503, 503, 503, 503]);
  await until(app.ready, 10_000, 'DB 복구 뒤 앱이 돌아오지 않음');

  assert.deepEqual(tally(await many(ev, 200, 20)), { OK: 8, SOLD_OUT: 12 });
  assert.deepEqual(await env.state(ev), { remaining: 0, taken: 10 });
});

test('서버가 자리를 잡아 둔 채 죽어도 잠시 뒤 DB 기준으로 되돌아온다', async () => {
  const ev = await env.createEvent(10);
  assert.deepEqual(tally(await many(ev, 0, 1)), { OK: 1 });
  // 자리 9개를 잡은 서버가 DB에 쓰기 전에 죽은 상태: Redis만 0이고 DB에는 9자리가 남아 있다.
  for (let i = 0; i < 9; i++) await env.redis.decr(`seats:${ev}`);
  assert.equal(await env.redis.get(`seats:${ev}`), '0');

  await sleep(SEAT_TTL_SEC * 1000 + 300);
  assert.deepEqual(tally(await many(ev, 100, 12)), { OK: 9, SOLD_OUT: 3 });
  assert.deepEqual(await env.state(ev), { remaining: 0, taken: 10 });
});

test('Redis가 끊겨도 DB만으로 신청을 받고 정원을 지킨다', async () => {
  const ev = await env.createEvent(10);
  assert.deepEqual(tally(await many(ev, 0, 1)), { OK: 1 });
  env.redisProxy.cut();
  try {
    assert.deepEqual(tally(await many(ev, 100, 20)), { OK: 9, SOLD_OUT: 11 });
  } finally { env.redisProxy.restore(); }
  assert.deepEqual(await env.state(ev), { remaining: 0, taken: 10 });
});

test('DB가 멈춘 동안에도 행사 화면은 마지막 값으로 뜨고, 돌아오면 새 값으로 바뀐다', async () => {
  const ev = await env.createEvent(10);
  const view = async () => {
    const r = await fetch(`${app.base}/api/events/${ev}`);
    return { status: r.status, cache: r.headers.get('x-cache'), remaining: (await r.json()).event?.remaining };
  };
  assert.equal((await view()).remaining, 10);
  env.dbProxy.cut();
  try {
    await sleep(2300); // Redis에 둔 값(2초)까지 만료된 뒤
    const during = await Promise.all(Array.from({ length: 10 }, view));
    assert.deepEqual(during, Array(10).fill({ status: 200, cache: 'STALE', remaining: 10 }));
  } finally { env.dbProxy.restore(); }
  await until(app.ready, 10_000, 'DB 복구 뒤 앱이 돌아오지 않음');
  assert.deepEqual(tally(await many(ev, 0, 3)), { OK: 3 });
  await until(async () => (await view()).remaining === 7, 8000, '복구 뒤에도 예전 값을 보여 줌');
});

// 연결 하나로 거래를 시작한 뒤 그 연결을 밖에서 끊는 것은 HTTP로 시점을 맞출 수 없어 lib/db를 직접 쓴다.
test('거래 도중 DB 연결이 끊겨도 서버는 죽지 않고, 멈춘 거래의 잠금은 DB가 푼다', async () => {
  const out = await new Promise((ok) => {
    execFile(process.execPath, [path.join(__dirname, 'support', 'tx-cut.js')], { env: { ...process.env, ...env.dbEnv } },
      (error, stdout) => ok({ code: error?.code ?? 0, last: stdout.trim().split('\n').pop() }));
  });
  assert.deepEqual(out, { code: 0, last: 'SURVIVED 5s' });
});

test('켜질 때 DB 연결을 미리 열어 두고, 쉬어도 닫지 않는다', async () => {
  const open = async () => (await env.db.query(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'fresh'")).rows[0].n;
  await env.startApp({ PGAPPNAME: 'fresh', DB_POOL: '4' });
  assert.equal(await open(), 4);
  await sleep(11_000); // pg의 기본값은 10초 쉬면 닫는다
  assert.equal(await open(), 4);
});

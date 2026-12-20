// 대기 순번: 자리가 나면 먼저 줄 선 사람부터 확정되고, 신청·취소가 겹쳐도 자리 수가 맞는지 본다.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, sid, sleep, tally, until } = require('./support/harness');

let env; let a; let b;
before(async () => {
  env = await setup(7);
  a = await env.startApp({ PIN_MAX_FAILS: '100000' });
  b = await env.startApp({ PIN_MAX_FAILS: '100000', REDIS_GATE: 'false' }); // 한 대는 Redis를 거치지 않는다
});
after(() => env.close());

const ids = async (table, ev) =>
  (await env.db.query(`SELECT student_id FROM ${table} WHERE event_id=$1 ORDER BY id`, [ev])).rows.map((r) => r.student_id);

// 대기자가 있으면 남은 자리는 0이고, 남은 자리 + 신청자 = 정원이어야 한다.
async function checkSeats(ev) {
  const { rows: [r] } = await env.db.query(
    `SELECT capacity, remaining, (SELECT count(*)::int FROM registrations WHERE event_id=e.id) AS taken,
       (SELECT count(*)::int FROM waitlist WHERE event_id=e.id) AS waiting FROM events e WHERE id=$1`, [ev]);
  assert.equal(r.remaining + r.taken, r.capacity, JSON.stringify(r));
  assert.ok(r.waiting === 0 || r.remaining === 0, JSON.stringify(r));
  return r;
}

test('매진 뒤 줄을 서고, 취소가 나오면 맨 앞 사람이 새 번호로 확정된다', async () => {
  const ev = await env.createEvent(1, -1000, 2);
  assert.deepEqual((await a.register(ev, sid(1))).body, { result: 'OK', ticketNo: 1 });
  assert.deepEqual((await a.wait(ev, sid(2))).body, { result: 'WAITING', position: 1 });
  assert.deepEqual((await b.wait(ev, sid(3))).body, { result: 'WAITING', position: 2 });
  assert.equal((await a.wait(ev, sid(4))).body.result, 'WAIT_FULL');
  assert.equal((await b.wait(ev, sid(4))).body.result, 'WAIT_FULL');

  await a.cancel(ev, sid(1));
  const [two] = (await a.mine(sid(2))).body.registrations;
  assert.deepEqual([two.status, two.ticketNo], ['CONFIRMED', 2]);
  const [three] = (await a.mine(sid(3))).body.registrations;
  assert.deepEqual([three.status, three.position], ['WAITING', 1]);
  // 대기 자리가 하나 비었으니 다시 줄을 설 수 있고, 신청은 여전히 매진이다.
  assert.deepEqual((await a.wait(ev, sid(4))).body, { result: 'WAITING', position: 2 });
  assert.equal((await a.register(ev, sid(5))).body.result, 'SOLD_OUT');
  await checkSeats(ev);
});

test('이미 신청했거나 줄을 선 사람은 다시 설 수 없고, 대기도 취소할 수 있다', async () => {
  const ev = await env.createEvent(1, -1000, 5);
  await a.register(ev, sid(1));
  assert.equal((await a.wait(ev, sid(1))).body.result, 'DUPLICATE');
  await a.wait(ev, sid(2));
  assert.equal((await a.wait(ev, sid(2))).body.result, 'ALREADY_WAITING');
  assert.equal((await a.cancel(ev, sid(2), '9999')).body.result, 'WRONG_PIN');
  assert.equal((await a.cancel(ev, sid(2))).body.result, 'OK');
  assert.deepEqual(await ids('waitlist', ev), []);
  assert.equal((await checkSeats(ev)).taken, 1);
});

test('자리가 남아 있을 때 대기를 누르면 바로 신청된다', async () => {
  for (const app of [a, b]) {
    const ev = await env.createEvent(1, -1000, 1);
    assert.deepEqual((await app.wait(ev, sid(1))).body, { result: 'OK', ticketNo: 1 });
    assert.equal((await app.register(ev, sid(2))).body.result, 'SOLD_OUT');
    await checkSeats(ev);
  }
});

test('100명이 동시에 줄을 서도 정한 인원만 서고, 순번이 겹치지 않는다', async () => {
  const ev = await env.createEvent(1, -1000, 30);
  await a.register(ev, sid(0));
  const r = await Promise.all(Array.from({ length: 100 }, (_, i) => [a, b][i % 2].wait(ev, sid(1 + i))));
  assert.deepEqual(tally(r), { WAITING: 30, WAIT_FULL: 70 });
  const positions = r.map((x) => x.body.position).filter(Boolean).sort((x, y) => x - y);
  assert.deepEqual(positions, Array.from({ length: 30 }, (_, i) => i + 1));
});

test('10명이 동시에 취소하면 앞에서부터 10명이 확정된다', async () => {
  const ev = await env.createEvent(10, -1000, 20);
  await Promise.all(Array.from({ length: 10 }, (_, i) => a.register(ev, sid(i))));
  for (let i = 0; i < 15; i++) await a.wait(ev, sid(100 + i));
  await Promise.all(Array.from({ length: 10 }, (_, i) => [a, b][i % 2].cancel(ev, sid(i))));
  assert.deepEqual((await ids('registrations', ev)), Array.from({ length: 10 }, (_, i) => sid(100 + i)));
  assert.deepEqual((await ids('waitlist', ev)), Array.from({ length: 5 }, (_, i) => sid(110 + i)));
  assert.equal((await checkSeats(ev)).remaining, 0);
});

test('신청·대기·취소·정원 변경이 뒤섞여도 오류 없이 규칙이 지켜진다', async () => {
  const ev = await env.createEvent(8, -1000, 10);
  const opensAt = new Date(Date.now() - 1000).toISOString();
  const jobs = Array.from({ length: 240 }, (_, i) => {
    const app = [a, b][i % 2];
    const who = sid(i * 7 % 30);
    if (i % 40 === 39) return app.admin(`/events/${ev}`, { title: '섞기', capacity: 8 + (i % 5), waitLimit: 10, opensAt }, 'PUT');
    return [app.register, app.wait, app.cancel][i % 3](ev, who);
  });
  const statuses = (await Promise.all(jobs)).map((r) => r.status);
  assert.deepEqual(statuses.filter((s) => s >= 500), []);
  await checkSeats(ev);
  const { rows } = await env.db.query('SELECT count(*)::int AS n, count(DISTINCT ticket_no)::int AS d FROM registrations WHERE event_id=$1', [ev]);
  assert.equal(rows[0].n, rows[0].d);
});

test('마지막 자리가 저장되는 중에 대기를 눌러도 대기 자리를 모두 쓴다', async () => {
  const ev = await env.createEvent(1, -1000, 3);
  const lock = await env.db.connect(); // DB 저장이 밀린 상태를 만든다: 행사 줄을 잠가 아무도 저장하지 못하게 한다
  let last; let waits;
  try {
    await lock.query('BEGIN');
    await lock.query('SELECT 1 FROM events WHERE id=$1 FOR UPDATE', [ev]);
    last = a.register(ev, sid(1));
    await until(async () => (await env.redis.get(`seats:${ev}`)) === '0', 5000, '자리가 잡히지 않음');
    assert.equal((await a.register(ev, sid(2))).body.result, 'SOLD_OUT'); // DB에는 아직 한 자리가 남아 있다
    waits = [2, 3, 4].map((n) => a.wait(ev, sid(n)));
    await sleep(300);
  } finally { await lock.query('COMMIT'); lock.release(); }
  assert.equal((await last).body.result, 'OK');
  assert.deepEqual(tally(await Promise.all(waits)), { WAITING: 3 });
  assert.equal((await a.wait(ev, sid(5))).body.result, 'WAIT_FULL');
  await checkSeats(ev);
});

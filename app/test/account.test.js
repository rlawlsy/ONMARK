// 내 신청 확인·취소, 비밀번호 대입 막기, 학생회 기능을 본다.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { setup, sid, sleep, tally } = require('./support/harness');

const PIN_WINDOW_SEC = 3;
let env; let app; let loose;
before(async () => {
  env = await setup(4);
  app = await env.startApp({ PIN_WINDOW_SEC: String(PIN_WINDOW_SEC), CACHE_ENABLED: 'false' });
  loose = await env.startApp({ PIN_MAX_FAILS: '100000' }); // 취소가 몰리는 시험에서 횟수 제한에 걸리지 않게
});
after(() => env.close());

test('비밀번호가 맞는 신청만 보이고, 비밀번호는 그대로 저장되지 않는다', async () => {
  const [e1, e2] = [await env.createEvent(5), await env.createEvent(5)];
  await app.register(e1, sid(1), '1111');
  await app.register(e2, sid(1), '2222');
  const r = await app.mine(sid(1), '1111');
  assert.deepEqual(r.body.registrations.map((x) => x.eventId), [e1]);
  assert.deepEqual(Object.keys(r.body.registrations[0]).sort(), ['createdAt', 'eventId', 'heldAt', 'place', 'position', 'status', 'ticketNo', 'title']);
  assert.deepEqual((await app.mine(sid(1), '9999')).body, { result: 'WRONG_PIN' });
  const { rows } = await env.db.query('SELECT pin_hash FROM registrations WHERE student_id=$1', [sid(1)]);
  for (const { pin_hash: h } of rows) assert.match(h, /^[0-9a-f]{64}$/);
});

test('취소하면 자리가 돌아와 다음 사람이 신청할 수 있고, 비밀번호가 틀리면 취소되지 않는다', async () => {
  const ev = await env.createEvent(1);
  assert.equal((await app.register(ev, sid(2), '1111')).status, 201);
  assert.equal((await app.register(ev, sid(3))).body.result, 'SOLD_OUT');
  assert.equal((await app.cancel(ev, sid(2), '9999')).body.result, 'WRONG_PIN');
  assert.deepEqual(await env.state(ev), { remaining: 0, taken: 1 });
  assert.equal((await app.cancel(ev, sid(2), '1111')).body.result, 'OK');
  assert.equal((await app.register(ev, sid(3))).status, 201);
  assert.deepEqual(await env.state(ev), { remaining: 0, taken: 1 });
});

test('취소를 동시에 10번 보내도 자리는 하나만 늘어난다', async () => {
  const ev = await env.createEvent(5);
  await loose.register(ev, sid(4));
  await Promise.all(Array.from({ length: 10 }, () => loose.cancel(ev, sid(4))));
  assert.deepEqual(await env.state(ev), { remaining: 5, taken: 0 });
});

test('같은 학번의 신청과 취소가 뒤섞여도 오류 없이 자리 수가 맞는다', async () => {
  const ev = await env.createEvent(20);
  const jobs = Array.from({ length: 120 }, (_, i) => (i % 2 ? loose.cancel : loose.register)(ev, sid(10 + (i % 3))));
  const results = tally(await Promise.all(jobs));
  assert.equal(results['HTTP 503'], undefined, JSON.stringify(results));
  const { remaining, taken } = await env.state(ev);
  assert.equal(remaining, 20 - taken);
});

test('비밀번호를 한꺼번에 50개 넣어 봐도 5번까지만 확인하고, 시간이 지나면 풀린다', async () => {
  const ev = await env.createEvent(5);
  await app.register(ev, sid(5), '7777');
  const guesses = await Promise.all(Array.from({ length: 50 }, (_, i) => app.cancel(ev, sid(5), String(1000 + i))));
  assert.deepEqual(tally(guesses), { WRONG_PIN: 5, LOCKED: 45 });
  const locked = await app.cancel(ev, sid(5), '7777');
  assert.equal(locked.status, 429);
  assert.ok(locked.body.retryAfterSec >= 1 && locked.body.retryAfterSec <= PIN_WINDOW_SEC);
  await sleep(PIN_WINDOW_SEC * 1000 + 200);
  assert.equal((await app.cancel(ev, sid(5), '7777')).body.result, 'OK');
});

test('아는 비밀번호를 중간에 넣어도 틀린 횟수는 지워지지 않는다', async () => {
  const ev = await env.createEvent(5);
  await app.register(ev, sid(6), '7777');
  const seen = [];
  for (let i = 0; i < 7; i++) {
    seen.push((await app.mine(sid(6), String(1000 + i))).body.result);
    await app.mine(sid(6), '7777');
  }
  assert.deepEqual(seen, [...Array(5).fill('WRONG_PIN'), 'LOCKED', 'LOCKED']);
});

test('학생회 기능은 토큰이 없으면 401', async () => {
  for (const [method, url] of [['GET', '/api/admin/events'], ['POST', '/api/admin/events'], ['GET', '/api/admin/events/1/registrations']]) {
    for (const headers of [{}, { 'x-admin-token': 'wrong-toke' }]) assert.equal((await fetch(app.base + url, { method, headers })).status, 401);
  }
});

test('행사를 만들면 목록에 바로 보이고, 명단은 신청한 순서대로 나온다', async () => {
  await (await fetch(`${loose.base}/api/events`)).json(); // 목록 캐시를 채워 둔다
  const made = await loose.admin('/events', { title: ' 겨울 엠티 ', capacity: 3, opensAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(made.status, 201);
  const { id } = made.body.event;
  const list = await (await fetch(`${loose.base}/api/events`)).json();
  assert.equal(list.events.find((e) => e.id === id).title, '겨울 엠티');
  for (const n of [32, 31]) await loose.register(id, sid(n));
  const r = await loose.admin(`/events/${id}/registrations`);
  assert.deepEqual(r.body.registrations.map((x) => x.studentId), [sid(32), sid(31)]);
  assert.equal((await loose.admin('/events/999999/registrations')).status, 404);
});

test('행사 입력이 잘못되면 400', async () => {
  const ok = { title: '행사', capacity: 10, opensAt: new Date().toISOString() };
  for (const bad of [{ title: ' ' }, { title: 'ㄱ'.repeat(61) }, { capacity: 0 }, { capacity: 1.5 }, { capacity: '10' }, { opensAt: '내일' }, { opensAt: null }]) {
    assert.equal((await app.admin('/events', { ...ok, ...bad })).status, 400, JSON.stringify(bad));
  }
});

test('깨진 JSON은 400, 화면 폴더 밖 파일은 404', async () => {
  assert.equal((await fetch(`${app.base}/api/my`, { method: 'POST', body: '{' })).status, 400);
  for (const p of ['/server.js', '/..%2fserver.js', '/assets/..%2f..%2fpackage.json']) assert.equal((await fetch(app.base + p)).status, 404);
});

test('PIN_SECRET이 없으면 서버가 시작하지 않는다', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PIN_SECRET: '' }, timeout: 10_000 });
  assert.equal(r.status, 1);
});

test('응답에 길이를 적어 CloudFront가 압축할 수 있게 하고, HEAD에는 내용 없이 같은 답을 한다', async () => {
  const get = await fetch(`${app.base}/api/events`);
  assert.equal(Number(get.headers.get('content-length')), (await get.arrayBuffer()).byteLength);
  const head = await fetch(`${app.base}/healthz`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.ok(Number(head.headers.get('content-length')) > 0);
  assert.equal(await head.text(), '');
});

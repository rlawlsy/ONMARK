// 행사 수정·마감·삭제와 오픈 상황판
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, sid, until, tally } = require('./support/harness');

let env; let a; let b;
before(async () => {
  env = await setup(0);
  process.env.APP_VERSION = 'v-test';
  a = await env.startApp();
  b = await env.startApp();
});
after(() => env.close());

const body = (over = {}) => ({ title: '엠티', capacity: 5, opensAt: new Date(Date.now() - 1000).toISOString(), ...over });
const make = async (over) => (await a.admin('/events', body(over))).body.event;

test('행사 페이지에 장소·날짜·설명이 나오고, 고치면 다른 서버에서도 바로 바뀐다', async () => {
  const heldAt = '2027-01-10T09:00:00.000Z';
  const ev = await make({ place: '가평', description: '1박 2일', heldAt, waitLimit: 3 });
  const read = async (app) => (await (await fetch(`${app.base}/api/events/${ev.id}`)).json()).event;
  assert.deepEqual((({ place, description, heldAt: h, waitLimit }) => [place, description, h, waitLimit])(await read(b)), ['가평', '1박 2일', heldAt, 3]);
  const r = await a.admin(`/events/${ev.id}`, body({ title: '겨울 엠티', place: '양평' }), 'PUT');
  assert.equal(r.status, 200);
  assert.deepEqual((({ title, place, heldAt: h }) => [title, place, h])(await read(b)), ['겨울 엠티', '양평', null]);
  const list = await (await fetch(`${b.base}/api/events`)).json();
  assert.equal('description' in list.events[0], false);
  assert.equal((await fetch(`${a.base}/api/events/999999`)).status, 404);
});

test('정원은 신청한 사람보다 줄일 수 없고, 늘리면 대기자부터 확정된다', async () => {
  const ev = await make({ capacity: 3, waitLimit: 5 });
  for (let i = 0; i < 3; i++) await a.register(ev.id, sid(i));
  for (let i = 10; i < 12; i++) await a.wait(ev.id, sid(i));
  const less = await a.admin(`/events/${ev.id}`, body({ capacity: 2 }), 'PUT');
  assert.deepEqual([less.status, less.body.error], [409, '이미 3명이 신청해 정원을 그보다 줄일 수 없습니다']);
  const more = await a.admin(`/events/${ev.id}`, body({ capacity: 6, waitLimit: 5 }), 'PUT');
  assert.deepEqual([more.body.event.remaining, more.body.event.waiting], [1, 0]);
  const { body: list } = await a.admin(`/events/${ev.id}/registrations`);
  assert.deepEqual(list.registrations.map((r) => [r.ticketNo, r.studentId]), [[1, sid(0)], [2, sid(1)], [3, sid(2)], [4, sid(10)], [5, sid(11)]]);
  assert.equal((await b.register(ev.id, sid(20))).status, 201);
  assert.equal((await b.register(ev.id, sid(21))).body.result, 'SOLD_OUT');
});

test('일찍 마감하면 신청과 대기를 받지 않고, 다시 열 수 있다', async () => {
  const ev = await make({ waitLimit: 5 });
  await a.register(ev.id, sid(1));
  assert.ok((await a.admin(`/events/${ev.id}/close`, { closed: true })).body.event.closedAt);
  for (const app of [a, b]) {
    assert.deepEqual(tally([await app.register(ev.id, sid(2)), await app.wait(ev.id, sid(2))]), { CLOSED: 2 });
  }
  assert.equal((await a.cancel(ev.id, sid(1))).body.result, 'OK');
  await a.admin(`/events/${ev.id}/close`, { closed: false });
  assert.equal((await b.register(ev.id, sid(2))).status, 201);
});

test('신청자가 없는 행사만 지울 수 있다', async () => {
  const ev = await make();
  await a.register(ev.id, sid(1));
  assert.equal((await a.admin(`/events/${ev.id}`, undefined, 'DELETE')).status, 409);
  await a.cancel(ev.id, sid(1));
  assert.equal((await a.admin(`/events/${ev.id}`, undefined, 'DELETE')).status, 200);
  assert.equal((await a.admin(`/events/${ev.id}`, undefined, 'DELETE')).status, 404);
  assert.equal((await b.register(ev.id, sid(2))).body.result, 'NOT_FOUND');
});

test('상황판은 두 서버의 결과를 합쳐 보여 주고, 서버가 멈추면 알린다', async () => {
  const ev = await make({ capacity: 4 });
  const c = await env.startApp(); // 이 시험에서 멈출 서버
  await Promise.all(Array.from({ length: 10 }, (_, i) => [a, b][i % 2].register(ev.id, sid(i))));
  const live = async () => (await a.admin(`/events/${ev.id}/live`)).body;
  const sum = (d, k) => d.seconds.reduce((n, s) => n + s[k], 0);
  await until(async () => { const d = await live(); return sum(d, 'ok') === 4 && sum(d, 'full') === 6; }, 8000, '집계가 맞지 않음');
  const before = await live();
  assert.equal(before.seconds.length, 60);
  assert.equal(before.shared, true);
  assert.equal(before.event.remaining, 0);
  assert.deepEqual(before.servers.map((s) => [s.alive, s.version]), Array(3).fill([true, 'v-test']));

  c.child.kill('SIGKILL');
  await until(async () => (await live()).servers.filter((s) => !s.alive).length === 1, 8000, '멈춘 서버를 알아채지 못함');
  assert.deepEqual((await live()).servers.map((s) => [s.id, s.alive]), [['app-1', true], ['app-2', true], ['app-3', false]]);
});

test('DB가 끊겨도 상황판은 뜨고, 실패한 신청을 오류로 센다', async () => {
  const ev = await make();
  env.dbProxy.cut();
  try {
    assert.equal((await a.register(ev.id, sid(1))).status, 503);
    await until(async () => {
      const { status, body: d } = await a.admin(`/events/${ev.id}/live`);
      return status === 200 && d.dbOk === false && d.seconds.some((s) => s.fail > 0);
    }, 8000, '상황판이 DB 장애를 보여 주지 않음');
  } finally { env.dbProxy.restore(); }
  await until(async () => (await a.admin(`/events/${ev.id}/live`)).body.dbOk === true, 8000, 'DB 복구를 알아채지 못함');
});

test('수정·마감·삭제·상황판도 토큰이 없으면 401', async () => {
  for (const [method, path] of [['PUT', ''], ['DELETE', ''], ['POST', '/close'], ['GET', '/live']]) {
    assert.equal((await fetch(`${a.base}/api/admin/events/1${path}`, { method })).status, 401);
  }
});

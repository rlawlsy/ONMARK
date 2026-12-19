// 학생회 화면: 들어가기, 행사 만들기·수정·마감·삭제, 명단, CSV, 상황판
'use strict';
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { setup, sid, until } = require('../../test/support/harness');
const { openBrowser } = require('./browser.cjs');

let env; let app; let b;
before(async () => { env = await setup(6); [app, b] = await Promise.all([env.startApp(), openBrowser()]); });
after(async () => { await b.close(); await env.close(); });

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const card = (page, title) => page.locator('.event', { hasText: title });
async function enter(opt) {
  const page = await b.open(`${app.base}/admin`, opt);
  await page.getByLabel('관리자 토큰').fill('test-token');
  await button(page, '들어가기').click();
  await button(page, '행사 만들기').waitFor();
  return page;
}
const make = async (title, over = {}) => (await app.admin('/events', {
  title, capacity: 5, waitLimit: 5, opensAt: new Date(Date.now() - 1000).toISOString(), ...over })).body.event.id;

describe('학생회 화면', { concurrency: 3 }, () => {
test('토큰이 맞아야 들어가고, 행사를 만들어 명단을 파일로 받는다', async () => {
  const page = await b.open(`${app.base}/admin`);
  const token = page.getByLabel('관리자 토큰');
  await token.fill('wrong');
  await button(page, '들어가기').click();
  await page.getByText('관리자 토큰이 맞지 않습니다').waitFor();
  await token.fill('test-token');
  await button(page, '들어가기').click();

  await button(page, '행사 만들기').click();
  await page.getByLabel('이름').fill('농촌/봉사활동');
  await page.getByLabel('정원').fill('3');
  await page.getByLabel('대기 인원').fill('10');
  await page.getByLabel('오픈 시각').fill('2026-01-02T18:30');
  await page.getByLabel('장소').fill('충주');
  await button(page, '만들기').click();
  await page.getByText('농촌/봉사활동 행사를 만들었습니다.').waitFor();
  const { rows: [ev] } = await env.db.query("SELECT * FROM events WHERE title='농촌/봉사활동'");
  assert.deepEqual([ev.capacity, ev.wait_limit, ev.place, ev.held_at], [3, 10, '충주', null]);
  assert.equal(ev.opens_at.toISOString(), '2026-01-02T09:30:00.000Z'); // 한국 시각 18:30

  for (const n of [9, 8, 7]) await app.register(ev.id, sid(n));
  await app.wait(ev.id, sid(6));
  await button(page, '새로고침').click();
  const c = card(page, '농촌/봉사활동');
  await c.getByText('신청 3 / 3').waitFor();
  await button(c, '명단 보기').click();
  await c.locator('tbody tr').first().waitFor();
  assert.deepEqual(await c.locator('tbody td:nth-child(2)').allInnerTexts(), [9, 8, 7, 6].map(sid));
  await b.shot(page, '7-admin');

  const [file] = await Promise.all([page.waitForEvent('download'), c.getByRole('button', { name: '엑셀용 파일' }).click()]);
  assert.equal(file.suggestedFilename(), '농촌_봉사활동_신청자.csv');
  const csv = fs.readFileSync(await file.path(), 'utf8').split('\r\n');
  assert.equal(csv[0], '\uFEFF구분,번호,학번,신청 시각');
  assert.equal(csv.length, 5);
  assert.match(csv[1], new RegExp(`^신청,1,${sid(9)},"`));
  assert.match(csv[4], new RegExp(`^대기,1,${sid(6)},"`));
});

test('행사를 고치고, 마감했다가 다시 열고, 빈 행사는 지운다', async () => {
  const id = await make('체육 대회', { capacity: 2, opensAt: '2026-03-04T05:06:00.000Z' });
  for (let i = 20; i < 23; i++) await (i < 22 ? app.register : app.wait)(id, sid(i));
  const page = await enter();
  const c = card(page, '체육 대회');
  await button(c, '수정').click();
  await c.getByLabel('정원').fill('1');
  await button(c, '저장').click();
  await c.getByText('이미 2명이 신청해 정원을 그보다 줄일 수 없습니다').waitFor();
  await c.getByLabel('정원').fill('4');
  await button(c, '저장').click();
  await page.getByText('체육 대회 행사를 고쳤습니다.').waitFor();
  await c.getByText('신청 3 / 4').waitFor(); // 대기자가 먼저 들어갔다
  const { rows: [ev] } = await env.db.query('SELECT opens_at FROM events WHERE id=$1', [id]);
  assert.equal(ev.opens_at.toISOString(), '2026-03-04T05:06:00.000Z'); // 건드리지 않은 시각은 그대로다

  assert.equal(await button(c, '삭제').count(), 0);
  await button(c, '마감').click();
  await button(c, '지금 마감').click();
  await page.getByText('체육 대회 신청을 마감했습니다.').waitFor();
  assert.equal((await app.register(id, sid(30))).body.result, 'CLOSED');
  await button(c, '다시 열기').click();
  await page.getByText('체육 대회 신청을 다시 열었습니다.').waitFor();

  await make('잘못 만든 것');
  await button(page, '새로고침').click();
  await button(card(page, '잘못 만든 것'), '삭제').click();
  await button(card(page, '잘못 만든 것'), '행사 삭제').click();
  await page.getByText('잘못 만든 것 행사를 지웠습니다.').waitFor();
  await card(page, '잘못 만든 것').waitFor({ state: 'detached' });
});

test('토큰을 다시 넣지 않고 학생 화면과 관리 화면을 오가고, 학생에게는 학생회 메뉴가 없다', async () => {
  await make('오가기 시험');
  const page = await enter({ width: 320 });
  const menu = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true });
  await button(card(page, '오가기 시험'), '상황판').click();
  await page.getByText('초마다 신청 결과').waitFor();
  await page.getByRole('link', { name: 'ONMARK' }).click(); // 로고는 관리 목록으로
  await card(page, '오가기 시험').waitFor();
  await page.goBack();
  await page.getByText('초마다 신청 결과').waitFor();
  await menu('행사').click();
  await page.getByRole('link', { name: '오가기 시험' }).waitFor();
  await b.shot(page, '12-council-nav-320');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await menu('학생회').click();
  await card(page, '오가기 시험').waitFor();

  const student = await b.open(app.base);
  await student.getByRole('navigation').waitFor();
  assert.equal(await student.getByRole('link', { name: '학생회', exact: true }).count(), 0);
  const direct = await b.open(`${app.base}/admin/e/1`); // 상황판 주소로 바로 와도 토큰부터 묻는다
  await direct.getByLabel('관리자 토큰').waitFor();
});

test('상황판이 신청을 바로 보여 주고, 서버가 멈추면 표시한다', async () => {
  const id = await make('가을 운동회', { capacity: 60, waitLimit: 30 });
  const second = await env.startApp();
  const page = await enter({ width: 1000 });
  await button(card(page, '가을 운동회'), '상황판').click();
  // 몇 초에 나눠 신청한다
  for (let wave = 0; wave < 4; wave++) {
    await Promise.all(Array.from({ length: 10 + wave * 8 }, (_, i) => [app, second][i % 2].register(id, sid(1000 + wave * 100 + i))));
    await new Promise((r) => setTimeout(r, 900));
  }
  await page.locator('.legend li', { hasText: '신청됨 60' }).waitFor();
  await page.locator('.legend li', { hasText: '자리 없음 28' }).waitFor();
  await page.locator('.tiles', { hasText: '0 / 60' }).waitFor();
  second.child.kill('SIGKILL');
  await page.locator('.servers .down', { hasText: 'app-2' }).waitFor();
  await page.locator('.chart path').last().hover();
  await page.locator('.tip').waitFor();
  await b.shot(page, '8-live');
  await page.setViewportSize({ width: 320, height: 800 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await b.shot(page, '9-live-320');
  await button(page, '표 보기').click();
  const cells = await page.locator('tbody td:nth-child(2)').allInnerTexts();
  assert.equal(cells.reduce((n, x) => n + Number(x), 0), 60);
  await until(() => b.errors.length === 0, 1, b.errors.join());
});
});

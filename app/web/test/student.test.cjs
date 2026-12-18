// 학생 화면을 진짜 서버에 붙여 눌러 본다.
'use strict';
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, sid } = require('../../test/support/harness');
const { openBrowser } = require('./browser.cjs');

let env; let app; let b;
before(async () => { env = await setup(5); [app, b] = await Promise.all([env.startApp(), openBrowser()]); });
after(async () => { await b.close(); await env.close(); });

async function event(title, capacity, opensInMs) {
  const id = await env.createEvent(capacity, opensInMs);
  await env.db.query('UPDATE events SET title=$1 WHERE id=$2', [title, id]);
  return id;
}
async function openAs(n, opt) {
  const page = await b.open(app.base, opt);
  await page.getByLabel('학번').fill(sid(n));
  await page.getByLabel('비밀번호').fill('4821');
  return page;
}
const card = (page, title) => page.locator('.event', { hasText: title });

// 시험마다 창, 행사, 학번이 달라 서로 영향이 없으므로 동시에 돌린다.
describe('학생 화면', { concurrency: 3 }, () => {
test('오픈 전에는 남은 시간이 보이고, 열리면 새로고침 없이 신청·확인·취소까지 된다', async () => {
  const id = await event('풋살 리그', 20, 4000);
  const page = await openAs(1);
  const c = card(page, '풋살 리그');
  const button = c.getByRole('button');
  await c.getByText('뒤 오픈').waitFor();
  assert.ok(await button.isDisabled());
  await b.shot(page, '1-before-open');

  await c.getByRole('button', { name: '풋살 리그 신청', exact: true }).click();
  await c.getByText('신청됐습니다.').waitFor();
  await c.getByText('남은 자리 19').waitFor();
  assert.ok(await button.isDisabled());

  await page.getByRole('button', { name: '내 신청 확인' }).click();
  await b.shot(page, '2-registered');
  await page.locator('.mine').getByRole('button', { name: '취소' }).click();
  await page.getByRole('button', { name: '신청 취소' }).click();
  await page.getByText('풋살 리그 신청을 취소했습니다.').waitFor();
  await c.getByText('남은 자리 20').waitFor();
  assert.deepEqual(await env.state(id), { remaining: 20, taken: 0 });
});

test('휴대폰 시계가 한 시간 틀려도 남은 시간이 맞다', async () => {
  await event('시계 시험', 5, 600_000);
  for (const clockSkewMs of [-3_600_000, 3_600_000]) {
    const page = await b.open(app.base, { clockSkewMs });
    assert.match(await card(page, '시계 시험').locator('.clock').innerText(), /^00:(09:\d\d|10:00)$/);
  }
});

test('신청 버튼을 빠르게 세 번 눌러도 요청은 한 번만 간다', async () => {
  const id = await event('연타 시험', 5);
  const page = await openAs(2);
  let sent = 0;
  page.on('request', (r) => { if (r.url().endsWith('/register')) sent++; });
  await card(page, '연타 시험').getByRole('button').evaluate((el) => { el.click(); el.click(); el.click(); });
  await card(page, '연타 시험').getByText('신청됐습니다.').waitFor();
  assert.equal(sent, 1);
  assert.equal((await env.state(id)).taken, 1);
});

test('신청은 저장됐는데 응답만 끊기면, 확인해서 신청됐다고 알려 준다', async () => {
  await event('응답 끊김', 5);
  const page = await openAs(3);
  await page.route('**/register', async (route) => { await route.fetch(); await route.abort(); });
  await card(page, '응답 끊김').getByRole('button').click();
  await card(page, '응답 끊김').getByText('신청됐습니다.').waitFor();
});

test('저장되지 않고 끊기면 다시 누르라고 알려 준다', async () => {
  const id = await event('요청 끊김', 5);
  const page = await openAs(4);
  await page.route('**/register', (route) => route.abort());
  await card(page, '요청 끊김').getByRole('button').click();
  await card(page, '요청 끊김').getByText('신청되지 않았습니다. 다시 눌러 주세요.').waitFor();
  assert.equal((await env.state(id)).taken, 0);
});

test('이미 신청함, 그사이 매진, 빈칸을 각각 알려 준다', async () => {
  const [dup, full] = [await event('중복 시험', 5), await event('매진 시험', 1)];
  await app.register(dup, sid(5));
  const page = await openAs(5);
  await Promise.all([card(page, '중복 시험').waitFor(), card(page, '매진 시험').waitFor()]);
  await page.route('**/api/events', (r) => r.abort()); // 화면에는 아직 한 자리가 남은 것으로 보이게 멈춰 둔다
  await app.register(full, sid(6));
  await card(page, '중복 시험').getByRole('button').click();
  await card(page, '중복 시험').getByText('이미 신청한 행사입니다.').waitFor();
  await card(page, '매진 시험').getByRole('button').click();
  await card(page, '매진 시험').getByText('자리가 모두 찼습니다.').waitFor();
  await b.shot(page, '3-rejected');

  await page.getByLabel('비밀번호').fill('12');
  await card(page, '매진 시험').getByRole('button').click();
  await page.getByText('비밀번호 4자리를 입력하세요.').waitFor();
  assert.ok(await page.getByLabel('비밀번호').evaluate((el) => el === document.activeElement));
});

test('폭 320px에서도 가로로 넘치지 않고, 화면 오류가 없다', async () => {
  await event('이름이 아주 긴 행사 '.repeat(5).trim(), 5);
  const page = await b.open(app.base, { width: 320 });
  await page.locator('.event').first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(b.errors, []);
});
});

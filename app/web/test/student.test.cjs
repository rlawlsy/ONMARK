// 학생 화면을 진짜 서버에 붙여 눌러 본다.
'use strict';
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, sid } = require('../../test/support/harness');
const { openBrowser } = require('./browser.cjs');

let env; let app; let b;
before(async () => { env = await setup(5); [app, b] = await Promise.all([env.startApp(), openBrowser()]); });
after(async () => { await b.close(); await env.close(); });

async function event(title, capacity, opensInMs, waitLimit) {
  const id = await env.createEvent(capacity, opensInMs, waitLimit);
  await env.db.query(`UPDATE events SET title=$1, place='학생회관 앞', held_at='2027-01-15T01:00:00Z', description='물과 운동화를 챙기세요.' WHERE id=$2`, [title, id]);
  return id;
}
async function openAs(n, id, opt) {
  const page = await b.open(`${app.base}/e/${id}`, opt);
  await page.getByLabel('학번').fill(sid(n));
  await page.getByLabel('비밀번호').fill('4821');
  return page;
}
const button = (page, name) => page.getByRole('button', { name, exact: true });

// 시험마다 창, 행사, 학번이 달라 서로 영향이 없으므로 동시에 돌린다.
describe('학생 화면', { concurrency: 3 }, () => {
test('오픈 전에는 남은 시간이 보이고, 열리면 새로고침 없이 신청·확인·취소까지 된다', async () => {
  const id = await event('풋살 리그', 20, 6000);
  const page = await b.open(app.base);
  await page.getByRole('link', { name: '풋살 리그' }).click();
  assert.match(page.url(), new RegExp(`/e/${id}$`));
  await page.getByText('제자리에').waitFor();
  assert.ok(await button(page, '오픈 전').isDisabled());
  await page.getByLabel('학번').fill(sid(1));
  await page.getByLabel('비밀번호').fill('4821');
  await b.shot(page, '1-before-open');

  await button(page, '신청하기').click();
  await page.getByText('1번째로 신청됐습니다.').waitFor();
  await page.locator('.board', { hasText: '19 / 20' }).waitFor();
  await b.shot(page, '2-registered');

  await page.getByRole('link', { name: '내 신청에서' }).click();
  await button(page, '내 신청 확인').click(); // 학번과 비밀번호는 화면을 옮겨도 남아 있다
  await button(page, '풋살 리그 취소').click();
  await b.shot(page, '3-mine');
  await button(page, '신청 취소').click();
  await page.getByText('풋살 리그 신청을 취소했습니다.').waitFor();
  assert.deepEqual(await env.state(id), { remaining: 20, taken: 0 });

  await page.goBack(); // 취소한 뒤 돌아가면 다시 신청할 수 있다
  await button(page, '신청하기').waitFor();
});

test('매진되면 대기를 신청하고, 앞사람이 취소하면 내 신청에 확정으로 나온다', async () => {
  const id = await event('연합 엠티', 1, -1000, 5);
  await app.register(id, sid(10), '4821');
  await app.wait(id, sid(11), '4821');
  const page = await openAs(12, id);
  await b.shot(page, '4-sold-out');
  await button(page, '대기 신청하기').click();
  await page.getByText('앞에 1명이 있습니다.').waitFor();
  await b.shot(page, '5-waiting');
  await app.cancel(id, sid(10), '4821');
  await app.cancel(id, sid(11), '4821');
  await page.getByRole('link', { name: '내 신청', exact: true }).click();
  await button(page, '내 신청 확인').click();
  await page.getByText('3번째로 신청됐습니다.').waitFor();
});

test('휴대폰 시계가 한 시간 틀려도 남은 시간이 맞다', async () => {
  const id = await event('시계 시험', 5, 600_000);
  for (const clockSkewMs of [-3_600_000, 3_600_000]) {
    const page = await b.open(`${app.base}/e/${id}`, { clockSkewMs });
    assert.match(await page.locator('.clock').innerText(), /^00:(09:\d\d|10:00)$/);
  }
});

test('신청 버튼을 빠르게 세 번 눌러도 요청은 한 번만 간다', async () => {
  const id = await event('연타 시험', 5);
  const page = await openAs(2, id);
  let sent = 0;
  page.on('request', (r) => { if (r.url().endsWith('/register')) sent++; });
  await button(page, '신청하기').evaluate((el) => { el.click(); el.click(); el.click(); });
  await page.getByText('1번째로 신청됐습니다.').waitFor();
  assert.equal(sent, 1);
  assert.equal((await env.state(id)).taken, 1);
});

test('신청은 저장됐는데 응답만 끊기면, 확인해서 번호표를 보여 준다', async () => {
  const page = await openAs(3, await event('응답 끊김', 5));
  await page.route('**/register', async (route) => { await route.fetch(); await route.abort(); });
  await button(page, '신청하기').click();
  await page.getByText('1번째로 신청됐습니다.').waitFor();
});

test('저장되지 않고 끊기면 다시 누르라고 알려 준다', async () => {
  const id = await event('요청 끊김', 5);
  const page = await openAs(4, id);
  await page.route('**/register', (route) => route.abort());
  await button(page, '신청하기').click();
  await page.getByText('신청되지 않았습니다. 다시 눌러 주세요.').waitFor();
  assert.equal((await env.state(id)).taken, 0);
});

test('이미 신청함, 그사이 매진, 마감, 빈칸, 없는 행사를 각각 알려 준다', async () => {
  const [dup, full] = [await event('중복 시험', 5), await event('매진 시험', 1, -1000, 3)];
  await app.register(dup, sid(5));
  const page = await openAs(5, dup);
  await button(page, '신청하기').click();
  await page.getByText('이미 신청한 행사입니다.').waitFor();

  await page.getByLabel('비밀번호').fill('12');
  await button(page, '신청하기').click();
  await page.getByText('비밀번호 4자리를 입력하세요.').waitFor();
  assert.ok(await page.getByLabel('비밀번호').evaluate((el) => el === document.activeElement));

  const late = await openAs(5, full);
  await button(late, '신청하기').waitFor();
  await late.route(`**/api/events/${full}`, (r) => r.abort()); // 화면에는 아직 한 자리가 남은 것으로 보이게 멈춰 둔다
  await app.register(full, sid(6));
  await button(late, '신청하기').click();
  await late.getByText('방금 자리가 모두 찼습니다.').waitFor();
  await button(late, '대기 신청하기').waitFor();

  await app.admin(`/events/${dup}/close`, { closed: true });
  await page.getByText('신청 마감').waitFor();
  const none = await b.open(`${app.base}/e/999999`);
  await none.getByText('없는 행사입니다.').waitFor();
});

test('폭 320px에서도 가로로 넘치지 않고, 화면 오류가 없다', async () => {
  const id = await event('이름이 아주 긴 행사 '.repeat(5).trim(), 5);
  for (const path of ['/', `/e/${id}`, '/my']) {
    const page = await b.open(app.base + path, { width: 320 });
    await page.locator('.panel').first().waitFor();
    if (path !== '/my') await page.getByText('이름이 아주 긴').first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path);
    if (path === '/') await b.shot(page, '6-list-320');
    if (path === '/my') continue;
    await page.setViewportSize({ width: 1200, height: 800 });
    await b.shot(page, path === '/' ? '10-list-wide' : '11-event-wide');
  }
  assert.deepEqual(b.errors, []);
});
});

// 학생회 화면: 들어가기, 행사 만들기, 명단, CSV
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { setup, sid } = require('../../test/support/harness');
const { openBrowser } = require('./browser.cjs');

let env; let app; let b;
before(async () => { env = await setup(6); [app, b] = await Promise.all([env.startApp(), openBrowser()]); });
after(async () => { await b.close(); await env.close(); });

test('토큰이 맞아야 들어가고, 행사를 만들어 명단을 파일로 받는다', async () => {
  const page = await b.open(`${app.base}/admin`);
  const token = page.getByLabel('관리자 토큰');
  await token.fill('wrong');
  await page.getByRole('button', { name: '들어가기' }).click();
  await page.getByText('관리자 토큰이 맞지 않습니다').waitFor();
  await token.fill('test-token');
  await page.getByRole('button', { name: '들어가기' }).click();

  await page.getByLabel('이름').fill('농촌/봉사활동');
  await page.getByLabel('정원').fill('80');
  await page.getByLabel('오픈 시각').fill('2026-01-02T18:30');
  await page.getByRole('button', { name: '행사 만들기' }).click();
  await page.getByText('농촌/봉사활동 행사를 만들었습니다.').waitFor();
  const { rows } = await env.db.query('SELECT id, capacity, opens_at FROM events');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].capacity, 80);
  assert.equal(rows[0].opens_at.toISOString(), '2026-01-02T09:30:00.000Z'); // 한국 시각 18:30

  for (const n of [9, 8, 7]) await app.register(rows[0].id, sid(n));
  await page.getByRole('button', { name: '농촌/봉사활동 명단 보기' }).click();
  await page.locator('tbody tr').first().waitFor();
  assert.deepEqual(await page.locator('tbody td:nth-child(2)').allInnerTexts(), [sid(9), sid(8), sid(7)]);
  await b.shot(page, '4-admin');

  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '엑셀용 파일' }).click()]);
  assert.equal(file.suggestedFilename(), '농촌_봉사활동_신청자.csv');
  const csv = fs.readFileSync(await file.path(), 'utf8').split('\r\n');
  assert.equal(csv[0], '\uFEFF순서,학번,신청 시각');
  assert.equal(csv.length, 4);
  assert.match(csv[1], new RegExp(`^1,${sid(9)},"`));
  assert.deepEqual(b.errors, []);
});

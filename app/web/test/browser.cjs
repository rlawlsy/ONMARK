// 설치된 Chrome으로 화면을 연다. SHOTS=폴더를 주면 화면을 그림으로 남긴다.
'use strict';
const path = require('path');
const { chromium } = require('playwright-core');

async function openBrowser() {
  const browser = await chromium.launch({ channel: 'chrome' });
  const errors = [];
  async function open(url, { clockSkewMs = 0, width = 390 } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height: 844 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); });
    if (clockSkewMs) await page.clock.install({ time: Date.now() + clockSkewMs });
    await page.goto(url);
    return page;
  }
  const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true });
  return { open, shot, errors, close: () => browser.close() };
}

module.exports = { openBrowser };

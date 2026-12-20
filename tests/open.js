// 오픈 순간: 학생 N명이 행사 페이지를 열어 두고 기다리다가 열리면 한꺼번에 누른다. 화면(app/web)이 하는 순서를 그대로 따른다.
// 직접 실행하지 않고 scripts/drill.mjs open 으로 돌린다.
import http from 'k6/http';
import { sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const { BASE, EVENT, SID_BASE } = __ENV;
const N = Number(__ENV.N);
const RAMP = Number(__ENV.RAMP);     // 이 시간(초)에 걸쳐 페이지를 연다
const SPREAD = Number(__ENV.SPREAD); // 열린 뒤 이 시간(ms) 안에 누른다
const ASSETS = (__ENV.ASSETS || '').split(',').filter(Boolean);
const API = `${BASE}/api/events/${EVENT}`;

const first = new Trend('first_answer', true); // 누른 뒤 "신청됨" 또는 "매진"을 들을 때까지(다시 시도한 시간 포함)
const since = new Trend('since_open', true);   // 열린 시각부터 그 답을 들을 때까지
const poll = new Trend('page_refresh', true);  // 남은 자리 새로고침
const failed = new Counter('failed_tries');    // 실패한 요청(끊김, 10초 초과, 5xx)

http.setResponseCallback(http.expectedStatuses({ min: 200, max: 499 }));
export const options = {
  scenarios: { open: { executor: 'per-vu-iterations', vus: N, iterations: 1, maxDuration: '5m' } },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  thresholds: {}, systemTags: ['status', 'error_code'],
};

const JSON_POST = { headers: { 'content-type': 'application/json' }, timeout: '10s' };
const post = (url, who) => http.post(url, who, JSON_POST);
const broken = (r, step) => {
  const bad = r.status === 0 || r.status >= 500;
  if (bad) {
    failed.add(1);
    console.log(JSON.stringify({ failed: step, code: r.status || r.error_code, ms: Math.round(r.timings.duration) }));
  }
  return bad;
};

function refresh() {
  const r = http.get(API, { timeout: '10s' });
  if (broken(r, 'refresh')) return null;
  poll.add(r.timings.duration);
  return r.json();
}

// 응답을 못 받으면 저장됐는지 확인하고, 아니면 다시 누른다. 몇 번을 눌러도 답이 없으면 UNKNOWN.
function press(path, who) {
  for (let i = 0; i < 4; i++) {
    const r = post(`${API}/${path}`, who);
    if (!broken(r, path)) return r.json('result');
    const mine = post(`${BASE}/api/my`, who);
    if (!broken(mine, 'my')) {
      const found = (mine.json('registrations') || []).find((x) => String(x.eventId) === EVENT);
      if (found) return found.status === 'CONFIRMED' ? 'OK' : 'WAITING';
    }
    sleep(0.5 + Math.random());
  }
  return 'UNKNOWN';
}

export default function () {
  const sid = String(Number(SID_BASE) + __VU);
  const who = JSON.stringify({ studentId: sid, pin: '1234' });
  sleep(Math.random() * RAMP);
  http.batch([`${BASE}/e/${EVENT}`, ...ASSETS.map((a) => BASE + a)]);

  let left = 0;
  let offset = 0;
  for (;;) {
    const v = refresh();
    if (v) { offset = v.now - Date.now(); left = Date.parse(v.event.opensAt) - Date.now() - offset; }
    if (left <= 11000) break;
    sleep(10 + Math.random());
  }
  sleep(Math.max(0, left + Math.random() * SPREAD) / 1000);

  const t0 = Date.now();
  let result = press('register', who);
  first.add(Date.now() - t0);
  const sinceOpen = Date.now() + offset - Number(__ENV.OPENS);
  since.add(sinceOpen);
  refresh();
  if (result === 'SOLD_OUT') {
    sleep(0.5 + Math.random()); // 매진을 보고 대기 버튼을 누르기까지
    result = press('wait', who);
    refresh();
  }
  console.log(JSON.stringify({ sid, result, since: Math.round(sinceOpen) })); // 사람마다 한 줄
}

export function handleSummary({ metrics }) {
  const trend = (n) => metrics[n] && Object.fromEntries(Object.entries(metrics[n].values).map(([k, v]) => [k, Math.round(v)]));
  return { [__ENV.OUT]: JSON.stringify({
    first_answer: trend('first_answer'), since_open: trend('since_open'), page_refresh: trend('page_refresh'),
    requests: metrics.http_reqs.values.count, failed: metrics.failed_tries ? metrics.failed_tries.values.count : 0,
  }) };
}

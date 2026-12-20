// 장애를 넣는 동안 신청(쓰기)과 조회(읽기)를 일정한 속도로 보내고, 요청마다 한 줄씩 결과를 남긴다.
// 직접 실행하지 않고 scripts/drill.mjs fault 로 돌린다.
import http from 'k6/http';
import exec from 'k6/execution';

const API = `${__ENV.BASE}/api/events/${__ENV.EVENT}`;
const at = (name, rate) => ({
  executor: 'constant-arrival-rate', exec: name, rate: Number(rate), timeUnit: '1s', duration: `${__ENV.SECS}s`,
  preAllocatedVUs: 200, maxVUs: 1000,
});
export const options = { discardResponseBodies: true, scenarios: { write: at('write', __ENV.WRITES), read: at('read', __ENV.READS) } };

function record(kind, sid, t, r) {
  console.log(JSON.stringify({ kind, sid, t, ms: Math.round(r.timings.duration), status: r.status, code: r.error_code || undefined }));
}
export function write() {
  const sid = String(Number(__ENV.SID_BASE) + exec.scenario.iterationInTest);
  const t = Date.now();
  record('write', sid, t, http.post(`${API}/register`, JSON.stringify({ studentId: sid, pin: '1234' }),
    { headers: { 'content-type': 'application/json' }, timeout: '10s' }));
}
export function read() {
  const t = Date.now();
  record('read', undefined, t, http.get(API, { timeout: '10s' }));
}
export function handleSummary({ metrics }) {
  const d = metrics.dropped_iterations;
  return { [__ENV.OUT]: JSON.stringify({ dropped: d ? d.values.count : 0 }) };
}

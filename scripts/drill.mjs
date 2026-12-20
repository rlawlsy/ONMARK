#!/usr/bin/env node
// 시험 도구. 시험용 행사를 만들고, 부하나 장애를 넣고, 끝나면 DB의 명단과 사용자가 들은 답을 맞춰 본다.
//   node scripts/drill.mjs open  --n 3000 --seats 300 --wait 100
//   node scripts/drill.mjs fault --kind none|freeze|redis|db|deploy [--version <커밋>] [--secs 180]
// --target lab(기본): tests/lab의 축소판   --target aws: terraform으로 켠 서비스
import { execFileSync, execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const K6 = 'grafana/k6:2.4.0';
const NAME = 'onmark';
const { positionals: [command], values: opt } = parseArgs({
  allowPositionals: true,
  options: {
    target: { type: 'string', default: 'lab' }, label: { type: 'string' },
    n: { type: 'string', default: '500' }, seats: { type: 'string', default: '300' }, wait: { type: 'string', default: '100' },
    ramp: { type: 'string', default: '15' }, spread: { type: 'string', default: '1000' },
    kind: { type: 'string' }, version: { type: 'string' }, secs: { type: 'string' },
    writes: { type: 'string', default: '20' }, reads: { type: 'string', default: '30' },
  },
});

const sh = (cmd) => execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const run = (file, args) => execFileSync(file, args, { cwd: ROOT, stdio: 'inherit' }); // 셸을 거치지 않아 $나 따옴표가 바뀌지 않는다
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);

// ---------- 시험 대상 ----------
const compose = 'docker compose -f tests/lab/compose.yml';
const lab = () => ({
  base: 'http://127.0.0.1:18100', k6Base: 'http://lb', k6Net: '--network onmark-lab_default', token: 'lab-admin', secs: 120,
  async prepare() {
    const toxics = 'http://127.0.0.1:18474/proxies/pg/toxics';
    await fetch(`${toxics}/far`, { method: 'DELETE' });
    await fetch(toxics, { method: 'POST', body: JSON.stringify({ name: 'far', type: 'latency', attributes: { latency: 2 } }) });
  },
  faults: {
    // ECS처럼 45초 뒤에 멈춘 컨테이너를 없애고 새로 띄운다(헬스 체크 10초 + 강제 종료까지 30초 + 시작).
    freeze: async () => { run('docker', ['exec', 'onmark-lab-app1-1', 'sh', '-c', 'kill -STOP $(pidof node)']); await wait(45_000); sh(`${compose} kill app1`); sh(`${compose} up -d app1`); },
    redis: async () => { sh(`${compose} stop -t 0 redis`); await wait(20_000); sh(`${compose} start redis`); },
    db: async () => { sh(`${compose} stop -t 1 pg`); await wait(20_000); sh(`${compose} start pg`); },
  },
});
const aws = () => {
  const tf = process.env.TF_DIR || 'terraform';
  const out = (k) => sh(`terraform -chdir="${tf}" output -raw ${k}`);
  return {
    base: out('service_url'), k6Net: '', secs: 270, async prepare() {},
    token: sh(`aws secretsmanager get-secret-value --secret-id ${out('admin_secret_arn')} --query SecretString --output text`),
    faults: {
      freeze: async () => {
        const task = sh(`aws ecs list-tasks --cluster ${NAME} --service-name ${NAME} --query taskArns[0] --output text`);
        run('bash', ['scripts/ecs-exec.sh', task.split('/').pop(), 'kill -STOP $(pidof node)']);
      },
      redis: async () => sh(`aws elasticache test-failover --replication-group-id ${out('redis_group_id')} --node-group-id 0001 --query ReplicationGroup.Status --output text`),
      db: async () => sh(`aws rds reboot-db-instance --db-instance-identifier ${out('db_identifier')} --force-failover --query DBInstance.DBInstanceStatus --output text`),
      deploy: async () => { try { execSync(`bash scripts/deploy.sh ${opt.version}`, { cwd: ROOT, stdio: 'inherit' }); } catch { log('배포가 실패로 끝났습니다(되돌림)'); } },
    },
  };
};
const T = { lab, aws }[opt.target]();

// ---------- 공통 ----------
const started = new Date();
const runId = Math.floor(started / 1000) % 9000 + 1000; // 학번 앞 네 자리. 시험끼리 겹치지 않게 한다.
const dir = path.join('tmp', 'drill', `${opt.label || `${command}-${opt.kind || opt.n}`}-${started.toISOString().slice(5, 19).replace(/\D/g, '')}`);
fs.mkdirSync(path.join(ROOT, dir), { recursive: true });

async function admin(method, url, body) {
  const r = await fetch(T.base + url, { method, headers: { 'x-admin-token': T.token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${await r.text()}`);
  return r.json();
}
const newEvent = (capacity, waitLimit, opensAt) =>
  admin('POST', '/api/admin/events', { title: `시험 ${dir.split(path.sep).pop()}`.slice(0, 60), capacity, waitLimit, opensAt: opensAt.toISOString() });

// K6_BIN이 있으면 설치된 k6로, 없으면 도구 컨테이너로 돌린다. 수천 명이면 Docker Desktop의 네트워크가 먼저 막혀 K6_BIN이 필요하다.
function k6(script, env) {
  const native = process.env.K6_BIN;
  const out = (f) => `${native ? ROOT : '/w'}/${dir}/${f}`.replaceAll('\\', '/');
  const all = { BASE: (!native && T.k6Base) || T.base, SID_BASE: runId * 10_000, OUT: out('summary.json'), ...env };
  const args = ['run', '--quiet', '--no-color', ...Object.entries(all).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    '--log-format', 'raw', '--console-output', out('requests.jsonl'), `tests/${script}`];
  const docker = ['run', '--rm', ...T.k6Net.split(' ').filter(Boolean), '--ulimit', 'nofile=65536', '-v', `${ROOT}:/w`, '-w', '/w', K6];
  // 요청이 실패할 때마다 나오는 경고는 화면 대신 파일에 남긴다(결과는 requests.jsonl에 있다).
  const err = fs.openSync(path.join(ROOT, dir, 'k6.log'), 'w');
  const child = spawn(native || 'docker', native ? args : [...docker, ...args], { cwd: ROOT, stdio: ['ignore', 'inherit', err] });
  return new Promise((ok, no) => child.on('exit', (c) => (c === 0 ? ok() : no(new Error(`k6 종료 코드 ${c} (${dir}/k6.log)`)))));
}
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, dir, f), 'utf8'));
const readLines = () => fs.readFileSync(path.join(ROOT, dir, 'requests.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const report = (r) => {
  fs.writeFileSync(path.join(ROOT, dir, 'result.json'), JSON.stringify(r, null, 1));
  console.log(JSON.stringify(r, null, 1));
  log('기록:', dir);
  if (r.problems.length) process.exitCode = 1;
};

// 명단 자체가 규칙을 지키는지: 정원, 중복, 번호, "대기자가 있으면 남은 자리 0"
function checkList({ event, registrations: reg, waiting }) {
  const bad = [];
  const ids = [...reg, ...waiting].map((r) => r.studentId);
  if (reg.length > event.capacity) bad.push(`정원 ${event.capacity}명을 넘김: ${reg.length}명`);
  if (event.remaining !== event.capacity - reg.length) bad.push(`남은 자리 ${event.remaining} ≠ 정원 − 신청 ${event.capacity - reg.length}`);
  if (new Set(ids).size !== ids.length) bad.push('같은 학번이 두 번 있음');
  if (waiting.length > event.waitLimit) bad.push(`대기 ${event.waitLimit}명을 넘김: ${waiting.length}명`);
  if (waiting.length && event.remaining) bad.push('대기자가 있는데 남은 자리가 있음');
  if (!reg.map((r) => r.ticketNo).sort((a, b) => a - b).every((n, i) => n === i + 1)) bad.push('번호표가 1부터 이어지지 않음');
  return bad;
}

// ---------- 오픈 시험 ----------
async function open() {
  const n = Number(opt.n);
  const opensAt = new Date(Date.now() + (Number(opt.ramp) + 12) * 1000);
  const { event } = await newEvent(Number(opt.seats), Number(opt.wait), opensAt);
  const html = await (await fetch(`${T.base}/e/${event.id}`)).text();
  // AWS에서는 화면 파일을 CloudFront가 준다. 시험 PC 한 대로 수천 명분을 받으면 서버가 아니라 이 PC의 인터넷이 먼저 막히므로 뺀다.
  const assets = opt.target === 'aws' ? [] : [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  log(`행사 ${event.id}: ${n}명, 정원 ${opt.seats}, 대기 ${opt.wait}`);
  await k6('open.js', { EVENT: event.id, N: n, RAMP: opt.ramp, SPREAD: opt.spread, OPENS: opensAt.getTime(), ASSETS: assets.join(',') });
  const k = readJson('summary.json');
  const list = await admin('GET', `/api/admin/events/${event.id}/registrations`);
  const lines = readLines();
  const people = lines.filter((l) => l.sid);
  const failures = {};
  for (const f of lines.filter((l) => l.failed)) failures[`${f.failed} ${f.code}`] = (failures[`${f.failed} ${f.code}`] || 0) + 1;
  const count = {};
  for (const p of people) count[p.result] = (count[p.result] || 0) + 1;
  const problems = checkList(list);
  if (people.length !== n) problems.push(`${n}명 중 ${people.length}명만 끝까지 감`);
  if (count.UNKNOWN) problems.push(`끝내 답을 못 들은 사람 ${count.UNKNOWN}명`);
  for (const [result, where, name] of [['OK', list.registrations, '신청'], ['WAITING', list.waiting, '대기']]) {
    const told = new Set(people.filter((p) => p.result === result).map((p) => p.sid));
    const saved = new Set(where.map((r) => r.studentId));
    const lost = [...told].filter((s) => !saved.has(s)).length;
    const unaware = [...saved].filter((s) => !told.has(s)).length;
    if (lost) problems.push(`${name}됐다고 들었는데 명단에 없는 사람 ${lost}명`);
    if (unaware) problems.push(`명단에 있는데 ${name}됐다는 답을 못 들은 사람 ${unaware}명`);
  }
  const expect = Math.min(n, Number(opt.seats));
  if (list.registrations.length !== expect) problems.push(`신청 ${expect}명이어야 하는데 ${list.registrations.length}명`);
  const expectWait = Math.min(n - expect, Number(opt.wait));
  if (list.waiting.length !== expectWait) problems.push(`대기 ${expectWait}명이어야 하는데 ${list.waiting.length}명`);
  const within = people.filter((p) => p.since <= 3000).length;
  report({
    test: 'open', target: opt.target, people: n, seats: Number(opt.seats), wait: Number(opt.wait), spreadMs: Number(opt.spread),
    within3sPct: +(100 * within / n).toFixed(2), sinceOpenMs: k.since_open, answerMs: k.first_answer, refreshMs: k.page_refresh,
    failedPct: +(100 * k.failed / k.requests).toFixed(3), failures, requests: k.requests,
    results: count, saved: { registered: list.registrations.length, waiting: list.waiting.length }, problems,
  });
}

// ---------- 장애 시험 ----------
async function fault() {
  T.faults.none = async () => {}; // 기준선. 장애 없이도 나는 실패(인터넷·시험 PC)가 얼마인지 잰다.
  const inject = T.faults[opt.kind];
  if (!inject) throw new Error(`--kind는 ${Object.keys(T.faults).join(', ')} 중 하나`);
  if (opt.kind === 'deploy' && !/^[0-9a-f]{40}$/.test(opt.version || '')) throw new Error('--version <커밋 40자>가 필요합니다');
  const secs = Number(opt.secs || T.secs);
  // 마감되면 DB까지 가지 않아 장애가 드러나지 않는다.
  if (secs * Number(opt.writes) > 10_000) throw new Error('신청이 정원(최대 10,000)을 넘습니다. --secs나 --writes를 줄이세요');
  const { event } = await newEvent(10_000, 0, new Date(Date.now() - 1000));
  log(`행사 ${event.id}: ${secs}초 동안 신청 초당 ${opt.writes}건, 조회 초당 ${opt.reads}건`);
  const load = k6('fault.js', { EVENT: event.id, SECS: secs, WRITES: opt.writes, READS: opt.reads });
  const begin = Date.now();
  await wait(50_000);
  const at = Date.now();
  log(`장애 넣기: ${opt.kind}`);
  const injected = inject();
  await Promise.all([load, injected]);
  // 처음 30초는 연결을 여는 때라 시험 PC 쪽에서 끊김이 섞인다(장애를 안 넣어도 남). 따로 세고 결과에서는 뺀다.
  const everything = readLines();
  const rows = everything.filter((r) => r.t >= begin + 30_000);
  const warmup = everything.filter((r) => r.t < begin + 30_000);
  const isBad = (r) => r.status === 0 || r.status >= 500;
  const part = (kind) => {
    const all = rows.filter((r) => r.kind === kind);
    // 실패는 사용자가 실패를 알게 된 때로 센다(보낸 시각 + 걸린 시간).
    const ends = all.filter(isBad).map((r) => (r.t + r.ms - at) / 1000);
    const sent = all.filter(isBad).map((r) => (r.t - at) / 1000);
    const ms = all.filter((r) => !isBad(r) && r.t >= at).map((r) => r.ms).sort((a, b) => a - b);
    const before = all.filter((r) => !isBad(r) && r.t < at).map((r) => r.ms).sort((a, b) => a - b);
    const p95 = (a) => a[Math.floor(a.length * 0.95)] ?? null;
    return { total: all.length, failed: sent.length, failedPct: +(100 * sent.length / all.length).toFixed(2),
      // 0은 응답을 못 받은 것(code는 k6 오류 번호, 1220 = 연결 끊김), 나머지는 서버나 CloudFront가 준 5xx
      failures: all.filter(isBad).reduce((m, r) => { const k = `${r.status}${r.code ? ` ${r.code}` : ''}`; m[k] = (m[k] || 0) + 1; return m; }, {}),
      failWindowSec: sent.length ? { from: +Math.min(...sent).toFixed(1), to: +Math.max(...ends).toFixed(1) } : null,
      slowOver3s: ms.filter((x) => x > 3000).length, p95BeforeMs: p95(before), p95AfterMs: p95(ms), maxAfterMs: ms.at(-1) ?? null };
  };
  const list = await admin('GET', `/api/admin/events/${event.id}/registrations`);
  const saved = new Set(list.registrations.map((r) => r.studentId));
  const writes = everything.filter((r) => r.kind === 'write');
  const problems = checkList(list);
  const lost = writes.filter((r) => r.status === 201 && !saved.has(r.sid)).length;
  if (lost) problems.push(`신청됐다고 들었는데 명단에 없는 사람 ${lost}명`);
  if (rows.some((r) => r.t + r.ms < at && isBad(r))) problems.push('장애를 넣기 전에도 실패가 있었음(이 결과는 쓰지 말 것)');
  const { dropped } = readJson('summary.json');
  if (dropped) problems.push(`부하를 ${dropped}건 못 보냄(시험 도구 한계)`);
  report({
    test: 'fault', kind: opt.kind, target: opt.target, secs, injectedAt: new Date(at).toISOString(), write: part('write'), read: part('read'),
    warmup: { total: warmup.length, failed: warmup.filter(isBad).length },
    savedButFailed: writes.filter((r) => isBad(r) && saved.has(r.sid)).length, problems,
  });
}

await T.prepare();
await { open, fault }[command]();

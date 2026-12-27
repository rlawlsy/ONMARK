// 화면 테스트가 붙을 진짜 서버를 띄운다. PostgreSQL·Redis는 미리 켜 두고, 서버 jar는 app에서 ./gradlew bootJar로 만든다.
// 테스트 파일마다 DB와 Redis 번호를 따로 쓰므로 파일끼리 동시에 돌아도 섞이지 않는다.
'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { Pool } = require('pg');
const { createClient } = require('redis');

const PG = { host: '127.0.0.1', port: 15432, user: 'postgres', password: 'test' };
const REDIS = 'redis://127.0.0.1:16379';
const APP_DIR = path.join(__dirname, '..', '..', '..');
const JAR = path.join(APP_DIR, 'build', 'libs', 'onmark.jar');

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

// number는 테스트 파일마다 달라야 한다. Java 테스트(1~7)와도 겹치지 않게 11부터 쓴다.
async function setup(number) {
  if (!fs.existsSync(JAR)) throw new Error(`서버 jar가 없습니다. app에서 ./gradlew bootJar를 먼저 실행하세요: ${JAR}`);
  const dbName = `onmark_web_${number}`;
  const admin = new Pool({ ...PG, database: 'postgres', max: 1 });
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${dbName}`);
  const db = new Pool({ ...PG, database: dbName, max: 2 });
  const redis = createClient({ url: `${REDIS}/${number}` });
  await redis.connect();
  await redis.flushDb();
  const children = [];

  async function startApp() {
    const port = await freePort();
    const child = spawn('java', ['-jar', JAR], {
      cwd: APP_DIR, // 화면 파일(public)을 여기서 찾는다
      env: {
        ...process.env, PORT: String(port), INSTANCE_ID: `app-${children.length + 1}`,
        DB_HOST: PG.host, DB_PORT: String(PG.port), DB_USER: PG.user, DB_PASSWORD: PG.password,
        DB_NAME: dbName, DB_SSL: 'false', DB_POOL: '5', REDIS_URL: `${REDIS}/${number}`,
        ADMIN_TOKEN: 'test-token', PIN_SECRET: 'test-pin-secret-not-real', SEED_SAMPLE: 'false',
      },
      stdio: ['ignore', process.env.TEST_APP_LOG ? 'inherit' : 'ignore', 'inherit'],
    });
    children.push(child);
    const base = `http://127.0.0.1:${port}`;
    await until(async () => {
      if (child.exitCode !== null) throw new Error('서버가 켜지다 꺼졌습니다. TEST_APP_LOG=1로 기록을 볼 수 있습니다');
      const r = await fetch(`${base}/readyz`).catch(() => null);
      return r?.status === 200 && (await r.json()).redis === 'ok';
    }, 60_000, '서버가 뜨지 않음');
    const send = (url, studentId, pin) => post(base + url, { studentId, pin });
    return {
      base, child,
      register: (eventId, studentId, pin = '1234') => send(`/api/events/${eventId}/register`, studentId, pin),
      cancel: (eventId, studentId, pin = '1234') => send(`/api/events/${eventId}/cancel`, studentId, pin),
      wait: (eventId, studentId, pin = '1234') => send(`/api/events/${eventId}/wait`, studentId, pin),
      admin: (url, body) => post(`${base}/api/admin${url}`, body, { 'x-admin-token': 'test-token' }),
    };
  }

  // 행사를 하나 만든다. opensInMs가 양수면 그만큼 뒤에 열린다.
  async function createEvent(capacity, opensInMs = -1000, waitLimit = 0) {
    const { rows } = await db.query(
      `INSERT INTO events (title, capacity, remaining, opens_at, wait_limit)
       VALUES ('시험 행사', $1, $1, now() + $2 * interval '1 millisecond', $3) RETURNING id`, [capacity, opensInMs, waitLimit]);
    return rows[0].id;
  }

  // DB에 실제로 남은 상태
  async function state(eventId) {
    const { rows } = await db.query(
      `SELECT remaining, (SELECT count(*)::int FROM registrations WHERE event_id = e.id) AS taken
       FROM events e WHERE id = $1`, [eventId]);
    return rows[0];
  }

  async function close() {
    await Promise.all(children.map((c) => new Promise((r) => {
      if (c.exitCode !== null || c.signalCode) return r();
      c.once('exit', r);
      c.kill('SIGKILL');
    })));
    await db.end();
    await redis.flushDb();
    await redis.quit();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  }

  return { startApp, createEvent, state, close, db };
}

async function post(url, body, headers = {}) {
  const r = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  return { status: r.status, body: await r.json() };
}

async function until(fn, ms, msg) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(msg);
}

const sid = (n) => String(20_000_000 + n);

module.exports = { setup, sid, until };

// PostgreSQL 연결과 표 만들기. 정원·중복·오픈 시각의 최종 판정은 모두 여기 제약과 쿼리가 한다.
'use strict';
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { log } = require('./log');

// 암호화만 하고 인증서를 확인하지 않으면 중간에서 가로챈 가짜 DB에도 붙는다. AWS가 공개한 RDS 인증서로 확인한다.
const CA_FILE = process.env.DB_CA_FILE || path.join(__dirname, '..', 'certs', 'rds-ap-southeast-2.pem');

const POOL = Number(process.env.DB_POOL || 20);
const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'onmark',
  ssl: process.env.DB_SSL === 'false' ? false : { ca: fs.readFileSync(CA_FILE, 'utf8') },
  max: POOL,
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 3000),
  // 쉬어도 닫지 않는다. 닫아 두면 오픈 순간 모든 서버가 한꺼번에 새로 연결해(암호화·비밀번호 확인) 작은 DB가 몇 초 밀린다.
  idleTimeoutMillis: 0,
  keepAlive: true,
  statement_timeout: 5000,
  query_timeout: 7000, // DB 쪽 제한이 먼저다. 연결이 조용히 끊겨 답이 영영 안 올 때만 걸리고, 그 연결은 버린다.
  // 앱이 행사 줄을 잠근 채 멈추면(S1) 그 행사의 신청이 모두 막힌다. DB가 5초 뒤 연결을 끊어 잠금을 푼다.
  idle_in_transaction_session_timeout: 5000,
});
pool.on('error', (e) => log('pg_pool_error', { msg: e.message }));
// 거래 중간에 DB가 끊기면(예비 DB로 넘어갈 때) 이 오류를 아무도 듣지 않아 프로세스가 죽는다. 듣기만 하면 그 요청만 실패한다.
pool.on('connect', (c) => c.on('error', (e) => log('pg_client_error', { msg: e.message })));

// 서버 여러 대가 동시에 떠도 한 대씩 실행되도록 잠그고 만든다.
async function migrate() {
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(42)');
    await c.query(`CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY, title TEXT NOT NULL, capacity INT NOT NULL,
      remaining INT NOT NULL CHECK (remaining >= 0), opens_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await c.query(`CREATE TABLE IF NOT EXISTS registrations (
      id BIGSERIAL PRIMARY KEY, event_id INT NOT NULL REFERENCES events(id),
      student_id TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (event_id, student_id))`);
    await c.query('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS pin_hash TEXT, ADD COLUMN IF NOT EXISTS ticket_no INT');
    await c.query('CREATE INDEX IF NOT EXISTS registrations_student ON registrations (student_id)');
    await c.query(`ALTER TABLE events
      ADD COLUMN IF NOT EXISTS place TEXT NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS held_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS wait_limit INT NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS issued INT NOT NULL DEFAULT 0`);
    await c.query(`CREATE TABLE IF NOT EXISTS waitlist (
      id BIGSERIAL PRIMARY KEY, event_id INT NOT NULL REFERENCES events(id),
      student_id TEXT NOT NULL, pin_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (event_id, student_id))`);
    await c.query('CREATE INDEX IF NOT EXISTS waitlist_order ON waitlist (event_id, id)');
    await c.query('CREATE INDEX IF NOT EXISTS waitlist_student ON waitlist (student_id)');
    await c.query(`CREATE TABLE IF NOT EXISTS pin_attempts (
      student_id TEXT PRIMARY KEY, fails INT NOT NULL, window_start TIMESTAMPTZ NOT NULL)`);
    const { rows } = await c.query('SELECT count(*)::int AS n FROM events');
    if (rows[0].n === 0 && process.env.SEED_SAMPLE !== 'false') {
      await c.query(`INSERT INTO events (title, capacity, remaining) VALUES
        ('체육대회 풋살 리그', 300, 300), ('가을 축제 부스 운영', 120, 120),
        ('농촌봉사활동', 80, 80), ('졸업생 멘토링 데이', 500, 500)`);
    }
  } finally {
    await c.query('SELECT pg_advisory_unlock(42)').catch(() => {});
    c.release();
  }
}

// 요청을 받기 전에 DB 연결을 미리 다 열어 둔다.
async function warm() {
  const opened = await Promise.allSettled(Array.from({ length: POOL }, () => pool.connect()));
  for (const o of opened) o.value?.release();
}

// 중간에 오류가 나면 모두 되돌린다.
async function transaction(work) {
  const c = await pool.connect();
  let broken;
  try {
    await c.query('BEGIN');
    const r = await work(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch((err) => { broken = err; });
    throw e;
  } finally { c.release(broken); } // 되돌리지도 못한 연결은 버린다
}

module.exports = { pool, migrate, warm, transaction };

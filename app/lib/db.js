// PostgreSQL 연결과 표 만들기. 정원·중복·오픈 시각의 최종 판정은 모두 여기 제약과 쿼리가 한다.
'use strict';
const { Pool } = require('pg');
const { log } = require('./log');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'seonchak',
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
  max: Number(process.env.DB_POOL || 20),
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 3000),
  idleTimeoutMillis: 10000,
  statement_timeout: 5000,
});
pool.on('error', (e) => log('pg_pool_error', { msg: e.message }));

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
    await c.query('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS pin_hash TEXT');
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

module.exports = { pool, migrate };

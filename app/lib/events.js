// 행사 목록과 학생회용 기능(만들기, 명단, 시험용 초기화)
'use strict';
const { pool } = require('./db');
const cache = require('./cache');

const stats = { cacheHit: 0, cacheMiss: 0 };
const COLUMNS = 'id, title, capacity, remaining, opens_at AS "opensAt"';

async function listEvents() {
  const hit = await cache.getList();
  if (hit) { stats.cacheHit++; return { events: hit, cache: 'HIT' }; }
  stats.cacheMiss++;
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM events ORDER BY id`);
  cache.setList(rows);
  return { events: rows, cache: 'MISS' };
}

// 학생회 화면은 방금 바뀐 값이 보여야 하므로 캐시를 거치지 않는다.
async function listEventsFresh() {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM events ORDER BY id DESC`);
  return rows;
}

// 입력을 검사해 { error } 또는 { event }를 돌려준다.
async function createEvent({ title, capacity, opensAt }) {
  const name = typeof title === 'string' ? title.trim() : '';
  if (name.length < 1 || name.length > 60) return { error: '행사 이름은 1~60자로 입력하세요' };
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10_000) return { error: '정원은 1~10,000명으로 입력하세요' };
  const at = new Date(typeof opensAt === 'string' ? opensAt : NaN);
  if (Number.isNaN(at.getTime())) return { error: '오픈 시각을 입력하세요' };
  const { rows } = await pool.query(
    `INSERT INTO events (title, capacity, remaining, opens_at) VALUES ($1, $2, $2, $3) RETURNING ${COLUMNS}`,
    [name, capacity, at]);
  await cache.dropList();
  return { event: rows[0] };
}

// 신청한 순서대로. 없는 행사면 null.
async function listRegistrations(eventId) {
  const ev = await pool.query(`SELECT ${COLUMNS} FROM events WHERE id=$1`, [eventId]);
  if (!ev.rowCount) return null;
  const { rows } = await pool.query(
    `SELECT student_id AS "studentId", created_at AS "createdAt"
     FROM registrations WHERE event_id=$1 ORDER BY id`, [eventId]);
  return { event: ev.rows[0], registrations: rows };
}

// 부하 시험용: 모든 신청을 지우고 정원을 다시 맞춘다.
async function reset(seats) {
  await pool.query('TRUNCATE registrations');
  await pool.query('UPDATE events SET remaining = $1, capacity = $1', [seats]);
  await cache.dropAll();
  stats.cacheHit = 0; stats.cacheMiss = 0;
}

module.exports = { stats, listEvents, listEventsFresh, createEvent, listRegistrations, reset };

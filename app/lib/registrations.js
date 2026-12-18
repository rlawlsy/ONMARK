// 신청, 내 신청 확인, 취소
'use strict';
const crypto = require('crypto');
const { pool } = require('./db');
const cache = require('./cache');
const { log } = require('./log');

const PIN_SECRET = process.env.PIN_SECRET || '';
const PIN_MAX_FAILS = Number(process.env.PIN_MAX_FAILS || 5);
const PIN_WINDOW_SEC = Number(process.env.PIN_WINDOW_SEC || 600);

// 4자리는 만 가지뿐이라 느린 해시를 써도 DB가 유출되면 금방 풀린다. 그래서 DB 밖에 둔 비밀 키로
// HMAC을 만든다. 빠르기 때문에 신청이 몰릴 때 서버 CPU도 거의 쓰지 않는다.
const pinHash = (eventId, studentId, pin) =>
  crypto.createHmac('sha256', PIN_SECRET).update(`${eventId}:${studentId}:${pin}`).digest('hex');

async function register(eventId, studentId, pin) {
  let gated = false;
  if (cache.gateOn()) {
    try {
      const g = await cache.takeSeat(eventId);
      if (g !== 'OK') return g;
      gated = true;
    } catch (e) { log('gate_fail', { msg: e.message }); }
  }
  let result;
  try {
    result = await registerInDb(eventId, studentId, pin);
    return result;
  } finally {
    // DB 연결 실패를 포함해 신청이 저장되지 않은 모든 경우에 잡아 둔 자리를 돌려준다.
    if (gated && result !== 'OK') await cache.giveBackSeat(eventId);
  }
}

async function registerInDb(eventId, studentId, pin) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const up = await c.query(
      `UPDATE events SET remaining = remaining - 1
       WHERE id=$1 AND remaining > 0 AND opens_at <= now() RETURNING remaining`, [eventId]);
    if (!up.rowCount) {
      await c.query('ROLLBACK');
      const { rows } = await c.query('SELECT opens_at > now() AS closed FROM events WHERE id=$1', [eventId]);
      if (!rows.length) return 'NOT_FOUND';
      return rows[0].closed ? 'NOT_OPEN' : 'SOLD_OUT';
    }
    await c.query('INSERT INTO registrations (event_id, student_id, pin_hash) VALUES ($1,$2,$3)',
      [eventId, studentId, pinHash(eventId, studentId, pin)]);
    await c.query('COMMIT');
    return 'OK';
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') return 'DUPLICATE';
    throw e;
  } finally { c.release(); }
}

// 비밀번호를 하나씩 넣어 보는 것을 막는다. 확인하기 "전에" 횟수를 올려야 요청을 한꺼번에 보내도 통하지 않는다.
// 맞으면 방금 올린 1만 빼고 기록은 남긴다. 지워 버리면 자기가 아는 비밀번호로 횟수를 계속 되돌릴 수 있다.
async function withPinLimit(studentId, check) {
  const { rows } = await pool.query(
    `INSERT INTO pin_attempts AS p (student_id, fails, window_start) VALUES ($1, 1, now())
     ON CONFLICT (student_id) DO UPDATE SET
       fails = CASE WHEN p.window_start < now() - $2 * interval '1 second' THEN 1 ELSE p.fails + 1 END,
       window_start = CASE WHEN p.window_start < now() - $2 * interval '1 second' THEN now() ELSE p.window_start END
     RETURNING fails, ceil(extract(epoch FROM window_start - now()) + $2)::int AS retry`,
    [studentId, PIN_WINDOW_SEC]);
  if (rows[0].fails > PIN_MAX_FAILS) return { result: 'LOCKED', retryAfterSec: Math.max(rows[0].retry, 1) };
  const found = await check();
  if (found) await pool.query('UPDATE pin_attempts SET fails = greatest(fails - 1, 0) WHERE student_id=$1', [studentId]);
  return found || { result: 'WRONG_PIN' };
}

// 비밀번호가 맞는 신청만 보여 준다(행사마다 다른 비밀번호를 쓸 수 있다).
function findMine(studentId, pin) {
  return withPinLimit(studentId, async () => {
    const { rows } = await pool.query(
      `SELECT r.event_id AS "eventId", e.title, r.created_at AS "createdAt", r.pin_hash AS hash
       FROM registrations r JOIN events e ON e.id = r.event_id WHERE r.student_id=$1 ORDER BY r.id`, [studentId]);
    const mine = rows.filter((r) => r.hash === pinHash(r.eventId, studentId, pin))
      .map(({ hash, ...r }) => r);
    return mine.length ? { result: 'OK', registrations: mine } : null;
  });
}

function cancel(eventId, studentId, pin) {
  return withPinLimit(studentId, async () => {
    const hash = pinHash(eventId, studentId, pin);
    const own = await pool.query(
      'SELECT 1 FROM registrations WHERE event_id=$1 AND student_id=$2 AND pin_hash=$3', [eventId, studentId, hash]);
    if (!own.rowCount) return null;

    const c = await pool.connect();
    let removed = false;
    try {
      await c.query('BEGIN');
      // 신청과 같은 순서(행사 → 신청)로 잠가야, 같은 학번의 신청과 취소가 겹쳐도 서로를 기다리다 멈추지 않는다.
      await c.query('SELECT 1 FROM events WHERE id=$1 FOR UPDATE', [eventId]);
      const del = await c.query(
        'DELETE FROM registrations WHERE event_id=$1 AND student_id=$2 AND pin_hash=$3', [eventId, studentId, hash]);
      removed = del.rowCount === 1;
      if (removed) await c.query('UPDATE events SET remaining = remaining + 1 WHERE id=$1', [eventId]);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { c.release(); }
    if (removed && cache.gateOn()) await cache.giveBackSeat(eventId);
    return { result: 'OK' }; // 동시에 두 번 눌러도 자리는 한 번만 늘고, 둘 다 취소된 것으로 답한다.
  });
}

module.exports = { hasSecret: () => PIN_SECRET.length >= 16, register, findMine, cancel };

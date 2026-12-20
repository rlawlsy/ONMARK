// 신청, 대기, 내 신청 확인, 취소.
// 지키는 규칙: 대기자가 있으면 남은 자리는 0이다. 그래야 새로 온 사람이 대기자보다 먼저 자리를 가져가지 못한다.
// 그래서 자리 수를 바꾸는 일은 모두 행사 줄을 먼저 잠그고 한다(잠그는 순서가 같아 서로 기다리다 멈추지도 않는다).
'use strict';
const crypto = require('crypto');
const { pool, transaction } = require('./db');
const cache = require('./cache');
const { log } = require('./log');

const PIN_SECRET = process.env.PIN_SECRET || '';
const PIN_MAX_FAILS = Number(process.env.PIN_MAX_FAILS || 5);
const PIN_WINDOW_SEC = Number(process.env.PIN_WINDOW_SEC || 600);

// 4자리는 만 가지뿐이라 느린 해시를 써도 DB가 유출되면 금방 풀린다. 그래서 DB 밖에 둔 비밀 키로
// HMAC을 만든다. 빠르기 때문에 신청이 몰릴 때 서버 CPU도 거의 쓰지 않는다.
const pinHash = (eventId, studentId, pin) =>
  crypto.createHmac('sha256', PIN_SECRET).update(`${eventId}:${studentId}:${pin}`).digest('hex');

// Redis에서 자리를 먼저 잡고 DB에 저장한다. 결과가 keep이 아니면(오류 포함) 잡은 자리를 돌려준다.
// DB가 자리가 없다고 하면 돌려주지 않는다. Redis 숫자가 실제보다 컸던 것이라, 돌려주면 계속 DB까지 보내게 된다.
async function gated(kind, eventId, keep, save) {
  let taken = false;
  if (cache.gateOn()) {
    try {
      const g = await cache.take(kind, eventId);
      if (g !== 'OK') return { result: g };
      taken = true;
    } catch (e) { log('gate_fail', { msg: e.message }); }
  }
  let r;
  try {
    r = await save();
    return r;
  } finally {
    if (taken && r?.result !== keep && r?.result !== cache.KINDS[kind].full) await cache.giveBack(kind, eventId);
  }
}

function duplicate(e) {
  if (e.code === '23505') return { result: 'DUPLICATE' };
  throw e;
}

// 자리가 있으면 하나 줄이고 번호표를 만든다. 번호는 행사마다 1부터 오르고, 취소돼도 다시 쓰지 않는다.
// 한 문장으로 보내야 한다. 나눠 보내면 DB와 오가는 동안 행사 줄을 계속 잠그고 있어, 오픈 순간 모두가 그만큼씩 줄을 선다.
async function takeSeat(db, eventId, studentId, hash) {
  const { rows } = await db.query(
    `WITH seat AS (
       UPDATE events SET remaining = remaining - 1, issued = issued + 1
       WHERE id=$1 AND remaining > 0 AND opens_at <= now() AND closed_at IS NULL RETURNING issued
     )
     INSERT INTO registrations (event_id, student_id, pin_hash, ticket_no)
     SELECT $1, $2, $3, issued FROM seat RETURNING ticket_no AS "ticketNo"`, [eventId, studentId, hash]);
  return rows[0]?.ticketNo ?? null;
}

const register = (eventId, studentId, pin) => gated('seats', eventId, 'OK', async () => {
  const ticketNo = await takeSeat(pool, eventId, studentId, pinHash(eventId, studentId, pin));
  if (ticketNo) return { result: 'OK', ticketNo };
  const { rows } = await pool.query(
    'SELECT opens_at > now() AS early, closed_at IS NOT NULL AS closed FROM events WHERE id=$1', [eventId]);
  if (!rows.length) return { result: 'NOT_FOUND' };
  return { result: rows[0].closed ? 'CLOSED' : rows[0].early ? 'NOT_OPEN' : 'SOLD_OUT' };
}).catch(duplicate);

const joinWaitlist = (eventId, studentId, pin) => gated('waits', eventId, 'WAITING', () => transaction(async (c) => {
  const { rows } = await c.query(
    `SELECT remaining, wait_limit, opens_at > now() AS early, closed_at IS NOT NULL AS closed
     FROM events WHERE id=$1 FOR UPDATE`, [eventId]);
  if (!rows.length) return { result: 'NOT_FOUND' };
  const ev = rows[0];
  if (ev.closed) return { result: 'CLOSED' };
  if (ev.early) return { result: 'NOT_OPEN' };
  const hash = pinHash(eventId, studentId, pin);
  // 누르는 사이에 자리가 났으면 대기시키지 않고 바로 신청한다.
  if (ev.remaining > 0) return { result: 'OK', ticketNo: await takeSeat(c, eventId, studentId, hash) };
  const { rows: [now] } = await c.query(
    `SELECT EXISTS (SELECT 1 FROM registrations WHERE event_id=$1 AND student_id=$2) AS registered,
       EXISTS (SELECT 1 FROM waitlist WHERE event_id=$1 AND student_id=$2) AS waiting,
       (SELECT count(*)::int FROM waitlist WHERE event_id=$1) AS n`, [eventId, studentId]);
  if (now.registered) return { result: 'DUPLICATE' };
  if (now.waiting) return { result: 'ALREADY_WAITING' };
  if (now.n >= ev.wait_limit) return { result: 'WAIT_FULL' };
  await c.query('INSERT INTO waitlist (event_id, student_id, pin_hash) VALUES ($1,$2,$3)', [eventId, studentId, hash]);
  return { result: 'WAITING', position: now.n + 1 };
}).catch(duplicate));

// 맨 앞 대기자를 신청자로 옮긴다. 행사 줄을 잠근 상태에서만 부른다. 대기자가 없으면 false.
async function promoteNext(c, eventId) {
  const { rowCount } = await c.query(
    `WITH next AS (
       DELETE FROM waitlist WHERE id = (SELECT id FROM waitlist WHERE event_id=$1 ORDER BY id LIMIT 1)
       RETURNING student_id, pin_hash
     ), ev AS (
       UPDATE events SET issued = issued + 1 WHERE id=$1 AND EXISTS (SELECT 1 FROM next) RETURNING issued
     )
     INSERT INTO registrations (event_id, student_id, pin_hash, ticket_no)
     SELECT $1, next.student_id, next.pin_hash, ev.issued FROM next, ev`, [eventId]);
  return rowCount === 1;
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

// 비밀번호가 맞는 신청과 대기만 보여 준다(행사마다 다른 비밀번호를 쓸 수 있다).
function findMine(studentId, pin) {
  return withPinLimit(studentId, async () => {
    const { rows } = await pool.query(
      `SELECT m.*, e.title, e.place, e.held_at AS "heldAt" FROM (
         SELECT event_id AS "eventId", 'CONFIRMED' AS status, ticket_no AS "ticketNo", NULL::int AS position,
           created_at AS "createdAt", pin_hash AS hash FROM registrations WHERE student_id=$1
         UNION ALL
         SELECT w.event_id, 'WAITING', NULL, (SELECT count(*)::int FROM waitlist x WHERE x.event_id = w.event_id AND x.id <= w.id),
           w.created_at, w.pin_hash FROM waitlist w WHERE w.student_id=$1
       ) m JOIN events e ON e.id = m."eventId" ORDER BY m."createdAt"`, [studentId]);
    const mine = rows.filter((r) => r.hash === pinHash(r.eventId, studentId, pin)).map(({ hash, ...r }) => r);
    return mine.length ? { result: 'OK', registrations: mine } : null;
  });
}

function cancel(eventId, studentId, pin) {
  return withPinLimit(studentId, async () => {
    const key = [eventId, studentId, pinHash(eventId, studentId, pin)];
    const WHERE = 'WHERE event_id=$1 AND student_id=$2 AND pin_hash=$3';
    const own = await pool.query(`SELECT 1 FROM registrations ${WHERE} UNION ALL SELECT 1 FROM waitlist ${WHERE}`, key);
    if (!own.rowCount) return null;

    const freed = await transaction(async (c) => {
      await c.query('SELECT 1 FROM events WHERE id=$1 FOR UPDATE', [eventId]);
      if ((await c.query(`DELETE FROM registrations ${WHERE}`, key)).rowCount) {
        if (await promoteNext(c, eventId)) return 'waits'; // 자리는 다음 대기자가 이어받고, 대기 자리가 하나 빈다.
        await c.query('UPDATE events SET remaining = remaining + 1 WHERE id=$1', [eventId]);
        return 'seats';
      }
      return (await c.query(`DELETE FROM waitlist ${WHERE}`, key)).rowCount ? 'waits' : null;
    });
    if (freed && cache.gateOn()) await cache.giveBack(freed, eventId);
    return { result: 'OK' }; // 동시에 두 번 눌러도 자리는 한 번만 늘고, 둘 다 취소된 것으로 답한다.
  });
}

module.exports = { hasSecret: () => PIN_SECRET.length >= 16, register, joinWaitlist, promoteNext, findMine, cancel };

// 행사 보기와 학생회용 기능(만들기, 고치기, 마감, 지우기, 명단)
'use strict';
const { pool, transaction } = require('./db');
const cache = require('./cache');
const { promoteNext } = require('./registrations');

const stats = { cacheHit: 0, cacheMiss: 0 };
const COLUMNS = `id, title, place, held_at AS "heldAt", capacity, remaining, opens_at AS "opensAt", closed_at AS "closedAt",
  wait_limit AS "waitLimit", (SELECT count(*)::int FROM waitlist w WHERE w.event_id = events.id) AS waiting`;
const DETAIL = `${COLUMNS}, description`;
const MISSING = { status: 404, error: '없는 행사입니다' };

// 마지막으로 받은 값을 서버마다 기억해 두고, DB가 멈춘 동안에는 그 값을 보여 준다(보는 화면에만 쓰고 신청 판정에는 쓰지 않는다).
const STALE_MAX_MS = 5 * 60_000;
const RETRY_DB_MS = 2000; // DB가 방금 실패했으면 이 시간 동안은 묻지 않는다. 물을 때마다 사용자가 몇 초씩 기다리기 때문이다.
const last = new Map(); // key → { value, at, failedAt }
const remember = (key, value) => (value ? last.set(key, { value, at: Date.now(), failedAt: 0 }) : last.delete(key));

async function cached(key, load) {
  const hit = await cache.getJson(key);
  if (hit) { stats.cacheHit++; remember(key, hit); return { value: hit, cache: 'HIT' }; }
  stats.cacheMiss++;
  const old = last.get(key);
  const usable = old && Date.now() - old.at < STALE_MAX_MS;
  if (usable && Date.now() - old.failedAt < RETRY_DB_MS) return { value: old.value, cache: 'STALE' };
  try {
    const value = await cache.once(key, async () => {
      const fresh = await load();
      if (fresh) cache.setJson(key, fresh);
      remember(key, fresh);
      return fresh;
    });
    return { value, cache: 'MISS' };
  } catch (e) {
    if (!usable) throw e;
    old.failedAt = Date.now();
    return { value: old.value, cache: 'STALE' };
  }
}

async function getEventFresh(id) {
  return (await pool.query(`SELECT ${DETAIL} FROM events WHERE id=$1`, [id])).rows[0] || null;
}

// 목록은 몇 초마다 다시 받는 응답이라 긴 설명은 빼고, 행사 페이지에서 한 번만 받는다.
const listEvents = () => cached(cache.LIST, async () => (await pool.query(`SELECT ${COLUMNS} FROM events ORDER BY id`)).rows);
const getEvent = (id) => cached(cache.eventKey(id), () => getEventFresh(id));

// 학생회 화면은 방금 바뀐 값이 보여야 하므로 캐시를 거치지 않는다.
async function listEventsFresh() {
  return (await pool.query(`SELECT ${DETAIL} FROM events ORDER BY id DESC`)).rows;
}

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const toText = (v) => (typeof v === 'string' ? v.trim() : '');
function toDate(v) {
  const d = new Date(typeof v === 'string' ? v : NaN);
  return Number.isNaN(d.getTime()) ? null : d;
}

// 입력을 검사해 { error } 또는 { values }를 돌려준다. values 순서는 아래 SQL의 $1~$7과 같다.
function parse(body) {
  const title = toText(body.title);
  const place = toText(body.place);
  const description = toText(body.description);
  const opensAt = toDate(body.opensAt);
  const heldAt = body.heldAt ? toDate(body.heldAt) : null;
  const waitLimit = body.waitLimit ?? 0;
  if (title.length < 1 || title.length > 60) return { error: '행사 이름은 1~60자로 입력하세요' };
  if (place.length > 60) return { error: '장소는 60자까지 입력할 수 있습니다' };
  if (description.length > 1000) return { error: '설명은 1,000자까지 입력할 수 있습니다' };
  if (!isInt(body.capacity, 1, 10_000)) return { error: '정원은 1~10,000명으로 입력하세요' };
  if (!isInt(waitLimit, 0, 10_000)) return { error: '대기 인원은 0~10,000명으로 입력하세요' };
  if (!opensAt) return { error: '오픈 시각을 입력하세요' };
  if (body.heldAt && !heldAt) return { error: '행사 날짜를 다시 입력하세요' };
  return { capacity: body.capacity, values: [title, place, description, heldAt, opensAt, waitLimit, body.capacity] };
}

async function createEvent(body) {
  const { error, values } = parse(body);
  if (error) return { status: 400, error };
  const { rows } = await pool.query(
    `INSERT INTO events (title, place, description, held_at, opens_at, wait_limit, capacity, remaining)
     VALUES ($1, $2, $3, $4, $5, $6, $7::int, $7::int) RETURNING id`, values);
  await cache.dropEvent(rows[0].id);
  return { status: 201, event: await getEventFresh(rows[0].id) };
}

async function updateEvent(id, body) {
  const { error, values, capacity } = parse(body);
  if (error) return { status: 400, error };
  const failed = await transaction(async (c) => {
    const { rows } = await c.query('SELECT capacity - remaining AS taken FROM events WHERE id=$1 FOR UPDATE', [id]);
    if (!rows.length) return MISSING;
    const { taken } = rows[0];
    if (capacity < taken) return { status: 409, error: `이미 ${taken}명이 신청해 정원을 그보다 줄일 수 없습니다` };
    await c.query(
      `UPDATE events SET title=$1, place=$2, description=$3, held_at=$4, opens_at=$5, wait_limit=$6,
         capacity=$7::int, remaining=$7::int - $8::int WHERE id=$9`, [...values, taken, id]);
    // 늘어난 자리는 대기자에게 먼저 준다.
    for (let left = capacity - taken; left > 0 && await promoteNext(c, id); left--) {
      await c.query('UPDATE events SET remaining = remaining - 1 WHERE id=$1', [id]);
    }
    return null;
  });
  if (failed) return failed;
  await cache.dropEvent(id);
  return { status: 200, event: await getEventFresh(id) };
}

// 일찍 마감하거나 다시 연다. 이미 줄을 선 대기자는 마감 뒤에도 취소가 나오면 순서대로 확정된다.
async function setClosed(id, closed) {
  const { rowCount } = await pool.query(
    'UPDATE events SET closed_at = CASE WHEN $2::boolean THEN coalesce(closed_at, now()) END WHERE id=$1', [id, closed]);
  if (!rowCount) return MISSING;
  await cache.dropEvent(id);
  return { status: 200, event: await getEventFresh(id) };
}

// 신청자가 있는 행사는 지우지 않는다. 실수로 명단을 잃지 않도록 마감만 할 수 있다.
async function removeEvent(id) {
  const failed = await transaction(async (c) => {
    if (!(await c.query('SELECT 1 FROM events WHERE id=$1 FOR UPDATE', [id])).rowCount) return MISSING;
    const { rows } = await c.query(
      `SELECT EXISTS (SELECT 1 FROM registrations WHERE event_id=$1)
         OR EXISTS (SELECT 1 FROM waitlist WHERE event_id=$1) AS used`, [id]);
    if (rows[0].used) return { status: 409, error: '신청자가 있는 행사는 지울 수 없습니다. 대신 마감하세요' };
    await c.query('DELETE FROM events WHERE id=$1', [id]);
    return null;
  });
  if (failed) return failed;
  await cache.dropEvent(id);
  return { status: 200, removed: true };
}

async function listRegistrations(id) {
  const event = await getEventFresh(id);
  if (!event) return null;
  const [confirmed, waiting] = await Promise.all([
    pool.query(`SELECT ticket_no AS "ticketNo", student_id AS "studentId", created_at AS "createdAt"
      FROM registrations WHERE event_id=$1 ORDER BY id`, [id]),
    pool.query(`SELECT student_id AS "studentId", created_at AS "createdAt" FROM waitlist WHERE event_id=$1 ORDER BY id`, [id]),
  ]);
  return { event, registrations: confirmed.rows, waiting: waiting.rows };
}

// 부하 시험용: 모든 신청을 지우고 정원을 다시 맞춘다.
async function reset(seats) {
  await pool.query('TRUNCATE registrations, waitlist');
  await pool.query('UPDATE events SET remaining = $1, capacity = $1, issued = 0', [seats]);
  await cache.dropAll();
  stats.cacheHit = 0; stats.cacheMiss = 0;
}

module.exports = {
  stats, listEvents, getEvent, getEventFresh, listEventsFresh,
  createEvent, updateEvent, setClosed, removeEvent, listRegistrations, reset,
};

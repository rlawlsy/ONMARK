// 거래 중간(요청과 요청 사이)에 DB 연결이 끊겨도 프로세스가 살아 있는지 본다. failure.test.js가 따로 띄워 실행한다.
'use strict';
const { pool, transaction } = require('../../lib/db');
(async () => {
  const error = await transaction(async (c) => {
    const { rows } = await c.query('SELECT pg_backend_pid() AS pid');
    await pool.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
    await new Promise((r) => setTimeout(r, 200));
    await c.query('SELECT 1');
  }).then(() => null, (e) => e);
  const { rows } = await pool.query('SHOW idle_in_transaction_session_timeout');
  console.log(error ? 'SURVIVED' : 'NO_ERROR', Object.values(rows[0])[0]);
  process.exit(0);
})();

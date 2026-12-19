'use strict';
const os = require('os');

const INSTANCE = process.env.INSTANCE_ID || os.hostname();
const VERSION = process.env.APP_VERSION || 'dev'; // 배포한 커밋. 이미지를 만들 때 넣는다.

function log(event, extra = {}) {
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), event, instance: INSTANCE, ...extra }) + '\n');
}

module.exports = { log, INSTANCE, VERSION };

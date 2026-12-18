'use strict';
const os = require('os');

const INSTANCE = process.env.INSTANCE_ID || os.hostname();

function log(event, extra = {}) {
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), event, instance: INSTANCE, ...extra }) + '\n');
}

module.exports = { log, INSTANCE };

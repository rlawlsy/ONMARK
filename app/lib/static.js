// 빌드된 화면(app/public)을 시작할 때 메모리에 올려 둔다. 요청 경로로 파일을 찾지 않으므로
// ../ 같은 경로로 다른 파일을 읽을 수 없다.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const files = new Map();

(function load(dir, prefix) {
  if (!fs.existsSync(dir)) return;
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const type = TYPES[path.extname(d.name)];
    if (d.isDirectory()) load(path.join(dir, d.name), `${prefix}${d.name}/`);
    else if (type) files.set(`${prefix}${d.name}`, { type, body: fs.readFileSync(path.join(dir, d.name)) });
  }
})(ROOT, '/');

// 화면 주소는 모두 같은 index.html이 받고, 어떤 화면인지는 브라우저가 주소를 보고 나눈다.
const PAGES = /^\/(|my|admin|(admin\/)?e\/\d{1,9})$/;
function find(pathname) {
  const file = files.get(PAGES.test(pathname) ? '/index.html' : pathname);
  if (!file) return null;
  return {
    body: file.body,
    headers: {
      'content-type': file.type,
      // assets/의 파일 이름에는 내용 해시가 들어 있어 오래 저장해도 된다.
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    },
  };
}

module.exports = { find };

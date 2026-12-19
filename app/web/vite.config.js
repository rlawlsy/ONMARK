import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 빌드 결과는 앱 서버가 내보내는 app/public에 둔다.
export default defineConfig({
  plugins: [react()],
  // 작은 글꼴 조각도 파일로 둔다. 코드에 끼워 넣으면 보안 정책(CSP)이 막는다.
  build: { outDir: '../public', emptyOutDir: true, assetsInlineLimit: 0 },
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
});

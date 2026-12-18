import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 빌드 결과는 앱 서버가 내보내는 app/public에 둔다.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../public', emptyOutDir: true },
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
});

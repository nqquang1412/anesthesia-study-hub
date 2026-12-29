import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
    // Cả hai thư mục có thể chứa bản sao mã nguồn từ các lần kiểm thử trước.
    exclude: [...configDefaults.exclude, 'target/**', 'artifacts/**'],
  },
});

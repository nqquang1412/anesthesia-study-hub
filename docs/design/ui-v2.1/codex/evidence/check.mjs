// Chạy ở root. Không dùng vite.config.ts và không nạp tệp môi trường.
import { startVitest } from "vitest/node";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
delete process.env.CI;
const ctx = await startVitest("test", [], {
  config: false, watch:false, run:true, environment:"jsdom", include:["src/**/*.test.{ts,tsx}"],
  cache:false, reporters:["default"]
}, {envDir:false, configFile:false, plugins:[react(),tailwind()]});
await ctx.close();

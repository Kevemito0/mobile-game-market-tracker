import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Served from https://<user>.github.io/<repo>/ ; override with VITE_BASE for other hosts.
export default defineConfig({
  base: process.env.VITE_BASE ?? "/mobile-game-market-tracker/",
  plugins: [react(), tailwindcss()],
  build: { sourcemap: false, chunkSizeWarningLimit: 700 },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});

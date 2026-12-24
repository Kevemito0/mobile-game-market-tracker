import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Served from https://<user>.github.io/<repo>/ ; override with VITE_BASE for other hosts.
export default defineConfig({
  base: process.env.VITE_BASE ?? "/mobile-game-market-tracker/",
  plugins: [react(), tailwindcss()],
  build: {
    sourcemap: false, chunkSizeWarningLimit: 700,
    // libraries change rarely: in a file of their own they stay in the browser's cache when we publish
    rollupOptions: { output: { manualChunks: (id: string) => (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@supabase)\//.test(id) ? "vendor" : undefined) } },
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});

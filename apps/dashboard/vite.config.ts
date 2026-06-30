// SPDX-License-Identifier: MIT
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", sourcemap: false },
  // Local dev only (ignored by `vite build`). The SPA calls same-origin /api/* (see
  // src/api.ts); in production the dashboard-proxy Worker serves the SPA and handles
  // those calls. Here we mirror that by forwarding /api → the proxy (`wrangler dev`,
  // :8788), which checks the admin session, injects the edge API key, and forwards to
  // the edge Worker (:8787). Ports are pinned in each app's wrangler.toml [dev] block.
  server: {
    proxy: {
      "/api": "http://localhost:8788",
    },
  },
});

import path from "node:path";
import process from "node:process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],

  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },

  // Options for `tauri dev` and `tauri build`:
  // 1. do not hide Rust errors behind Vite's screen clearing
  clearScreen: false,
  // 2. Tauri expects a fixed port, so fail if it is taken
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. Rust sources are rebuilt by Tauri, not Vite
      ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**"],
    },
  },
}));

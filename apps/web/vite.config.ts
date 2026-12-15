import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiTarget = process.env.HOOTSUITE_ISH_API_URL ?? "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: ["es2022", "chrome100", "safari15"],
    outDir: "dist",
    emptyOutDir: true,
  },
});

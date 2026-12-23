import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Django serves the built app: its files from /static/app/, its page from /staff/.
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/static/app/" : "/staff/",
  plugins: [react(), tailwindcss()],
  // The licence texts of everything bundled are published next to the app, as those licences ask.
  build: { outDir: "../server/webapp/app", emptyOutDir: true, license: { fileName: "licences.md" } },
  server: { proxy: { "/api": "http://localhost:8000" } },
}));

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Two pages: index.html is the staff app under /staff/, site.html is the restaurant's website. Django serves both, their files from /static/app/.
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/static/app/" : "/staff/",
  plugins: [react(), tailwindcss()],
  // The licence texts of everything bundled are published next to the app, as those licences ask.
  build: { outDir: "../server/webapp/app", emptyOutDir: true, license: { fileName: "licences.md" }, rolldownOptions: { input: ["index.html", "site.html"] } },
  server: { proxy: { "/api": "http://localhost:8000" } },
}));

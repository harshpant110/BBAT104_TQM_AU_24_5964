import { defineConfig } from "vite";

// The program behind the staff app is one file of its own, because browsers load no parts for it. Built after the pages, into the same folder.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "../server/webapp/app",
    emptyOutDir: false,
    rolldownOptions: { input: "src/worker.ts", output: { entryFileNames: "worker.js", format: "iife" } },
  },
});

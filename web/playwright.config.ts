import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const python = process.env.PYTHON ?? "python";
if (!process.env.TEST_WORKER_INDEX) execFileSync(python, ["manage.py", "collectstatic", "--noinput", "-v", "0"], { cwd: "../server", stdio: "inherit" });

/** Where the walkthrough of backups puts a copy: the service that makes them runs only in Docker. */
export const copies = join(tmpdir(), "restroflow-walkthrough-backups");

/** The real server on a throwaway database that is deleted afterwards. Build the app first. */
const server = (name: string, port: number, data = name) => ({
  command: `${python} manage.py testserver ../web/e2e/${data}.json --noinput --addrport ${port}`,
  cwd: "../server",
  url: `http://localhost:${port}/health`,
  env: {
    POSTGRES_DB: `walkthrough_${name}`,
    POSTGRES_KEEP_OPEN: "0",
    PUBLIC_URL: `http://localhost:${port}`,
    EMAIL_HOST: "localhost",
    EMAIL_PORT: "8098",
    EMAIL_TLS: "no",
    PRACTICE_PAYMENTS: "yes",
    BACKUP_FOLDER: copies,
  },
});

// Each walkthrough has its own server and database, so they run side by side.
export default defineConfig({
  testDir: "e2e",
  timeout: 300_000, // a whole day in one test; each single step still has 8 seconds
  reporter: "list",
  expect: { timeout: 8000 },
  use: { locale: "en-IN", timezoneId: "Asia/Kolkata", screenshot: "only-on-failure", actionTimeout: 8000 },
  projects: [
    { name: "foundations", testMatch: "foundations.spec.ts", use: { baseURL: "http://localhost:8099" } },
    { name: "service", testMatch: "service.spec.ts", use: { baseURL: "http://localhost:8097" } },
    { name: "floor", testMatch: "floor.spec.ts", use: { baseURL: "http://localhost:8095" } },
    { name: "stock", testMatch: "stock.spec.ts", use: { baseURL: "http://localhost:8094" } },
    { name: "money", testMatch: "money.spec.ts", use: { baseURL: "http://localhost:8093" } },
    { name: "staff", testMatch: "staff.spec.ts", use: { baseURL: "http://localhost:8092" } },
    { name: "customers", testMatch: "customers.spec.ts", use: { baseURL: "http://localhost:8091" } },
    { name: "safety", testMatch: "safety.spec.ts", use: { baseURL: "http://localhost:8090" } },
    { name: "paying", testMatch: "paying.spec.ts", use: { baseURL: "http://localhost:8089" } },
    { name: "devices", testMatch: "devices.spec.ts", use: { baseURL: "http://localhost:8088" } },
    { name: "kiosk", testMatch: "kiosk.spec.ts", use: { baseURL: "http://localhost:8087" } },
    { name: "office", testMatch: "office.spec.ts", use: { baseURL: "http://localhost:8086" } },
    { name: "connections", testMatch: "connections.spec.ts", use: { baseURL: "http://localhost:8085" } },
    { name: "languages", testMatch: "languages.spec.ts", use: { baseURL: "http://localhost:8084" } },
    // The small browser of the other walkthroughs never shows messages.
    { name: "phones", testMatch: "phones.spec.ts", use: { baseURL: "http://localhost:8083", channel: "chromium" } },
    { name: "offline", testMatch: "offline.spec.ts", use: { baseURL: "http://localhost:8082" } },
    { name: "tabs", testMatch: "tabs.spec.ts", use: { baseURL: "http://localhost:8081" } },
    { name: "guests", testMatch: "guests.spec.ts", use: { baseURL: "http://localhost:8096" } },
  ],
  webServer: [
    server("foundations", 8099),
    server("service", 8097),
    server("floor", 8095, "service"),
    server("stock", 8094, "service"),
    server("money", 8093, "service"),
    server("staff", 8092, "service"),
    server("customers", 8091, "service"),
    server("safety", 8090, "service"),
    server("paying", 8089, "service"),
    server("devices", 8088, "service"),
    server("kiosk", 8087, "service"),
    server("office", 8086, "service"),
    server("connections", 8085, "service"),
    server("languages", 8084, "service"),
    server("phones", 8083, "service"),
    server("offline", 8082, "service"),
    server("tabs", 8081, "service"),
    server("guests", 8096),
  ].filter(
    ({ env }) => !process.env.ONLY || process.env.ONLY.split(" ").includes(env.POSTGRES_DB.replace("walkthrough_", "")), // ONLY="money stock" starts just those servers
  ),
});

import { execFileSync } from "node:child_process";
import { defineConfig } from "@playwright/test";

const python = process.env.PYTHON ?? "python";
if (!process.env.TEST_WORKER_INDEX) execFileSync(python, ["manage.py", "collectstatic", "--noinput", "-v", "0"], { cwd: "../server", stdio: "inherit" });

/** The real server on a throwaway database that is deleted afterwards. Build the app first. */
const server = (name: string, port: number) => ({
  command: `${python} manage.py testserver ../web/e2e/${name}.json --noinput --addrport ${port}`,
  cwd: "../server",
  url: `http://localhost:${port}/health`,
  env: { POSTGRES_DB: `walkthrough_${name}`, PUBLIC_URL: `http://localhost:${port}`, EMAIL_HOST: "localhost", EMAIL_PORT: "8098", EMAIL_TLS: "no" },
});

// Each walkthrough has its own server and database, so they run side by side.
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  use: { locale: "en-IN", timezoneId: "Asia/Kolkata", screenshot: "only-on-failure", actionTimeout: 8000 },
  projects: [
    { name: "foundations", testMatch: "foundations.spec.ts", use: { baseURL: "http://localhost:8099" } },
    { name: "service", testMatch: "service.spec.ts", use: { baseURL: "http://localhost:8097" } },
  ],
  webServer: [server("foundations", 8099), server("service", 8097)],
});

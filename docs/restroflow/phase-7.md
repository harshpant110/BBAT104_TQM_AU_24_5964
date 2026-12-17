# Phase 7: security hardening and production readiness

Approved by Harsh on 2026-12-17. Branch: `feature/restroflow-development`.
The operator runbook is in [operations.md](operations.md).

Tooling note: the Graphify connector is not enabled in this session, so
dependency tracing used targeted `grep` instead. Docker was available, but
RestroFlow images could not be built here because the Alpine package mirror
is not on the network allowlist. Docker-level tests therefore used the stock
`postgres:16-alpine` image, plus a stand-in container for the backend's
volumes.

## 1. Security issues found and fixed

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | The uploaded project zip held a real `.env` with a 64-character DB password and a 128-character JWT secret. | Treated as exposed. Added `scripts/restroflow/rotate-secrets.sh`, which changes the DB role password first, then `.env`, then recreates the backend. It never prints secrets, refuses a JWT rotation that would orphan encrypted credentials, and adds a dedicated `INTEGRATION_SECRET_KEY`. | `rotate-secrets.test.sh` passes against an isolated DB. Run again through real `docker compose exec`: old password rejected, new one accepted, compose resolves the new value. |
| 2 | Compose fell back to the public default password `nodedr_dev_pw`. | `POSTGRES_PASSWORD` is now required (`:?`). The backend logs `SECURITY WARNING` at start when the DB password is a placeholder or short. | `docker compose config` fails without it. The warning was seen in a live start. |
| 3 | `INTEGRATION_SECRET_KEY` unset meant gateway credentials were tied to `JWT_SECRET`, and a placeholder key would have been accepted. | The backend refuses to start with a placeholder or short key. `.env.example` sets placeholders only and tells you to set the key on day one. | `deployment-secrets.spec.ts` (4 tests) |
| 4 | The backend image shipped the Docker CLI and compose plugin, used only by the upstream self-updater. | Removed from `apps/backend/Dockerfile`. The backend never calls them (grep for exec and spawn). | Not image-built here; see section 7. |
| 5 | No health checks: web started before the API was ready, and failures were silent. | Backend and web health checks were added, and web waits for a healthy backend. | Health commands run here: exit 0 when the API is up, 1 when it is down. |
| 6 | Container logs were unbounded. | Every service now uses json-file logs at 10 MB × 5. | `docker compose config` |
| 7 | Staff sessions had no idle timeout. A logged-in screen stayed usable for the full 12 h. | See section 4. | e2e and browser tests |
| 8 | Turning off `requireTableSession` (static QR codes can order) was not audited. | It was already limited to the Owner (`settings.manage` is Owner-reserved). Each change is now audited as `security.table_session_requirement_changed` (from, to). | e2e: Manager gets 403; Owner off then on writes 2 audit rows |
| 9 | Upstream install channels (CasaOS, .deb, quickstart) still install stock upstream images, and CasaOS adds the `docker.sock` updater. | Left unchanged for attribution and history, each with a header that says it is not a RestroFlow install path. The documented install is the root compose only. | `quickstart.test.sh` passes; YAML parses |

Checked with no change needed:

- **Updater:** no updater service and no `docker.sock` mount in the root compose. With `UPDATER_URL` unset, the update API reports that it cannot self-update.
- **Images:** named `restroflow-*`, so `docker compose pull` cannot fetch upstream.
- **Ports:** Postgres and the backend are not published, only web on `HOST_PORT`.
- **Swagger:** off when `NODE_ENV=production`.
- **CORS:** exact origins only, never `*`.
- **Cookies:** httpOnly and SameSite=Lax, with Secure via `COOKIE_SECURE`.
- **Headers:** helmet is on.
- **Logs:** no request bodies, passwords or tokens are logged (grep). User audit entries record only that the password changed.
- **Uploads:** validation and private storage are unchanged since phase 3.

## 2. Secrets that require rotation (by type)

- **Database password** (the zip's `.env`): rotate on every machine that used it.
- **JWT signing secret** (same zip): rotate. This signs all staff out and invalidates guest links.
- **Gateway, integration and NFC keys:** none were found configured. Set a dedicated `INTEGRATION_SECRET_KEY` now, before any are saved.
- **Not exposed:** the setup token (random per install, gone after the first owner), `SYNC_API_KEY` and the S3 backup keys (not set).

Git history check: all 86 commits contain neither zip secret value (fixed-string
match), and neither does the working tree. A pattern scan for private keys and
AWS, Stripe, GitHub, Slack and Google keys found nothing. `.env` is gitignored.
The production web build (`.next`, 146 client chunks) contains neither value.
The only secret-like name in the client bundle is the help-text label
`SYNC_API_KEY`.

I could not rotate the secrets on your own machine from here. Run
`scripts/restroflow/rotate-secrets.sh all` there.

## 3. Docker and deployment changes

- `docker-compose.yml`:
  - Required DB password.
  - `STAFF_IDLE_TIMEOUT_MINUTES` (default 30).
  - Backend and web health checks.
  - Web waits for a healthy backend.
  - `HOST_BIND` (default `0.0.0.0`; `127.0.0.1` behind a local HTTPS proxy).
  - Bounded logs.
- **Kept on purpose:** `restart: unless-stopped`, the named volumes, and the USB printer device rules (narrow cgroup rules, not `privileged`).
- **Not set:** CPU and memory limits. A wrong limit OOM-kills a till mid-shift, and the hardware is unknown. Set them per server if needed (see section 7).
- `apps/backend/Dockerfile`: the Docker CLI and compose-plugin stages are removed.
- **TLS and proxy, verified live:** the web proxy passes `X-Forwarded-For` through unchanged. With `TRUST_PROXY=1` the backend keys limits on the right-most entry:
  - The 6th bad login from client A got 429.
  - Client B still got 401.
  - A request from A that prepended a fake address still got 429.

  The HTTPS recipe (`HOST_BIND=127.0.0.1`, `TRUST_PROXY=1`, `COOKIE_SECURE=true`) is documented. The real Caddy, nginx and Cloudflare behaviour was not tested here.

## 4. Session security results

**Idle timeout (new).**

- Browser sign-ins carry an activity stamp (`act`). The server refuses a session idle longer than `STAFF_IDLE_TIMEOUT_MINUTES` (default 30, 0 = off, capped at 720, a bad value falls back to 30) with `401 SESSION_IDLE`. The same check runs on REST and on the realtime socket.
- `POST /auth/activity` refreshes the stamp. It keeps the issue time, so revocation still works, and keeps the absolute 12 h expiry.
- The browser reports only keyboard, mouse and touch use. Reports come at most once a minute, and at most every quarter of the limit for short limits. Polling and live updates never count as use.
- **Exempt:** paired phones (`did` sessions, which lock themselves and can be revoked) and the kitchen display route `/kds` (a wall screen). Both are documented.
- **Browser test** (Chromium, production build, 1-minute limit):
  - An untouched cashier screen went to `/login?reason=idle` with the notice "You were signed out because this screen was not used for a while." Screenshot: `idle-signout-login.png`.
  - A manager pressing a key every 20 s stayed signed in for 110 s.
  - The kitchen display stayed signed in.
- The notice is translated into all 20 public languages.

**Revocation (verified, e2e `restroflow-session`, 11 tests):**

- Changing your own password ends your other sessions and keeps the current one (re-issued).
- A Manager resetting a password ends that person's sessions.
- Deactivation ends sessions at once and blocks sign-in.
- Logout clears the cookie.

Logout is cookie-only: a copied token stays valid until idle or expiry. This
is acceptable because the cookie is httpOnly. A server-side deny list is noted
as an improvement.

**Emergency access:** expiry and audit are covered by the existing
`restroflow-roles` e2e (auto-expiry, scope, reason, start and end), which
passes.

**Guest links:**

- Track and status tokens are signed, purpose-bound and expire after 12 h. A wrong token answers 401, and another order answers 404 (`restroflow-guest`).
- The booking manage link is an unguessable UUID that never expires. It shows only that booking's name, size, time and status, and can cancel only while the booking is pending.

**Rate limits:**

- Login, PIN and register: 5 a minute. The public order, booking and takeaway limits come from phase 6. The app-wide limit is 300 a minute.
- Limits are per IP. Without the HTTPS and `TRUST_PROXY` setup, everyone shares one bucket (section 7).

`requireTableSession` stays on by default (schema default `true`). Turning it
off is Owner-only and audited.

## 5. Backup and actual restore verification

New `scripts/restroflow/backup.sh` and `restore.sh`
([operations.md](operations.md)):

- **Backup:** `pg_dump` custom format, all uploads including `.private/`, SHA-256 sums and a manifest. The folder is mode 700, retention is 14 days, and `.env` and the state volume are excluded.
- **Restore:** checksum and path checks, a safety backup first, recreate the DB, replace the uploads volume, start.

Real test, in an isolated compose project (`rfbk`):

1. **Seed:** the walkthrough DB was loaded into the Docker Postgres. Volume contents: 33 upload files, including 1 private.
2. **Fingerprint:** 11 orders, 3 payments (1,026), 6 users, 16 audit logs, 2 reservations, 3 menu items, 3 tables, plus a SHA-256 of every file.
3. **Back up:** `backup.sh`.
4. **Disaster:** `docker compose down -v` deleted every container and volume.
5. **Rebuild:** fresh empty stack.
6. **Restore:** `restore.sh --yes`.
7. **Result:** the DB fingerprint is identical, and all 33 files are byte-identical, including `.private`.
8. **App check:** the backend started against the restored DB and uploads:
   - Owner `/auth/me` answered 200 and the restaurant profile read back.
   - The private waste photo was served to a Manager (200, bytes identical to the original), refused without a session (401), and not reachable via the public uploads path (404).
9. **Refusals:** a backup with one byte appended to `db.dump` was refused (checksum) with nothing changed. A restore without `--yes` was refused.
10. **Safety backup:** a normal restore took the safety backup first, and the data stayed identical.

The backup script's `docker compose exec backend tar` step ran against the
stand-in container. On the real image it is the same command (busybox tar).

## 6. Tests

| Suite | Result |
|---|---|
| Backend unit | 132 suites passed, 1 skipped; 1,096 passed, 13 skipped |
| Web unit | 166 / 166 |
| Backend e2e, full (fresh DB) | 82 / 82 suites, 783 / 783 tests (re-run after the fix below) |
| First-run e2e | 5 / 5 |
| New `restroflow-session` e2e | 11 / 11 |
| `rotate-secrets.test.sh`, `quickstart.test.sh` | pass |
| Typecheck (backend, web) | clean |
| Lint | backend changed files clean; web 0 errors, 2 upstream warnings |
| Web production build | OK |
| Browser (Chromium) | idle sign-out, active stay, KDS stay: pass |

One failure was found and fixed during the run. The first full e2e run had
15 failing suites, caused by the new session spec. It created an extra Owner
in the shared demo restaurant and did not deactivate it, so the later
"only owner cannot delete the account" test deleted `owner@demo.local`, and
every suite after it lost its login. The spec now deactivates its users in
`afterAll`, as `restroflow-roles` does. The full run was then repeated.

## 7. Remaining production blockers

These are operator steps on the real server that cannot be done from here.

1. **Rotate the exposed secrets** with `rotate-secrets.sh all` on every machine that used the zip's `.env`.
2. **Build and start the real images** (`docker compose up -d --build`) and confirm `docker compose ps` shows all three services healthy. The Dockerfile change and health checks were not image-built here.
3. **Serve over HTTPS** if the site is reachable beyond the LAN (recipe in operations.md). Without it, cookies are not `Secure` and every staff member shares one login rate-limit bucket.
4. **Schedule `backup.sh` daily and copy backups off the machine.** Rehearse one restore on the real host, because the KPI target is 1 restore test a month.
5. **Owner checks the allergen data** for every dish before guests rely on the QR and takeaway allergen display. The code shows what is configured, and the data cannot be verified in code.

## 8. Phase 6 items, classified

| Item | Class | Note |
|---|---|---|
| Real payment gateway verification | Deferred feature | Online payment is not enabled; cashiers settle. Not production-ready until a real provider test passes. |
| Guest receipts | Important improvement | The cashier prints the receipt today. |
| Cancel a pending guest order | Important improvement | Staff can decline; the guest cannot. |
| 15-second guest polling | Deferred feature | Fine at one restaurant's load; sockets later. |
| Booking table-size matching | Important improvement | Seat-count check only; staff assign tables on confirm. |
| Overnight booking slots | Important improvement | Only matters if opening hours pass midnight. |
| English-only booking manage page | Important improvement | Upstream page; translate later. |
| Allergen display verification | Production blocker (data) | See section 7, item 5. |
| Static QR with `requireTableSession` off | Controlled | On by default, Owner-only, now audited. Keep it on. |

**Other important improvements (not blockers):**

- Server-side logout deny list.
- Expire booking manage links after the visit.
- CSP is report-only (upstream); enforce it after a review.
- CPU and memory limits per host.
- A forgot-password flow (ALL-003).

## 9. Commits

On `feature/restroflow-development`, after `f9d23d0` (phase 6):

- `bfe64bb` fix(deploy): require the DB password, add health checks and log limits, drop the Docker CLI
- `08beb09` feat(security): secret rotation script and placeholder-secret checks
- `41f7b47` feat(auth): staff idle timeout and audited table-session switch
- `dbd1ae5` feat(ops): backup and restore scripts for the Docker install
- the docs commit that adds this report and operations.md

No database migrations were added in this phase (`prisma migrate status`:
up to date). The tracker rows updated after verification are ALL-001, ALL-004
and ALL-017 (Done), ALL-016 (In Progress) and MGR-035 (Done).

## 10. Ready for controlled production deployment?

**Not yet.** The code-side security work is done and verified, and the backup
and restore cycle works. RestroFlow can go to controlled production once the
five operator steps in section 7 are done on the real server: secret rotation,
an image build with healthy services, HTTPS, scheduled off-site backups with
one restore rehearsal there, and the allergen data check. Until then, a
critical secret and the real host's backup and recovery remain unverified.

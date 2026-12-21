# RestroFlow operations: deploy, secrets, backup and restore

This is the supported way to run RestroFlow for one restaurant. It uses the
repository-root `docker-compose.yml` only.

## Not RestroFlow install paths

These come from upstream OrderRestro and install stock upstream images:
`casaos/`, `packaging/deb/`, `scripts/quickstart.sh` / `.ps1`, `mobile/demo/`,
`scripts/demo/` and `.github/workflows/docker-publish.yml`. The CasaOS one
also runs the self-updater with the host's `docker.sock`. Do not use them.
They are kept for attribution and history (AGPL-3.0). RestroFlow has no
self-updater, and the backend image no longer contains the Docker CLI.

## First deployment

1. Clone the repository on the server and check out the release branch or tag.
2. `cp .env.example .env && chmod 600 .env`. Replace every placeholder with
   `openssl rand -hex 32`. The backend refuses to start with a placeholder
   `INTEGRATION_SECRET_KEY`. It logs a security warning for a weak database
   password.
3. Keep a copy of `.env` in a password manager, never in the backups.
4. Decide how the app is reached:
   - **LAN only (plain HTTP).** Keep `COOKIE_SECURE=false`. Leave `HOST_BIND`
     and `TRUST_PROXY` unset. Per-IP limits, such as 5 sign-ins a minute, are
     then shared by everyone, because the backend only sees the web container.
   - **HTTPS (recommended, required for internet access).** Run a reverse
     proxy on the same machine (Caddy, nginx, or a Cloudflare Tunnel) and set:
     `HOST_BIND=127.0.0.1`, `COOKIE_SECURE=true`, `TRUST_PROXY=1`,
     `FRONTEND_ORIGIN=https://your.domain` and `PUBLIC_BASE_URL=https://your.domain`.
     The proxy must append the client address to `X-Forwarded-For`. nginx:
     `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. Caddy
     and Cloudflare do this by default. `HOST_BIND=127.0.0.1` matters: with
     `TRUST_PROXY=1` and the port open to the LAN, a client could choose the
     address the limiter sees.
5. Run `docker compose up -d --build`, then `docker compose ps`. All three
   services should report `healthy`.
6. Open the site. The first visit asks for the setup token, which is printed
   in `docker compose logs backend`. Create the Owner account.

Containers restart automatically (`unless-stopped`). Logs rotate at 10 MB × 5
per container. The backend applies database migrations on every start, so an
upgrade is: back up, `git pull`, `docker compose up -d --build`.

## Settings that matter for security

| Variable | Default | Notes |
|---|---|---|
| `POSTGRES_PASSWORD` | none, required | Read by Postgres only when the volume is created. Change it with the rotation script. |
| `JWT_SECRET` | none, required | Signs staff sessions and guest links. Rotating it signs everybody out. |
| `INTEGRATION_SECRET_KEY` | derived from JWT_SECRET | Encrypts saved gateway and integration credentials. Set it from day one. |
| `STAFF_IDLE_TIMEOUT_MINUTES` | 30 | Browser staff sessions end after this long without keyboard, mouse or touch use. 0 = off, max 720. Paired phones and the kitchen display (`/kds`) are exempt. Sessions also end after 12 h regardless. |
| `COOKIE_SECURE` | false | Must be `true` behind HTTPS. |
| `HOST_BIND` / `HOST_PORT` | 0.0.0.0 / 1995 | Where the web container listens. |
| `TRUST_PROXY` | unset | `1` only in the HTTPS setup above. |
| `ENABLE_SWAGGER` | unset | API docs are off in production. Leave unset. |

The owner can turn off "require a table session" for QR codes. Static QR codes
can then order without staff opening the table. Only the Owner can change it
(`settings.manage`), and each change is recorded in the audit log
(`security.table_session_requirement_changed`). Keep it on.

## Rotating secrets

```
scripts/restroflow/rotate-secrets.sh db     # database password
scripts/restroflow/rotate-secrets.sh jwt    # session key (signs everyone out)
scripts/restroflow/rotate-secrets.sh all
```

The script works in this order:

1. It changes the database role password inside Postgres.
2. It updates `.env`.
3. It recreates the backend.

It never prints a secret. It keeps the previous `.env` as
`.env.before-rotation-<time>` (mode 600). Delete that file once the app works.

It refuses to rotate `JWT_SECRET` while saved payment or integration
credentials are encrypted with a key derived from it. In that case, note the
credentials, set `INTEGRATION_SECRET_KEY`, rotate, and enter the credentials
again in Settings. On first use it adds a dedicated `INTEGRATION_SECRET_KEY`.
Test: `scripts/restroflow/rotate-secrets.test.sh`.

**Required before go-live:** the uploaded project zip contained a real `.env`.
Its database password and JWT secret must be treated as exposed. Run
`rotate-secrets.sh all` on every machine that used them.

## Backups

```
scripts/restroflow/backup.sh /var/backups/restroflow
```

Each backup writes `restroflow-<UTC time>/` (mode 700) containing:

- `db.dump`: `pg_dump` custom format of the whole database.
- `uploads.tar.gz`: every uploaded file, public images and the private
  `.private/` uploads such as waste photos.
- `SHA256SUMS` and `MANIFEST.txt`.

Before it counts a backup, the script checks that both files can be read.
`.env` and the `state` volume are not included because they hold secrets.

Retention: backups older than `KEEP_DAYS` (default 14) under that folder are
deleted. Suggested cron entry: `15 3 * * * cd /opt/restroflow && scripts/restroflow/backup.sh /var/backups/restroflow`.
Copy the backup folder off the machine every day, to a second disk, a NAS or
an S3 bucket. A backup on the same disk does not survive a disk failure.

The app's own backups also remain available. **Settings → Backup** offers a
download (Export) and scheduled S3 backups with in-app restore. Both include
the same database and uploads.

Backups contain personal data, password hashes and encrypted credentials.
Store them as carefully as the server.

## Restore

```
scripts/restroflow/restore.sh /var/backups/restroflow/restroflow-<time> --yes
```

The script works in this order:

1. It checks the checksums and that the archive holds only `uploads/` paths.
2. It takes a safety backup of the current state into `backups/pre-restore/`.
   Set `NO_SAFETY_BACKUP=1` on an empty or broken install.
3. It stops web and backend.
4. It recreates the database from `db.dump` and replaces the uploads volume.
5. It starts everything again. Newer migrations apply on start.

After a restore, sign in and check recent bills and an image. Saved gateway
credentials only decrypt with the same `INTEGRATION_SECRET_KEY` (or
`JWT_SECRET` if it was never set), so restore `.env` from the password manager
first.

Rehearse a restore on a spare machine at least once before go-live and after
each major upgrade. A backup is not proven until a restore from it has
worked.

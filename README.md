# OrderRestro — Personal Fork

A personal fork of [Nodedr OrderRestro](https://github.com/Raktim94/orderrestro), an open-source restaurant point-of-sale and management platform.

This repository is independently maintained for learning, development, customization, and extending the original platform.

- **Upstream:** Raktim Ranjit — Nodedr OrderRestro
- **Fork maintainer:** [@harshpant110](https://github.com/harshpant110)
- **License:** AGPL-3.0-only

This is an independent fork, not an official Nodedr release or an endorsed product.

## Project status

This fork is being turned into **RestroFlow**, a billing and management system for one restaurant, on the branch `feature/restroflow-development`. `main` still holds the original upstream code.

RestroFlow adds role workspaces (Owner, Manager, Cashier, Waiter, Kitchen), approvals, till shifts, void-only finance, and a public restaurant website with takeaway, booking and QR ordering. All of this is verified by automated tests and browser walkthroughs. Results and known limitations are in [docs/restroflow/final-report.md](docs/restroflow/final-report.md).

## Technology stack

The inherited codebase uses:

| Area | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript |
| Backend | NestJS, TypeScript |
| Database | PostgreSQL |
| ORM | Prisma |
| Authentication | Passport, JWT |
| Real-time communication | Socket.IO |
| Monorepo tooling | pnpm, Turborepo |
| Deployment | Docker Compose |

These technologies describe the inherited codebase, not independently verified deployment readiness.

## Running RestroFlow

See the [RestroFlow handbook](docs/restroflow/guide.md) for install, environment variables, migrations, roles and workflows. See [operations](docs/restroflow/operations.md) for secrets, HTTPS, backup and restore. In short:

```bash
cp .env.example .env   # replace every placeholder with: openssl rand -hex 32
docker compose up -d --build
docker compose ps      # postgres, backend and web: healthy
```

Then open http://localhost:1995. Never commit `.env`, and never reuse upstream credentials.

## Documentation

- [RestroFlow handbook](docs/restroflow/guide.md), [operations](docs/restroflow/operations.md), [final report](docs/restroflow/final-report.md), [phase reports](docs/restroflow/README.md)
- [AGENTS.md](AGENTS.md) — Development instructions
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture
- [PROJECT.md](docs/PROJECT.md) — Project scope
- [FEATURE-CHECKLIST.md](docs/FEATURE-CHECKLIST.md) — Feature tracking
- [ROADMAP.md](docs/ROADMAP.md) — Development roadmap
- [SECURITY.md](SECURITY.md) — Security reporting
- [SECURITY-AUDIT-REPORT.md](docs/SECURITY-AUDIT-REPORT.md) — Existing security audit documentation
- [ACCESSIBILITY.md](docs/ACCESSIBILITY.md) — Accessibility documentation
- [DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) — UI design system
- [COMPLIANCE-INDIA.md](docs/COMPLIANCE-INDIA.md) — India-related compliance documentation
- [TUTORIAL.md](docs/TUTORIAL.md) — Existing application tutorial

See `docs/` for additional technical documentation.

## License and attribution

This project is based on Nodedr OrderRestro, originally developed by Raktim Ranjit.

The inherited source code is distributed under the GNU Affero General Public License v3.0 only (AGPL-3.0-only).

Original copyright notices, license terms, and applicable attribution requirements must be preserved. Modifications to inherited files must be identified as required by the license.

See [LICENSE](LICENSE), [COPYRIGHT](COPYRIGHT), and [NOTICE](NOTICE).

This fork is independently maintained and must not be represented as an official upstream release.

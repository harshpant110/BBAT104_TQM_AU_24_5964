# OrderRestro — Personal Fork

A personal fork of [Nodedr OrderRestro](https://github.com/Raktim94/orderrestro), an open-source restaurant point-of-sale and management platform.

This repository is independently maintained for learning, development, customization, and extending the original platform.

- **Upstream:** Raktim Ranjit — Nodedr OrderRestro
- **Fork maintainer:** [@harshpant110](https://github.com/harshpant110)
- **License:** AGPL-3.0-only

This is an independent fork, not an official Nodedr release or an endorsed product.

## Project status

The upstream project contains a broad restaurant-management feature set. This fork is undergoing independent review and customization.

Upstream feature descriptions do not constitute independent verification of functionality in this fork. Fork-specific changes and validation results will be documented as development progresses.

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

## Development setup

Fork-specific installation and deployment have not yet been independently verified.

Before running the application:

1. Review the Docker Compose configuration.
2. Review `.env.example` and configure your own secrets.
3. Confirm the required Node.js and pnpm versions.
4. Review backend and frontend environment requirements.
5. Validate database migrations and application startup.

Never commit environment files containing secrets or reuse upstream production credentials.

## Documentation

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

# AGENTS.md — Restaurant Management Fork

## Integrating OrderRestro into a website or app
Read [`prompts/AI_INTEGRATION_PROMPT.md`](prompts/AI_INTEGRATION_PROMPT.md). Essentials:
- Websites use the **Integration API** (`/api/v1/integrations`, `ordr_ext_…` scoped keys), called **server-side only**.
- MCP (`/api/v1/mcp`) uses **personal staff keys** that inherit a person's permissions; never ship one in a website.
- OrderRestro is self-hosted: ask for the instance URL and key; never invent them or commit them.
- The API places orders but does not capture payment. Show "paid" only if the API says so.
- Exact schemas: [`docs/integrations-api.md`](docs/integrations-api.md), [`docs/website-integration.md`](docs/website-integration.md).

## Working on this repo
See `README.md`, `docs/ARCHITECTURE.md`, and the relevant technical documentation. Default branch is `master`. No Co-Authored-By trailers.


## Localization and UI quality

- Preserve the existing localization architecture; inspect the relevant
  dictionaries and translation helpers before changing user-facing text.
- Keep English source messages and all supported language dictionaries
  synchronized. The existing supported languages are English, Spanish,
  French, Italian, and Brazilian Portuguese; verify this against the actual
  application configuration before changing the language set.
- Use the existing translation helpers for staff-facing and public-facing
  messages. Do not expose raw validation-library or internal server errors
  directly to users.
- Use named interpolation placeholders for translated messages.
- Keep customer-entered text, identifiers, and stored form values unchanged.
- Test successful, validation-error, empty, and retry states affected by
  localization. Add focused regression tests where appropriate.
- Do not mark a localization task complete based only on dictionary parity;
  verify that the affected UI actually uses translated messages.

## Change and verification standards

- Prefer small, focused changes that solve a defined requirement.
- Run the relevant tests, type checks, and build after changes.
- Update `docs/ROADMAP.md` when completing or changing a documented milestone.
- Use Conventional Commit subjects:
  `type(scope): concise imperative summary`.
- Never claim a feature is complete without verifying its implementation.

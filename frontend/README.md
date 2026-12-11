# Restaurant Billing System — Frontend

The frontend is the React and TypeScript application built with Vite and
styled with Tailwind CSS. In Docker Compose, the production build is served
by Nginx, which also reverse-proxies API requests to FastAPI.

## Local development

From the repository root:

```bash
cd frontend
npm install
npm run dev
```

Use the configured local development server for frontend work. The deployed
application is served through the Compose frontend service.

## Available package scripts

- `dev`: `vite`
- `build`: `tsc -b && vite build`
- `lint`: `eslint .`
- `preview`: `vite preview`
- `test`: `vitest run`

Run a script using `npm run <script-name>` from this directory.

## Production build

```bash
npm run build
```

The production build is served by the Nginx frontend container in the
Docker Compose deployment.

## Application integration

- REST API base path: `/api/v1`
- Real-time operational updates: Server-Sent Events (SSE)
- SSE endpoint: `/api/v1/events/stream`
- Reverse proxy and production static-file serving: Nginx

The repository root [README](../README.md) contains the complete Getting
Started and application demonstration instructions.

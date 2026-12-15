# Slide AI

Slide AI is a Next.js presentation builder that generates, edits, and exports slide decks as PDF or PPTX. The application targets Cloudflare Workers through OpenNext and uses a separate, private Browser Rendering Worker for PDF generation.

## Stack

- Next.js 16, React 19, and Auth.js
- PostgreSQL/Neon with Drizzle ORM
- OpenNext for Cloudflare Workers
- Cloudflare Browser Rendering for PDF export
- Vitest for security and export regression tests

## Security model

- Document API routes authenticate the user and scope document reads/writes to the owner.
- Production PDF rendering uses the `PDF_RENDERER` Cloudflare Service Binding. The renderer has both `workers_dev` and preview URLs disabled and requires a shared internal token.
- The PDF renderer rejects oversized input, disables JavaScript, blocks external browser requests, applies bounded timeouts, and always closes browser resources.
- Export images are fetched only from exact HTTPS allowlisted hosts. Private, loopback, link-local, metadata, credential-bearing, redirected, oversized, non-image, and invalid-signature responses are rejected.
- Database TLS certificate validation is enabled by default. Insecure database access is permitted only outside production, only for loopback hosts, and only with an explicit opt-in.
- Secrets belong in local ignored files or Cloudflare secrets, never in committed configuration.

## Prerequisites

- A current Node.js LTS release and npm
- A PostgreSQL database
- A Cloudflare account with Workers and Browser Rendering available for Cloudflare deployment
- Google OAuth and Groq credentials for the corresponding application features

## Local development

Install both dependency trees:

```bash
npm ci
npm --prefix workers/pdf-renderer ci
```

Create local configuration from the committed templates:

```bash
cp .env.example .env.local
cp .dev.vars.example .dev.vars
cp workers/pdf-renderer/.dev.vars.example workers/pdf-renderer/.dev.vars
```

Use the same random value of at least 24 characters for `PDF_RENDER_TOKEN` in the app and renderer files. Then start the renderer and app in separate terminals:

```bash
npm --prefix workers/pdf-renderer run dev
npm run dev
```

The app runs at `http://localhost:3000`; its local-only `PDF_WORKER_LOCAL_URL` defaults to the loopback renderer at `http://127.0.0.1:8788`. Production does not accept this URL fallback.

## Configuration

Copy `.env.example` and fill in:

- `APP_ORIGIN`: canonical application origin; HTTPS is required in production.
- `AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: Auth.js credentials.
- `DATABASE_URL`: a PostgreSQL URL. Use verified TLS, for example `sslmode=verify-full`.
- `GROQ_API_KEY`: AI provider key.
- `IMAGE_FETCH_ALLOWED_HOSTS`: comma-separated exact image hostnames. The default is `image.pollinations.ai`.
- `PDF_RENDER_TOKEN`: shared app-to-renderer secret.
- `PDF_WORKER_LOCAL_URL`: optional, non-production, loopback-only renderer URL.

`DATABASE_TLS_ALLOW_INSECURE_LOCAL=true` is an escape hatch only for non-production databases on loopback. It is rejected in production and for remote hosts.

## Validation

Run the local quality gates:

```bash
npm run typecheck:all
npm test
npm --prefix workers/pdf-renderer test
npm run lint
npm audit --omit=dev
npm --prefix workers/pdf-renderer audit --omit=dev
```

Build the OpenNext application and perform a Cloudflare packaging dry run without deploying:

```bash
npm run cf:dry-run
npm --prefix workers/pdf-renderer run build:dry-run
```

## Cloudflare deployment

The root `wrangler.toml` packages `.open-next/worker.js`, serves `.open-next/assets`, and binds the app to the private PDF renderer:

```toml
[[services]]
binding = "PDF_RENDERER"
service = "slide-ai-pdf-renderer"
```

The renderer's `wrangler.toml` deliberately sets `workers_dev = false` and `preview_urls = false`. Do not add a public route for it.

Before deployment, set the same secret on both Workers without storing it in source control:

```bash
npx wrangler secret put PDF_RENDER_TOKEN
npx wrangler secret put PDF_RENDER_TOKEN --config workers/pdf-renderer/wrangler.toml
```

Build and deploy the renderer first, then the application:

```bash
npx wrangler deploy --config workers/pdf-renderer/wrangler.toml
npm run cf:build
npx wrangler deploy
```

Set the remaining application secrets with `wrangler secret put` or the Cloudflare dashboard. Confirm the service names in both Wrangler files match the actual deployed Worker names before deploying.

## Export behavior

- PDF: the authenticated route builds sanitized slide HTML, converts allowed images to validated data URIs, and calls the private renderer through the service binding.
- PPTX: the authenticated route embeds only validated image data and produces a 16:9 presentation.
- Image failures degrade to an empty image value; untrusted remote URLs are never passed through to the renderer or generated document.

## Repository layout

- `app/api`: authenticated Next.js route handlers
- `lib/export`: PDF/PPTX templates, image validation, and renderer client
- `server/config`: validated server configuration
- `workers/pdf-renderer`: private Browser Rendering Worker
- `tests/security`: security and export regression suite

## License

This repository is a technical demonstration project.

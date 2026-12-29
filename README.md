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

If the app reports `PDF_WORKER_UNAVAILABLE` (HTTP 503), the renderer is not running: start it with the first command above and export again. PPTX export does not need the renderer. Without `workers/pdf-renderer/.dev.vars`, that command reads the token from the app's `.env.local`.

Check that the renderer is ready before exporting. `200` with `"status":"ok"` means it can render; `503` names what is missing:

```bash
curl http://127.0.0.1:8788/health
```

The app runs at `http://localhost:3000`; its local-only `PDF_WORKER_LOCAL_URL` defaults to the loopback renderer at `http://127.0.0.1:8788`. Production does not accept this URL fallback.

## Configuration

Copy `.env.example` and fill in:

- `APP_ORIGIN`, `AUTH_URL`: matching canonical application/Auth.js origins; HTTPS is required in production. Start OAuth from this exact hostname so host-only PKCE cookies reach the callback.
- `AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: Auth.js credentials.
- `DATABASE_URL`: a PostgreSQL URL. Use verified TLS, for example `sslmode=verify-full`.
- `GROQ_API_KEY`: AI provider key. It is resolved lazily when an AI operation runs, so builds do not require a real key.
- `GROQ_MODEL`: Groq model name; defaults to the catalog-verified `openai/gpt-oss-20b`. The retired `llama-3.1-8b-instant` value is mapped to this model for local backward compatibility.
- `GROQ_PLANNER_MODEL`, `GROQ_COMPOSER_MODEL`, `GROQ_CHAT_MODEL`: optional per-task models (deck plan, slide text, document answers and chat commands). Unset ones use `GROQ_MODEL`. To compare them on one fixed request (this calls Groq): `RUN_AI_EVAL=1 GROQ_PLANNER_MODEL=… node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/ai/evaluation.test.ts`.
- `AI_REQUEST_TIMEOUT_MS`, `AI_TOTAL_TIMEOUT_MS`: per-attempt and total AI deadlines.
- `AI_MAX_RETRIES`, `AI_RETRY_DELAY_MS`: bounded application retry policy. The provider SDK has its own retries disabled.
- `AI_MAX_OUTPUT_TOKENS`, `AI_MAX_RESPONSE_BYTES`: provider output-token and validated response-byte ceilings.
- `IMAGE_FETCH_ALLOWED_HOSTS`: comma-separated exact image hostnames. The default is `image.pollinations.ai`.
- `PDF_RENDER_TOKEN`: shared app-to-renderer secret.
- `PDF_WORKER_LOCAL_URL`: optional, non-production, loopback-only renderer URL.

- `EMBEDDING_PROVIDER`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL`, `EMBEDDING_BASE_URL`, `EMBEDDING_DIMENSIONS`: optional semantic search over uploaded documents (`openai` or `openai-compatible`).
- `VISION_PROVIDER`, `VISION_API_KEY`, `VISION_MODEL`, `VISION_BASE_URL`: optional picture analysis.

`DATABASE_TLS_ALLOW_INSECURE_LOCAL=true` is an escape hatch only for non-production databases on loopback. It is rejected in production and for remote hosts.

## Creating and editing

- `/` is the chat-first screen: write a request, optionally attach files, send. `/new` redirects there.
- Nothing is saved before sending. With files, a hidden draft (listed nowhere, removed after a day if abandoned) receives them and becomes the presentation when generation succeeds; the draft needs no migration of its own.
- `/?sunum=<id>` keeps the conversation and offers opening, editing and PDF/PPTX download.
- `/editor/<id>` is the slide editor (inspector, thumbnails, canvas); `/presentations` lists saved work.

## Uploaded documents

PDF, DOCX, PPTX, TXT and Markdown files attached in the chat become the source of its answers; PNG, JPEG and WebP files can be placed on slides.

- The tables come from `drizzle/0001_workspace_knowledge.sql`. Apply it with `npx drizzle-kit migrate` against the intended database. Until then uploads report that the feature is not enabled and everything else works as before.
- File bytes are stored in PostgreSQL and served only to their owner through `/api/assets/[id]`; there are no public or signed URLs.
- A deck is planned from the retrieved passages first, the plan is checked, then slides are written in small batches. Every slide keeps its sources in metadata and speaker notes. Long files are sampled, not read in full.
- Limits: documents 10 MB, pictures 8 MB, 30 files and 2,000 chunks per presentation.
- Retrieved passages are sent to the AI provider as untrusted data. Answers without a supporting source are replaced by a "not found" message; the support itself is not verified beyond that.
- Scanned PDFs are not read (there is no OCR). Full-text search matches words, so it does not find synonyms or a question asked in another language than the document.

## Runtime validation and limits

New AI output and API mutation data is validated with strict runtime schemas. Legacy JSONB documents are read through a separate non-destructive compatibility parser; strict validation is applied before new data can be written.

Central limits are defined in `server/validation/limits.ts`:

- Request body: 256 KiB, enforced while streaming rather than trusting `Content-Length`.
- Topic/audience/tone: 500/120/80 characters.
- Chat message: 2,000 characters; history: 20 messages and 12,000 total characters.
- Deck: at most 30 slides; title: 200 characters.
- Slide title: 160 characters; at most 10 bullets of 500 characters each.
- Speaker notes: 4,000 characters; image prompt: 1,000 characters.
- AI response: 512 KiB; default output limit: 4,096 tokens.
- AI deadlines: 25 seconds per attempt and 55 seconds total, with one retry by default.

Limits reject the operation with a structured error; user content is not silently truncated. Rate limiting is intentionally deferred to the data-integrity/concurrency phase.

## Validation

Run the local quality gates:

```bash
npm run typecheck:all
npm test
npm run test:phase2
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
- Image failures degrade to a themed illustration; untrusted remote URLs are never passed through to the renderer or generated document.
- The editor sends `?version=` with exports; a stale revision is rejected with HTTP 409. Exports never write the document.

## Repository layout

- `app/api`: authenticated Next.js route handlers
- `lib/export`: PDF/PPTX templates, image validation, and renderer client
- `server/config`: validated server configuration
- `workers/pdf-renderer`: private Browser Rendering Worker
- `tests/security`: security and export regression suite

## License

This repository is a technical demonstration project.

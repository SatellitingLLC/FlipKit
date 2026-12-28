# FlipKit Coding Agent Guide

FlipKit is a deployed, mobile-first resale inventory and AI-assisted listing studio.
Users sign in with Supabase, manage inventory/photos/settings in Postgres + Storage,
and can analyze items, draft listings, and manage eBay listings through server-side
routes.

## Stack and deployment

- Next.js 16 App Router, React 19, TypeScript (strict), Tailwind CSS v4 + Radix UI.
- Supabase Auth, Postgres (RLS), and private Storage (`item-photos` bucket).
- Deployed on Vercel (Node 24); the app is always a deployed Supabase application.
- Supabase env vars (`NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) are required for auth and
  storage. Providers are live-only: AI uses OpenCode Console, while research and
  marketplace always use live eBay APIs and fail closed when credentials are missing.
  Do not add synthetic or fallback provider selections.

## Repo layout and boundaries

- `src/app/**` — App Router pages, layouts, and API route handlers. Handlers
  authenticate, validate, call feature/server services, and return `jsonOk`/`jsonError`.
- `src/features/*` — domain types, pure logic, live providers/adapters, Supabase
  repositories, and UI components. Cross-feature reuse goes through exported
  types/helpers.
- `src/server/**` — server-only adapters and services (AI gateways, eBay clients,
  Sharp enhancement, provider resolution, account/storage cleanup, audit, rate limit,
  HTTP helpers). Never import `server-only` modules or server config into client code.
- `src/lib/**` — shared config (`src/lib/config/server.ts` is server-only), Zod schemas
  (`src/lib/schemas.ts`), auth redirect helpers, Supabase clients, errors, formatting.
- Secrets are read only in server-only modules. `/api/config` returns public status
  and env var names/notes only, never secret values. Never commit `.env*` files
  (`.env.example` is the only tracked template).

## Configuration rules (strict and fail-closed)

- AI provider enums are strict after trim/case-normalization and fail closed when unset
  or invalid: `AI_PROVIDER`/`LISTING_PROVIDER` accept `auto|opencode|openrouter`.
  OpenCode Console is the documented/configured gateway (`.env.example` and `SETUP.md`
  configure explicit `opencode`); the OpenRouter production code path is retained for
  future use but must stay out of the env guide. Providers are live-only. Legacy
  `openai` provider alias and native OpenAI env vars are rejected. Missing
  keys report the provider unconfigured and routes fail closed (HTTP 503) with no
  fallback. `auto` routing code remains environment-aware (production OpenRouter,
  non-production/Preview OpenCode via `VERCEL_ENV=preview`).
- Research is always eBay Browse and marketplace is always live eBay with no
  selectable provider path, failing closed when credentials are missing.
- `EBAY_API_ENV` must be explicitly `sandbox` or `production` for live eBay. Read
  scoped eBay settings only from the active prefix `EBAY_SANDBOX_` or
  `EBAY_PRODUCTION_` + `CLIENT_ID`, `CLIENT_SECRET`, `REFRESH_TOKEN`,
  `FULFILLMENT_POLICY_ID`, `FREE_SHIPPING_FULFILLMENT_POLICY_ID`,
  `PAYMENT_POLICY_ID`, `RETURN_POLICY_ID`, `MERCHANT_LOCATION_KEY`. Both blocks may
  sit in env and only `EBAY_API_ENV` switches between them; never read legacy
  unsuffixed eBay keys. Shared keys stay `EBAY_SELLER_USER_IDS`,
  `EBAY_MARKETPLACE_ID`, `EBAY_TRADING_COMPATIBILITY_LEVEL`. Status notes/envVars and
  errors must name the active prefixed variables. eBay production-keyset compliance
  uses server-only `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN` (32-80 chars
  `[A-Za-z0-9_-]`) and optional `EBAY_ACCOUNT_DELETION_ENDPOINT` (exact saved HTTPS
  endpoint URL without query/fragment; otherwise the request origin + path).
- `/api/ebay/account-deletion` is unauthenticated and allowlisted in `src/proxy.ts`:
  `GET ?challenge_code=` returns SHA-256(`challengeCode + verificationToken + endpoint`)
  as `{ challengeResponse }`; `POST` verifies `X-EBAY-SIGNATURE` (base64 JSON
  `{ kid, signature }`) against the Notification API public key fetched with the
  active-environment eBay app token (cached one hour), returns `412` for missing or
  invalid signatures, `204` for verified notifications, and never logs or retains
  notification payload PII (username/userId/eiasToken). FlipKit stores no marketplace
  user records keyed by those identifiers, so deletion notices are acknowledged and
  discarded through the single processing hook.
- Supabase public config uses `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`; reject `service_role` JWT / `sb_secret_` keys
  from the public slot. `SUPABASE_SECRET_KEY` is server-only and required only for
  account erasure.
- `AUTH_SIGNUP_ENABLED` defaults to `false` (public config `auth.signupEnabled`);
  disable public signups in Supabase Auth as well.
- Capture flows: `captureFlow` is `stock_photos` (always new-in-box, optional stock product photos first, seller photos appended) or `photo_only` (seller photos only; condition Auto/New/Used). Server capture accepts up to 12 seller photos while the Photos tab caps items at 10; stock photos are capped at `min(8, 10 - seller_count)` so total public photos stay within 10, with stock displayed first. Processing runs async via `/api/capture/process`: the route enforces the `capture_process` rate limit and atomically claims queued or stale (10-minute) items via `claimCaptureProcessing`; the background worker persists `processingWarnings`/`processingError`, enforces per-step quotas (`analysis`, `research`, `listing`, `imageEnhance`; stock photo fetching shares the `research` bucket), returns failed items to `draft` with a safe error, and pending items are locked from editing with Retry/Delete recovery. Manual status edits exclude `analyzing`; re-analysis selects seller photos first (stock only as fallback when no seller originals). Stock photo search uses live eBay Browse; image downloads are HTTPS-only from allowlisted eBay hosts (`*.ebayimg.com`), never follow redirects, stream at most 10 MiB, validate JPEG/PNG/WebP content type and decoded format, bound attempts (12–30) with a 60s deadline, and convert to ≤1600px JPEG.
- Public share routes under `/api/public/share/<token>/<platform>` and `.../photos/<photoId>` are unauthenticated only for the per-item UUID token and only for finished items (`ready`, `listed`, `sold`); `/api/public` is allowlisted in `src/proxy.ts`. JSON comes from the security-definer `get_public_item_share` RPC with public fields only and gallery-selected photos (seller originals reserved up to 10, stock fills remaining slots capped at 8, stock-first order, max 10, no storage paths or parent IDs in JSON). Photo bytes resolve only through `get_public_share_photo_path` for selected gallery display IDs, then download via the server-only public publishable-key client under the `item_photos_public_share_select` storage policy; JSON/photo responses set `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow` on success and error. Never use the service-role/secret key for public share reads.
- Migrations use the **SQL Editor path only** (no Supabase CLI claims/config):
  apply `supabase/migrations/0001_initial_schema.sql`, then
  `supabase/migrations/0002_audit_hardening.sql`, then
  `supabase/migrations/0003_drop_photo_metadata.sql`, then
  `supabase/migrations/0004_normalize_legacy_live_only.sql`, then
  `supabase/migrations/0005_capture_flows_public_sharing.sql` in the SQL Editor.
  `0004` idempotently normalizes legacy `demo_listed` items, resets demo-seeded
  weight/dimensions/fragility/shipping and demo-derived listing/target prices before
  clearing demo-tagged JSONB docs, then tightens the items status check to live-only
  statuses. `0005` adds async capture-flow fields (`capture_flow`,
  `condition_preference`, `stock_photos_enabled`, `auto_enhance`, `capture_hint`,
  `processing_stage`, `processing_error`, `processing_warnings`), aligned constraints
  (warnings array; hint ≤240, stage ≤40, error ≤1000; flow/preference enums), the
  `stock` photo role, unique public share tokens, and selected-gallery public-share
  SQL: internal `public_share_gallery_photos` helper, sanitized
  `get_public_item_share` JSON RPC (finished statuses `ready`/`listed`/`sold`, no
  storage paths), `get_public_share_photo_path`, and the
  `item_photos_public_share_select` storage policy. Migrations are idempotent;
  `0003` drops the obsolete derived photo columns; no down migrations.

## Auth, privacy, and security invariants

- Verify users with Supabase `auth.getUser()` (never `getSession()`) on the server;
  `src/proxy.ts` gates routes and `requireServerUser()` guards API handlers. Copy
  refreshed Supabase cookies onto redirects.
- All user data is scoped by `auth.uid()` through RLS and explicit user filters.
  Photo RLS with-check verifies user_id, item ownership, and parent ownership.
- Seller-scoped eBay operations require a server-verified user on the
  `EBAY_SELLER_USER_IDS` allowlist. Missing allowlist -> unconfigured (503); other
  authenticated users -> 403.
- Redirects resolve same-origin via `resolveSafeNextUrl` (`src/lib/auth/redirect.ts`);
  reject protocol-relative, backslash, control-character, and off-origin targets.
- Live publication is persisted and reconciled server-side before responding; map
  external errors to safe `AppError` responses (`jsonError`). Never echo secrets,
  tokens, or raw provider bodies. AI output is normalized to shared Zod schemas.
- Account export (`GET /api/account/export`) returns only the authenticated user's
  data with short-lived signed photo links. Account erasure (`DELETE /api/account`
  with `{"confirmation":"DELETE"}`) verifies storage removal first, then deletes
  photo/item/settings rows, then deletes the auth user via the server-only Supabase
  secret key. Audit logs use request ID + hashed user ID + result, never secrets/raw IDs.
- Bulk deletion paths (`SupabaseInventoryRepository.delete/clear`) remove Storage
  objects before rows; `clear()`/`delete` must not orphan blobs.
- Settings store only `displayName`, `storeName`, `defaultMarketplace`, `currency`,
  `updatedAt`; repository validates with Zod and rejects unknown/out-of-range patches.
- Photos persist an opaque ID-based filename, never user-supplied original filenames.
- Paid/external-call routes (`/api/ai/analyze`, `/api/capture/process`,
  `/api/listings/generate`, `/api/research`, `/api/images/enhance`) enforce per-user
  limits via the `consume_api_rate_limit` RPC and return 429 + `Retry-After`; fail
  closed if unavailable. The async capture worker additionally enforces per-step
  limits before AI analysis, research, listing generation, Sharp enhancement, and
  stock photo search (stock shares the `research` bucket).
- Request-body limits use `src/server/ai/request-body.ts` (`readRequestBodyWithLimit`,
  `parseJsonBodyWithLimit`, `payloadTooLargeError`). `POST /api/ai/analyze` accepts only
  strict ids/hint (`itemId`, `photoIds` ≤4, `hint` ≤240, `photoCount`) and loads private
  photos server-side via `src/server/ai/analyze-images.ts` (seller originals preferred;
  stock photos only as fallback when an item has no seller originals); image data URLs
  are never accepted from the browser. `POST /api/listings/generate` accepts the minimal
  `ListingGenerationInput` DTO, excluding conditionNotes, costs, acquisition info,
  location, raw research, publication, SKU/userId/status.
- `/api/images/enhance` input cap is 3.5 MiB and request-body cap is 4 MiB
  (`MAX_ENHANCE_INPUT_BYTES` / `MAX_ENHANCE_REQUEST_BYTES`, message
  "Maximum size is 3.5 MB."), below Vercel's ~4.5 MB payload limit.
- Live shipping estimates require packed weight and positive box dimensions:
  `recommendShipping`/`buildPackage` throw `ValidationError` (400) when missing,
  `attachShipping` sets `shipping: null`, and the pipeline records a warning. Live
  listing generation fails fast before an AI call without a package; never substitute
  synthetic package defaults.
- AI gateway session header: `OPENCODE_SESSION_ID` is sent as `x-opencode-session`
  only when explicitly set (no shared static default). OpenCode gateway role is
  `"preview"`; retained OpenRouter role is `"production"`.
- CSP and explicit HSTS are set in `next.config.ts`; `/api/health` is liveness,
  `/api/ready` checks Supabase with a short timeout and returns 503 when degraded.

## Commands and quality gates

Run from the repo root with Node 24 (`"engines": { "node": "24.x" }`):

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

- `npm test` runs the Vitest unit/integration suite (mocked HTTP/XML/Supabase; no live
  credentials assumed). Add or update tests for behavior/config/auth changes.
- Format with Prettier (`npm run format` or `npx prettier --write <files>`); CI has
  read-only permissions and runs format check, lint, typecheck, tests, and build.
- Docs: `README.md`, `SETUP.md` (credential acquisition, env matrix, release/rollback),
  `.env.example`. Keep them consistent with each other; do not add unrequested
  AI-generated documentation markdown files.

## PR and merge policy

- Every PR must land as **exactly one commit** on `main`.
- Use **squash-only merges** with a clean, conventional single commit message.
- Never use merge commits or rebase-multi-commit merges; repository settings disable
  merge commits and rebase merges (`allow_squash_merge=true`,
  `allow_merge_commit=false`, `allow_rebase_merge=false`).

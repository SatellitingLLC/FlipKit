# FlipKit

**From camera roll to listed.** FlipKit is a deployed, mobile-first, AI-assisted inventory and listing studio for independent resellers. Sign in with Supabase to photograph and catalog items, enhance photos, research comparable prices, estimate shipping, prepare marketplace-ready listing drafts, and manage eBay listings from one workspace.

- **Stack:** Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS v4 · Radix primitives · Supabase (Auth, Postgres + RLS, Storage) · Zod · Sharp · OpenCode Console · Vitest
- **Deployment:** Vercel (Node 24) + Supabase. The app is always a deployed Supabase application.
- **Live-only providers:** AI uses OpenCode Console; research, listing management, and marketplace publishing always use live eBay APIs and fail closed when credentials are missing. There are no synthetic or fallback providers.

> **Live integration status:** The core workflow, Supabase repositories/migrations, AI gateway, and eBay adapters are implemented behind server-side routes and interfaces, but **no live credentials were supplied or verified in this build**. "Configured" means required environment variables are present and valid — it does not mean live calls have been verified. Treat live provider calls as untested until you configure and try them in your own accounts (use eBay sandbox first).

---

## Setup

FlipKit is configured through Vercel + Supabase environment variables and tested on preview deployments. Full click-by-click credential acquisition, OAuth instructions, and release/rollback procedures are in **[SETUP.md](SETUP.md)**; variables are grouped in **[.env.example](.env.example)**.

- **Supabase set (required):** create a Supabase project, set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and apply **all five** [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql), [`supabase/migrations/0002_audit_hardening.sql`](supabase/migrations/0002_audit_hardening.sql), [`supabase/migrations/0003_drop_photo_metadata.sql`](supabase/migrations/0003_drop_photo_metadata.sql), [`supabase/migrations/0004_normalize_legacy_live_only.sql`](supabase/migrations/0004_normalize_legacy_live_only.sql), and [`supabase/migrations/0005_capture_flows_public_sharing.sql`](supabase/migrations/0005_capture_flows_public_sharing.sql) in the **SQL Editor** in order. `0004` normalizes legacy `demo_listed` items, resets demo-seeded weight/dimensions/fragility/shipping and price columns, clears demo-tagged JSONB docs, and tightens the items status check to live-only statuses. `0005` adds async capture-flow columns (`capture_flow`, `condition_preference`, `stock_photos_enabled`, `auto_enhance`, `capture_hint`, `processing_stage`, `processing_error`, `processing_warnings`), aligned constraints (warnings JSON array; hint ≤240, stage ≤40, error ≤1000; flow/preference enums), the `stock` photo role, unique public share tokens, and selected-gallery public-share SQL (`public_share_gallery_photos` helper, sanitized `get_public_item_share` JSON RPC with no storage paths, `get_public_share_photo_path` path RPC, and the `item_photos_public_share_select` storage policy) limited to finished statuses `ready`/`listed`/`sold`. Configure **Authentication → URL Configuration** with your production Site URL and `/auth/callback` redirect URLs for production and preview domains; keep Email enabled; disable public signups. Copy allowed seller user UUIDs from **Authentication → Users** for `EBAY_SELLER_USER_IDS`. `SUPABASE_SECRET_KEY` is optional and server-only — required only for account erasure (`DELETE /api/account`); never expose it to the browser or preview deployments.
- **Vercel set:** create a Vercel account, import this GitHub repo with Next.js defaults, and configure environment variables separately for **Production**, **Preview**, and **Development**. **Do not share production Supabase keys, production OpenCode keys, or production eBay seller tokens with Preview deployments** — use a separate Supabase project/branch, isolated OpenCode key, and eBay sandbox keyset for previews. Environment changes require a redeploy. Vercel CLI tokens/project IDs are optional deployment automation only.
- **AI set:** obtain an OpenCode Console API key and set `AI_PROVIDER=opencode`, `LISTING_PROVIDER=opencode`, and `OPENCODE_API_KEY`. Optional OpenCode settings are `OPENCODE_MODEL` (default `gpt-6-luna`) and `OPENCODE_SESSION_ID` (sent as `x-opencode-session` only when explicitly set). Unset or invalid provider selections fail closed and show unconfigured status.
- **eBay set (optional; start with sandbox):** create an eBay Developer Program sandbox keyset and store its credentials as `EBAY_SANDBOX_CLIENT_ID` (App ID) and `EBAY_SANDBOX_CLIENT_SECRET` (Cert ID); obtain a seller OAuth refresh token with the `api_scope`, `sell.inventory`, and `sell.account` scopes as `EBAY_SANDBOX_REFRESH_TOKEN`; create business policies and a merchant location key as `EBAY_SANDBOX_FULFILLMENT_POLICY_ID`, `EBAY_SANDBOX_PAYMENT_POLICY_ID`, `EBAY_SANDBOX_RETURN_POLICY_ID`, `EBAY_SANDBOX_MERCHANT_LOCATION_KEY`, and optionally `EBAY_SANDBOX_FREE_SHIPPING_FULFILLMENT_POLICY_ID`. Put production values in the matching `EBAY_PRODUCTION_*` block. Both blocks can sit in the environment at once; `EBAY_API_ENV=sandbox` or `production` is the single switch selecting the active block, with no unsuffixed fallback. Shared settings are `EBAY_SELLER_USER_IDS` (allowed Supabase user UUIDs), `EBAY_MARKETPLACE_ID` (default `EBAY_US`), and `EBAY_TRADING_COMPATIBILITY_LEVEL` (default `1323`). Production keysets must subscribe to eBay Marketplace Account Deletion/Closure Notifications: deploy the public endpoint `/api/ebay/account-deletion`, set `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN` (32-80 chars) in Vercel, optionally set `EBAY_ACCOUNT_DELETION_ENDPOINT` to the exact saved HTTPS URL, then configure the endpoint in eBay Developer Portal → Production keyset → Notifications. Research and marketplace are always live eBay - there are no provider selectors, and missing credentials fail closed. Never assume sandbox credentials are verified - run a low-risk sandbox listing first.
- `AUTH_SIGNUP_ENABLED` defaults to **false** (public config `auth.signupEnabled`); keep it false and also disable public signups in Supabase Auth.
- Secrets stay server-side; never commit `.env*` files (`.env.example` is the only tracked template). There is no local setup path — configure env vars in Vercel and test on preview deployments.

### Configuration and provider routing

- `GET /api/config` returns public, browser-safe status only: app version/environment, Supabase URL + publishable key when valid, storage status/note, `auth.signupEnabled`, and provider statuses/notes/env var names. `sb_secret_` keys, service-role JWTs, and other secrets are rejected from public config and never exposed.
- **Supabase key guard:** `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` is accepted as the public key; service-role JWTs and `sb_secret_` values are rejected from the public slot.
- **Strict config:** `AI_PROVIDER` and `LISTING_PROVIDER` are trimmed/case-normalized and fail closed on unknown, invalid, or legacy (`openai`) values. `EBAY_API_ENV` must be explicitly `sandbox` or `production`; absent or invalid keeps live eBay unconfigured. Research is always eBay Browse and the marketplace is always live eBay Sell/Trading.
- **AI routing:** OpenCode Console is the configured AI gateway; missing `OPENCODE_API_KEY` reports the provider unconfigured and routes fail closed (HTTP 503) with no synthetic fallback.
- **eBay routing:** the active `EBAY_SANDBOX_*` or `EBAY_PRODUCTION_*` block supplies OAuth credentials and policies; shared allowlist/marketplace/compatibility settings apply to both. Status notes and errors name the active prefixed variables so switching environments only requires changing `EBAY_API_ENV`.
- **Preview deployments:** Vercel Preview sets `NODE_ENV=production`; configure explicit `AI_PROVIDER=opencode`/`LISTING_PROVIDER=opencode` with isolated credentials. Preview uses the same live provider paths and fails closed when its credentials are missing.

### Data flows (third-party disclosures)

- **Supabase:** stores account email/session data, inventory items, minimized settings, photo metadata + private photo blobs, and rate-limit counters; access is user-scoped with RLS and signed Storage URLs.
- **AI (OpenCode Console):** the browser sends only ids/hint/minimal listing context to same-origin routes; the server loads up to four private photos by id, generates bounded thumbnails, and sends item hints/listing fields plus those photo data URLs to OpenCode Console to generate analysis/drafts.
- **eBay:** when configured, sends OAuth credentials, listing data (title, description, condition, item specifics, price/quantity, policy/location IDs, SKU, category ID), and signed photo URLs to eBay APIs for research, listing sync, revision, AI refresh draft context, and publication. The active `EBAY_SANDBOX_*` block keeps sandbox calls away from production eBay; `EBAY_PRODUCTION_*` is used only when `EBAY_API_ENV=production`. When the New in box + stock photos flow has stock photos enabled, the server also downloads product image URLs from matching new fixed-price eBay listings (HTTPS allowlisted eBay image hosts only, no redirects, streamed 10 MiB cap, bounded attempts with a 60s deadline, JPEG/PNG/WebP validated and converted to JPEG) and stores them privately as `stock` photos for that item.
- No analytics, advertising, or other third-party processors are included.

---

## Features

- **Inventory and item workspace:** mobile-first dashboard (pending `analyzing` items sorted first in every sort and polled every 3 seconds), inventory grid with search/filter/sort, capture upload with client-side image resize/compression, item detail tabs for Analysis, Photos (tab capped at the 10-photo marketplace/public-share limit), Research & price, Shipping, and Listing. Manual status edits exclude pipeline-owned `analyzing`; processing errors and warnings render as separate notices, and pending items show a locked pending view with Retry processing and Delete item recovery.
- **Capture flows & async processing:** choose **New in box + stock photos** (AI marks the item new in box; optional stock-photo toggle adds matching new-listing stock product photos first, stock capped at `min(8, 10 − seller photos)`) or **My photos only** (AI uses only seller photos with Auto/New/Used condition preference). Capture accepts up to 8 seller photos in the UI (12 server-side), clamps the hint to 240 characters, and disables/resets controls safely across hidden tabs. Saving creates a pending item (`status: analyzing`) and posts `/api/capture/process`; the route enforces the `capture_process` rate limit and atomically claims queued or stale (10-minute) items before running the background worker via `after()`. The worker persists `processingStage`/`processingError`/`processingWarnings` (max 20 × 1000 chars), enforces per-step quotas (AI analysis, research, listing, Sharp image enhance, and stock photo search under the `research` bucket), and returns failed items to `draft` with a safe error. Finished items (`ready`, `listed`, `sold`) expose public JSON share links for eBay and Facebook at `/api/public/share/<token>/<platform>` (10 photos each) for AI/LLM tools; the RPC selects the gallery (seller originals reserved up to 10, stock fills remaining slots capped at 8, stock-first order, max 10) and the JSON never includes storage paths.
- **AI analysis and listing generation:** identify items, assess condition, and draft listing copy through server-side gateways; drafts are editable and persisted. `POST /api/ai/analyze` accepts only a strict ids/hint payload (`itemId`, `photoIds` ≤4, `hint` ≤240, `photoCount`) and loads at most four private photos server-side by id, preferring seller originals and falling back to stock photos only when an item has no seller originals (no client data-URL uploads); item re-analysis selects seller photos first. `POST /api/listings/generate` accepts only the minimal `ListingGenerationInput` DTO (never condition notes, costs, acquisition info, location, raw research, publication, or SKU/userId/status).
- **Photo enhancement:** server-side Sharp route (`POST /api/images/enhance`, authenticated, per-user rate limited, 3.5 MiB file cap within a 4 MiB request-body cap below Vercel's ~4.5 MB payload limit): auto-rotate, exposure/saturation lift, mild sharpening, bounded dimensions, optimized JPEG; originals are kept.
- **Pricing, shipping, readiness:** deterministic charm-pricing calculator and carrier planning estimates; listing readiness checks.
- **eBay listings workspace:** lists every active listing on the seller account through the Trading API `GetMyeBaySelling` (including listings created directly on eBay), labels FlipKit-created `FK-` listings vs imported listings, supports search/filter, AI refresh drafts with before/after review, manual edits, confirmed endings, and persistence.
- **Marketplace publishing:** live publication through the eBay Sell Inventory API with server-side persistence and interrupted-attempt reconciliation.
- **Account privacy controls:** authenticated data export (`GET /api/account/export`) with own settings/items/photo metadata + short-lived signed links; confirmed account erasure (`DELETE /api/account` with `{"confirmation":"DELETE"}`) that verifies Storage removal, deletes rows, then deletes the Supabase Auth user using server-only secret-key credentials. Structured audit logs use request ID + hashed user ID + result.
- **Settings:** minimized seller profile (`displayName`, `storeName`) validated with Zod; integration status and account controls.
- **Live-only providers:** no synthetic or fallback providers; missing AI/eBay credentials fail closed and appear unconfigured in `/api/config` and the UI.

---

## Architecture

FlipKit is a **modular monolith**: feature modules own their domain types, pure logic, provider interfaces, and adapters. React components render state and call services; they do not contain pricing/shipping/listing logic. Route handlers own all sensitive external provider calls.

```text
Browser (mobile-first React app)
  │  runtime config from GET /api/config (never baked at build time)
  ├─ Supabase Auth session + browser Supabase client (user-scoped CRUD via RLS)
  └─ Same-origin Next.js API routes (auth + rate limit + Zod validation + server providers)
       ├─ Supabase Postgres/Storage (RLS, auth.uid() scoping) + admin-only auth deletion
       ├─ OpenCode Console AI gateway
       ├─ eBay Browse/Trading/Sell APIs (live with seller allowlist)
       └─ Sharp image enhancement
```

```text
src/
├─ app/
│  ├─ (app)/                     Mobile-first workspace (Home, Inventory, Item workspace, eBay, Settings)
│  ├─ ebay/callback/page.tsx     eBay sandbox authorization callback helper
│  ├─ login/page.tsx             Supabase Auth sign-in with sanitized next redirects
│  ├─ auth/callback/route.ts     PKCE email-confirmation callback
│  ├─ privacy/page.tsx           Privacy policy page for eBay app configuration
│  ├─ api/                       account, account/export, config, health, ready, images/enhance,
│  │                             ai/analyze, capture/process, public/share/[...], research,
│  │                             listings/generate, marketplace/publish, ebay/listings[...],
│  │                             ebay/account-deletion
│  └─ globals.css / layout / manifest / error/not-found
├─ components/                   UI primitives (Button, Card, Dialog, Tabs, …), AppShell, providers
├─ features/
│  ├─ inventory/                 types, Supabase repo (Storage-safe delete/clear), pipeline, hooks, components
│  ├─ photos/                    photo records, grouping, client resize, enhancement client, Supabase repo
│  ├─ analysis/                  AI analysis types + response normalization
│  ├─ condition/                 grades, scores, multipliers, descriptions
│  ├─ research/                  research types, pricing math
│  ├─ shipping/                  package + deterministic carrier estimate service
│  ├─ listings/                  listing types, readiness checks
│  ├─ ebay/                      listing types, edit-draft/pricing diff logic, remote gateway
│  ├─ marketplace/               MarketplaceAdapter + remote client
│  ├─ capture/                   capture flow rules, async orchestration, stock-photo types
│  ├─ public-share/              share token/platform parsing, gallery limits, payload sanitizing
│  ├─ providers/                 browser-side remote provider clients
│  └─ settings/                  minimized profile types, Supabase repo, hook
├─ lib/                          config (server-only), auth redirect helpers, Supabase clients + admin,
│                                schemas (Zod), formatting, errors, ids
├─ server/                       AI gateways, eBay Trading/Inventory/Browse adapters, Sharp enhance,
│                                provider routing, account erasure/export, rate limiting, audit,
│                                readiness, HTTP helpers
└─ proxy.ts                      Supabase session gate + refreshed-cookie propagation + redirect sanitization
supabase/migrations/             0001_initial_schema.sql + 0002_audit_hardening.sql + 0003_drop_photo_metadata.sql + 0004_normalize_legacy_live_only.sql + 0005_capture_flows_public_sharing.sql (apply via SQL Editor)
```

### Service boundaries

- `InventoryRepository` — `list`, `get`, `create`, `update`, `claimCaptureProcessing` (atomic conditional stage claim + stale reclaim), `delete`, `clear` (Storage objects removed before rows)
- `PhotoRepository` — `listByItem`, `getBlob`, `save`, `updateSortOrder` (metadata-only cover reorder), `delete`, `deleteByItem`
- `StockPhotoProvider` — `fetchStockPhotos({ query, limit }) → StockPhotoCandidate[]` (bounded eBay Browse search + allowlisted image download)
- `SettingsRepository` — `get`, `update`, `reset`
- `AiAnalysisProvider` — `analyze(AnalysisInput) → AiAnalysis`
- `MarketResearchProvider` — `research(ResearchInput) → MarketResearch`
- `ListingGenerationProvider` — `generate(ListingGenerationInput) → ListingDraft` (minimal allowlisted DTO)
- `EbayInventoryGateway` — `list`, `get`, `revise`, `end`, `aiEdit` (authenticated live API routes)
- `ListingRevisionProvider` — `revise({ listing, pricing }) → ListingRevisionProposal`
- `MarketplaceAdapter` — `publish({ item, listing, imageUrls }) → MarketplacePublication`

Every item, photo, and settings row belongs to a Supabase user (`auth.uid()`), enforced by RLS policies and explicit user filters. Photo RLS with-check verifies `user_id`, item ownership, and parent-photo ownership; the private `item-photos` bucket (15 MB limit, JPEG/PNG/WebP) is reasserted private by migration 0002.

### Processing flow

1. **Capture** (`createPendingCapture`): validate 1–12 seller photos → clamp hint ≤240 and title ≤200 → create item as `analyzing` with capture-flow fields, `processingStage: queued`, and a UUID `publicToken` → store originals (opaque id-based filenames). If original photo persistence fails, partial item/photos are rolled back. The capture page then posts `/api/capture/process`, resets the draft, and routes to `/inventory`; legacy `captureNewItem` runs the pipeline inline for compatibility/tests.
2. **Async worker** (`processPendingCapture` via `/api/capture/process` + Next `after()`, `maxDuration = 300`): authenticated + `capture_process` rate limit → atomic claim (`queued → starting`, plus stale claims older than 10 minutes) → optional per-photo Sharp enhancement (enforcing `imageEnhance`; failures become persisted warnings and originals stay) → resolve up to 4 seller photo images server-side (seller-first, stock fallback only when no seller originals) → run pipeline with per-step quotas → persist `processingWarnings`/stage/error. Failures save a safe `processingError` (≤1000 chars) and return analyzing items to `draft` so they never stay locked; pending items can be retried or deleted.
3. **Pipeline** (`runItemAnalysisPipeline`): AI analysis → apply identification/condition (capture flow rules) → stock photo search/save/reorder (up to allowance, stock-first) → market research → pricing (median × condition multiplier) → shipping estimate (warning when measurements are missing) → listing draft → persist (clears processing stage/error/warnings for direct re-analysis). Re-analysis of a non-pending item keeps its current status (never unconditionally sets `analyzing`).
4. **Item workspace:** granular edits persist through Supabase repositories; re-analysis (seller photos selected first), comps refresh, price/shipping saves, listing regeneration, save, and publish are orchestrated via services; public share links render only for `ready`/`listed`/`sold` items with copy buttons and a selectable URL fallback.
5. **Public share:** `GET /api/public/share/<token>/<platform>` validates a UUID token + platform and calls `get_public_item_share` via the server-only public publishable-key client, returning sanitized JSON (`Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`) with selected photo URLs. `GET .../photos/<photoId>` resolves only selected gallery display IDs through `get_public_share_photo_path`, downloads under the scoped storage policy, and sets `no-store`/`noindex`/`nosniff` on success and error. Only finished items (`ready`/`listed`/`sold`) are served; no service-role key is used.
6. **eBay workspace:** lists all active listings via Trading API; detail supports AI refresh drafts, manual/AI edits, and confirmed endings. FlipKit-created `FK-` listings use the Sell Inventory API; imported listings use Trading API XML calls.
7. **Publish:** calls `POST /api/marketplace/publish`, which re-authenticates user + seller allowlist, loads item/Storage photos, creates signed image URLs, runs the live eBay adapter, and persists publication/listing/status server-side before responding. Retries reconcile existing published offers by SKU instead of duplicating; recorded live publications return 409.
8. **Account export/erasure:** export returns authenticated user data with short-lived signed links. Erasure requires `{"confirmation":"DELETE"}` and server-only secret-key config, removes/verifies Storage blobs first (abort if cleanup fails), deletes photo/item/settings rows for `user.id`, then deletes the Auth user. Audit logs record request ID, hashed user ID, result, and counts only.

### Modeling and money

- Money is stored as **integer USD cents** everywhere; formatting/parsing lives in `src/lib/format.ts`.
- Pricing: 25th/50th/75th percentiles of comp prices; recommended = median × condition multiplier, rounded to a `.99` charm price. Fees default to **13.25% + $0.30**. The eBay AI refresh flow reuses the formula for fixed-price USD listings only: non-USD listings/research or empty/unusable research skip formula pricing with a warning and keep the current price.
- Shipping estimates are deterministic planning formulas (USPS Ground Advantage, Priority Mail, Media Mail, UPS Ground, FedEx Ground), **not carrier rates**. Live estimates require packed weight and positive box dimensions: missing measurements throw `ValidationError` (400) in `buildPackage`/`recommendShipping`, the pipeline stores `shipping: null` with a warning, and live listing generation fails fast before any AI call unless measurements exist. No synthetic package defaults are substituted.
- Zod validates API requests (`analyzeRequestSchema` ids-only, `generateListingRequestSchema` minimal `ListingGenerationInput`), inventory (`title` ≤200, `FK-[A-Z0-9]{6,80}` SKU), listing drafts, eBay revisions/drafts, minimized settings, and forms; AI provider output is normalized/bounded to shared schemas. Request bodies use bounded readers (`src/server/ai/request-body.ts`) where size caps apply.

### Security, privacy & operations

- **Secrets:** `OPENCODE_API_KEY`, environment-scoped eBay secrets (`EBAY_SANDBOX_*` / `EBAY_PRODUCTION_*` client secret and refresh token), and `SUPABASE_SECRET_KEY` are read only in server-only modules. `/api/config` never includes secret values, URLs, or rejected keys. `.env*` is gitignored except `.env.example`; `.gitattributes` normalizes LF line endings.
- **Authentication and redirects:** `src/proxy.ts` uses `supabase.auth.getUser()` (never `getSession()`), copies refreshed Supabase cookies onto redirects (including authenticated `/login` redirects), and redirects via `resolveSafeNextUrl` (same-origin only). API handlers call `requireServerUser()`.
- **Authorization:** seller-scoped eBay routes require authenticated user + `EBAY_SELLER_USER_IDS` allowlist; missing allowlist = 503, non-owner = 403.
- **Abuse controls:** `/api/ai/analyze`, `/api/capture/process`, `/api/listings/generate`, `/api/research`, and `/api/images/enhance` enforce atomic per-user hourly quotas through Supabase RPC `consume_api_rate_limit` (429 + `Retry-After`; 503 if unavailable). The async capture worker additionally enforces per-step quotas before AI analysis, research, listing generation, Sharp enhancement, and stock photo search (stock shares the `research` bucket). Signup UI is hidden unless `AUTH_SIGNUP_ENABLED=true`; disable public signups in Supabase Auth too.
- **Safe errors:** external errors map to user-safe `AppError` responses via `jsonError`; no API keys, OAuth tokens, raw auth headers, or provider bodies are echoed. Error messages name only the active environment-scoped eBay variables.
- **Public share links:** `/api/public/share/<token>/<platform>` and `/api/public/share/<token>/<platform>/photos/<photoId>` are unauthenticated only for the per-item UUID token and only for finished items (`ready`, `listed`, `sold`; links are hidden otherwise and `/api/public` is allowlisted in `src/proxy.ts`). `get_public_item_share` (security-definer, public fields only — no costs, internal notes, acquisition/location, user IDs, parent IDs, or storage paths) returns the gallery-selected photos: seller originals reserved up to 10, stock fills remaining slots capped at 8, stock-first order, max 10. Photo bytes resolve via `get_public_share_photo_path` only for selected gallery display photo IDs and download through the public publishable-key client under the `item_photos_public_share_select` storage policy; JSON/photo responses set `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow` on success and error; no service-role key is required.
- **Stock photo provider bounds:** live eBay Browse search for new fixed-price listings; image downloads are HTTPS-only from allowlisted eBay hosts (`i.ebayimg.com` / `*.ebayimg.com`, default port, no credentials), never follow redirects, stream at most 10 MiB, reject non-JPEG/PNG/WebP content types and decoded formats, cap attempts at 12–30 per request with a 60s deadline, and convert accepted images to bounded (≤1600px) JPEG. Search failures become capture warnings.
- **eBay account-deletion notifications:** `/api/ebay/account-deletion` is unauthenticated and allowlisted in `src/proxy.ts` for eBay's production-keyset compliance. `GET ?challenge_code=` returns SHA-256(`challengeCode + verificationToken + endpoint`) from `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN` and `EBAY_ACCOUNT_DELETION_ENDPOINT` (or the request origin + path). `POST` requires `X-EBAY-SIGNATURE` (base64 JSON with `kid` + `signature`), resolves the public key from eBay's Notification API using the active environment app token (cached one hour), verifies with `ssl3-sha1`, returns `412` for invalid signatures and `204` for verified notices, and never logs or retains notification PII. FlipKit stores no marketplace buyer/user records keyed by eBay username/userId/eiasToken, so verified deletion notices are acknowledged without data mutation.
- **Observability:** `GET /api/health` is liveness; `GET /api/ready` checks Supabase config/key validity and a 2.5s timeout health request, returning 503 degraded when unavailable (no secrets/URLs). Account routes emit structured audit logs (`audit: true`, event, requestId, userIdHash, result).
- **Headers:** `next.config.ts` sets CSP (self, Supabase, blob/data as needed, no object/frame embedding), explicit HSTS (`max-age=63072000; includeSubDomains; preload`), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`.
- **Supabase/storage:** migration 0002 reasserts private `item-photos` bucket config, tightens photo RLS (user/item/parent ownership), enforces global SKU uniqueness + format and title bounds, and adds `api_rate_limits` + security-definer RPC. Migration 0003 drops obsolete derived photo metadata columns. Migration 0005 adds capture-flow/processing columns, aligned constraints (`processing_warnings` array; hint/stage/error lengths), the `stock` photo role, unique public tokens, and the selected-gallery public-share RPC/storage policy for finished statuses only. Photo blobs are deleted before rows on photo/item/account deletion; blob paths still include the owning user UUID in the object key (`{userId}/{itemId}/{photoId}.{ext}`) — removing that prefix requires a coordinated path/RLS migration.

---

## Scripts

| Command                                   | Purpose                                                             |
| ----------------------------------------- | ------------------------------------------------------------------- |
| `npm run build`                           | Production Next.js build                                            |
| `npm run lint`                            | ESLint (Next core-web-vitals + TypeScript + Prettier compatibility) |
| `npm run typecheck`                       | Generates Next route types and runs `tsc --noEmit`                  |
| `npm run format` / `npm run format:check` | Prettier with Tailwind class sorting                                |
| `npm test` / `npm run test:watch`         | Vitest unit + integration tests                                     |
| `npm run check`                           | Lint + typecheck + tests                                            |

## Testing

Current verified suite: **478 Vitest unit/integration tests** across 53 files. Tests run in Node with mocked HTTP/XML/Supabase; no live credentials are assumed.

- **Config, routing and security headers:** `tests/server-config.test.ts` (strict live-only AI config, eBay sandbox/production suffix switch, Supabase key guard/secret-key validation, signup default, explicit OpenCode session header, secret redaction), `tests/provider-routing.test.ts` (fail-closed AI/eBay resolution, environment-scoped eBay settings, seller allowlist), `tests/migrations-live-only.test.ts` (SQL-Editor-only migration headers, legacy demo normalization including top-level shipping/price resets, idempotent status check, documented 0004/0005 migration order across README/SETUP/AGENTS, 0005 capture/processing constraints, selected-gallery public share RPC/path RPC/storage policy and no-storage-path assertions), `tests/security-headers.test.ts` (CSP/HSTS).
- **Routes and auth:** `tests/auth-callback-route.test.ts`, `tests/auth-redirect.test.ts`, `tests/login-redirect.test.ts`, `tests/proxy-redirect.test.ts` (cookie refresh propagation, same-origin redirects, auth gate, public share and account-deletion paths allowlisted), `tests/ebay-account-deletion.test.ts` (challenge hash, env validation, signed notification verification with cached eBay public keys, 204/412/502/503 paths, body/schema limits, no payload PII in audit logs), `tests/platform-routes.test.ts` (`/api/config`, `/api/health`), `tests/readiness.test.ts` (`/api/ready`), `tests/rate-limit-routes.test.ts` (429/Retry-After and fail-closed RPC across all five guarded routes including `capture/process`), `tests/http-error.test.ts` (Retry-After header propagation), `tests/ai-routes.test.ts` (ids-only analyze, minimal listing DTO, bounded enhance bodies).
- **Account privacy & storage cleanup:** `tests/account-service.test.ts` (storage remove/verify before rows/auth, abort on failure, no cross-user), `tests/account-routes.test.ts` (auth, confirmation, secret-key required, audit logs), `tests/inventory-cleanup.test.ts` (Storage objects removed before item row/bulk clear), `tests/inventory-repository.test.ts` (capture/processing field row mapping, processing warnings/public-token defaults, atomic conditional claim and stale reclaim, manual status excludes `analyzing`, photo parent cleanup scoping), `tests/photos-repository.test.ts` (signed-URL refresh, cleanup only new objects, stock role mapping, opaque filename), `tests/settings-repository.test.ts` (minimized fields, schema validation), `tests/capture-service.test.ts` (pending capture persistence, in-memory pipeline, rollback, title/hint clamps, photoIds reanalysis, non-pending status preservation), `tests/image-enhance.test.ts` (Sharp output/limits), `tests/analyze-images.test.ts` (server-side photo loading/thumbnail bounds), `tests/analyze-images-selection.test.ts` (seller-first selection and stock fallback).
- **AI and eBay adapters:** `tests/ai-gateway.test.ts`, `tests/ebay-listing-service.test.ts`, `tests/ebay-ai-edit.test.ts`, `tests/live-adapters.test.ts`, `tests/marketplace-routes.test.ts`, `tests/remote-ebay-gateway.test.ts`, `tests/remote-marketplace.test.ts`, `tests/ebay-components.test.ts`, `tests/pricing.test.ts`, `tests/shipping.test.ts` (including live shipping measurement requirements), `tests/listings-generation.test.ts`, `tests/inventory-status.test.ts`.
- **Capture flows and public sharing:** `tests/capture-flow.test.ts` (flow condition rules and 10-photo stock allowance), `tests/capture-async.test.ts` (atomic claim, stale/error recovery, warnings persistence/truncation, per-step quotas, stock photo ordering/fallback, seller photo AI loading), `tests/capture-process-route.test.ts` (auth, strict body, `capture_process` rate limit, claim/stale reclaim, provider failure recovery, worker wiring), `tests/capture-flow-ui.test.ts` (capture flows, hidden-tab reset and disabled controls, pending Retry/Delete, polling/sorting, manual status options, Photos tab 10-photo cap, public share links), `tests/ebay-stock-photos.test.ts` (HTTPS/eBay host allowlist, no redirects, streamed size cap, content type/format validation, bounded attempts), `tests/public-share.test.ts` (sanitized payload, finished statuses only, selected-gallery order/caps, no storage paths, path-RPC photo route, no-store/noindex headers, public config fail-closed).
- **Frontend accessibility, forms and state:** `tests/accessibility-components.test.ts`, `tests/theme-contrast.test.ts`, `tests/form-validation.test.ts`, `tests/capture-progress.test.ts`, `tests/photo-urls.test.ts`, `tests/provider-summary.test.ts`, `tests/request-tracker.test.ts`, `tests/frontend-a11y-source.test.ts`, `tests/frontend-settings-source.test.ts`, `tests/live-only-ui.test.ts`.

## CI & GitHub workflow

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests with read-only permissions (`contents: read`), non-persisted checkout credentials, and pinned action SHAs: Node 24, `npm ci`, `format:check`, lint, typecheck, Vitest tests, and production build.

**PR merge policy:** every PR must land as exactly one commit using a **squash merge** with a clean single commit message. Merge commits and rebase-multi-commit merges are disabled at the repository level and must never be used. Release and rollback procedures live in [SETUP.md](SETUP.md#release-and-rollback).

## Known limitations & sensible next steps

- **Live credentials not verified.** Configure Supabase, OpenCode Console, and live eBay (sandbox first) in Vercel; migrations/auth/account erasure/rate-limit RPC have only been exercised with mocks, not a live Supabase project. Live eBay adapters use mocked HTTP/XML tests only. "Configured" status does not prove live behavior.
- **Five migrations must be applied in order via SQL Editor** (`0001`, then `0002`, then `0003`, then `0004`, then `0005`); `0004` idempotently rewrites legacy `demo_listed` statuses to `ready`, resets demo-seeded top-level measurements/shipping and demo-derived price columns, clears demo-tagged JSONB docs so `inventoryItemSchema` parses, and tightens the items status check; `0005` adds async capture-flow/processing columns (`processing_warnings` array; hint ≤240, stage ≤40, error ≤1000 constraints), the `stock` photo role, unique public tokens, and selected-gallery public share SQL (`get_public_item_share` with finished statuses `ready`/`listed`/`sold` and no storage paths, `get_public_share_photo_path`, and the `item_photos_public_share_select` storage policy). There are no down migrations and no Supabase CLI config in the repo.
- **Public share and stock photo live verification.** Public share RPCs/storage policies and stock photo downloads are verified with mocked Supabase/eBay responses and migration source assertions only; apply 0005 and test a finished item's JSON/photo URLs (eBay host downloads start with sandbox/eBay credentials) on a live deployment before relying on them. Public share requires the migration-0005 RPCs and storage policy; without them routes fail closed (404/503).
- **Async capture recovery.** Background processing runs in Next `after()` within `maxDuration = 300`; if a deployment is interrupted mid-run, the pending item stays `analyzing` until Retry on the pending view (reclaims claims older than 10 minutes) or Delete. Worker AI failure returns the item to `draft` with a persisted error; enhancement/stock/step-quota failures are recorded as warnings where the pipeline can continue.
- **Account erasure requires secret-key config.** `SUPABASE_SECRET_KEY` is required server-side; without it deletion returns 503 before deleting anything.
- **Storage path prefix:** newly saved photo filenames are opaque (`{photoId}.{ext}`), but blob paths still begin with `{userId}`; fully removing user UUIDs from paths requires a coordinated RLS/path migration and compatibility window.
- **Live shipping measurements.** Without packed weight and dimensions, shipping stays `null` with a warning and live listing generation fails fast; no synthetic package defaults are substituted.
- **AI refresh vs. publishing.** AI refresh is copy + formula price suggestion for fixed-price USD listings; it does not upload new photos, change category, or rewrite formats. Imported listings use Trading API fields whose acceptance varies by category. Non-USD listings/research skip formula pricing with a warning.
- **eBay publishing policies.** The active environment's fulfillment policy is selected by draft shipping strategy (`buyer_pays` uses `EBAY_<ENV>_FULFILLMENT_POLICY_ID`; `free_shipping` requires `EBAY_<ENV>_FREE_SHIPPING_FULFILLMENT_POLICY_ID` and fails closed with 409 `EBAY_FULFILLMENT_POLICY_UNSUPPORTED`), where `<ENV>` is `SANDBOX` or `PRODUCTION` selected by `EBAY_API_ENV`. Payment/return policies come from the same prefixed block; draft shipping cost/return notes are not sent separately — publication messages report applied policy IDs.
- **Trading API compatibility.** `EBAY_TRADING_COMPATIBILITY_LEVEL` defaults to `1323`; override if your app requires another version. **Research depth:** eBay Browse returns active asking prices, not sold comps; FlipKit does not fabricate sell-through or days-to-sell. **Category IDs:** live publish needs a numeric category ID; no taxonomy autocomplete service is bundled.
- **Fees/shipping** are planning estimates, not carrier/category-exact rates. **Image enhancement** is one conservative preset. **No billing/subscription or multi-tenant admin** — intentionally out of scope.

---

Built for [Satelliting LLC](https://github.com/SatellitingLLC) · FlipKit v0.2.0

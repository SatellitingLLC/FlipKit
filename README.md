# FlipKit

**From camera roll to listed.** FlipKit is a deployed, mobile-first, AI-assisted inventory and listing studio for independent resellers. Sign in with Supabase to photograph and catalog items, enhance photos, research comparable prices, estimate shipping, prepare marketplace-ready listing drafts, and manage eBay listings from one workspace.

- **Stack:** Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS v4 · Radix primitives · Supabase (Auth, Postgres + RLS, Storage) · Zod · Sharp · OpenRouter/OpenCode Console · Vitest
- **Deployment:** Vercel (Node 24) + Supabase. The app is always a deployed Supabase application.
- **Preview/demo testing:** Explicit `AI_PROVIDER=demo`, `LISTING_PROVIDER=demo`, `RESEARCH_PROVIDER=demo`, and `MARKETPLACE_PROVIDER=demo` values use deterministic, clearly labeled demo providers without paid or live external credentials.

> **Live integration status:** The core workflow, Supabase repositories/migrations, AI gateways, and eBay adapters are implemented behind server-side routes and interfaces, but **no live credentials were supplied or verified in this build**. "Configured" means required environment variables are present and valid — it does not mean live calls have been verified. Treat live provider calls as untested until you configure and try them in your own accounts (use eBay sandbox first). Demo outputs are always labeled in the UI.

---

## Setup

FlipKit is configured through Vercel + Supabase environment variables and tested on preview deployments. Full click-by-click credential acquisition, OAuth instructions, and release/rollback procedures are in **[SETUP.md](SETUP.md)**; variables are grouped in **[.env.example](.env.example)**.

- **Supabase set (required):** create a Supabase project, set `SUPABASE_URL` and `SUPABASE_ANON_KEY` (or a supported publishable-key alias), and apply **all three** [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql), [`supabase/migrations/0002_audit_hardening.sql`](supabase/migrations/0002_audit_hardening.sql), and [`supabase/migrations/0003_drop_photo_metadata.sql`](supabase/migrations/0003_drop_photo_metadata.sql) in the **SQL Editor** in order. Configure **Authentication → URL Configuration** with your production Site URL and `/auth/callback` redirect URLs for production and preview domains; keep Email enabled; disable public signups. Copy allowed seller user UUIDs from **Authentication → Users** for `EBAY_SELLER_USER_IDS`. `SUPABASE_SERVICE_ROLE_KEY` is optional and server-only — required only for account erasure (`DELETE /api/account`); never expose it to the browser or preview deployments.
- **Vercel set:** create a Vercel account, import this GitHub repo with Next.js defaults, and configure environment variables separately for **Production**, **Preview**, and **Development**. **Do not share production Supabase keys, production OpenRouter keys, or production eBay seller tokens with Preview deployments** — use a separate Supabase project/branch, budgeted AI key, and eBay sandbox keyset for previews. Environment changes require a redeploy. Vercel CLI tokens/project IDs are optional deployment automation only.
- **AI set:** create an OpenRouter API key and set `OPENROUTER_API_KEY` for Production. Production `auto` routing uses OpenRouter (`openai/gpt-6-luna` default, `OPENROUTER_MODEL` optional). Non-production and **Vercel Preview** (`VERCEL_ENV=preview`) auto routing uses OpenCode Console when `OPENCODE_API_KEY` is set (`OPENCODE_MODEL`, `OPENCODE_SESSION_ID`, `OPENCODE_BASE_URL` supported). Provider selections are strict: `AI_PROVIDER`/`LISTING_PROVIDER` must be `auto | opencode | openrouter | demo`; unset/invalid values fail closed and show unconfigured status. For previews without paid AI keys, set both to `demo`.
- **eBay set (optional; start with sandbox):** create an eBay Developer Program sandbox keyset (`EBAY_CLIENT_ID` = App ID, `EBAY_CLIENT_SECRET` = Cert ID), obtain a seller OAuth refresh token with the `api_scope`, `sell.inventory`, and `sell.account` scopes (`EBAY_REFRESH_TOKEN`), create business policies and a merchant location key (`EBAY_FULFILLMENT_POLICY_ID`, `EBAY_PAYMENT_POLICY_ID`, `EBAY_RETURN_POLICY_ID`, `EBAY_MERCHANT_LOCATION_KEY`, optional `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID`), set `EBAY_SELLER_USER_IDS` to allowed Supabase user UUID(s), and set explicit `EBAY_ENVIRONMENT=sandbox`, `RESEARCH_PROVIDER=ebay_browse`, `MARKETPLACE_PROVIDER=ebay`. Invalid/unset enum or environment values fail closed as unconfigured. Never assume sandbox-first credentials are verified — run a low-risk sandbox listing first.
- `AUTH_SIGNUP_ENABLED` defaults to **false** (public config `auth.signupEnabled`); keep it false and also disable public signups in Supabase Auth.
- Secrets stay server-side; never commit `.env*` files (`.env.example` is the only tracked template). There is no local setup path — configure env vars in Vercel and test on preview deployments.

### Configuration and provider routing

- `GET /api/config` returns public, browser-safe status only: app version/environment, Supabase URL + anon/publishable key when valid, storage status/note, `auth.signupEnabled`, and provider statuses/notes/env var names. Service-role keys, `sb_secret_` keys, and other secrets are rejected from public config and never exposed.
- **Supabase key guard:** `SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_PUBLISHABLE_KEY`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are accepted; service-role JWTs and `sb_secret_` values are rejected.
- **Strict enums:** provider selections are trimmed/case-normalized; unknown, invalid, unset, or legacy (`openai`) values fail closed with clear status/`ProviderNotConfiguredError`. `EBAY_ENVIRONMENT` is required for live eBay (`sandbox` or `production`); absent/invalid keeps live eBay unconfigured.
- **AI routing:** production (`VERCEL_ENV=production` or non-preview `NODE_ENV=production`) `auto` → OpenRouter; development and `VERCEL_ENV=preview` `auto` → OpenCode Console. Missing keys report the provider as unconfigured and routes fail closed (HTTP 503) instead of silently mocking.
- **Preview contract:** Vercel Preview sets `NODE_ENV=production`; FlipKit honors `VERCEL_ENV=preview` so preview auto AI routes to OpenCode Console and never accidentally uses production OpenRouter. Use explicit `demo` values or isolated preview credentials.

### Data flows (third-party disclosures)

- **Supabase:** stores account email/session data, inventory items, minimized settings, photo metadata + private photo blobs, and rate-limit counters; access is user-scoped with RLS and signed Storage URLs.
- **AI (OpenRouter production / OpenCode Console on non-production/preview auto):** the browser sends only ids/hint/minimal listing context to same-origin routes; the server loads up to four private photos by id, generates bounded thumbnails, and sends item hints/listing fields plus those photo data URLs to the configured AI provider. Explicit `demo` providers make no external AI requests.
- **eBay (optional):** when enabled, sends OAuth credentials, listing data (title, description, condition, item specifics, price/quantity, policy/location IDs, SKU, category ID), and signed photo URLs to eBay APIs for research, listing sync, revision, AI refresh draft context, and publication. Sandbox credentials avoid touching production eBay; demo providers send nothing to eBay.
- No analytics, advertising, or other third-party processors are included.

---

## Features

- **Inventory and item workspace:** mobile-first dashboard, inventory grid with search/filter/sort, capture upload with client-side image resize/compression, item detail tabs for Analysis, Photos, Research & price, Shipping, and Listing.
- **AI analysis and listing generation:** identify items, assess condition, and draft listing copy through server-side gateways; drafts are editable and persisted. `POST /api/ai/analyze` accepts only a strict ids/hint payload (`itemId`, `photoIds` ≤4, `hint` ≤240, `photoCount`) and loads at most four private photos server-side by id (no client data-URL uploads). `POST /api/listings/generate` accepts only the minimal `ListingGenerationInput` DTO (never condition notes, costs, acquisition info, location, raw research, publication, or SKU/userId/status).
- **Photo enhancement:** server-side Sharp route (`POST /api/images/enhance`, authenticated, per-user rate limited, 3.5 MiB file cap within a 4 MiB request-body cap below Vercel's ~4.5 MB payload limit): auto-rotate, exposure/saturation lift, mild sharpening, bounded dimensions, optimized JPEG; originals are kept.
- **Pricing, shipping, readiness:** deterministic charm-pricing calculator and carrier planning estimates; listing readiness checks.
- **eBay listings workspace:** lists every active listing on the seller account through the Trading API `GetMyeBaySelling` (including listings created directly on eBay), labels FlipKit-created `FK-` listings vs imported listings, supports search/filter, AI refresh drafts with before/after review, manual edits, confirmed endings, and persistence.
- **Marketplace publishing:** live publication through the eBay Sell Inventory API with server-side persistence and interrupted-attempt reconciliation; or clearly labeled demo publishing.
- **Account privacy controls:** authenticated data export (`GET /api/account/export`) with own settings/items/photo metadata + short-lived signed links; confirmed account erasure (`DELETE /api/account` with `{"confirmation":"DELETE"}`) that verifies Storage removal, deletes rows, then deletes the Supabase Auth user using server-only service-role credentials. Structured audit logs use request ID + hashed user ID + result.
- **Settings:** minimized seller profile (`displayName`, `storeName`) validated with Zod; integration status.
- **Preview/demo providers:** explicit demo overrides replace external calls with deterministic, labeled synthetic data for preview deployments and workflow testing.

---

## Architecture

FlipKit is a **modular monolith**: feature modules own their domain types, pure logic, provider interfaces, and adapters. React components render state and call services; they do not contain pricing/shipping/listing logic. Route handlers own all sensitive external provider calls.

```text
Browser (mobile-first React app)
  │  runtime config from GET /api/config (never baked at build time)
  ├─ Supabase Auth session + browser Supabase client (user-scoped CRUD via RLS)
  └─ Same-origin Next.js API routes (auth + rate limit + Zod validation + server providers)
       ├─ Supabase Postgres/Storage (RLS, auth.uid() scoping) + admin-only auth deletion
       ├─ AI gateways: OpenRouter (production) / OpenCode Console (preview/non-production) / demo
       ├─ eBay Browse/Trading/Sell APIs (live with allowlist) or explicit demo
       └─ Sharp image enhancement
```

```text
src/
├─ app/
│  ├─ (app)/                     Mobile-first workspace (Home, Inventory, Item workspace, eBay, Settings)
│  ├─ login/page.tsx             Supabase Auth sign-in with sanitized next redirects
│  ├─ auth/callback/route.ts     PKCE email-confirmation callback
│  ├─ api/                       account, account/export, config, health, ready, images/enhance,
│  │                             ai/analyze, research, listings/generate, marketplace/publish,
│  │                             ebay/listings[...]
│  └─ globals.css / layout / manifest / error/not-found
├─ components/                   UI primitives (Button, Card, Dialog, Tabs, …), AppShell, providers
├─ features/
│  ├─ inventory/                 types, Supabase repo (Storage-safe delete/clear), pipeline, hooks, components
│  ├─ photos/                    photo records, grouping, client resize, enhancement client, Supabase repo
│  ├─ analysis/                  AI analysis types + demo provider
│  ├─ condition/                 grades, scores, multipliers, descriptions
│  ├─ research/                  research types, pricing math, demo provider
│  ├─ shipping/                  package + deterministic carrier estimate service
│  ├─ listings/                  listing types, demo writer, readiness checks
│  ├─ ebay/                      listing types, edit-draft/pricing diff logic, demo + remote gateways
│  ├─ marketplace/               MarketplaceAdapter, demo sandbox, remote client
│  ├─ capture/                   capture orchestration service
│  ├─ demo/                      demo catalog profiles
│  ├─ providers/                 browser-side remote provider clients
│  └─ settings/                  minimized profile types, Supabase repo, hook
├─ lib/                          config (server-only), auth redirect helpers, Supabase clients + admin,
│                                schemas (Zod), formatting, errors, ids
├─ server/                       AI gateways, eBay Trading/Inventory/Browse adapters, Sharp enhance,
│                                provider routing, account erasure/export, rate limiting, audit,
│                                readiness, HTTP helpers
└─ proxy.ts                      Supabase session gate + refreshed-cookie propagation + redirect sanitization
supabase/migrations/             0001_initial_schema.sql + 0002_audit_hardening.sql + 0003_drop_photo_metadata.sql (apply via SQL Editor)
```

### Service boundaries

- `InventoryRepository` — `list`, `get`, `create`, `update`, `delete`, `clear` (Storage objects removed before rows)
- `PhotoRepository` — `listByItem`, `getBlob`, `save`, `updateSortOrder` (metadata-only cover reorder), `delete`, `deleteByItem`
- `SettingsRepository` — `get`, `update`, `reset`
- `AiAnalysisProvider` — `analyze(AnalysisInput) → AiAnalysis`
- `MarketResearchProvider` — `research(ResearchInput) → MarketResearch`
- `ListingGenerationProvider` — `generate(ListingGenerationInput) → ListingDraft` (minimal allowlisted DTO)
- `EbayInventoryGateway` — `list`, `get`, `revise`, `end`, `aiEdit` (demo gateway or authenticated API routes)
- `ListingRevisionProvider` — `revise({ listing, pricing }) → ListingRevisionProposal`
- `MarketplaceAdapter` — `publish({ item, listing, imageUrls }) → MarketplacePublication`

Every item, photo, and settings row belongs to a Supabase user (`auth.uid()`), enforced by RLS policies and explicit user filters. Photo RLS with-check verifies `user_id`, item ownership, and parent-photo ownership; the private `item-photos` bucket (15 MB limit, JPEG/PNG/WebP) is reasserted private by migration 0002.

### Processing flow

1. **Capture** (`captureNewItem`): validate → create item (title clamped ≤200) → store originals (opaque id-based filenames) → optional Sharp enhance → run the analysis pipeline. If original photo persistence fails, partial item/photos are rolled back.
2. **Pipeline** (`runItemAnalysisPipeline`): AI analysis → apply identification/condition → market research → pricing (median × condition multiplier) → shipping estimate → listing draft → persist.
3. **Item workspace:** granular edits persist through Supabase repositories; re-analysis, comps refresh, price/shipping saves, listing regeneration, save, and publish are orchestrated via services.
4. **eBay workspace:** lists all active listings via Trading API; detail supports AI refresh drafts, manual/AI edits, and confirmed endings. FlipKit-created `FK-` listings use the Sell Inventory API; imported listings use Trading API XML calls.
5. **Publish:** explicit demo mode records `mode: "demo"`, status `demo_listed`. Live mode calls `POST /api/marketplace/publish`, which re-authenticates user + seller allowlist, loads item/Storage photos, creates signed image URLs, runs the eBay adapter, and persists publication/listing/status server-side before responding. Retries reconcile existing published offers by SKU instead of duplicating; recorded live publications return 409.
6. **Account export/erasure:** export returns authenticated user data with short-lived signed links. Erasure requires `{"confirmation":"DELETE"}` and server-only service-role config, removes/verifies Storage blobs first (abort if cleanup fails), deletes photo/item/settings rows for `user.id`, then deletes the Auth user. Audit logs record request ID, hashed user ID, result, and counts only.

### Modeling and money

- Money is stored as **integer USD cents** everywhere; formatting/parsing lives in `src/lib/format.ts`.
- Pricing: 25th/50th/75th percentiles of comp prices; recommended = median × condition multiplier, rounded to a `.99` charm price. Fees default to **13.25% + $0.30**. The eBay AI refresh flow reuses the formula for fixed-price USD listings only: non-USD listings/research or empty/unusable research skip formula pricing with a warning and keep the current price.
- Shipping estimates are deterministic planning formulas (USPS Ground Advantage, Priority Mail, Media Mail, UPS Ground, FedEx Ground), **not carrier rates**. Live estimates require packed weight and positive box dimensions: missing measurements throw `ValidationError` (400) in `buildPackage`/`recommendShipping`, the pipeline stores `shipping: null` with a warning, and live listing generation fails fast before any AI call unless measurements exist; demo defaults are used only via explicit `allowDemoFallback` for labeled demo providers.
- Zod validates API requests (`analyzeRequestSchema` ids-only, `generateListingRequestSchema` minimal `ListingGenerationInput`), inventory (`title` ≤200, `FK-[A-Z0-9]{6,80}` SKU), listing drafts, eBay revisions/drafts, minimized settings, and forms; AI provider output is normalized/bounded to shared schemas. Request bodies use bounded readers (`src/server/ai/request-body.ts`) where size caps apply.

### Security, privacy & operations

- **Secrets:** `OPENROUTER_API_KEY`, `OPENCODE_API_KEY`, `EBAY_CLIENT_SECRET`, `EBAY_REFRESH_TOKEN`, and `SUPABASE_SERVICE_ROLE_KEY` are read only in server-only modules. `/api/config` never includes secret values, URLs, or rejected keys. `.env*` is gitignored except `.env.example`; `.gitattributes` normalizes LF line endings.
- **Authentication and redirects:** `src/proxy.ts` uses `supabase.auth.getUser()` (never `getSession()`), copies refreshed Supabase cookies onto redirects (including authenticated `/login` redirects), and redirects via `resolveSafeNextUrl` (same-origin only). API handlers call `requireServerUser()`.
- **Authorization:** seller-scoped eBay routes require authenticated user + `EBAY_SELLER_USER_IDS` allowlist; missing allowlist = 503, non-owner = 403.
- **Abuse controls:** `/api/ai/analyze`, `/api/listings/generate`, `/api/research`, and `/api/images/enhance` enforce atomic per-user hourly quotas through Supabase RPC `consume_api_rate_limit` (429 + `Retry-After`; 503 if unavailable). Signup UI is hidden unless `AUTH_SIGNUP_ENABLED=true`; disable public signups in Supabase Auth too.
- **Safe errors:** external errors map to user-safe `AppError` responses via `jsonError`; no API keys, OAuth tokens, raw auth headers, or provider bodies are echoed.
- **Observability:** `GET /api/health` is liveness; `GET /api/ready` checks Supabase config/key validity and a 2.5s timeout health request, returning 503 degraded when unavailable (no secrets/URLs). Account routes emit structured audit logs (`audit: true`, event, requestId, userIdHash, result).
- **Headers:** `next.config.ts` sets CSP (self, Supabase, blob/data as needed, no object/frame embedding), explicit HSTS (`max-age=63072000; includeSubDomains; preload`), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`.
- **Supabase/storage:** migration 0002 reasserts private `item-photos` bucket config, tightens photo RLS (user/item/parent ownership), enforces global SKU uniqueness + format and title bounds, and adds `api_rate_limits` + security-definer RPC. Photo blobs are deleted before rows on photo/item/account deletion; legacy paths still include the owning user UUID in the object key (`{userId}/{itemId}/{photoId}.{ext}`) — removing that prefix requires a coordinated path/RLS migration.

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

Current verified suite: **360 Vitest unit/integration tests** across 41 files. Tests run in Node with mocked HTTP/XML/Supabase; no live credentials are assumed.

- **Config, routing and security headers:** `tests/server-config.test.ts` (strict enums, Preview `VERCEL_ENV=preview`, Supabase key guard/service-role validation, signup default, explicit OpenCode session header, secret redaction), `tests/provider-routing.test.ts` (fail-closed AI/eBay resolution, explicit demo overrides, seller allowlist), `tests/security-headers.test.ts` (CSP/HSTS).
- **Routes and auth:** `tests/auth-callback-route.test.ts`, `tests/auth-redirect.test.ts`, `tests/login-redirect.test.ts`, `tests/proxy-redirect.test.ts` (cookie refresh propagation, same-origin redirects, auth gate), `tests/platform-routes.test.ts` (`/api/config`, `/api/health`), `tests/readiness.test.ts` (`/api/ready`), `tests/rate-limit-routes.test.ts` (429/Retry-After and fail-closed RPC across all four guarded routes), `tests/http-error.test.ts` (Retry-After header propagation), `tests/ai-routes.test.ts` (ids-only analyze, minimal listing DTO, bounded enhance bodies).
- **Account privacy & storage cleanup:** `tests/account-service.test.ts` (storage remove/verify before rows/auth, abort on failure, no cross-user), `tests/account-routes.test.ts` (auth, confirmation, service-role required, audit logs), `tests/inventory-cleanup.test.ts` (Storage objects removed before item row/bulk clear), `tests/photos-repository.test.ts` (signed-URL refresh, cleanup only new objects, opaque filename), `tests/settings-repository.test.ts` (minimized fields, schema validation), `tests/capture-service.test.ts` (in-memory pipeline, rollback, title clamp, photoIds reanalysis), `tests/image-enhance.test.ts` (Sharp output/limits), `tests/analyze-images.test.ts` (server-side photo loading/thumbnail bounds).
- **AI and eBay adapters:** `tests/ai-gateway.test.ts`, `tests/ebay-demo.test.ts`, `tests/ebay-listing-service.test.ts`, `tests/ebay-ai-edit.test.ts`, `tests/live-adapters.test.ts`, `tests/marketplace-routes.test.ts`, `tests/remote-ebay-gateway.test.ts`, `tests/remote-marketplace.test.ts`, `tests/ebay-components.test.ts`, `tests/demo-providers.test.ts`, `tests/pricing.test.ts`, `tests/shipping.test.ts` (including live shipping measurement requirements).
- **Frontend accessibility, forms and state:** `tests/accessibility-components.test.ts`, `tests/theme-contrast.test.ts`, `tests/form-validation.test.ts`, `tests/capture-progress.test.ts`, `tests/photo-urls.test.ts`, `tests/provider-summary.test.ts`, `tests/request-tracker.test.ts`, `tests/frontend-a11y-source.test.ts`, `tests/frontend-settings-source.test.ts`.

## CI & GitHub workflow

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests with read-only permissions (`contents: read`), non-persisted checkout credentials, and pinned action SHAs: Node 24, `npm ci`, `format:check`, lint, typecheck, Vitest tests, and production build.

**PR merge policy:** every PR must land as exactly one commit using a **squash merge** with a clean single commit message. Merge commits and rebase-multi-commit merges are disabled at the repository level and must never be used. Release and rollback procedures live in [SETUP.md](SETUP.md#release-and-rollback).

## Known limitations & sensible next steps

- **Live credentials not verified.** Configure Supabase, OpenRouter/OpenCode, and eBay (sandbox first) in Vercel; migrations/auth/account erasure/rate-limit RPC have only been exercised with mocks, not a live Supabase project. Live eBay adapters use mocked HTTP/XML tests only. "Configured" status does not prove live behavior.
- **Three migrations must be applied in order via SQL Editor** (`0001`, then `0002`, then `0003`); there are no down migrations and no Supabase CLI config in the repo.
- **Account privacy controls are API-only** in this baseline (data export and deletion routes); account UI flows and a pre-deletion UI confirmation are not yet wired in the app. `SUPABASE_SERVICE_ROLE_KEY` is required server-side for erasure; without it deletion returns 503 before deleting anything.
- **Storage path prefix:** newly saved photo filenames are opaque (`{photoId}.{ext}`), but blob paths still begin with `{userId}`; fully removing user UUIDs from paths requires a coordinated RLS/path migration and compatibility window.
- **Live shipping measurements.** Without packed weight and dimensions, shipping stays `null` with a warning and live listing generation fails fast; there is no silent demo/default package substitution outside explicit demo fallback.
- **AI refresh vs. publishing.** AI refresh is copy + formula price suggestion for fixed-price USD listings; it does not upload new photos, change category, or rewrite formats. Imported listings use Trading API fields whose acceptance varies by category. Non-USD listings/research skip formula pricing with a warning.
- **eBay publishing policies.** Fulfillment policy is selected by draft shipping strategy (`buyer_pays` uses `EBAY_FULFILLMENT_POLICY_ID`; `free_shipping` requires optional `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID` and fails closed with 409 `EBAY_FULFILLMENT_POLICY_UNSUPPORTED`). Payment/return policies come from deployment config; draft shipping cost/return notes are not sent separately — publication messages report applied policy IDs.
- **Trading API compatibility.** `EBAY_TRADING_COMPATIBILITY_LEVEL` defaults to `1323`; override if your app requires another version. **Research depth:** eBay Browse returns active asking prices, not sold comps; sell-through/days-to-sell exist only for demo comps. **Category IDs:** live publish needs a numeric category ID; no taxonomy autocomplete service is bundled.
- **Fees/shipping** are planning estimates, not carrier/category-exact rates. **Image enhancement** is one conservative preset. **No billing/subscription or multi-tenant admin** — intentionally out of scope.

---

Built for [Satelliting LLC](https://github.com/SatellitingLLC) · FlipKit v0.2.0

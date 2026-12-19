# FlipKit

**From camera roll to listed.** FlipKit is a deployed, mobile-first, AI-assisted inventory and listing studio for independent resellers. Sign in to photograph and catalog items, enhance photos, research comparable prices, estimate shipping, prepare marketplace-ready listing drafts, and manage eBay listings from one workspace.

- **Stack:** Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS v4 · Radix primitives · Supabase (Auth, Postgres, RLS, Storage) · Zod · Sharp · OpenRouter · Vitest
- **Deployment:** Vercel + Supabase. The app is always a deployed Supabase application with Auth, Postgres, and Storage.
- **Preview/demo testing:** Explicit `AI_PROVIDER=demo`, `LISTING_PROVIDER=demo`, `RESEARCH_PROVIDER=demo`, and `MARKETPLACE_PROVIDER=demo` overrides use deterministic, clearly labeled demo providers so flows can be tested without paid or live external credentials.

> **Live integration status:** The core workflow, Supabase repositories/migration, AI gateways, and eBay adapters are implemented behind server-side routes and interfaces, but **no live credentials were supplied or verified in this build**. Treat live provider calls as untested until you configure and try them in your own accounts (use eBay sandbox first). Demo outputs are always labeled in the UI.

---

## Setup

FlipKit is configured through Vercel + Supabase environment variables and tested on preview deployments. Full click-by-click credential instructions are in **[SETUP.md](SETUP.md)**; grouped variables are in **[.env.example](.env.example)**.

- **Supabase set (required):** create a Supabase project, set `SUPABASE_URL` and `SUPABASE_ANON_KEY` from **Project Settings → API**, apply [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql) in the SQL Editor or via `supabase db push`, and configure **Authentication → URL Configuration** (Site URL + `https://<your-domain>/auth/callback` redirect URLs for production and preview domains; Email provider enabled). Copy allowed seller user UUIDs from **Authentication → Users** for `EBAY_SELLER_USER_IDS`.
- **Vercel set:** create a Vercel account, import this GitHub repo with Next.js defaults, add environment variables for Production/Preview/Development, and deploy. Use preview deployments for testing and add their callback URLs to Supabase Auth redirects. Vercel CLI tokens/project IDs are optional deployment automation only, not runtime variables.
- **AI set:** create an OpenRouter API key and set `OPENROUTER_API_KEY`; the default production model is `openai/gpt-6-luna` (override with `OPENROUTER_MODEL`). For previews without paid AI keys, set `AI_PROVIDER=demo` and `LISTING_PROVIDER=demo`.
- **eBay set (optional; start with sandbox):** create an eBay Developer Program sandbox keyset (`EBAY_CLIENT_ID` = App ID, `EBAY_CLIENT_SECRET` = Cert ID), obtain a seller OAuth refresh token with Sell Inventory + Trading API scopes (`EBAY_REFRESH_TOKEN`), create business policies and a merchant location key (`EBAY_FULFILLMENT_POLICY_ID`, `EBAY_PAYMENT_POLICY_ID`, `EBAY_RETURN_POLICY_ID`, `EBAY_MERCHANT_LOCATION_KEY`, optional `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID`), set `EBAY_SELLER_USER_IDS` to the allowed Supabase user UUID(s), and begin with `EBAY_ENVIRONMENT=sandbox`. Set explicit `MARKETPLACE_PROVIDER=demo` / `RESEARCH_PROVIDER=demo` overrides for previews without live eBay keys.
- Secrets stay server-side; never commit `.env` files. There is no local setup path — configure env vars in Vercel and test on preview deployments.

### Runtime configuration and provider routing

- `GET /api/config` returns public, browser-safe status only: app version/environment, Supabase URL + anon/publishable key when configured, storage status, and provider statuses/notes/env var names. Secret values are never exposed.
- AI: `AI_PROVIDER` / `LISTING_PROVIDER` default to `auto` — OpenCode Console only when `NODE_ENV !== "production"`, OpenRouter in production (Vercel). Missing keys report the provider as not configured and routes fail closed (HTTP 503) instead of silently mocking; non-production auto routing can use `OPENCODE_API_KEY` when configured, and explicit `demo` always uses labeled demo providers. The legacy `openai` choice maps to `auto`; legacy `OPENAI_*` env vars are ignored.
- eBay/marketplace/research default to live providers; explicit `RESEARCH_PROVIDER=demo` and `MARKETPLACE_PROVIDER=demo` enable labeled demo comps/marketplace/eBay flows. Missing live credentials report unconfigured with missing variable names.

---

## Features

- **Inventory and item workspace:** mobile-first dashboard, inventory grid with search/filter/sort, capture upload with client-side image resize/compression, item detail tabs for Analysis, Photos, Research & price, Shipping, and Listing.
- **AI analysis and listing generation:** identify items, assess condition, and draft listing copy through server-side gateways; drafts are editable and persisted.
- **Photo enhancement:** real server-side Sharp processing (`POST /api/images/enhance`, authenticated): auto-rotate, exposure/saturation lift, mild sharpening, bounded dimensions, optimized JPEG; originals are kept.
- **Pricing, shipping, readiness:** deterministic charm-pricing calculator and carrier planning estimates; listing readiness checks.
- **eBay listings workspace:** lists every active listing on the seller account through the Trading API `GetMyeBaySelling` (including listings created directly on eBay), labels FlipKit-created `FK-` listings vs imported listings, supports search/filter, AI refresh drafts with before/after review, manual edits, confirmed endings, and persistence.
- **Marketplace publishing:** live publication through the eBay Sell Inventory API with server-side persistence and interrupted-attempt reconciliation; or clearly labeled demo publishing.
- **Settings and account controls:** seller profile/shipping defaults, integration/provider status, and account/session controls for the signed-in Supabase user.
- **Preview/demo providers:** any of the explicit demo overrides replace external calls with deterministic, labeled synthetic data for preview deployments and workflow testing.

### Explicit demo providers

These providers stay available in deployed mode for preview/demo testing and never call external services:

| Override                    | Provider                           | Behavior                                                                                  |
| --------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| `AI_PROVIDER=demo`          | Demo catalog analysis              | Deterministic analysis from item hints; never inspects photo pixels; labeled demo.        |
| `LISTING_PROVIDER=demo`     | Demo listing writer + refresh copy | Deterministic listing drafts/refresh copy; labeled demo.                                  |
| `RESEARCH_PROVIDER=demo`    | Demo comps                         | Synthetic sold comps for workflow testing; labeled demo.                                  |
| `MARKETPLACE_PROVIDER=demo` | Demo marketplace/eBay workspace    | Simulated publish (`demo_listed` status) and demo seller workspace; nothing sent to eBay. |

---

## Architecture

FlipKit is a **modular monolith**: feature modules own their domain types, pure logic, provider interfaces, and adapters. React components render state and call services; they do not contain pricing/shipping/listing logic. Route handlers own all sensitive external provider calls.

```text
Browser (mobile-first React app)
  │  runtime config from GET /api/config (never baked at build time)
  ├─ Supabase Auth session + browser Supabase client (user-scoped CRUD)
  └─ Same-origin Next.js API routes (auth + Zod validation + server providers)
       ├─ Supabase Postgres/Storage (RLS, auth.uid() scoping)
       ├─ AI gateways: OpenRouter (production) / OpenCode Console (non-production) / explicit demo
       ├─ eBay Browse/Taxonomy/Trading/Sell APIs (live with allowlist) or explicit demo
       └─ Sharp image enhancement
```

```text
src/
├─ app/
│  ├─ (app)/                     Mobile-first workspace (Home, Inventory, Item workspace, eBay, Settings)
│  ├─ login/page.tsx             Supabase Auth sign-in/sign-up with sanitized next redirects
│  ├─ auth/callback/route.ts     PKCE email-confirmation callback
│  ├─ api/                       config, health, images/enhance, ai/analyze, research, listings/generate,
│  │                             marketplace/publish, ebay/listings[...]
│  └─ globals.css / layout / manifest / error/not-found
├─ components/                   UI primitives (Button, Card, Dialog, Tabs, …), AppShell, providers
├─ features/
│  ├─ inventory/                 types, Supabase repo, pipeline, hooks, workspace components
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
│  └─ settings/                  seller profile types, Supabase repo, hook
├─ lib/                          config, auth redirect helpers, Supabase clients, schemas (Zod), formatting, errors
├─ server/                       server-only AI gateways, eBay Trading/Inventory/Browse adapters,
│                                Sharp enhance, HTTP helpers, provider routing
└─ proxy.ts                      Supabase session gate + redirect sanitization
```

### Service boundaries

All storage and provider choices implement interfaces:

- `InventoryRepository` — `list`, `get`, `create`, `update`, `delete`, `clear`
- `PhotoRepository` — `listByItem`, `getBlob`, `save`, `delete`, `deleteByItem`
- `SettingsRepository` — `get`, `update`, `reset`
- `AiAnalysisProvider` — `analyze(AnalysisInput) → AiAnalysis`
- `MarketResearchProvider` — `research(ResearchInput) → MarketResearch`
- `ListingGenerationProvider` — `generate(InventoryItem) → ListingDraft`
- `EbayInventoryGateway` — `list`, `get`, `revise`, `end`, `aiEdit` (demo gateway for explicit demo mode, authenticated API routes otherwise)
- `ListingRevisionProvider` — `revise({ listing, pricing }) → ListingRevisionProposal` (OpenRouter/OpenCode/demo)
- `MarketplaceAdapter` — `publish({ item, listing, imageUrls }) → MarketplacePublication`

Every item, photo, and settings row belongs to a Supabase user (`auth.uid()`), enforced by RLS policies and explicit user filters. Swapping a provider never changes the item schema or UI code.

### Processing flow

1. **Capture** (`captureNewItem`): validate → create item → store originals → optional Sharp enhance → run the analysis pipeline. If original photo persistence fails, the partial item and saved photos are rolled back so retries do not leave an `analyzing` duplicate.
2. **Pipeline** (`runItemAnalysisPipeline`): AI analysis → apply identification/condition → market research → pricing (median × condition multiplier) → shipping estimate → listing draft → persist.
3. **Item workspace:** granular edits persist through Supabase repositories; re-analysis, comps refresh, price saves, shipping saves, listing regeneration, save, and publish are orchestrated in `ItemWorkspace` via services.
4. **eBay workspace:** `GET /api/ebay/listings` reads all active listings via Trading API (explicit demo gateway uses labeled demo listings); opening a listing loads details and supports AI refresh drafts (`POST /api/ebay/listings/:id/ai-edit`), manual/AI edits (`PATCH`), and confirmed endings (`DELETE`). FlipKit-created `FK-` listings use the Sell Inventory API; imported listings use Trading API XML calls. AI drafts always show before/after changes and pricing rationale before the user applies them.
5. **Publish:** explicit demo mode uses `DemoMarketplaceAdapter` and records `mode: "demo"`, status `demo_listed`. Live mode calls `POST /api/marketplace/publish`, which re-authenticates the user + seller allowlist, loads the item and Storage photos, creates signed image URLs, runs the eBay adapter, and persists the publication/listing/status on the server before responding. Retrying an interrupted attempt reconciles the existing published offer by SKU instead of creating a duplicate; an item already recording a live publication is refused with 409.

### Modeling and money

- Money is stored as **integer USD cents** everywhere; formatting/parsing lives in `src/lib/format.ts`.
- Pricing: 25th/50th/75th percentiles of comp prices; recommended = median × condition multiplier, rounded to a `.99` charm price. Fees default to **13.25% + $0.30** (category-specific rates vary). The eBay AI refresh flow reuses the same formula for fixed-price USD listings only: non-USD listings/research or empty/unusable research skip formula pricing with a warning and keep the current price.
- Shipping estimates are transparent deterministic formulas (USPS Ground Advantage, Priority Mail, Media Mail for eligible books, UPS Ground, FedEx Ground) with oversize/heavy surcharges and packaging notes. They are planning estimates, **not carrier rates**.
- Zod validates API requests, persisted connected items, listing drafts, eBay revisions/drafts, and forms; AI provider output is normalized/bounded to the shared schemas before returning.

### Security & privacy

- Secret keys (`OPENROUTER_API_KEY`, `OPENCODE_API_KEY`, `EBAY_CLIENT_SECRET`, `EBAY_REFRESH_TOKEN`, etc.) are read only in server-only modules (`src/server/**`, `src/lib/config/server.ts`). `/api/config` exposes only public status, labels, provider status, public missing-env names, and the Supabase URL + anon/publishable key required by the browser client.
- **Authentication:** `src/proxy.ts` gates routes with `supabase.auth.getUser()` (never `getSession()`), API route handlers call `requireServerUser()`, and missing Supabase configuration fails closed for protected API routes. `/auth/callback` and `/login` resolve `next` redirects to same-origin URLs via `resolveSafeNextUrl`, rejecting protocol-relative, backslash, control-character, and off-origin targets.
- **Seller authorization:** `EBAY_SELLER_USER_IDS` is an explicit server-side allowlist of Supabase user UUIDs allowed to publish to or manage the deployment-wide eBay seller account. Every publish/listing API route verifies the authenticated user against it after checking the Supabase session; missing allowlist = unconfigured (503), non-owner = HTTP 403.
- **Server-side publication:** live publish persists publication/listing/listed status before responding and reconciles existing published offers by SKU on retry; recorded live publications return 409 rather than duplicating.
- **Safe errors:** external provider errors map to user-safe `AppError` responses via `jsonError`; no API keys, OAuth tokens, raw authorization headers, or full response bodies are echoed.
- **Supabase security:** RLS on every table and Storage policies restrict rows/files to the owning `auth.uid()`. The `item-photos` bucket is private; display reads use one-hour signed URLs and eBay publishing uses seven-day signed URLs.
- **Headers and uploads:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; uploaded images are resized/compressed in the browser (max 25 MB input → max 1800px JPEG), and the enhancement route accepts JPEG/PNG/WebP ≤ 15 MB with a pixel limit.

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

Current verified suite: **163 Vitest unit/integration tests** across 18 files. Tests run in Node with mocked HTTP/XML for all external providers; no live credentials are assumed.

- **Config and routing:** `tests/server-config.test.ts` (always-deployed Supabase storage/config, provider status, secret redaction, AI model/header routing, eBay config status), `tests/provider-routing.test.ts` (AI/eBay provider resolution, explicit demo overrides, fail-closed missing credentials, seller allowlist authorization).
- **Auth and redirects:** `tests/auth-redirect.test.ts`, `tests/login-redirect.test.ts`, `tests/proxy-redirect.test.ts` (same-origin sanitization, query/hash preservation, hostile targets, proxy auth gate and missing Supabase config).
- **Core workflows:** `tests/capture-service.test.ts` (in-memory capture pipeline, enhancement fallback, AI failure resilience, photo-save rollback, limits), `tests/image-enhance.test.ts` (real Sharp output, resize bounds, alpha flattening, error handling), `tests/pricing.test.ts`, `tests/shipping.test.ts`, `tests/demo-providers.test.ts`.
- **Connected persistence:** `tests/photos-repository.test.ts` (signed-URL refresh and safe cleanup of newly created objects on metadata failures).
- **AI and eBay:** `tests/ai-gateway.test.ts` (mocked OpenCode/OpenRouter structured-output gateways + output bounds), `tests/ebay-demo.test.ts` (demo seller workspace, drafts, endings, reset), `tests/ebay-listing-service.test.ts` (mocked Trading XML + Inventory API flows/errors), `tests/ebay-ai-edit.test.ts` (AI refresh copy + USD pricing guards, currency/research fail-closed cases), `tests/live-adapters.test.ts` (Browse research + Sell publishing payloads/errors/policies), `tests/marketplace-routes.test.ts` (seller-scoped route auth/allowlist, publish persistence/reconciliation paths), `tests/remote-ebay-gateway.test.ts` (connected gateway response envelopes and schema parsing).

## CI & GitHub workflow

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests: Node 24, `npm ci`, `format:check`, lint, typecheck, Vitest tests, and the production build.

## Known limitations & sensible next steps

- **Live credentials not verified.** Configure Supabase, OpenRouter, and eBay (sandbox first) in Vercel; Supabase migration/auth flows have not been exercised against a live project, and eBay adapters have only been exercised against mocked HTTP/XML responses, not a real eBay account. Review every live eBay draft carefully.
- **AI refresh vs. publishing.** The eBay AI refresh draft is copy + a formula-based price suggestion for fixed-price USD listings; it does not upload new photos, change category, or rewrite listing formats. Imported listings are revised through Trading API fields (title, description, condition description, price, item specifics), whose acceptance can vary by eBay category; review eBay's response on sandbox first. Non-USD listings/research skip formula pricing with a warning and keep the current price.
- **eBay publishing policies.** Fulfillment policy is selected by draft shipping strategy (`buyer_pays` uses `EBAY_FULFILLMENT_POLICY_ID`; `free_shipping` requires optional `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID` and fails closed with 409 `EBAY_FULFILLMENT_POLICY_UNSUPPORTED` before any eBay call). Payment and return policies come from deployment config; draft shipping cost and return notes are not sent separately — publication messages report applied policy IDs and disclose this.
- **Trading API compatibility.** `EBAY_TRADING_COMPATIBILITY_LEVEL` defaults to `1323`; override it on the server if your eBay app requires a different Trading API version.
- **Research depth.** eBay Browse gives active asking prices; real sold comps require Marketplace Insights access. Sell-through/days-to-sell figures only exist for synthetic demo comps.
- **eBay category IDs.** Live publish requires entering a numeric category ID; no bundled taxonomies/autocomplete service is included.
- **Fees & shipping** are planning estimates, not carrier or category-exact rates.
- **Image enhancement** is a single conservative studio preset. Cropping, background removal, and before/after slider are future enhancements.
- **Connected storage cleanup** on item deletion is handled by the app (it removes Storage objects before metadata). Deleting rows manually in the Supabase dashboard can leave orphaned Storage objects.
- **No billing/subscription or multi-tenant admin** — intentionally out of scope for this initial product.

---

Built for [Satelliting LLC](https://github.com/SatellitingLLC) · FlipKit v0.2.0

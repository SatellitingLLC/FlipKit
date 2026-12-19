# FlipKit

**From camera roll to listed.** FlipKit is a mobile-first, AI-assisted inventory and listing studio for independent resellers. Photograph a physical item, and FlipKit helps identify it, assess condition, enhance photos, research comparable prices, estimate shipping, and prepare a marketplace-ready listing draft for review.

- **Stack:** Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS v4 · Radix primitives · Dexie/IndexedDB · Supabase (Postgres, Auth, Storage) · Zod · Sharp · Vitest · Playwright
- **Runs locally with zero external accounts:** `APP_MODE=local` is the default.
- **Ready for connected mode:** Supabase, OpenCode Console (local AI testing), OpenRouter (production AI), and eBay adapters share the same domain interfaces as the local demo providers.

> **Live integration status:** Local mode, photo enhancement, the full listing workflow, and the eBay listings workspace are implemented and tested. The Supabase, OpenCode Console, OpenRouter, and eBay adapters are implemented behind server-side routes and interfaces, but **no live credentials were supplied or verified in this build**. Treat live provider calls as untested until you configure and try them in your own accounts (use eBay sandbox first). Demo outputs are always labeled in the UI.

---

## Quick start (local mode)

Requirements: **Node.js 24 LTS** (`.nvmrc` provided) and npm.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. No `.env.local` file is required; FlipKit defaults to local mode.

1. On the home screen, choose **Load sample inventory** to explore three complete demo items, or choose **Capture an item** and upload/take photos of your own.
2. Open an item to review Analysis, Photos, Research & price, Shipping, and Listing.
3. Capture edits with **Save changes**, run **Run demo publish** in the Listing tab, and reload the page — everything persists.
4. Visit **Settings → Reset local data…** to wipe local inventory after an explicit confirmation dialog.

Optional: copy `.env.example` to `.env.local` if you want to keep configuration in one place. Keep `APP_MODE=local` unless you are setting up connected mode. To test live AI locally without leaving local mode, add `OPENCODE_API_KEY` to `.env.local` and restart — AI analysis, listing drafts, and eBay refresh copy use OpenCode Console, while inventory, comps, eBay listings, and publishing remain clearly labeled local demos. With no key, local AI falls back to labeled demo providers.

### What local mode does

| Area                                                    | Local behaviour                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inventory, analysis, pricing, shipping, draft, settings | Stored in **IndexedDB via Dexie** on this device/browser, survives reloads and browser restarts                                                                                                                                                                                                                        |
| Photos                                                  | Originals + enhanced copies stored as blobs in IndexedDB; compressed in-browser to max 1800px JPEG                                                                                                                                                                                                                     |
| AI analysis                                             | **Demo catalog analysis** by default — deterministic profile chosen from your optional note; does **not** inspect photo pixels; always labeled. With `OPENCODE_API_KEY`, uses **OpenCode Console** vision locally via server routes and is labeled OpenCode                                                            |
| Market research                                         | **Demo comps** — synthetic sold listings from FlipKit's sample catalog; always labeled                                                                                                                                                                                                                                 |
| Pricing                                                 | Real deterministic calculator (median × condition multiplier, fees, profit, margin, break-even) applied to comps — reused by the eBay AI refresh formula                                                                                                                                                               |
| Condition assessment                                    | Editable grade, 1–10 score, summary, internal notes, and flaws; condition changes re-price the item                                                                                                                                                                                                                    |
| Photo enhancement                                       | **Real** local Sharp processing (`POST /api/images/enhance`): auto-rotate, exposure +6%, saturation +8%, gentle sharpening, cap 2000px, optimized JPEG; originals are kept                                                                                                                                             |
| Listing generation                                      | **Demo listing writer** by default — deterministic draft built from your item data. With `OPENCODE_API_KEY`, uses **OpenCode Console** text locally. Editable and saveable                                                                                                                                             |
| eBay listings workspace                                 | **Demo eBay seller account** with four active listings — three imported external listings (not created in FlipKit) plus one FlipKit-created `FK-` listing. Supports search/filter, manual edits, AI refresh drafts, applying changes, and ending listings; simulated locally in `localStorage` and always labeled demo |
| Shipping                                                | **Carrier planning estimates** from packed weight/dimensions/category/fragility (not live carrier rates); free-shipping vs. buyer-pays recommendation                                                                                                                                                                  |
| Marketplace                                             | **Demo marketplace** — simulates publish and marks the item **Demo listed**; nothing is sent to eBay and no fees are charged                                                                                                                                                                                           |
| Reset                                                   | Confirmation dialog required; deletes all local items, photos, drafts, settings, and resets demo eBay listings/edits                                                                                                                                                                                                   |

### Sample inventory

`public/samples/camera.jpg`, `headphones.jpg`, and `lamp.jpg` are bundled editorial product illustrations generated by `scripts/generate-samples.mjs`. Loading samples creates:

- **Sony WH-1000XM4 headphones** — already in a clearly labeled **Demo listed** state
- **Nikon FG-20 film camera** — ready to list with a complete demo draft
- **Mid-century ceramic table lamp** — draft with photos, analysis, pricing, and shipping, but no listing draft yet

Sample IDs are fixed UUIDs, so loading samples is idempotent and tests are deterministic.

---

## Connected mode (Supabase + live providers)

Connected mode keeps the same UI and domain logic but switches storage/auth/providers:

| Area                    | Connected implementation                                                                                                                                                                                                                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data                    | Supabase Postgres (`items`, `photos`, `app_settings`) with row-level security keyed to `auth.uid()`                                                                                                                                                                                                            |
| Auth                    | Supabase Auth email + password (`/login`), PKCE email-confirmation callback (`/auth/callback`), session-aware `src/proxy.ts`                                                                                                                                                                                   |
| Photos                  | Private Supabase Storage bucket `item-photos` (`{userId}/{itemId}/{photoId}.jpg`); signed URLs for display; 7-day signed URLs passed to eBay at publish time                                                                                                                                                   |
| AI analysis             | OpenCode Console + vision in development/local testing (`NODE_ENV !== "production"`); OpenRouter + vision in production (`NODE_ENV === "production"`); structured JSON output                                                                                                                                  |
| Listing writer          | OpenCode Console text locally; OpenRouter text in production (structured JSON output); same AI refresh provider drafts eBay listing refreshes                                                                                                                                                                  |
| Research                | eBay Buy Browse API — **active listings / asking prices, not sold comps**                                                                                                                                                                                                                                      |
| Enhancement             | Same local Sharp route (requires authenticated connected session)                                                                                                                                                                                                                                              |
| eBay listings workspace | Trading API `GetMyeBaySelling` lists **every active listing** (including ones created directly on eBay); `GetItem`/`Revise*`/`End*` handle external listings; FlipKit-created `FK-` listings revise/withdraw via Sell Inventory API. AI refresh draft → review → confirmed apply; ending requires confirmation |
| Marketplace publishing  | eBay Sell Inventory API: create/replace inventory item → create or update offer → publish offer                                                                                                                                                                                                                |

### 1. Create and prepare Supabase

1. Create a Supabase project.
2. Apply [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql) — either paste it into the Supabase SQL editor or use the Supabase CLI (`supabase db push`).
   - It creates `items`, `photos`, `app_settings`, indexes, RLS policies, grants, the **private** `item-photos` bucket (15 MB limit; JPEG/PNG/WebP), and per-user Storage policies. It does **not** create users or buckets for public access.
3. In **Authentication → URL Configuration**, set your Site URL (e.g. `http://localhost:3000`) and add redirect URLs such as `http://localhost:3000/auth/callback` for local development and your production callback URL.
4. Keep the Email provider enabled. If email confirmation is on, new accounts receive a confirmation link that redirects through `/auth/callback`.

### 2. Configure `.env.local`

Start from [`.env.example`](.env.example) and set `APP_MODE=connected`. Minimum for connected mode:

```bash
APP_MODE=connected
SUPABASE_URL=https://YOUR-PROJECT.supabase.co
SUPABASE_ANON_KEY=YOUR-ANON-OR-PUBLISHABLE-KEY
```

Then add provider credentials for whichever live services you want:

- **AI analysis + listing writer + eBay listing refresh:** routing follows `NODE_ENV` by default (`AI_PROVIDER`/`LISTING_PROVIDER` unset or `auto`):
  - **Development / local testing** (`NODE_ENV !== "production"`): **OpenCode Console** — set `OPENCODE_API_KEY`. Requests go to `https://opencode.ai/inference/openai/v1/chat/completions` with the `x-opencode-session` header (`OPENCODE_SESSION_ID`, default `ses_flipkit_gateway`). Model defaults to **`gpt-6-luna`**. Go workspaces must set `OPENCODE_BASE_URL=https://opencode.ai/inference/go/openai/v1` and supply `OPENCODE_SESSION_ID`.
  - **Production** (`NODE_ENV === "production"`): **OpenRouter** — set `OPENROUTER_API_KEY`. Requests go to `https://openrouter.ai/api/v1/chat/completions` with model slug **`openai/gpt-6-luna`** and the `X-OpenRouter-Title` header (`OPENROUTER_APP_NAME`, default `FlipKit`); optionally set `OPENROUTER_SITE_URL` for the `HTTP-Referer` attribution header.
  - Model/base overrides: `OPENCODE_MODEL`/`OPENCODE_VISION_MODEL`/`OPENCODE_TEXT_MODEL`/`OPENCODE_BASE_URL` and `OPENROUTER_MODEL`/`OPENROUTER_VISION_MODEL`/`OPENROUTER_TEXT_MODEL`/`OPENROUTER_BASE_URL`.
  - Force a provider with `AI_PROVIDER`/`LISTING_PROVIDER` set to `opencode`, `openrouter`, or `demo`. The legacy value `openai` is treated as `auto` (it no longer calls OpenAI directly). Explicit `demo` runs clearly labeled deterministic providers inside a connected workspace.
- **eBay research:** `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` (application keyset with Buy API access). `RESEARCH_PROVIDER=ebay_browse` is the default; set `RESEARCH_PROVIDER=demo` to fall back explicitly.
- **eBay listing management + publishing:** `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_REFRESH_TOKEN` (user token with Sell Inventory and Trading API scopes), `EBAY_FULFILLMENT_POLICY_ID`, `EBAY_PAYMENT_POLICY_ID`, `EBAY_RETURN_POLICY_ID`, `EBAY_MERCHANT_LOCATION_KEY`, **`EBAY_SELLER_USER_IDS` (comma-separated Supabase user UUIDs allowed to use the connected eBay seller account)**, and optionally `EBAY_MARKETPLACE_ID` (default `EBAY_US`), `EBAY_ENVIRONMENT` (`production` or `sandbox`), `EBAY_TRADING_COMPATIBILITY_LEVEL` (default `1323`), and `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID` (fulfillment policy offering free shipping for `free_shipping` drafts; `buyer_pays` drafts use `EBAY_FULFILLMENT_POLICY_ID`, and unset free-shipping policies fail closed with 409 `EBAY_FULFILLMENT_POLICY_UNSUPPORTED`). `MARKETPLACE_PROVIDER=ebay` is the default; set `MARKETPLACE_PROVIDER=demo` to simulate the eBay workspace and publishing in connected mode.
  - FlipKit uses one deployment-wide eBay seller refresh token, so live eBay publishing, listing sync, AI refresh, revisions, and endings are **restricted to the Supabase user IDs listed in `EBAY_SELLER_USER_IDS`**. If the variable is missing, live eBay actions report unconfigured; an authenticated user not on the list receives HTTP 403. Other signed-in users can still use their own personal inventory (with `MARKETPLACE_PROVIDER=demo` or non-eBay providers).
  - The eBay workspace lists every active listing and handles external listing edits/endings through the Trading API (`GetMyeBaySelling`, `GetItem`, `ReviseFixedPriceItem`/`ReviseItem`, `EndFixedPriceItem`/`EndItem`), so identity/policies are not required for those read/revise/end calls — only OAuth credentials with a refresh token. Publishing, and revisions/endings for FlipKit-created (`FK-`) listings, additionally use the Sell Inventory API with your policies and merchant location.
- Missing credentials do **not** silently fall back. `/api/config` reports the provider as not configured with the missing environment variable names, and the UI disables the action with an explanation. In local mode, `auto` AI without an OpenCode key falls back to demo with an explicit label; connected mode reports it as unconfigured (HTTP 503).

### 3. Run and sign in

```bash
npm run dev
```

Visit `/login`, create an account, confirm your email if required, and sign in. Connected routes and API routes are protected by `src/proxy.ts` plus server-side checks in each route handler.

### 4. eBay listing management and publishing notes

- The **eBay** workspace lists every active listing on your seller account through `GetMyeBaySelling` — including listings created directly on eBay. Listings with a FlipKit `FK-` SKU (full UUID hex; older builds used six characters) are labeled **Created with FlipKit** and managed through the Sell Inventory API; everything else is labeled **Imported from eBay** and managed through the Trading API.
- **AI Listing Refresh**: open any listing → review the AI-generated draft (title, structured description, condition description, item specifics, keywords, and FlipKit's formula-based price suggestion for fixed-price listings) → edit any field → apply. Every change is shown before/after with a reason, and nothing changes until you apply. Price suggestions reuse FlipKit's formula against active eBay listings (or demo comps in local mode) and keep the current price if research is unavailable.
- **Manual edits**: choose _Edit manually instead_ to change title, price (fixed-price only), condition description, and description directly.
- **Ending a listing** requires confirmation in the UI; FlipKit-created listings withdraw the published Inventory API offer, and imported listings use `EndFixedPriceItem`/`EndItem`. Ending is permanent — relisting or creating a replacement starts again.
- Live publishing requires a **numeric eBay category ID** in the Listing editor (`Category ID` field). Demo drafts leave it blank on purpose.
- Publishing is persisted on the server before the response is returned so a closed tab cannot leave the item looking unpublished after eBay succeeded; retrying an interrupted attempt recovers the existing published eBay listing by SKU instead of creating a duplicate.
- Publishing uses the item's stable FlipKit SKU (the full item UUID hex, e.g. `FK-…`). If that SKU already has a published offer recorded as live, FlipKit stops with a clear message rather than creating a duplicate listing.
- Business policies, merchant location, and the refresh token must already exist in your eBay account. Publishing selects the fulfillment policy from the draft shipping strategy: `buyer_pays` uses `EBAY_FULFILLMENT_POLICY_ID`, while `free_shipping` requires optional `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID` and fails closed before any eBay request when it is unset. Publication messages report the applied fulfillment/return policy IDs and note that draft shipping cost and return notes are not sent separately. Price edits are only supported for fixed-price listings; multi-variation listings are shown and revised at the listing level only.
- **Start with `EBAY_ENVIRONMENT=sandbox`.** The live adapters have only been exercised against mocked HTTP responses in tests, not a real eBay account. The AI refresh and listing management flows make real changes to your live seller account when applied — review every draft carefully.

### Integration status matrix

| Integration                             | Code path                                                                           | Verified in this build                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Local IndexedDB persistence             | `LocalInventoryRepository`, `LocalPhotoRepository`, `LocalSettingsRepository`       | Unit/integration tests + Playwright E2E                                  |
| Demo AI / comps / listing / marketplace | `src/features/*/demo-provider.ts`, `demo-adapter.ts`                                | Unit tests + Playwright E2E                                              |
| Demo eBay seller workspace              | `src/features/ebay/demo-gateway.ts`, `demo-data.ts`                                 | Unit tests + Playwright E2E                                              |
| Sharp Studio enhance                    | `POST /api/images/enhance` → `src/server/images/enhance.ts`                         | Integration tests with generated images + E2E                            |
| Pricing, shipping estimates, readiness  | `src/features/research/pricing.ts`, `shipping/service.ts`, `listings/generation.ts` | Unit tests + E2E                                                         |
| Supabase adapters + SQL migration       | `src/features/*/supabase-repository.ts`, `supabase/migrations/`                     | Type-checked; **not run against a live Supabase project**                |
| Supabase Auth + proxy gating            | `src/proxy.ts`, `/login`, `/auth/callback`                                          | Built; **not exercised against a real Supabase project**                 |
| AI gateway adapters                     | `src/server/ai/gateway-*.ts` (OpenCode Console locally, OpenRouter production)      | Mocked HTTP tests; **not called with real API keys**                     |
| eBay Browse research                    | `src/server/ebay/research-provider.ts`                                              | Mocked HTTP tests; **not called with real eBay credentials**             |
| eBay listing management + AI refresh    | `src/server/ebay/listing-service.ts`, `trading-client.ts`, `revision-provider.ts`   | Mocked HTTP tests; **not authenticated against eBay sandbox/production** |
| eBay Sell publishing                    | `src/server/ebay/marketplace-adapter.ts`                                            | Mocked HTTP tests; **not authenticated against eBay sandbox/production** |

**Not implemented:** eBay sold-comp research (Marketplace Insights requires separate eBay approval; FlipKit uses live active listings instead), photo upload/reordering on existing eBay listings, variation-level eBay edits, automatic relisting, live carrier rate APIs / label purchase, tax handling, multi-currency, billing/subscriptions, team/admin portal, and automatic conflict resolution between devices in local mode.

---

## Architecture

FlipKit is a **modular monolith**: feature modules own their domain types, pure logic, provider interfaces, and adapters. React components render state and call services; they do not contain pricing/shipping/listing logic. Route handlers own all sensitive provider calls.

```text
src/
├─ app/
│  ├─ (app)/                     Mobile-first workspace (Shell + auth-less local or authed connected)
│  │  ├─ page.tsx                Home / resale desk
│  │  ├─ inventory/page.tsx      Inventory grid, search, filters, sort
│  │  ├─ inventory/new/page.tsx  Fast capture → enhance → analysis pipeline
│  │  ├─ inventory/[id]/page.tsx Item workspace (Overview, Photos, Research & price, Shipping, Listing)
│  │  ├─ ebay/page.tsx           All active eBay listings + AI refresh / manual edit / end
│  │  └─ settings/page.tsx       Seller profile, integration status, local data controls
│  ├─ login/page.tsx             Connected-mode Supabase Auth
│  ├─ auth/callback/route.ts     PKCE email confirmation callback
│  └─ api/                       config, health, images/enhance, ai/analyze, research,
│                                listings/generate, marketplace/publish, ebay/listings[...]
├─ components/                   UI primitives (Button, Card, Dialog, Tabs, …), AppShell, providers
├─ features/
│  ├─ inventory/                 types, Dexie/Supabase repos, pipeline, hooks, workspace components
│  ├─ photos/                    photo records, grouping, client resize, enhancement client, repos
│  ├─ analysis/                  AiAnalysis types + demo provider
│  ├─ condition/                 grades, scores, multipliers, descriptions
│  ├─ research/                  research types, pricing math, demo provider
│  ├─ shipping/                  package + deterministic carrier estimate service
│  ├─ listings/                  listing types, demo writer, readiness checks
│  ├─ ebay/                      eBay listing types, edit-draft/pricing diff logic, demo + remote gateways
│  ├─ marketplace/               MarketplaceAdapter, demo sandbox, remote client
│  ├─ capture/                   capture orchestration service
│  ├─ demo/                      demo catalog, sample inventory seeding
│  ├─ providers/                 browser-side remote provider clients
│  └─ settings/                  seller profile types, repos, hook
├─ lib/                          config, schemas (Zod), Dexie, Supabase clients, formatting, errors
├─ server/                       server-only AI gateways, eBay Trading/Inventory/Browse adapters,
│                                Sharp enhance, HTTP helpers, provider routing
└─ proxy.ts                      Local bypass / connected Supabase session gate
```

### Service boundaries

All storage and provider choices implement interfaces:

- `InventoryRepository` — `list`, `get`, `create`, `update`, `delete`, `clear`
- `PhotoRepository` — `listByItem`, `getBlob`, `save`, `delete`, `deleteByItem`
- `SettingsRepository` — `get`, `update`, `reset`
- `AiAnalysisProvider` — `analyze(AnalysisInput) → AiAnalysis`
- `MarketResearchProvider` — `research(ResearchInput) → MarketResearch`
- `ListingGenerationProvider` — `generate(InventoryItem) → ListingDraft`
- `EbayInventoryGateway` — `list`, `get`, `revise`, `end`, `aiEdit` (Dexie/localStorage demo gateway locally, authenticated API routes in connected mode)
- `ListingRevisionProvider` — `revise({ listing, pricing }) → ListingRevisionProposal` (OpenCode Console locally, OpenRouter in production, deterministic demo)
- `MarketplaceAdapter` — `publish({ item, listing, imageUrls }) → MarketplacePublication`

Swapping a provider never changes item schema or UI code. Every item belongs to a `userId`; local mode uses the single `local-owner` ID while connected mode uses the Supabase `auth.uid()` and RLS.

### Processing flow

1. **Capture** (`captureNewItem`): validate → create item → store originals → optional Sharp enhance → run analysis pipeline.
2. **Pipeline** (`runItemAnalysisPipeline`): AI analysis → apply identification/condition → market research → pricing (median × condition multiplier) → shipping estimate → listing draft → persist.
3. **Item workspace**: granular edits persist through the repository; re-analysis, comps refresh, price saves, shipping saves, listing regeneration, save, and publish are orchestrated in `ItemWorkspace` via services.
4. **eBay workspace**: `GET /api/ebay/listings` reads all active listings via Trading API (local mode uses the labeled demo seller account); opening a listing loads details and supports AI refresh drafts (`POST /api/ebay/listings/:id/ai-edit`), manual/AI edits (`PATCH`), and confirmed endings (`DELETE`). FlipKit-created `FK-` listings use the Inventory API; imported listings use Trading API XML calls. AI drafts always show before/after changes and pricing rationale before the user applies them.
5. **Publish**: local/demo uses `DemoMarketplaceAdapter` and records `mode: "demo"`, status `demo_listed`. Connected live calls `POST /api/marketplace/publish`, which re-authenticates the user, loads the item and its Storage photos, creates signed image URLs, and runs the eBay adapter.

More detail is in [`docs/architecture.md`](docs/architecture.md).

### Modeling and money

- Money is stored as **integer USD cents** everywhere; formatting/parsing lives in `src/lib/format.ts`.
- Pricing: 25th/50th/75th percentiles of comp prices; recommended = median × condition multiplier, rounded to a `.99` charm price. Fees default to **13.25% + $0.30** (editable indirectly via constants; category-specific rates vary). The eBay AI refresh flow reuses the same formula for fixed-price listings and keeps the current price if research is unavailable or the listing is an auction.
- Shipping estimates are transparent deterministic formulas (USPS Ground Advantage, Priority Mail, Media Mail for eligible books, UPS Ground, FedEx Ground) with oversize/heavy surcharges and packaging notes. They are planning estimates, **not carrier rates**.
- Zod validates API requests, persisted connected items, listing drafts, eBay revisions/drafts, and forms.

### Security & privacy

- Secret keys (`OPENCODE_API_KEY`, `OPENROUTER_API_KEY`, `EBAY_CLIENT_SECRET`, `EBAY_REFRESH_TOKEN`, etc.) are read only in server-only modules (`src/server/**`, `src/lib/config/server.ts`). `/api/config` exposes only mode, labels, provider status, public missing-env names, and the Supabase URL + anon/publishable key required by the browser client.
- **Seller authorization:** `EBAY_SELLER_USER_IDS` is an explicit server-side allowlist of Supabase user UUIDs allowed to publish to or manage the deployment-wide eBay seller account. Every publish/listing API route verifies the authenticated user against it after checking the Supabase session; missing allowlist = unconfigured, non-owner = HTTP 403.
- **Auth redirect safety:** `/auth/callback` resolves the `next` parameter to a same-origin URL, rejecting protocol-relative paths, backslashes, control characters, and off-origin redirects.
- Legacy `OPENAI_*` environment variables are ignored; the OpenAI-compatible gateways speak to OpenCode Console or OpenRouter only.
- Connected mode uses `supabase.auth.getUser()` (not `getSession()`) for authorization in `src/proxy.ts` and route handlers.
- RLS on every table and Storage policy restricts rows/files to the owning `auth.uid()`.
- Photo bucket is private; reads use one-hour signed URLs and eBay publishing uses seven-day signed URLs.
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `poweredByHeader: false`.
- Image uploads: max 25 MB client input, re-encoded in browser to max 1800px; enhancement route accepts JPEG/PNG/WebP ≤ 15 MB and limits input pixels.
- Local mode data never leaves the browser except requests to the same Next.js server for local Sharp image enhancement.

---

## Scripts

| Command                                    | Purpose                                                             |
| ------------------------------------------ | ------------------------------------------------------------------- |
| `npm run dev`                              | Start the Next.js dev server                                        |
| `npm run build` / `npm run start`          | Production build / serve the build                                  |
| `npm run lint`                             | ESLint (Next core-web-vitals + TypeScript + Prettier compatibility) |
| `npm run typecheck`                        | Generates Next route types and runs `tsc --noEmit`                  |
| `npm run format` / `npm run format:check`  | Prettier with Tailwind class sorting                                |
| `npm test` / `npm run test:watch`          | Vitest unit + integration tests                                     |
| `npm run test:e2e` / `npm run test:e2e:ui` | Playwright E2E on mobile (Pixel 7) and desktop (1440×900) Chromium  |
| `npm run check`                            | Lint + typecheck + tests                                            |
| `npm run generate:samples`                 | Rebuilds the bundled demo product illustrations                     |

## Testing

Current verified suite: **166 Vitest unit/integration tests** across 19 files and **8 Playwright E2E runs** (4 end-to-end scenarios × mobile + desktop Chromium).

- **Vitest** (Node + `fake-indexeddb`):
  - `tests/pricing.test.ts` — charm pricing, percentiles, quotes, condition multipliers, determinism
  - `tests/shipping.test.ts` — packaging choice, service estimates, Media Mail, free-shipping logic, oversize handling
  - `tests/demo-providers.test.ts` — deterministic demo analysis/research/listing, profile matching, readiness, sample data
  - `tests/local-repository.test.ts` — Dexie CRUD, isolation, persistence across connections, blob storage, cascade deletes, settings reset
  - `tests/capture-service.test.ts` — full capture pipeline, enhancement fallback, AI failure resilience, limits
  - `tests/image-enhance.test.ts` — real Sharp output, resize bounds, alpha flattening, error handling
  - `tests/server-config.test.ts` — runtime mode, OpenCode/OpenRouter routing, legacy `openai` alias, eBay config status, no secret leakage
  - `tests/provider-routing.test.ts` — server AI/eBay provider resolution, seller-owner allowlist authorization, explicit demo overrides, no silent connected fallback
  - `tests/auth-redirect.test.ts` — post-auth redirect sanitization (protocol-relative, backslash, off-site, and control-character targets)
  - `tests/login-redirect.test.ts` — login `next` sanitization using the shared same-origin resolver (query/hash preservation and hostile targets)
  - `tests/proxy-redirect.test.ts` — authenticated `/login` proxy redirects preserve query/hash and fall back to `/` for hostile targets
  - `tests/photos-repository.test.ts` — connected photo signed-URL refresh and safe object cleanup on metadata failures
  - `tests/ai-gateway.test.ts` — mocked HTTP verification of OpenCode Console (`x-opencode-session`) and OpenRouter (model slugs + attribution headers) structured-output gateways and safe error mapping
  - `tests/ebay-demo.test.ts` — demo eBay seller account (imported + FlipKit listings), AI refresh drafts, revisions/persistence, ending, reset, draft patch diffing
  - `tests/ebay-listing-service.test.ts` — mocked trading XML (`GetMyeBaySelling` pagination, `GetItem`, `Revise*`, `End*`) and Inventory API offer revise/withdraw flows + errors
  - `tests/ebay-ai-edit.test.ts` — AI edit service combining provider copy + FlipKit pricing formula, warnings when research fails, OpenAI-compatible revision gateway validation
  - `tests/live-adapters.test.ts` — mocked HTTP verification of eBay Browse research and Sell publishing adapter payloads/errors
  - `tests/marketplace-routes.test.ts` — seller-scoped eBay route tests for authentication, allowlist 503/403/owner access, and publish persistence/error paths
  - `tests/remote-ebay-gateway.test.ts` — connected eBay gateway envelope unwrapping, request methods/paths, and schema-valid response parsing
- **Playwright** (`tests/e2e/flipkit.spec.ts`, mobile Chrome + desktop Chrome):
  - First-run onboarding, sample data, search/filter, profile persistence, cancel/confirm reset
  - Full capture flow with real upload, Sharp enhance, demo analysis, edits, persistence through reloads, second photo, enhance all, compare, cover, custom price/cost, shipping weight, listing edit, demo publish
  - Sample draft item → generate listing → demo publish, headphones research refresh, cancel/confirm delete
  - eBay workspace: 4 active demo listings (3 imported + 1 FlipKit), search/origin filters, AI refresh draft review → edit → apply, manual edit, persistence across reload, and cancel/confirm end listing

E2E forces `AI_PROVIDER=demo`/`LISTING_PROVIDER=demo` in its web server env so tests stay deterministic even when a local `.env` contains an OpenCode Console key.

`npm run test:e2e` starts its own dev server on port `3100` when one is not already running. Install browsers once with `npx playwright install chromium`.

## CI & GitHub workflow

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests: Node 24, `npm ci`, format check, lint, typecheck, tests, production build, Playwright Chromium install, and E2E.

The initial build lives on the feature branch `feat/flipkit-initial-product` and is proposed through a pull request into `main` (not auto-merged).

## Known limitations & sensible next steps

- **Live credentials not verified.** Configure a Supabase project and test connected mode; run eBay in sandbox first; check OpenCode Console / OpenRouter model availability and costs.
- **AI refresh vs. publishing.** The eBay AI refresh draft is copy + a formula-based price suggestion for fixed-price listings; it does not upload new photos, change category, or rewrite listing formats. Imported listings are revised through Trading API fields (title, description, condition description, price, item specifics), whose acceptance can vary by eBay category; review eBay's response on sandbox first.
- **Trading API compatibility.** `EBAY_TRADING_COMPATIBILITY_LEVEL` defaults to `1323`; override it on the server if your eBay app requires a different Trading API version.
- **Research depth.** eBay Browse gives active asking prices; real sold comps require Marketplace Insights access. Sell-through/days-to-sell figures only exist for demo comps.
- **eBay category IDs.** FlipKit does not bundle an eBay taxonomy lookup; live publish requires entering a numeric category ID. A category search/autocomplete backed by eBay's Taxonomy API is a natural next step.
- **eBay publishing policies.** Fulfillment policy is selected by draft shipping strategy (`free_shipping` requires optional `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID`; unset fails closed with 409 `EBAY_FULFILLMENT_POLICY_UNSUPPORTED`). Payment and return policies come from deployment config, and draft shipping cost/return notes are not sent separately — publication results report the applied policy IDs and disclose this.
- **Fees & shipping** are planning estimates, not carrier or category-exact rates.
- **Image enhancement** is a single conservative studio preset. Cropping, background removal, and before/after slider are future enhancements.
- **Local mode** is per-browser/device with no sync or export/import yet. Multiple users are supported in connected mode via RLS; local mode is intentionally single-owner.
- **Connected storage cleanup** on item deletion is handled by the app (it removes Storage objects before metadata). Deleting rows manually in the Supabase dashboard can leave orphaned Storage objects.
- **No billing/subscription or multi-tenant admin** — intentionally out of scope for this initial product.

---

Built for [Satelliting LLC](https://github.com/SatellitingLLC) · FlipKit v0.2.0

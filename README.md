# FlipKit

**From camera roll to listed.** FlipKit is a mobile-first, AI-assisted inventory and listing studio for independent resellers. Photograph a physical item, and FlipKit helps identify it, assess condition, enhance photos, research comparable prices, estimate shipping, and prepare a marketplace-ready listing draft for review.

- **Stack:** Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS v4 · Radix primitives · Dexie/IndexedDB · Supabase (Postgres, Auth, Storage) · Zod · Sharp · Vitest · Playwright
- **Runs locally with zero external accounts:** `APP_MODE=local` is the default.
- **Ready for connected mode:** Supabase, OpenAI, and eBay adapters share the same domain interfaces as the local demo providers.

> **Live integration status:** Local mode, photo enhancement, and the full listing workflow are implemented and tested. The Supabase, OpenAI, and eBay adapters are implemented behind server-side routes and interfaces, but **no live credentials were supplied or verified in this build**. Treat live provider calls as untested until you configure and try them in your own accounts (use eBay sandbox first). Demo outputs are always labeled in the UI.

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

Optional: copy `.env.example` to `.env.local` if you want to keep configuration in one place. Keep `APP_MODE=local` unless you are setting up connected mode.

### What local mode does

| Area                                                    | Local behaviour                                                                                                                                                            |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inventory, analysis, pricing, shipping, draft, settings | Stored in **IndexedDB via Dexie** on this device/browser, survives reloads and browser restarts                                                                            |
| Photos                                                  | Originals + enhanced copies stored as blobs in IndexedDB; compressed in-browser to max 1800px JPEG                                                                         |
| AI analysis                                             | **Demo catalog analysis** — deterministic profile chosen from your optional note; does **not** inspect photo pixels; always labeled                                        |
| Market research                                         | **Demo comps** — synthetic sold listings from FlipKit's sample catalog; always labeled                                                                                     |
| Pricing                                                 | Real deterministic calculator (median × condition multiplier, fees, profit, margin, break-even) applied to the comps                                                       |
| Condition assessment                                    | Editable grade, 1–10 score, summary, internal notes, and flaws; condition changes re-price the item                                                                        |
| Photo enhancement                                       | **Real** local Sharp processing (`POST /api/images/enhance`): auto-rotate, exposure +6%, saturation +8%, gentle sharpening, cap 2000px, optimized JPEG; originals are kept |
| Listing generation                                      | **Demo listing writer** — deterministic draft built from your item data; editable and saveable                                                                             |
| Shipping                                                | **Carrier planning estimates** from packed weight/dimensions/category/fragility (not live carrier rates); free-shipping vs. buyer-pays recommendation                      |
| Marketplace                                             | **Demo marketplace** — simulates publish and marks the item **Demo listed**; nothing is sent to eBay and no fees are charged                                               |
| Reset                                                   | Confirmation dialog required; deletes all local items, photos, drafts, and settings                                                                                        |

### Sample inventory

`public/samples/camera.jpg`, `headphones.jpg`, and `lamp.jpg` are bundled editorial product illustrations generated by `scripts/generate-samples.mjs`. Loading samples creates:

- **Sony WH-1000XM4 headphones** — already in a clearly labeled **Demo listed** state
- **Nikon FG-20 film camera** — ready to list with a complete demo draft
- **Mid-century ceramic table lamp** — draft with photos, analysis, pricing, and shipping, but no listing draft yet

Sample IDs are fixed UUIDs, so loading samples is idempotent and tests are deterministic.

---

## Connected mode (Supabase + live providers)

Connected mode keeps the same UI and domain logic but switches storage/auth/providers:

| Area           | Connected implementation                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Data           | Supabase Postgres (`items`, `photos`, `app_settings`) with row-level security keyed to `auth.uid()`                                                          |
| Auth           | Supabase Auth email + password (`/login`), PKCE email-confirmation callback (`/auth/callback`), session-aware `src/proxy.ts`                                 |
| Photos         | Private Supabase Storage bucket `item-photos` (`{userId}/{itemId}/{photoId}.jpg`); signed URLs for display; 7-day signed URLs passed to eBay at publish time |
| AI analysis    | OpenAI Chat Completions + vision (structured JSON output)                                                                                                    |
| Listing writer | OpenAI text model (structured JSON output)                                                                                                                   |
| Research       | eBay Buy Browse API — **active listings / asking prices, not sold comps**                                                                                    |
| Enhancement    | Same local Sharp route (requires authenticated connected session)                                                                                            |
| Marketplace    | eBay Sell Inventory API: create/replace inventory item → create or update offer → publish offer                                                              |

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

- **AI analysis + listing writer:** `OPENAI_API_KEY` (and optionally `OPENAI_VISION_MODEL`, `OPENAI_TEXT_MODEL`, `OPENAI_BASE_URL`). Both models default to **`gpt-6-luna`** (image input, structured outputs, 1M context); override them with models available to your OpenAI account if needed. Leave `AI_PROVIDER`/`LISTING_PROVIDER` unset (defaults to `openai`) or set them to `demo` to run clearly labeled demo providers inside a connected workspace.
- **eBay research:** `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` (application keyset with Buy API access). `RESEARCH_PROVIDER=ebay_browse` is the default; set `RESEARCH_PROVIDER=demo` to fall back explicitly.
- **eBay publishing:** `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_REFRESH_TOKEN` (user token with Sell Inventory scopes), `EBAY_FULFILLMENT_POLICY_ID`, `EBAY_PAYMENT_POLICY_ID`, `EBAY_RETURN_POLICY_ID`, `EBAY_MERCHANT_LOCATION_KEY`, and optionally `EBAY_MARKETPLACE_ID` (default `EBAY_US`) and `EBAY_ENVIRONMENT` (`production` or `sandbox`). `MARKETPLACE_PROVIDER=ebay` is the default; set `MARKETPLACE_PROVIDER=demo` to simulate publishing in connected mode.
- Missing credentials do **not** silently fall back. `/api/config` reports the provider as not configured with the missing environment variable names, and the UI disables the action with an explanation.

### 3. Run and sign in

```bash
npm run dev
```

Visit `/login`, create an account, confirm your email if required, and sign in. Connected routes and API routes are protected by `src/proxy.ts` plus server-side checks in each route handler.

### 4. eBay publishing notes

- Live publishing requires a **numeric eBay category ID** in the Listing editor (`Category ID` field). Demo drafts leave it blank on purpose.
- Publishing uses the item's stable FlipKit SKU. If that SKU already has a published offer, FlipKit stops with a clear message rather than creating a duplicate listing.
- Business policies, merchant location, and the refresh token must already exist in your eBay account.
- **Start with `EBAY_ENVIRONMENT=sandbox`.** The live adapter has only been exercised against mocked HTTP responses in tests, not a real eBay account.

### Integration status matrix

| Integration                             | Code path                                                                           | Verified in this build                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Local IndexedDB persistence             | `LocalInventoryRepository`, `LocalPhotoRepository`, `LocalSettingsRepository`       | Unit/integration tests + Playwright E2E                                  |
| Demo AI / comps / listing / marketplace | `src/features/*/demo-provider.ts`, `demo-adapter.ts`                                | Unit tests + Playwright E2E                                              |
| Sharp Studio enhance                    | `POST /api/images/enhance` → `src/server/images/enhance.ts`                         | Integration tests with generated images + E2E                            |
| Pricing, shipping estimates, readiness  | `src/features/research/pricing.ts`, `shipping/service.ts`, `listings/generation.ts` | Unit tests + E2E                                                         |
| Supabase adapters + SQL migration       | `src/features/*/supabase-repository.ts`, `supabase/migrations/`                     | Type-checked; **not run against a live Supabase project**                |
| Supabase Auth + proxy gating            | `src/proxy.ts`, `/login`, `/auth/callback`                                          | Built; **not exercised against a real Supabase project**                 |
| OpenAI analysis + listing adapters      | `src/server/ai/openai-*.ts` (default `gpt-6-luna`)                                  | Mocked HTTP tests; **not called with a real API key**                    |
| eBay Browse research                    | `src/server/ebay/research-provider.ts`                                              | Mocked HTTP tests; **not called with real eBay credentials**             |
| eBay Sell publishing                    | `src/server/ebay/marketplace-adapter.ts`                                            | Mocked HTTP tests; **not authenticated against eBay sandbox/production** |

**Not implemented:** eBay sold-comp research (Marketplace Insights requires separate eBay approval; FlipKit uses live active listings instead), live carrier rate APIs / label purchase, tax handling, multi-currency, billing/subscriptions, team/admin portal, and automatic conflict resolution between devices in local mode.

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
│  │  └─ settings/page.tsx       Seller profile, integration status, local data controls
│  ├─ login/page.tsx             Connected-mode Supabase Auth
│  ├─ auth/callback/route.ts     PKCE email confirmation callback
│  └─ api/                       config, health, images/enhance, ai/analyze, research,
│                                listings/generate, marketplace/publish
├─ components/                   UI primitives (Button, Card, Dialog, Tabs, …), AppShell, providers
├─ features/
│  ├─ inventory/                 types, Dexie/Supabase repos, pipeline, hooks, workspace components
│  ├─ photos/                    photo records, grouping, client resize, enhancement client, repos
│  ├─ analysis/                  AiAnalysis types + demo provider
│  ├─ condition/                 grades, scores, multipliers, descriptions
│  ├─ research/                  research types, pricing math, demo provider
│  ├─ shipping/                  package + deterministic carrier estimate service
│  ├─ listings/                  listing types, demo writer, readiness checks
│  ├─ marketplace/               MarketplaceAdapter, demo sandbox, remote client
│  ├─ capture/                   capture orchestration service
│  ├─ demo/                      demo catalog, sample inventory seeding
│  ├─ providers/                 browser-side remote provider clients
│  └─ settings/                  seller profile types, repos, hook
├─ lib/                          config, schemas (Zod), Dexie, Supabase clients, formatting, errors
├─ server/                       server-only OpenAI + eBay adapters, Sharp enhance, HTTP helpers, provider routing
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
- `MarketplaceAdapter` — `publish({ item, listing, imageUrls }) → MarketplacePublication`

Swapping a provider never changes item schema or UI code. Every item belongs to a `userId`; local mode uses the single `local-owner` ID while connected mode uses the Supabase `auth.uid()` and RLS.

### Processing flow

1. **Capture** (`captureNewItem`): validate → create item → store originals → optional Sharp enhance → run analysis pipeline.
2. **Pipeline** (`runItemAnalysisPipeline`): AI analysis → apply identification/condition → market research → pricing (median × condition multiplier) → shipping estimate → listing draft → persist.
3. **Item workspace**: granular edits persist through the repository; re-analysis, comps refresh, price saves, shipping saves, listing regeneration, save, and publish are orchestrated in `ItemWorkspace` via services.
4. **Publish**: local/demo uses `DemoMarketplaceAdapter` and records `mode: "demo"`, status `demo_listed`. Connected live calls `POST /api/marketplace/publish`, which re-authenticates the user, loads the item and its Storage photos, creates signed image URLs, and runs the eBay adapter.

More detail is in [`docs/architecture.md`](docs/architecture.md).

### Modeling and money

- Money is stored as **integer USD cents** everywhere; formatting/parsing lives in `src/lib/format.ts`.
- Pricing: 25th/50th/75th percentiles of comp prices; recommended = median × condition multiplier, rounded to a `.99` charm price. Fees default to **13.25% + $0.30** (editable indirectly via constants; category-specific rates vary).
- Shipping estimates are transparent deterministic formulas (USPS Ground Advantage, Priority Mail, Media Mail for eligible books, UPS Ground, FedEx Ground) with oversize/heavy surcharges and packaging notes. They are planning estimates, **not carrier rates**.
- Zod validates API requests, persisted connected items, listing drafts, and forms.

### Security & privacy

- Secret keys (`OPENAI_API_KEY`, `EBAY_CLIENT_SECRET`, `EBAY_REFRESH_TOKEN`, etc.) are read only in server-only modules (`src/server/**`, `src/lib/config/server.ts`). `/api/config` exposes only mode, labels, provider status, public missing-env names, and the Supabase URL + anon/publishable key required by the browser client.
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

Current verified suite: **59 Vitest unit/integration tests** across 8 files and **6 Playwright E2E runs** (3 end-to-end scenarios × mobile + desktop Chromium).

- **Vitest** (Node + `fake-indexeddb`):
  - `tests/pricing.test.ts` — charm pricing, percentiles, quotes, condition multipliers, determinism
  - `tests/shipping.test.ts` — packaging choice, service estimates, Media Mail, free-shipping logic, oversize handling
  - `tests/demo-providers.test.ts` — deterministic demo analysis/research/listing, profile matching, readiness, sample data
  - `tests/local-repository.test.ts` — Dexie CRUD, isolation, persistence across connections, blob storage, cascade deletes, settings reset
  - `tests/capture-service.test.ts` — full capture pipeline, enhancement fallback, AI failure resilience, limits
  - `tests/image-enhance.test.ts` — real Sharp output, resize bounds, alpha flattening, error handling
  - `tests/server-config.test.ts` — local/connected provider status, no secret leakage
  - `tests/live-adapters.test.ts` — mocked HTTP verification of OpenAI, eBay Browse, and eBay Sell adapter payloads/errors
- **Playwright** (`tests/e2e/flipkit.spec.ts`, mobile Chrome + desktop Chrome):
  - First-run onboarding, sample data, search/filter, profile persistence, cancel/confirm reset
  - Full capture flow with real upload, Sharp enhance, demo analysis, edits, persistence through reloads, second photo, enhance all, compare, cover, custom price/cost, shipping weight, listing edit, demo publish
  - Sample draft item → generate listing → demo publish, headphones research refresh, cancel/confirm delete

`npm run test:e2e` starts its own dev server on port `3100` when one is not already running. Install browsers once with `npx playwright install chromium`.

## CI & GitHub workflow

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests: Node 24, `npm ci`, format check, lint, typecheck, tests, production build, Playwright Chromium install, and E2E.

The initial build lives on the feature branch `feat/flipkit-initial-product` and is proposed through a pull request into `main` (not auto-merged).

## Known limitations & sensible next steps

- **Live credentials not verified.** Configure a Supabase project and test connected mode; run eBay in sandbox first; check OpenAI model availability and costs.
- **Research depth.** eBay Browse gives active asking prices; real sold comps require Marketplace Insights access. Sell-through/days-to-sell figures only exist for demo comps.
- **eBay category IDs.** FlipKit does not bundle an eBay taxonomy lookup; live publish requires entering a numeric category ID. A category search/autocomplete backed by eBay's Taxonomy API is a natural next step.
- **Fees & shipping** are planning estimates, not carrier or category-exact rates.
- **Image enhancement** is a single conservative studio preset. Cropping, background removal, and before/after slider are future enhancements.
- **Local mode** is per-browser/device with no sync or export/import yet. Multiple users are supported in connected mode via RLS; local mode is intentionally single-owner.
- **Connected storage cleanup** on item deletion is handled by the app (it removes Storage objects before metadata). Deleting rows manually in the Supabase dashboard can leave orphaned Storage objects.
- **No billing/subscription or multi-tenant admin** — intentionally out of scope for this initial product.

---

Built for [Satelliting LLC](https://github.com/SatellitingLLC) · FlipKit v0.1.0

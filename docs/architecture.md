# FlipKit Architecture Notes

## Runtime modes and provider routing

FlipKit boots the same client application in one of two modes, resolved at request time by `/api/config` (never baked at build time):

| Capability        | `APP_MODE=local`                                                                                | `APP_MODE=connected`                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Storage           | `LocalInventoryRepository`, `LocalPhotoRepository`, `LocalSettingsRepository` (Dexie/IndexedDB) | `SupabaseInventoryRepository`, `SupabasePhotoRepository`, `SupabaseSettingsRepository` |
| Identity          | `local-owner` constant                                                                          | Supabase Auth user (`auth.uid()`), enforced by `proxy.ts` + route handlers             |
| AI analysis       | `DemoAiAnalysisProvider`                                                                        | `OpenAiAnalysisProvider` unless `AI_PROVIDER=demo`                                     |
| Listing writer    | `DemoListingGenerationProvider`                                                                 | `OpenAiListingProvider` unless `LISTING_PROVIDER=demo`                                 |
| Market research   | `DemoMarketResearchProvider`                                                                    | `EbayBrowseResearchProvider` unless `RESEARCH_PROVIDER=demo`                           |
| Photo enhancement | Sharp route (no auth needed locally)                                                            | Same Sharp route, authenticated by connected session                                   |
| Marketplace       | `DemoMarketplaceAdapter`                                                                        | `EbayMarketplaceAdapter` unless `MARKETPLACE_PROVIDER=demo`                            |

In connected mode, the browser never calls OpenAI or eBay directly. Remote provider clients (`src/features/providers/remote.ts`) POST to same-origin API routes, which resolve server-only provider instances in `src/server/providers.ts`.

A missing live credential is an explicit configuration error (`ProviderNotConfiguredError`, HTTP 503), not a silent fallback. Choosing demo providers in connected mode requires an explicit `*_PROVIDER=demo` env value and remains visibly labeled as demo.

## Client runtime

1. **Root layout** loads Manrope + Fraunces locally (Fontsource, no external font CDN) and wraps the app in `RuntimeProvider`.
2. **`RuntimeProvider`** fetches `/api/config` once (per request-time env) and creates a cached Supabase browser client only when connected config supplies URL + anon key. It owns the Toaster and loading/error shells.
3. **`(app)/layout.tsx`** wraps the workspace in `WorkspaceProvider` (inside a Suspense boundary for `usePathname`).
   - Local: creates Dexie-backed repositories + demo providers + a `resetLocalData` callback and sample loader.
   - Connected: waits for `supabase.auth.getUser()`, creates Supabase repositories + either remote or explicitly-demo providers. It never renders workspace children without an authenticated user.
4. **`AppShell`** renders a desktop dark sidebar (Home, Inventory, Capture CTA, workspace mode, Settings) and a mobile top bar + bottom navigation with an elevated Capture action. Mobile is the primary layout; desktop adds a persistent sidebar and wider multi-column workspaces.

Next.js 16 Cache Components / Partial Prefetching are enabled. Pages are client-rendered inside a static shell that shows the branded loading screen until runtime config resolves. React Activity preserves recently visited routes as hidden DOM; all form controls use `useId()`-scoped ids so preserved hidden pages cannot collide with visible ones. Shared pre-rendering is intentionally opted out of instant-navigation auto-validation via `experimental.instantInsights.validationLevel = "manual-warning"` because the client shell renders after runtime config loads.

## Domain pipeline

```
CapturePage
  └─ prepareImageFile (browser canvas: validate, orient, max 1800px, JPEG q0.86)
      └─ captureNewItem (features/capture/capture-service.ts)
          1. create item (status analyzing)
          2. save original photo records + blobs
          3. optional enhanceImageBlob → POST /api/images/enhance (Sharp) → save enhanced record (parentId → original)
          4. build up to 4 image data URLs for live vision providers
          5. runItemAnalysisPipeline (features/inventory/pipeline.ts)
               a. ai.analyze → applyAnalysisToItem (title, brand, model, category, description, condition, defects, tags, demo shipping seed)
               b. research.research → attachResearchAndPricing (pricing math)
               c. attachShipping (deterministic carrier planning estimates)
               d. listing.generate → draft
               e. persist final item (status ready unless locked)
          6. if AI fails: item + photos remain persisted as draft; result reports analysisFailed for the UI
```

### Item workspace mutations

`ItemWorkspace` orchestrates repository writes; each editor component validates its own form inputs with Zod where appropriate.

| Action                        | Effect                                                                                                                                                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Save item details             | Saves title/brand/model/category/description/condition/flaws/cost/status. If grade or cost changed and research exists, recompute pricing + shipping and sync the listing draft's price/shipping (prices that matched the old recommendation follow the new one; custom prices are preserved). |
| Re-run analysis               | Rebuilds image inputs from up to 4 stored originals, runs the full pipeline with `preservePrice: true`, regenerates listing draft, reports warnings (e.g. research unavailable).                                                                                                               |
| Refresh comps                 | Calls research provider, recalculates pricing, preserves current asking price (or uses recommendation if none), recalculates shipping and syncs listing.                                                                                                                                       |
| Save price                    | Recomputes pricing for new cost basis, updates asking + target prices, recalculates shipping for the new price, syncs listing price/strategy/package.                                                                                                                                          |
| Save shipping                 | Recalculates estimates using packed weight/dimensions/fragility, updates item and listing package + strategy + label cost.                                                                                                                                                                     |
| Generate / regenerate listing | Calls listing provider with current item snapshot; resets draft status to ready when title/description/price are valid. Preserves collected provenance on manual saves.                                                                                                                        |
| Publish                       | Demo: marks `publication.mode = "demo"`, status `demo_listed`, ref `DEMO-…`. Live: server-authenticated eBay Sell flow; success sets `listed`, failure surfaces a toast and leaves item state intact.                                                                                          |
| Delete item                   | Removes Storage blobs + photo metadata first, then the item; local cascade removes photos/blobs inside a Dexie transaction.                                                                                                                                                                    |

## Data model

### `InventoryItem` (core columns + JSONB documents)

Core: `id`, `userId`, `sku` (`FK-XXXXXX`), `title`, `category`, `brand`, `model`, `description`, `status`, `conditionGrade`, `conditionScore`, `conditionSummary`, `conditionNotes`, `defects[]`, `costBasisCents`, `targetPriceCents`, `listingPriceCents`, `currency`, `quantity`, `tags[]`, `location`, `acquisitionSource`, `acquisitionDate`, `weightOz`, `dimensions`, `fragile`, timestamps.

Derived JSON documents:

- `aiAnalysis` — `{ source: "demo" | "openai", demo, generatedAt, profileId, identification, condition, attributes, keywords, photoNotes, disclaimer }`
- `research` — `{ source: "demo" | "ebay_browse", demo, compType: "sold" | "active", query, stats, comps[], disclaimer }`
- `pricing` — recommendation snapshot (`quickSaleCents`, `recommendedCents`, `highCents`, fee configuration, quote at recommended, rationale)
- `shipping` — package spec, service quotes, recommended service, free-shipping suggestion, packaging notes, disclaimer
- `listing` — editorial draft (title ≤80 chars, description, category path + numeric eBay category id, condition description, price, specifics, keywords, shipping strategy, returns, package, provenance flags)
- `publication` — `{ marketplace: "ebay", mode: "demo" | "live", status: "demo_only" | "published" | "failed", externalId, listingUrl, publishedAt, message, error }`

### Statuses

`draft → analyzing → ready → demo_listed | listed → sold | archived`

- `ready`: analysis/research/pricing exist; draft may or may not exist.
- `demo_listed`: only ever set by `DemoMarketplaceAdapter`; always rendered with an explicit "Demo only" label.
- `listed`: only set after a successful live eBay publish response.

### Photos

`PhotoRecord`: `id`, `itemId`, `userId`, `parentId`, `role ("original" | "enhanced")`, `fileName`, `mimeType`, dimensions, `sizeBytes`, `sortOrder`, `storagePath`, `createdAt`, optional transient `url`.

- Local: metadata in `photos`, blob in `photoBlobs` keyed by photo id.
- Connected: blob in private bucket at `{userId}/{itemId}/{photoId}.{ext}`, metadata in `public.photos`, short-lived signed URLs generated on read.
- Gallery slots are computed by grouping enhanced records under their original (`groupPhotoSlots`). Deleting an original deletes its enhanced copy; cover selection works by lowering the original's `sortOrder`.
- Re-enhancing overwrites the existing enhanced record id (keeps one enhanced copy per original).

### Supabase schema (`supabase/migrations/0001_initial_schema.sql`)

- `public.items`: core columns, checks, JSONB docs, unique `(user_id, sku)`, indexes `(user_id, updated_at desc)` and `(user_id, status)`.
- `public.photos`: FK to `items` and `auth.users` (`on delete cascade`), self-FK `parent_id → photos.id on delete cascade`, check constraints on role/mime, unique `storage_path`.
- `public.app_settings`: `user_id` PK, `settings jsonb`, `updated_at`.
- RLS enabled on all tables with owner policies on `auth.uid()`; explicit grants to `authenticated` only.
- Bucket `item-photos`: private, 15 MB cap, JPEG/PNG/WebP only, per-user folder policies for select/insert/update/delete.

## Image enhancement

`src/server/images/enhance.ts` (server-only, runs on Node runtime via the route handler, not edge):

- Accepts JPEG/PNG/WebP up to 15 MB (`limitInputPixels: 50M`).
- Sharp pipeline: `rotate()` (EXIF orient) → `flatten(#fff)` → resize inside 2000×2000 without enlargement → `modulate(brightness 1.06, saturation 1.08)` → `linear(1.04, -4)` → `sharpen(sigma 0.8)` → JPEG quality 88, mozjpeg.
- Returns JPEG bytes and dimensions via response headers. Originals are never modified.

## Server-only adapters

### OpenAI (`src/server/ai/`)

- `callOpenAiJson` calls `POST {OPENAI_BASE_URL}/chat/completions` with `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`, 60s timeout, bearer key, and maps status/network failures to user-safe `ProviderRequestError` messages (never echoes credentials).
- Analysis uses `OPENAI_VISION_MODEL` (default `gpt-6-luna`), sends up to 4 image data URLs, requires at least one image, and validates the parsed JSON with Zod before mapping to `AiAnalysis` (`source: "openai"`, `demo: false`).
- Listing writer uses `OPENAI_TEXT_MODEL` (default `gpt-6-luna`), sends a compact item snapshot, validates with Zod, truncates title to 80 chars, only accepts numeric `categoryId`, and computes price/package from item state rather than trusting the model.

### eBay (`src/server/ebay/`)

- OAuth host/path per environment: `https://api.ebay.com` or `https://api.sandbox.ebay.com`; token endpoint `/identity/v1/oauth2/token`.
  - App token: `grant_type=client_credentials`, scope `https://api.ebay.com/oauth/api_scope`, Basic auth.
  - User token: `grant_type=refresh_token` + refresh token, Basic auth. Tokens cached in module memory until 60s before expiry.
- **Browse research**: `GET /buy/browse/v1/item_summary/search?q=…&limit=20&filter=buyingOptions:{FIXED_PRICE}` with `X-EBAY-C-MARKETPLACE-ID`; only USD prices; returns `compType: "active"`, null sell-through/days-to-sell, and a disclaimer that these are asking prices.
- **Sell publishing**:
  1. Validate numeric category id + 1–24 image URLs.
  2. `PUT /sell/inventory/v1/inventory_item/{sku}` (condition mapping: new→NEW, like_new→LIKE_NEW, good→USED_GOOD, fair→USED_ACCEPTABLE, for_parts→FOR_PARTS_OR_NOT_WORKING; product title/description/aspects/imageUrls; quantity availability).
  3. `GET /sell/inventory/v1/offer?sku=…&marketplace_id=…&format=FIXED_PRICE` — if an offer is already PUBLISHED, return HTTP 409-style error; if UNPUBLISHED, `PUT /sell/inventory/v1/offer/{offerId}`; else `POST /sell/inventory/v1/offer` with policies, price, location, description, `includeCatalogProductDetails: false`.
  4. `POST /sell/inventory/v1/offer/{offerId}/publish` → `{ listingId }`; returns live publication with listing URL.
  - All requests include `Accept`, `Content-Type`, `Content-Language: en-US`, and marketplace header.
- `POST /api/marketplace/publish` requires a server-verified Supabase user, loads the item from `items` (user-scoped), builds 7-day signed URLs from the private bucket for the cover/display photo of each slot, then invokes the adapter.

## Error handling & UX

- Typed `AppError` subclasses convey HTTP status and stable codes; API routes use `jsonError` with user-safe messages (no stack traces or provider bodies beyond short error messages).
- Toasts confirm mutations and surface failures; item/photo saves happen before navigation so partial failures keep data.
- Demo and estimate disclaimers are persistent inline components (`Notice` / `DemoNotice`), not transient toasts.
- Loading, processing, empty, not-found, and error states exist for all primary flows. Capture shows a step-by-step progress panel; photos show per-photo and “enhance all” progress; item detail shows skeleton loaders.

## Test architecture

- Vitest resolves `@/` and stubs `server-only` so Sharp and server adapter modules can be imported in Node. `fake-indexeddb/auto` backs Dexie tests. Each local repository test uses its own uniquely named database and deletes it afterwards.
- Deterministic clock injection (`now`) in pricing, shipping, listing, demo providers, sample builder, and capture pipeline keeps snapshots and assertions stable.
- Live adapters are tested by stubbing `global.fetch` and asserting request URLs, methods, headers, and payloads, plus error mapping.
- Playwright runs two Chromium projects (Pixel 7 mobile profile and 1440×900 desktop) against a local-mode dev server. Because React Activity keeps hidden routes mounted, E2E selectors are scoped to visible routes; this mirrors the real rendered DOM.

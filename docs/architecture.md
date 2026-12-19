# FlipKit Architecture Notes

## Runtime modes and provider routing

FlipKit boots the same client application in one of two modes, resolved at request time by `/api/config` (never baked at build time):

| Capability              | `APP_MODE=local`                                                                                | `APP_MODE=connected`                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Storage                 | `LocalInventoryRepository`, `LocalPhotoRepository`, `LocalSettingsRepository` (Dexie/IndexedDB) | `SupabaseInventoryRepository`, `SupabasePhotoRepository`, `SupabaseSettingsRepository`                  |
| Identity                | `local-owner` constant                                                                          | Supabase Auth user (`auth.uid()`), enforced by `proxy.ts` + route handlers                              |
| AI analysis             | `DemoAiAnalysisProvider`, or OpenCode Console when `OPENCODE_API_KEY` exists (`auto`)           | OpenCode Console when `NODE_ENV !== "production"`, OpenRouter when `NODE_ENV === "production"` (`auto`) |
| Listing writer          | `DemoListingGenerationProvider`, or OpenCode Console when `OPENCODE_API_KEY` exists (`auto`)    | OpenCode Console in development, OpenRouter in production (`auto`)                                      |
| eBay listing refresh    | Deterministic demo refresh writer inside `DemoEbayGateway`                                      | Same routing as the listing writer (`ListingRevisionProvider`)                                          |
| Market research         | `DemoMarketResearchProvider`                                                                    | `EbayBrowseResearchProvider` unless `RESEARCH_PROVIDER=demo`                                            |
| Photo enhancement       | Sharp route (no auth needed locally)                                                            | Same Sharp route, authenticated by connected session                                                    |
| eBay listings workspace | `DemoEbayGateway` (localStorage-backed demo seller account, includes imported listings)         | `RemoteEbayGateway` → authenticated eBay API routes (Trading API + Inventory API)                       |
| Marketplace             | `DemoMarketplaceAdapter`                                                                        | `EbayMarketplaceAdapter` unless `MARKETPLACE_PROVIDER=demo`                                             |

In connected mode, the browser never calls OpenCode, OpenRouter, or eBay directly. Remote provider clients (`src/features/providers/remote.ts`, `src/features/ebay/remote-gateway.ts`) POST to same-origin API routes, which resolve server-only provider instances in `src/server/providers.ts`.

### AI routing (`src/lib/config/server.ts`)

- `AI_PROVIDER` (analysis) and `LISTING_PROVIDER` (listing writer + eBay refresh) default to `auto`: `NODE_ENV !== "production"` → OpenCode Console (`opencode`); `NODE_ENV === "production"` → OpenRouter (`openrouter`). Explicit `opencode`, `openrouter`, or `demo` override `auto`. Legacy `openai` is parsed as `auto` and never calls OpenAI directly.
- **OpenCode Console** (`OPENCODE_API_KEY`): base `OPENCODE_BASE_URL` default `https://opencode.ai/inference/openai/v1`; requests carry `Authorization: Bearer` plus `x-opencode-session` (`OPENCODE_SESSION_ID`, default `ses_flipkit_gateway` — required for Go workspaces, whose base is `https://opencode.ai/inference/go/openai/v1`). Models: `OPENCODE_MODEL` shared override, or `OPENCODE_VISION_MODEL` / `OPENCODE_TEXT_MODEL`, default `gpt-6-luna`.
- **OpenRouter** (`OPENROUTER_API_KEY`): base `OPENROUTER_BASE_URL` default `https://openrouter.ai/api/v1`; sends `X-OpenRouter-Title` (`OPENROUTER_APP_NAME`, default `FlipKit`) and optional `HTTP-Referer` (`OPENROUTER_SITE_URL`). Models: `OPENROUTER_MODEL` shared override, or `OPENROUTER_VISION_MODEL` / `OPENROUTER_TEXT_MODEL`, default `openai/gpt-6-luna`.
- Both gateways use Chat Completions with `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`.
- A missing live credential is an explicit configuration error (`ProviderNotConfiguredError`, HTTP 503), not a silent fallback. The one exception is deliberate and labeled: local mode with `auto` and no OpenCode key resolves to clearly labeled demo providers. Choosing demo providers in connected mode requires an explicit `*_PROVIDER=demo` and remains visibly labeled as demo.
- `/api/config` reports provider status/notes (base URL, model, missing env var names) with secrets redacted.

## Client runtime

1. **Root layout** loads Manrope + Fraunces locally (Fontsource, no external font CDN) and wraps the app in `RuntimeProvider`.
2. **`RuntimeProvider`** fetches `/api/config` once (per request-time env) and creates a cached Supabase browser client only when connected config supplies URL + anon key. It owns the Toaster and loading/error shells.
3. **`(app)/layout.tsx`** wraps the workspace in `WorkspaceProvider` (inside a Suspense boundary for `usePathname`).
   - Local: creates Dexie-backed repositories + providers resolved from runtime config (demo by default, OpenCode Console when its key exists in local testing) + the `DemoEbayGateway` + a `resetLocalData` callback (which also resets demo eBay state) and sample loader.
   - Connected: waits for `supabase.auth.getUser()`, creates Supabase repositories + either remote or explicitly-demo providers. It never renders workspace children without an authenticated user. Live eBay uses `RemoteEbayGateway` unless `MARKETPLACE_PROVIDER=demo`.
   - Connected inventory/settings/photo hooks end loading and surface errors with retry actions when initial Supabase reads fail; failed photo URL resolution does not loop state updates.
   - `/auth/callback` resolves `next` with `resolveSafeNextUrl` (same-origin only; rejects protocol-relative, backslash, control-character, and absolute off-site redirects).
4. **`AppShell`** renders a desktop dark sidebar (Home, Inventory, eBay, Capture CTA, workspace mode, Settings) and a mobile top bar + bottom navigation (Home, Inventory, elevated Capture action, eBay, Settings). Mobile is the primary layout; desktop adds a persistent sidebar and wider multi-column workspaces.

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
| Publish                       | Demo: marks `publication.mode = "demo"`, status `demo_listed`, ref `DEMO-…`. Live: server persists publication + `listed` status before responding; interrupted attempts recover the existing published eBay listing by SKU. Failure surfaces a toast and leaves item state intact.            |
| Delete item                   | Removes Storage blobs + photo metadata first, then the item; local cascade removes photos/blobs inside a Dexie transaction.                                                                                                                                                                    |

## Data model

### `InventoryItem` (core columns + JSONB documents)

Core: `id`, `userId`, `sku` (`FK-` + full uppercase UUID hex, 32 chars; legacy 6-char SKUs accepted), `title`, `category`, `brand`, `model`, `description`, `status`, `conditionGrade`, `conditionScore`, `conditionSummary`, `conditionNotes`, `defects[]`, `costBasisCents`, `targetPriceCents`, `listingPriceCents`, `currency`, `quantity`, `tags[]`, `location`, `acquisitionSource`, `acquisitionDate`, `weightOz`, `dimensions`, `fragile`, timestamps.

Derived JSON documents:

- `aiAnalysis` — `{ source: "demo" | "opencode" | "openrouter" | "openai" (legacy saved data), demo, generatedAt, profileId, identification, condition, attributes, keywords, photoNotes, disclaimer }`
- `research` — `{ source: "demo" | "ebay_browse", demo, compType: "sold" | "active", query, stats, comps[], disclaimer }`
- `pricing` — recommendation snapshot (`quickSaleCents`, `recommendedCents`, `highCents`, fee configuration, quote at recommended, rationale)
- `shipping` — package spec, service quotes, recommended service, free-shipping suggestion, packaging notes, disclaimer
- `listing` — editorial draft (title ≤80 chars, description, category path + numeric eBay category id, condition description, price, specifics, keywords, shipping strategy, returns, package, provenance flags)
- `publication` — `{ marketplace: "ebay", mode: "demo" | "live", status: "demo_only" | "published" | "failed", externalId, listingUrl, publishedAt, message, error }`

### Statuses

`draft → analyzing → ready → demo_listed | listed → sold | archived`

- `ready`: analysis/research/pricing exist; draft may or may not exist.
- `demo_listed`: only ever set by `DemoMarketplaceAdapter`; always rendered with an explicit "Demo only" label.
- `listed`: only set after a successful live eBay publish is persisted on the server.

### Photos

`PhotoRecord`: `id`, `itemId`, `userId`, `parentId`, `role ("original" | "enhanced")`, `fileName`, `mimeType`, dimensions, `sizeBytes`, `sortOrder`, `storagePath`, `createdAt`, optional transient `url`.

- Local: metadata in `photos`, blob in `photoBlobs` keyed by photo id.
- Connected: blob in private bucket at `{userId}/{itemId}/{photoId}.{ext}`, metadata in `public.photos`, short-lived signed URLs generated on read. Blob operations retry with a freshly signed URL when the retained URL has expired. On metadata failure after upload, cleanup removes the storage object only if it was created by that attempt (existing objects reused by cover/re-enhance updates are kept).
- Gallery slots are computed by grouping enhanced records under their original (`groupPhotoSlots`). Deleting an original deletes its enhanced copy; cover selection works by lowering the original's `sortOrder`. Inventory cards resolve only the cover record rather than every photo blob.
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

### AI gateways (`src/server/ai/`)

- `callAiGatewayJson` (`gateway-client.ts`) calls `POST {baseUrl}/chat/completions` on the configured OpenAI-compatible endpoint (OpenCode Console locally, OpenRouter in production) with `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`, bearer key, provider-specific extra headers, 60s timeout. It maps 401/402/403/429/network/malformed responses to user-safe `ProviderRequestError` messages that include the missing/credential env var name where useful and never echo credentials.
- `GatewayAnalysisProvider` sends up to 4 image data URLs, requires at least one image, validates the parsed JSON with Zod before mapping to `AiAnalysis` (`source: "opencode" | "openrouter"`, `demo: false`), clamps confidence/score to valid ranges, and labels the model/route in the disclaimer.
- `GatewayListingProvider` sends a compact item snapshot, validates with Zod, truncates titles to 80 chars, only accepts numeric `categoryId`, and computes price/package from item state rather than trusting the model.
- `GatewayListingRevisionProvider` (`src/server/ebay/revision-provider.ts`) uses the same gateway for eBay refresh drafts with a dedicated `flipkit_ebay_listing_refresh` strict schema; the response is normalized (title truncation, deduped specifics/keywords) before the service applies FlipKit pricing + diffing.
- Legacy `OPENAI_*` env vars are ignored; no code path calls `api.openai.com` directly.

### eBay (`src/server/ebay/`)

- OAuth host/path per environment: `https://api.ebay.com` or `https://api.sandbox.ebay.com`; token endpoint `/identity/v1/oauth2/token`.
  - App token: `grant_type=client_credentials`, scope `https://api.ebay.com/oauth/api_scope`, Basic auth.
  - User token: `grant_type=refresh_token` + refresh token, Basic auth. Tokens cached in module memory until 60s before expiry.
- **Trading API XML** (`trading-client.ts`): `POST {api}/ws/api.dll` with `X-EBAY-API-CALL-NAME`, `X-EBAY-API-SITEID` (mapped from `EBAY_MARKETPLACE_ID`, US 0), `X-EBAY-API-COMPATIBILITY-LEVEL` (`EBAY_TRADING_COMPATIBILITY_LEVEL`, default `1323`), `X-EBAY-API-IAF-TOKEN` (OAuth user access token), `Content-Type: text/xml; charset=utf-8`. XML parsing via `fast-xml-parser`; `Ack=Failure` or error blocks map short/long messages to `ProviderRequestError`.
  - Used for `GetMyeBaySelling` (all active listings), `GetItem`, `ReviseFixedPriceItem`, `ReviseItem`, `EndFixedPriceItem`, `EndItem`.
- **Browse research**: `GET /buy/browse/v1/item_summary/search?q=…&limit=20&filter=buyingOptions:{FIXED_PRICE}` with `X-EBAY-C-MARKETPLACE-ID`; only USD prices; returns `compType: "active"`, null sell-through/days-to-sell, and a disclaimer that these are asking prices.
- **Sell publishing**:
  1. Validate numeric category id + 1–24 image URLs. Select the fulfillment policy from the draft shipping strategy: `buyer_pays` uses `EBAY_FULFILLMENT_POLICY_ID`; `free_shipping` uses optional `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID` and fails closed with 409 `EBAY_FULFILLMENT_POLICY_UNSUPPORTED` before any eBay request when unset. Payment and return policies come from `EBAY_PAYMENT_POLICY_ID` / `EBAY_RETURN_POLICY_ID`; draft shipping cost and return notes are not sent separately, and publication messages report the applied fulfillment/return policy IDs with that disclosure.
  2. `GET /sell/inventory/v1/offer?sku=…&marketplace_id=…&format=FIXED_PRICE` **before any mutation** — if an offer is PUBLISHED and the item does not already record a live publication, recover that existing listing (publication with its `listingId`) to reconcile an interrupted attempt without rewriting live inventory; if already recorded as live, return 409 `EBAY_ALREADY_PUBLISHED`; lookup failures stop before mutating. Unpublished offers are reused in step 4.
  3. `PUT /sell/inventory/v1/inventory_item/{sku}` (condition mapping: new→NEW, like_new→LIKE_NEW, good→USED_GOOD, fair→USED_ACCEPTABLE, for_parts→FOR_PARTS_OR_NOT_WORKING; product title/description/aspects/imageUrls; quantity availability).
  4. For an existing UNPUBLISHED offer, `PUT /sell/inventory/v1/offer/{offerId}`; otherwise `POST /sell/inventory/v1/offer` with policies, price, location, description, `includeCatalogProductDetails: false`.
  5. `POST /sell/inventory/v1/offer/{offerId}/publish` → `{ listingId }`; returns live publication with listing URL.
  - All requests include `Accept`, `Content-Type`, `Content-Language: en-US`, and marketplace header.
- **Listing management** (`listing-service.ts`): `listAllActiveListings`, `getEbayListingDetail`, `reviseEbayListing`, `endEbayListing`, plus `findPublishedInventoryOffer` for FlipKit `FK-` listings. Exposed through authenticated API routes. XML node shapes are normalized in tests with mocked requests/responses.
- `POST /api/marketplace/publish` requires a server-verified Supabase user who is explicitly allowlisted for the connected eBay seller account (`assertAuthorizedEbaySeller`), loads the item from `items` (user-scoped), builds 7-day signed URLs from the private bucket for the cover/display photo of each slot, invokes the adapter, then **persists** the publication, listing status, and `listed` item status on the server before returning. If persisting fails after eBay succeeded, retrying reconciles the existing published offer by SKU.

### eBay listings workspace (`/ebay`)

- **Listing**: `EbayInventoryGateway.list()` → local `DemoEbayGateway` (4 deterministic listings: 3 imported + 1 FlipKit `FK-` listing, persisted edits/ended state in localStorage) or connected `GET /api/ebay/listings` → `listAllActiveListings` through Trading API `GetMyEbaySelling` (ActiveList, paginated 200/page, up to 50 pages). SKU prefix `FK-` (6–80 alphanumeric chars; full UUID hex for new items) classifies a listing as `flipkit`; everything else (including listings made directly on eBay) is `external`.
- **Detail**: `GET /api/ebay/listings/[id]` → Trading API `GetItem` (`DetailLevel=ReturnAll`, `IncludeItemSpecifics=true`), parsed with `fast-xml-parser` (`removeNSPrefix`). HTML descriptions are converted to readable plain text; item specifics are flattened to `Name: Value`.
- **AI refresh**: `POST /api/ebay/listings/[id]/ai-edit` loads detail, resolves a `ListingRevisionProvider` via the same AI routing, runs market research when available, applies FlipKit's `calculatePricing` formula (`conditionGradeFromEbayText`), and assembles an `EbayListingAiEditDraft` via `assembleEbayEditDraft` (before/after changes with reasons, pricing rationales, warnings, source/disclaimer). Applying returns a minimal patch via `patchFromDraft`. If research is unavailable, pricing is skipped with a warning and current price is kept.
- **Revise**: `PATCH /api/ebay/listings/[id]` → `reviseEbayListing` validates the patch (title ≤80, price >0 and fixed-price only, non-empty description/specifics). FlipKit-origin listings require an exact published-offer `listingId` match (mismatch returns 409 `EBAY_OFFER_NOT_FOUND` without touching another offer), update the Sell Inventory API `inventory_item/{sku}` then `offer/{offerId}` by overlaying edits on the existing offer and preserving writable offer fields (policies, location, availability, package, `bestOfferTerms`, `shippingCostOverrides`, and similar settings) while stripping response-only fields; external listings send Trading API `ReviseFixedPriceItem` (fixed price) or `ReviseItem` (other formats) XML with XML-escaped title/HTML description/condition description/item specifics/StartPrice. The UI requires confirmation before applying in live mode.
- **End**: `DELETE /api/ebay/listings/[id]` → `endEbayListing`. FlipKit-origin listings find the published offer and `POST /sell/inventory/v1/offer/{offerId}/withdraw`; external listings send `EndFixedPriceItem`/`EndItem` with `EndingReason=NotAvailable`. UI requires an explicit confirmation dialog.
- **Config gate**: API routes require a server-verified Supabase user who is listed in `EBAY_SELLER_USER_IDS` (the deployment-wide seller-token owner allowlist; missing allowlist = unconfigured 503, other signed-in users = 403), connected mode, `MARKETPLACE_PROVIDER != demo`, and eBay OAuth credentials (`EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_REFRESH_TOKEN`). Publishing additionally requires policies/merchant location. Errors map to safe messages; no secrets or tokens are echoed.

## Error handling & UX

- Typed `AppError` subclasses convey HTTP status and stable codes; API routes use `jsonError` with user-safe messages (no stack traces or provider bodies beyond short error messages).
- Toasts confirm mutations and surface failures; item/photo saves happen before navigation so partial failures keep data. If original-photo persistence fails during capture, FlipKit rolls back the newly created item and any saved photos so retrying does not leave a stuck `analyzing` duplicate.
- Demo and estimate disclaimers are persistent inline components (`Notice` / `DemoNotice`), not transient toasts.
- Loading, processing, empty, not-found, and error states exist for all primary flows. Capture shows a step-by-step progress panel; photos show per-photo and “enhance all” progress; item detail shows skeleton loaders. Connected read failures end loading and show retry actions on Home, Inventory, Item, and Settings.

## Test architecture

- Vitest resolves `@/` and stubs `server-only` so Sharp and server adapter modules can be imported in Node. `fake-indexeddb/auto` backs Dexie tests. Each local repository test uses its own uniquely named database and deletes it afterwards.
- Deterministic clock injection (`now`) in pricing, shipping, listing, demo providers, demo eBay data, sample builder, and capture pipeline keeps snapshots and assertions stable.
- AI gateways are tested by stubbing `global.fetch` and asserting request URLs, methods, headers (`x-opencode-session`, OpenRouter attribution, bearer keys), structured-output payloads, and error mapping without leaking credentials.
- eBay adapters are tested with mocked OAuth/Trading XML/Inventory API HTTP responses covering pagination, detail parsing, revisions, withdrawals/endings, validation, interrupted-publish reconciliation, and errors.
- Auth redirect sanitization, seller-owner allowlist authorization, capture rollback on photo failure, and connected photo repository signed-URL refresh/cleanup have dedicated unit tests.
- Playwright runs two Chromium projects (Pixel 7 mobile profile and 1440×900 desktop) against a local-mode dev server (with `AI_PROVIDER=demo`/`LISTING_PROVIDER=demo` forced for determinism) and covers the eBay workspace draft/apply/manual-edit/end flow. Because React Activity keeps hidden routes mounted, E2E selectors are scoped to visible routes; this mirrors the real rendered DOM.

# FlipKit Shared Contracts

Shared contracts are owned by the CTO. Specialists may implement against them;
breaking changes to these contracts require CTO approval and an update here plus
to the corresponding shared types/schemas.

## 1. Error and validation envelope

- API success: `jsonOk(data)` → JSON payload, `Cache-Control: no-store`.
- API failure: `jsonError(error)` → `{ "error": { "code": string, "message": string } }`
  with an HTTP status matching the `AppError` subclass:
  - `ValidationError` → 400 `VALIDATION_ERROR`
  - `UnauthorizedError` → 401 `UNAUTHORIZED`
  - `ForbiddenError` → 403 `FORBIDDEN`
  - `NotFoundError` → 404 `NOT_FOUND`
  - `ProviderNotConfiguredError` → 503 `PROVIDER_NOT_CONFIGURED`
  - `ProviderRequestError` → mapped upstream status (often 502/429)
- External provider errors must be reduced to safe messages; never include API
  keys, OAuth tokens, raw authorization headers, or full response bodies.
- Request bodies are validated with Zod schemas in `src/lib/schemas.ts`; query
  params must also be validated in the route handler.

## 2. Auth and seller authorization

- Connected-mode user identity: verify with `requireServerUser()` (Supabase
  `auth.getUser()`, never `getSession()`), or `requireConnectedUserIfNeeded()`
  for routes that also operate in local mode.
- Seller-scoped eBay routes (`/api/ebay/listings*`, `/api/marketplace/publish`)
  must call `assertAuthorizedEbaySeller(user)` after authentication.
  `EBAY_SELLER_USER_IDS` is a comma/whitespace-separated allowlist of Supabase
  user IDs. Missing allowlist → `ProviderNotConfiguredError` (503); non-owner →
  `ForbiddenError` (403). Live seller configuration is not considered configured
  without at least one allowed ID.
- App-token read-only catalog routes (eBay research and taxonomy suggestions)
  do not need seller allowlisting. In connected mode they require a
  server-verified user; in local mode they may run without Supabase auth.
- Post-auth redirects use `resolveSafeNextUrl(next, origin)` from
  `src/lib/auth/redirect.ts`.

## 3. AI provider output contract

Every AI provider (`GatewayAnalysisProvider`, `GatewayListingProvider`,
`GatewayListingRevisionProvider`, `DemoListingRevisionProvider`) returns domain
objects that already satisfy the shared Zod schemas:

- Analysis → `analysisSchema` fields; clamp scores/confidence and keep arrays
  bounded; vision analysis requires at least one image.
- Listing draft → `listingDraftSchema` bounds. Providers must normalize model
  output before returning: title ≤80 chars (truncate cleanly), description
  trimmed within max, conditionDescription ≤1000 chars, returns ≤1000 chars,
  numeric categoryId only (`""` if invalid), item specifics trimmed/deduped
  (name ≤65, value ≤300, non-empty, ≤30 entries), keywords trimmed/deduped and
  bounded, quantity ≥1. Price/shipping/package are computed deterministically
  from item state, never trusted from the model.
- eBay refresh draft → `ebayAiEditDraftSchema`; proposal normalization mirrors
  the listing draft bounds; FlipKit pricing formula supplies price suggestions;
  research failure is a warning and preserves the current price.
- Models are routed via `AI_PROVIDER`/`LISTING_PROVIDER` (`auto` default:
  OpenCode Console when `NODE_ENV !== "production"`, OpenRouter in production).
  Structured output uses strict JSON schema. Legacy `OPENAI_*` env vars are
  ignored.

## 4. eBay category suggestions API (contract for parallel UI/API work)

Used by the Listing editor to help sellers choose a numeric eBay category ID.

**Request**

```http
GET /api/ebay/taxonomy/suggestions?q=<query>&limit=<1..20>
```

- `q`: required, trimmed, 2–80 characters. Otherwise 400 validation error.
- `limit`: optional integer 1–20, default 10.
- Authentication: `requireConnectedUserIfNeeded()` (connected mode requires a
  signed-in Supabase user). Uses deployment eBay application credentials
  (`EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`); no seller refresh token or
  `EBAY_SELLER_USER_IDS` required.
- Missing eBay app credentials → 503 `PROVIDER_NOT_CONFIGURED` with safe
  message; upstream failure → safe `ProviderRequestError`.

**Response**

```ts
type EbayCategorySuggestion = {
  categoryId: string; // digits only, e.g. "15230"
  categoryName: string; // e.g. "Film Cameras"
  categoryPath: string; // ancestor path + name joined with " > ", e.g. "Cameras & Photo > Film Cameras"
};

type EbayCategorySuggestionsResponse = {
  suggestions: EbayCategorySuggestion[]; // max = limit, ordered by relevance, deduped by categoryId
};
```

Implementation owner: Marketplace Engineer (`EBAY_TAXONOMY_API`).
Consumers must tolerate loading, empty, and error/unavailable states and always
keep manual numeric category ID entry available. UI owner: Frontend Engineer.
Caching of public taxonomy data must be bounded/in-memory per server process and
must never cache per-user data.

## 5. eBay listing and publication contract

- Listings are classified as `origin: "flipkit"` only when `sku` matches
  `FK-[A-Z0-9]{6,80}` (new SKUs are `FK-` + full 32-char uppercase UUID hex to
  avoid collisions; legacy 6-char SKUs remain valid). Everything else is
  `external`.
- External listings use Trading API (`GetItem`, `ReviseFixedPriceItem`/`ReviseItem`,
  `EndFixedPriceItem`/`EndItem`). FlipKit-origin listings use Sell Inventory API
  (`inventory_item/{sku}`, `offer/{offerId}` / withdraw).
- Admin UI requires explicit confirmation before applying live edits and before
  ending a listing.
- `POST /api/marketplace/publish` returns `{ publication, item }`, persists
  publication + `listed` status server-side before responding, and reconciles an
  existing PUBLISHED offer for the SKU when the item does not already record a
  live publication. If the item already records a live publication, returns
  409 `EBAY_ALREADY_PUBLISHED`.
- Price edits apply only to fixed-price listings; auction listing prices remain
  unchanged.
- SKU/user ownership is enforced by Supabase RLS + explicit `user_id` filters.

## 6. Runtime/public configuration contract

`GET /api/config` returns public config only: mode, version, environment,
storage status/note, provider status entries (`id`, `label`, `demo`, `configured`,
`note`, `envVars` public names), features, and Supabase URL + anon/publishable
key for connected clients. Never include secret env values.

Provider IDs:

- `AI_PROVIDER`/`LISTING_PROVIDER`: `opencode | openrouter | demo | auto`
  (legacy `openai` parsed as `auto`).
- `RESEARCH_PROVIDER`: `ebay_browse | demo`.
- `MARKETPLACE_PROVIDER`: `ebay | demo`.
- `EBAY_SELLER_USER_IDS`: required allowlist for live seller actions.

## 7. Quality gates and reporting

**Mandatory pre-commit Code Reviewer gate:** before every `git commit`,
specialists and Platform run the read-only `code-reviewer` subagent
(`.opencode/agents/code-reviewer.md`) against the staged/working diff. Only
commit on verdict `PASS` (zero 🔴 blockers and zero must-fix 🟡 suggestions;
💭 nits optional). Resolve findings and re-run the reviewer after changes; the
reviewer never edits files. Include the review summary and verdict in the
handoff report. This gate is required before every commit and on the final PR
diff before merge; when Copilot code review is unavailable (for example quota
exhausted), `code-reviewer` `PASS` plus green CI and all threads resolved is the
fallback merge gate.

Before reporting done, every specialist runs the checks relevant to touched
areas; Platform runs the full integration gate before push/merge:

```text
code-reviewer subagent  # required before every commit (PASS verdict)
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e   # when UI or route wiring changes
```

Mocked HTTP/XML tests are required for external adapters; no live credentials
are assumed available. Report format for children: completed work,
architectural decisions, interfaces created/modified, dependencies, tests run
and results, pre-commit code review summary/verdict, blockers, and required CTO
decisions.

# FlipKit Deployment Setup (Vercel + Supabase)

FlipKit is a deployed Next.js app. Configure environment variables in Vercel and test
on preview deployments — there is no local setup path. Secrets stay server-side;
never commit `.env*` files (only `.env.example` is tracked) or real credentials.

## Environment matrix (keep credentials isolated)

| Set             | Production (`VERCEL_ENV=production`)                                                                                          | Preview (`VERCEL_ENV=preview`)                                          | Development (`VERCEL_ENV=development`) |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------- |
| Supabase        | Production project URL + publishable key; optional secret key only if account erasure is enabled                              | Use a **separate** Supabase project/branch, never production secret key | Optional separate dev project          |
| AI              | OpenCode Console (`OPENCODE_API_KEY`; explicit `AI_PROVIDER=opencode`, `LISTING_PROVIDER=opencode`)                           | Separate OpenCode key for preview with the same explicit providers      | OpenCode key with explicit providers   |
| eBay            | Active `EBAY_PRODUCTION_*` block only after sandbox verification                                                              | Active `EBAY_SANDBOX_*` block only, never production refresh token      | Sandbox block                          |
| Required config | `AI_PROVIDER`, `LISTING_PROVIDER`, `EBAY_API_ENV` (`sandbox` or `production`) for live eBay; research/marketplace always eBay | Same strict values                                                      | Same strict values                     |

Never share production Supabase/OpenCode/eBay credentials with Preview deployments.
Provider selections are strict after trim/case-normalization; unset/invalid values fail
closed as unconfigured. Vercel Preview runs `NODE_ENV=production`, but the app is
live-only: configure explicit `AI_PROVIDER=opencode` and `LISTING_PROVIDER=opencode`
with isolated credentials. Missing credentials return unconfigured status and fail
closed — there are no synthetic or fake provider fallbacks. Environment variable
changes require a redeploy.

eBay credentials are environment-scoped: both `EBAY_SANDBOX_*` and
`EBAY_PRODUCTION_*` blocks can sit in the environment at once, and the single string
`EBAY_API_ENV=sandbox|production` selects which block is active. There is no legacy
unsuffixed key fallback; research and marketplace are always live eBay APIs.

## 1. Supabase set (required)

1. Create a project in the [Supabase dashboard](https://supabase.com/dashboard).
2. Open **Project Settings → API** (or **Data API**) and copy:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **Publishable key** → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
     Service-role JWTs and `sb_secret_` values are rejected from this public slot.
3. Apply all five migrations **in order in the Supabase SQL Editor** — this project
   uses the SQL Editor setup path only (no CLI config/link/push):
   - Open **SQL Editor → New query**, paste and run
     [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql).
   - Run [`supabase/migrations/0002_audit_hardening.sql`](supabase/migrations/0002_audit_hardening.sql)
     next (idempotent; tightens photo RLS, reasserts private bucket settings, enforces
     SKU/title constraints, adds rate-limit table/RPC).
   - Run [`supabase/migrations/0003_drop_photo_metadata.sql`](supabase/migrations/0003_drop_photo_metadata.sql)
     next (drops the obsolete derived photo columns; safe to re-run).
   - Run [`supabase/migrations/0004_normalize_legacy_live_only.sql`](supabase/migrations/0004_normalize_legacy_live_only.sql)
     next (idempotent; rewrites legacy `demo_listed` statuses to `ready`, resets
     demo-seeded weight/dimensions/fragility/shipping and demo-derived listing/target
     prices, clears demo-tagged JSONB docs, and recreates the items status check with
     live-only statuses).
   - Run [`supabase/migrations/0005_capture_flows_public_sharing.sql`](supabase/migrations/0005_capture_flows_public_sharing.sql)
     last (idempotent; adds capture-flow and async processing fields with the
     `processing_warnings` array and `capture_hint` ≤240 / `processing_stage` ≤40 /
     `processing_error` ≤1000 length constraints, the `stock` photo role, unique public
     share tokens, and selected-gallery public-share SQL: internal
     `public_share_gallery_photos`, sanitized `get_public_item_share` JSON RPC (finished
     statuses `ready`/`listed`/`sold`, no storage paths), `get_public_share_photo_path`
     path RPC, and the `item_photos_public_share_select` storage policy).
4. In **Authentication → URL Configuration**:
   - **Site URL:** `https://<your-vercel-production-domain>`
   - **Redirect URLs:** add `https://<your-vercel-production-domain>/auth/callback`
     and each preview callback `https://<your-preview-domain>/auth/callback`.
   - Keep **Email** provider enabled; confirmation links go through `/auth/callback`.
5. In **Authentication → Sign In / Providers** (or project Auth settings), **disable
   public signups**. FlipKit's `AUTH_SIGNUP_ENABLED` defaults to `false` and controls
   the app signup UI; Supabase Auth is the enforcement point.
6. Find a user's Supabase UUID in **Authentication → Users** (select user → copy
   User UID) for `EBAY_SELLER_USER_IDS`.
7. **Optional server-only secret key (required only for account erasure):**
   - In Supabase **Project Settings → API**, copy the secret key (or legacy
     `service_role` secret) → `SUPABASE_SECRET_KEY`.
   - Add it only to the Vercel environment where `DELETE /api/account` will be used;
     never expose it to browser/public config, and never share it with previews.
   - If absent/invalid, account deletion fails closed with HTTP 503 before touching
     any data. The key is validated to be a secret key, not a publishable key.

## 2. Vercel set

1. Create a [Vercel](https://vercel.com) account and connect your GitHub account.
2. **Add New → Project**, import the `FlipKit` repository, and keep the detected
   **Next.js** framework defaults.
3. In **Project Settings → Environment Variables**, add variables for **Production**,
   **Preview**, and **Development** separately following the matrix above:
   - Required: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
     `AI_PROVIDER=opencode`, `LISTING_PROVIDER=opencode`, `OPENCODE_API_KEY`, and
     `EBAY_API_ENV` plus the active environment-scoped eBay block if using live eBay.
     For live eBay production keysets, also set
     `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN` (32-80 chars, `[A-Za-z0-9_-]`) and
     optionally `EBAY_ACCOUNT_DELETION_ENDPOINT` to the exact saved HTTPS endpoint
     URL (for example `https://<your-production-domain>/api/ebay/account-deletion`).
   - Optional: `SUPABASE_SECRET_KEY` (server-only, account deletion),
     `AUTH_SIGNUP_ENABLED=false`, and OpenCode defaults (`OPENCODE_MODEL`,
     `OPENCODE_SESSION_ID`), plus the shared eBay settings (`EBAY_SELLER_USER_IDS`,
     `EBAY_MARKETPLACE_ID`, `EBAY_TRADING_COMPATIBILITY_LEVEL`).
4. Deploy. Use **preview deployments** for testing before promoting to production;
   add each preview domain to Supabase Authentication redirect URLs.
5. **Vercel CLI automation (optional, not runtime config):** create a token under
   **Account Settings → Tokens**, and find **Organization ID** / **Project ID** under
   **Project Settings**. These are only needed if deploying from the Vercel CLI; do
   not add them to the runtime environment. Environment changes take effect on the
   next deployment/redeploy.

## 3. AI set

OpenCode Console is the only configured AI gateway. Set both provider variables
explicitly to `opencode`:

```text
AI_PROVIDER=opencode
LISTING_PROVIDER=opencode
OPENCODE_API_KEY=<your key>
```

1. Create an [OpenCode Console](https://opencode.ai) API key and set it as
   `OPENCODE_API_KEY`.
2. Optional OpenCode settings:
   - `OPENCODE_MODEL` (default `gpt-6-luna`; shared by analysis vision and listing text).
   - `OPENCODE_SESSION_ID` (sent as `x-opencode-session` only when explicitly set; no
     shared static default).
   - The OpenCode Console base URL is fixed at `https://opencode.ai/inference/openai/v1`.
3. Keep `AI_PROVIDER=opencode` and `LISTING_PROVIDER=opencode`. Unset/invalid values
   fail closed as unconfigured. Providers are live-only.
4. Request privacy/limits: `POST /api/ai/analyze` accepts only `{ itemId, photoIds
(≤4), hint (≤240), photoCount }` (ids-only; images are loaded server-side by id);
   `POST /api/listings/generate` accepts only the minimal `ListingGenerationInput`
   DTO. Photo enhancement accepts up to 3.5 MB per file within a 4 MB request body.
   `POST /api/capture/process` accepts only `{ itemId }`, is rate limited via the
   `capture_process` bucket, and runs the async worker via Next `after()`; the worker
   loads up to four seller photos server-side (seller-first; stock photos are used
   only when no seller originals exist) and enforces per-step quotas before AI
   analysis, research, listing generation, Sharp enhancement, and stock photo search
   (stock shares the `research` bucket).

## 4. eBay set (optional; start with sandbox)

Live eBay actions are deployment-wide and restricted to `EBAY_SELLER_USER_IDS`.
Research, listing management, AI refresh drafts, revisions, endings, and marketplace
publishing all use live eBay APIs and fail closed when credentials are missing.

1. Join the [eBay Developers Program](https://developer.ebay.com) and create an
   application with a **sandbox keyset**. Copy **App ID (Client ID)** and
   **Cert ID (Client Secret)** into the sandbox block:
   `EBAY_SANDBOX_CLIENT_ID` and `EBAY_SANDBOX_CLIENT_SECRET`.
2. In the keyset's **User Tokens / Auth Accepted URL** configuration, set the
   Auth Accepted URL and Auth Declined URL to FlipKit's callback page:
   `https://<your-vercel-domain>/ebay/callback`, and set the Privacy Policy URL
   to `https://<your-vercel-domain>/privacy`. Note the **RuName** (Redirect URI
   alias). The RuName — not the raw callback URL — is passed as `redirect_uri` to
   eBay OAuth. FlipKit's `/ebay/callback` page displays the short-lived authorization
   code for the one-time token exchange; do not use `/auth/callback` for eBay, as
   that route is reserved for Supabase Auth.
3. Open the consent URL in a browser as the sandbox seller:
   - Sandbox: `https://auth.sandbox.ebay.com/oauth2/authorize?client_id=<AppID>&redirect_uri=<RuName>&response_type=code&scope=<space-separated scopes>&state=<random>`
   - Production (only after sandbox verification):
     `https://auth.ebay.com/oauth2/authorize` with the same query parameters.
   - Required scopes (URL-encode each):
     - `https://api.ebay.com/oauth/api_scope` (Trading API base)
     - `https://api.ebay.com/oauth/api_scope/sell.inventory` (Inventory/offer/publish)
     - `https://api.ebay.com/oauth/api_scope/sell.account` (business policies/locations)
4. Exchange the returned `code` for tokens (Basic auth `Base64(<AppID>:<CertID>)`,
   `Content-Type: application/x-www-form-urlencoded`):
   - Sandbox: `POST https://api.sandbox.ebay.com/identity/v1/oauth2/token`
   - Production: `POST https://api.ebay.com/identity/v1/oauth2/token`
   - Body: `grant_type=authorization_code&code=<code>&redirect_uri=<RuName>`.
     Store the returned `refresh_token` as `EBAY_SANDBOX_REFRESH_TOKEN` (or
     `EBAY_PRODUCTION_REFRESH_TOKEN`; server-only secret). The app refreshes access
     tokens with `grant_type=refresh_token` at the same token endpoint; access tokens
     are cached in server memory only.
5. In eBay Seller Hub / Account API, create and copy the policy/location values into
   the block for that environment (`EBAY_SANDBOX_*` and/or `EBAY_PRODUCTION_*`):
   - Fulfillment policy → `<ENV>_FULFILLMENT_POLICY_ID`
   - Payment policy → `<ENV>_PAYMENT_POLICY_ID`
   - Return policy → `<ENV>_RETURN_POLICY_ID`
   - Merchant location key → `<ENV>_MERCHANT_LOCATION_KEY`
   - Optional free-shipping fulfillment policy →
     `<ENV>_FREE_SHIPPING_FULFILLMENT_POLICY_ID` (required for `free_shipping` drafts;
     fails closed before any eBay call if unset)
     Here `<ENV>` is `EBAY_SANDBOX` or `EBAY_PRODUCTION`, so both complete blocks can sit
     in Vercel env vars simultaneously. Shared settings are
     `EBAY_MARKETPLACE_ID=EBAY_US` (default) and
     `EBAY_TRADING_COMPATIBILITY_LEVEL=1323` (default). Set
     `EBAY_API_ENV=sandbox` (or `production` only after verification) as the single
     switch; there is no unsuffixed legacy fallback.
6. Add allowed Supabase user UUID(s) (from Authentication → Users) as a
   comma/whitespace-separated list in `EBAY_SELLER_USER_IDS`. Missing allowlist =
   HTTP 503 unconfigured; authenticated users not listed = HTTP 403. Other invited
   users can still use their own inventory, but live eBay actions remain fail-closed
   until their UUID is allowlisted and the active environment block is configured.
7. **Production keyset compliance — Marketplace Account Deletion/Closure
   Notifications:** production keysets remain disabled by eBay until the app either
   subscribes to these notifications or qualifies for an exemption. FlipKit provides
   the subscription endpoint at `https://<your-production-domain>/api/ebay/account-deletion`
   (for example `https://flip-kit-wheat.vercel.app/api/ebay/account-deletion`):
   - In Vercel Production, set `EBAY_API_ENV=production` with the active
     `EBAY_PRODUCTION_CLIENT_ID` / `EBAY_PRODUCTION_CLIENT_SECRET` (used for the
     Notification API app token) and set `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN`
     to a 32-80 character value using letters, digits, `_`, or `-`. Optionally set
     `EBAY_ACCOUNT_DELETION_ENDPOINT` to the exact endpoint URL saved in the portal;
     otherwise the route hashes the request origin + path.
   - Deploy, then in eBay Developer Portal open **Application Keys → Production App
     ID → Notifications**, choose **Marketplace Account Deletion**, and enter your
     alert email, the endpoint URL, and the same verification token. Click **Save**
     (eBay immediately sends `GET ?challenge_code=...`; FlipKit returns
     `{ challengeResponse }` = SHA-256(`challengeCode + verificationToken + endpoint`)).
   - Click **Send Test Notification**. `POST` notifications are verified using the
     `X-EBAY-SIGNATURE` header and eBay's Notification API public key endpoint
     (cached one hour); invalid signatures return 412, verified notifications return
     204, and payload PII (username/userId/eiasToken) is never logged or retained.
     FlipKit does not store marketplace buyer/user records keyed by those values, so
     verified notices are acknowledged and discarded.
   - Never reuse production credentials or the verification token in previews; do not
     paste secrets into support tickets.
8. **Configured does not equal verified:** all adapters are tested with mocked
   HTTP/XML only in this repo. Start with `EBAY_API_ENV=sandbox` and one low-risk
   listing before switching to production. Research and marketplace are live-only.

## Third-party data flows

- **Supabase** stores auth/email session data, inventory items (including capture-flow
  fields, processing warnings/errors, and public share tokens), minimized settings,
  private photos + metadata, and rate-limit counters; RLS scopes each user's rows.
  Public share reads through the anon/publishable-key client only use the
  migration-0005 RPCs/storage policy for finished items (`ready`/`listed`/`sold`);
  JSON never includes storage paths.
- **OpenCode Console** receives item hints, listing fields, requested analysis text,
  and up to four compressed photo data URLs to generate analysis/drafts (including
  from the async capture worker, seller photos first with stock only as fallback).
- **eBay** receives OAuth credentials, listing fields (title, description, condition,
  specifics, price/quantity, policy/location IDs, SKU, category ID), and signed photo
  URLs for research/listing/publishing actions. Only the active
  `EBAY_SANDBOX_*`/`EBAY_PRODUCTION_*` block selected by `EBAY_API_ENV` is used.
  For the stock-photo capture flow, the server searches live eBay Browse for new
  fixed-price listings and downloads matching product images only over HTTPS from
  allowlisted eBay image hosts (`*.ebayimg.com`), with no redirects, a streamed 10 MiB
  cap, JPEG/PNG/WebP validation, bounded attempts (12–30), and a 60s deadline before
  storing them privately as `stock` photos. The public `/api/ebay/account-deletion`
  endpoint receives eBay Marketplace Account Deletion/Closure notifications, verifies
  eBay's signature using the active environment's app token and public key, returns a
  challenge hash for endpoint validation, and acknowledges valid notices without
  retaining or logging their payload.
- No analytics, ads, or other third-party processors are included.

## Release and rollback

### Environments and credentials

| Environment | `VERCEL_ENV`                           | AI gateway       | Supabase                                                      | eBay                                   | Notes                                                                                                                                                                    |
| ----------- | -------------------------------------- | ---------------- | ------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Production  | `production`                           | OpenCode Console | Production project                                            | `EBAY_PRODUCTION_*` only after sandbox | Live customer data; restrict access.                                                                                                                                     |
| Preview     | `preview` (Node `NODE_ENV=production`) | OpenCode Console | Separate staging/preview project **or** isolated preview data | `EBAY_SANDBOX_*` block only            | **Never reuse production Supabase secret keys, production OpenCode keys, or production eBay seller tokens in Preview.** Use isolated/budgeted keys and a sandbox seller. |
| Development | `development`                          | OpenCode Console | Local/staging project if used                                 | `EBAY_SANDBOX_*` block if used         | Local CLI is optional; production remains Vercel + Supabase.                                                                                                             |

- `AI_PROVIDER`/`LISTING_PROVIDER` and `EBAY_API_ENV` (`sandbox|production`) are
  strict; unset or invalid values fail closed and show unconfigured status in
  `/api/config`. Configure explicit `opencode` in every environment; providers are
  live-only.
- eBay environment-specific keys are read only from the active prefix:
  `EBAY_SANDBOX_*` or `EBAY_PRODUCTION_*` for `CLIENT_ID`, `CLIENT_SECRET`,
  `REFRESH_TOKEN`, `FULFILLMENT_POLICY_ID`, `FREE_SHIPPING_FULFILLMENT_POLICY_ID`,
  `PAYMENT_POLICY_ID`, `RETURN_POLICY_ID`, and `MERCHANT_LOCATION_KEY`. Shared keys
  are `EBAY_SELLER_USER_IDS`, `EBAY_MARKETPLACE_ID`, and
  `EBAY_TRADING_COMPATIBILITY_LEVEL`. Both blocks can be present; switching
  `EBAY_API_ENV` selects one. No unsuffixed fallback is read.
- Research and marketplace always use live eBay and fail closed when the active block
  or allowlist is missing.
- Apply database migrations in the Supabase SQL Editor **before** deploying code
  that depends on them, in order: `0001_initial_schema.sql`, then
  `0002_audit_hardening.sql`, then `0003_drop_photo_metadata.sql`, then
  `0004_normalize_legacy_live_only.sql`, then
  `0005_capture_flows_public_sharing.sql`. Migrations are idempotent; `0003` drops
  the obsolete derived photo columns; `0004` normalizes legacy demo statuses,
  resets demo-seeded measurement/shipping and demo-derived price columns, clears
  demo-tagged JSONB docs, and tightens the items status check to live-only statuses;
  `0005` adds capture-flow/async processing fields (`processing_warnings` array; hint
  ≤240, stage ≤40, error ≤1000 constraints), unique public share tokens, the `stock`
  photo role, and selected-gallery public-share SQL (`public_share_gallery_photos`,
  `get_public_item_share` for finished statuses `ready`/`listed`/`sold` with no
  storage paths, `get_public_share_photo_path`, and the
  `item_photos_public_share_select` storage policy); there are no down migrations.
- Environment variable changes in Vercel do not apply to an existing deployment:
  save the changes, then redeploy (or push a new commit).
- Configure Supabase **Authentication → URL Configuration** with the production Site
  URL and redirect URLs for both production and preview `/auth/callback` domains.
  Disable public signups in Supabase Auth; `AUTH_SIGNUP_ENABLED` defaults to `false`
  and only controls the app UI.

### Release procedure

1. Run locally: `npm run format:check`, `npm run lint`, `npm run typecheck`,
   `npm test`, `npm run build`.
2. Apply any new Supabase migrations in the SQL Editor (production first if
   additive; verify in preview before production when possible).
3. Deploy via GitHub merge to `main` (Vercel production deployment) or promote a
   verified Preview deployment to Production. Every PR must land as exactly one
   commit via squash merge (single clean commit message; no merge commits or
   rebase-multi-commit merges).
4. Verify:
   - `GET /api/health` → 200 liveness.
   - `GET /api/ready` → 200 ready (Supabase reachable); 503 means degraded.
   - Sign in, open an inventory item, and run a sandbox flow.
   - Run an async capture from `/inventory/new` and confirm it moves from pending
     (`analyzing`) to a finished status; open a finished item's public share JSON and
     photo URL and confirm `Cache-Control: no-store` and
     `X-Robots-Tag: noindex, nofollow`.
   - Confirm response headers include CSP and `Strict-Transport-Security`.
   - For production eBay keysets, verify the account-deletion endpoint challenge:
     `GET /api/ebay/account-deletion?challenge_code=test` should return `200` JSON
     with `challengeResponse` once `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN` is set,
     and the portal's **Send Test Notification** should succeed (204/200 accepted).
5. Record the deployed commit SHA and deployment URL.

### Rollback / recovery

- **Instant application rollback (Vercel):** Project → Deployments → select the last
  known-good Production deployment → **Promote to Production** (or **Instant
  Rollback** from the deployment menu). This switches the production alias without
  rebuilding; environment variables stay as currently configured, so revert env
  changes separately if needed and redeploy.
- **Environment variable rollback:** restore the previous value in Vercel Project
  Settings → Environment Variables and redeploy; values are captured at deploy time.
  `EBAY_API_ENV` can be switched back to `sandbox` to stop production eBay actions.
- **Database / storage recovery:** Supabase provides backups and Point-in-Time
  Recovery (PITR) depending on plan. Prefer **forward-fix migrations** (additive,
  idempotent) — never rely on destructive down migrations. If a bad migration or
  data loss occurs, restore to a verified backup/PITR point in Supabase (coordinate
  to avoid overwriting new writes) and keep Storage object metadata aligned.
- **Secret exposure:** revoke/rotate the affected Supabase secret or publishable key,
  OpenCode key, or environment-scoped eBay keyset/refresh token immediately in the
  provider dashboard, update Vercel env vars for each environment, and redeploy.
  If both eBay blocks are configured, rotate the affected block (or both if exposure
  scope is uncertain).
- **Account erasure failure:** if Storage cleanup fails, the erasure route aborts
  before row deletion and logs `ACCOUNT_STORAGE_*` failure; investigate Storage
  permissions/outage and retry. If auth deletion fails after data removal, records
  are already erased and the audit log records `ACCOUNT_AUTH_DELETE_FAILED`; use the
  Supabase dashboard to delete the remaining auth user and document it.
- **Rate limiting outage:** routes fail closed with 503 (429 + `Retry-After` when
  over quota); verify migration 0002 RPC `consume_api_rate_limit` exists and the
  Supabase project is reachable. The async capture worker enforces per-step quotas
  too: enhancement/stock quota failures skip with persisted warnings, while analysis
  failures mark the item `draft` with a safe `processingError` so it is not locked.
- **Pending capture recovery:** if a background capture is interrupted, open the
  pending item and use **Retry processing** (reclaims claims older than 10 minutes) or
  **Delete item**. Public share links stay hidden/404 until the item is finished
  (`ready`, `listed`, or `sold`).

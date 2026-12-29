# FlipKit Setup Guide

FlipKit is a deployed Next.js 16 app (Vercel, Node 24) backed by Supabase. This guide sets up the hosted services; there is no local runtime `.env` setup path. Environment variables live in Vercel, and changes require a redeploy. Keep secrets server-side and never commit `.env*` files or real credentials — only `.env.example` is tracked.

> **Two different jobs**
>
> - **App owner (one-time):** create the Supabase project, run the SQL migrations, configure Vercel environment variables, get an OpenCode key, set up an eBay developer app/RuName, and configure production account-deletion notifications.
> - **Each seller (after deploy):** sign in, open **Settings → eBay connection** (or the eBay page), click **Connect eBay**, approve on eBay, and save the auto-discovered policies and location. No manual refresh-token copying.

## Fast path

1. **[Supabase](#1-supabase-app-owner):** create a project, run the migrations in order in SQL Editor, set Auth URLs, disable public signups.
2. **[Vercel + env](#2-vercel-and-environment-variables-app-owner):** import the repo and add environment variables for Production, Preview, and Development.
3. **[AI](#3-ai-setup):** add `AI_PROVIDER=opencode`, `LISTING_PROVIDER=opencode`, and `OPENCODE_API_KEY`.
4. **[eBay](#4-ebay-connect-and-notifications):** add the active sandbox or production keyset (`CLIENT_ID`, `CLIENT_SECRET`, `RUNAME`), point the RuName's Auth Accepted/Declined URLs at `/ebay/callback`, and for production keysets configure Marketplace Account Deletion notifications.
5. **[Deploy and verify](#5-deploy-and-verify):** redeploy, check health/readiness, sign in, click **Connect eBay**, and test a capture with a sandbox seller before production.

## 1. Supabase (app owner)

1. Create a project in the [Supabase dashboard](https://supabase.com/dashboard).
2. Open **Project Settings → API** (or **Data API**) and copy:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **Publishable key** → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. This slot rejects service-role JWTs and `sb_secret_` keys.
3. Run all six migrations **in order** using **SQL Editor → New query**. This project uses the SQL Editor path only (no Supabase CLI config/linking/pushing). Migrations are idempotent and there are no down migrations.
   - [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql) — base schema, RLS policies, and private photo storage.
   - [`supabase/migrations/0002_audit_hardening.sql`](supabase/migrations/0002_audit_hardening.sql) — tightens photo RLS, reasserts private bucket settings, adds SKU/title constraints, and adds `api_rate_limits` plus the `consume_api_rate_limit` RPC.
   - [`supabase/migrations/0003_drop_photo_metadata.sql`](supabase/migrations/0003_drop_photo_metadata.sql) — drops obsolete derived photo metadata columns.
   - [`supabase/migrations/0004_normalize_legacy_live_only.sql`](supabase/migrations/0004_normalize_legacy_live_only.sql) — rewrites legacy `demo_listed` statuses to `ready`, resets demo-seeded weight/dimensions/fragility/shipping and demo-derived listing/target prices, clears demo-tagged JSONB docs, and tightens the item status check to live-only statuses (`draft`, `analyzing`, `ready`, `listed`, `sold`, `archived`).
   - [`supabase/migrations/0005_capture_flows_public_sharing.sql`](supabase/migrations/0005_capture_flows_public_sharing.sql) — adds capture-flow and async-processing fields (`capture_flow`, `condition_preference`, `stock_photos_enabled`, `auto_enhance`, `capture_hint`, `processing_stage`, `processing_error`, `processing_warnings`) with aligned constraints (`processing_warnings` array; hint ≤240, stage ≤40, error ≤1000; flow/preference enums), the `stock` photo role, unique public share tokens, and selected-gallery public-share SQL: internal `public_share_gallery_photos`, sanitized `get_public_item_share` JSON RPC for finished items (`ready`/`listed`/`sold`) with no storage paths, `get_public_share_photo_path`, and the `item_photos_public_share_select` storage policy.
   - [`supabase/migrations/0006_ebay_seller_connections.sql`](supabase/migrations/0006_ebay_seller_connections.sql) — creates the per-user/per-environment `public.ebay_connections` table (encrypted refresh token, seller identity, policy/location selections, statuses `connected`/`pending_opt_in`/`needs_setup`/`reconnect_required`/`disconnected`, state and length constraints, a partial unique active-seller index on `(environment, ebay_user_id)` excluding disconnected rows, owner-only RLS policy `ebay_connections_owner_all` for authenticated users, `revoke all` from public/anon, and authenticated CRUD grants). The in-app **Connect eBay** flow, connection routes, account export, and account erasure depend on this table; apply it before deploying code that uses them.
4. In **Authentication → URL Configuration**:
   - **Site URL:** `https://<your-vercel-production-domain>`
   - **Redirect URLs:** add `https://<your-vercel-production-domain>/auth/callback` and each preview domain's `/auth/callback`.
   - Keep the **Email** provider enabled; confirmation links return through `/auth/callback`.
5. In Supabase Auth settings, **disable public signups**. `AUTH_SIGNUP_ENABLED` defaults to `false` and only hides the app's signup UI; Supabase Auth is the enforcement point. Create users from the Supabase dashboard.
6. **Optional — account erasure key:** copy the server-only secret key (or legacy `service_role` secret) from **Project Settings → API** into `SUPABASE_SECRET_KEY` only in the environment where `DELETE /api/account` will be used. Never expose it to the browser or previews; if missing or invalid, account deletion fails closed with HTTP 503 before touching any data.
7. **Optional — legacy seller allowlist:** only if you need the legacy deployment-wide seller fallback, copy a user's Supabase UUID from **Authentication → Users** into `EBAY_SELLER_USER_IDS`. Normal **Connect eBay** users do not need an allowlist entry; see [Legacy deployment-wide fallback](#legacy-deployment-wide-fallback-optional).

## 2. Vercel and environment variables (app owner)

1. In [Vercel](https://vercel.com), **Add New → Project**, import this repository, and keep the detected **Next.js** defaults (Node 24). Vercel CLI tokens/project IDs are optional deployment automation only, not runtime config.
2. Add variables under **Project Settings → Environment Variables** for **Production**, **Preview**, and **Development** separately. Env changes apply only to new deployments — save, then redeploy.

### Core app and Supabase

| Variable                               | Required? | What it is                                                                                                                            |
| -------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Yes       | Supabase Project URL (browser-safe).                                                                                                  |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes       | Supabase publishable key (browser-safe). Service-role JWTs and `sb_secret_` values are rejected here.                                 |
| `SUPABASE_SECRET_KEY`                  | Optional  | Server-only Supabase secret key. Required only for account erasure (`DELETE /api/account`); never share with previews or the browser. |
| `AUTH_SIGNUP_ENABLED`                  | Optional  | Defaults to `false`. Set `true` only if you want the signup UI; also disable public signups in Supabase Auth.                         |

### AI

| Variable              | Required? | What it is                                                                             |
| --------------------- | --------- | -------------------------------------------------------------------------------------- |
| `AI_PROVIDER`         | Yes       | Set to `opencode` for analysis. Strict value; unset or invalid fails closed.           |
| `LISTING_PROVIDER`    | Yes       | Set to `opencode` for listing generation. Strict value; unset or invalid fails closed. |
| `OPENCODE_API_KEY`    | Yes       | API key from [OpenCode Console](https://opencode.ai). Server-only.                     |
| `OPENCODE_MODEL`      | Optional  | Model for both vision analysis and listing text; default `gpt-6-luna`.                 |
| `OPENCODE_SESSION_ID` | Optional  | Sent as `x-opencode-session` only when explicitly set; there is no shared default.     |

### eBay app credentials

Both sandbox and production blocks may sit in the environment at once. `EBAY_API_ENV` is the single switch; only the matching block is read, with no unsuffixed fallback.

| Variable                                                       | Required?                                    | What it is                                                                                                                                                                |
| -------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EBAY_API_ENV`                                                 | Required for eBay                            | `sandbox` or `production`. Anything else leaves eBay unconfigured.                                                                                                        |
| `EBAY_SANDBOX_CLIENT_ID` / `EBAY_PRODUCTION_CLIENT_ID`         | Yes for active block                         | eBay keyset **App ID (Client ID)**. Used by research and seller OAuth.                                                                                                    |
| `EBAY_SANDBOX_CLIENT_SECRET` / `EBAY_PRODUCTION_CLIENT_SECRET` | Yes for active block                         | eBay keyset **Cert ID (Client Secret)**. Server-only.                                                                                                                     |
| `EBAY_SANDBOX_RUNAME` / `EBAY_PRODUCTION_RUNAME`               | Yes for **Connect eBay**                     | eBay keyset **RuName** (Redirect URI alias). Research only needs client ID + secret; in-app seller OAuth and connected publishing also need RuName. RuName is not secret. |
| `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN`                     | Required for production keyset notifications | 32–80 characters using letters, digits, `_`, or `-`. Must match the value entered in the eBay developer portal. Server-only.                                              |
| `EBAY_ACCOUNT_DELETION_ENDPOINT`                               | Optional                                     | Exact HTTPS endpoint URL saved in the portal (no query/fragment). If omitted, FlipKit uses the request origin + path.                                                     |
| `EBAY_MARKETPLACE_ID`                                          | Optional                                     | Default `EBAY_US`.                                                                                                                                                        |
| `EBAY_TRADING_COMPATIBILITY_LEVEL`                             | Optional                                     | Default `1323`. Override only if your app requires another Trading API version.                                                                                           |

Legacy deployment-wide seller variables (`EBAY_SELLER_USER_IDS`, `*_REFRESH_TOKEN`, policy IDs, `*_MERCHANT_LOCATION_KEY`) are optional migration helpers only; see [Legacy deployment-wide fallback](#legacy-deployment-wide-fallback-optional).

**Credential isolation:** never reuse production Supabase keys, the production OpenCode key, or production eBay credentials/tokens in Preview. Use a separate Supabase project/branch, an isolated OpenCode key, and the sandbox eBay keyset for previews. Vercel Preview runs with `NODE_ENV=production`, so set explicit `AI_PROVIDER=opencode` and `LISTING_PROVIDER=opencode` there too. Missing credentials show unconfigured status and fail closed — there are no synthetic or fake fallbacks.

## 3. AI setup

1. Create an [OpenCode Console](https://opencode.ai) API key and set `OPENCODE_API_KEY`.
2. Set `AI_PROVIDER=opencode` and `LISTING_PROVIDER=opencode`. Values are trimmed/case-normalized and checked strictly; legacy or unknown values fail closed as unconfigured.
3. Optional settings: `OPENCODE_MODEL` (default `gpt-6-luna`) and `OPENCODE_SESSION_ID` (no shared static default). The OpenCode base URL is fixed at `https://opencode.ai/inference/openai/v1`.
4. Understand what is sent:
   - `POST /api/ai/analyze` accepts only `{ itemId, photoIds (≤4), hint (≤240), photoCount }`. The server loads up to four private photos by id (seller originals first; stock photos only when the item has no seller originals), creates bounded thumbnails, and sends item hints plus those photo data URLs to OpenCode. Image data URLs are never accepted from the browser.
   - `POST /api/listings/generate` accepts only the minimal `ListingGenerationInput` DTO (no costs, acquisition info, location, raw research, publication, SKU/user/status).
   - `POST /api/images/enhance` accepts up to 3.5 MB per file within a 4 MB request body (below Vercel's ~4.5 MB limit).
   - `POST /api/capture/process` accepts only `{ itemId }`, is rate limited via the `capture_process` bucket, and runs the background worker with per-step quotas before AI analysis, research, listing generation, Sharp enhancement, and stock photo search (stock shares the `research` bucket).

## 4. eBay Connect and notifications

**Connect eBay** is the primary seller path. Each signed-in FlipKit user links their own eBay seller account from **Settings → eBay connection**; FlipKit stores an encrypted per-user/per-environment connection. Research, listing management, AI refresh drafts, revisions, endings, and publishing use live eBay APIs and fail closed when app credentials or a seller connection are missing.

### One-time app-owner setup

1. Join the [eBay Developers Program](https://developer.ebay.com), create an application, and start with a **sandbox keyset**. Copy **App ID (Client ID)** and **Cert ID (Client Secret)** into `EBAY_SANDBOX_CLIENT_ID` and `EBAY_SANDBOX_CLIENT_SECRET` (production equivalents: `EBAY_PRODUCTION_CLIENT_ID` and `EBAY_PRODUCTION_CLIENT_SECRET`).
2. In the keyset's **User Tokens / Auth Accepted URL** configuration:
   - Set **Auth Accepted URL** and **Auth Declined URL** to `https://<your-vercel-domain>/ebay/callback`. Add preview domains while testing previews.
   - Set **Privacy Policy URL** to `https://<your-vercel-domain>/privacy`.
   - Copy the keyset's **RuName** (Redirect URI alias) into `EBAY_SANDBOX_RUNAME` (or `EBAY_PRODUCTION_RUNAME`). eBay receives the RuName as `redirect_uri`, never a raw FlipKit URL; the public `/ebay/callback` route completes the flow. Do not use `/auth/callback` for eBay — that route is for Supabase Auth.
3. Set `EBAY_API_ENV=sandbox` (or `production` only after sandbox verification), save env vars, and redeploy.
4. **Production keyset compliance — Marketplace Account Deletion/Closure Notifications:** production keysets remain disabled until the app subscribes to these notifications or qualifies for an exemption. FlipKit provides `/api/ebay/account-deletion`:
   - In Vercel Production, set `EBAY_API_ENV=production` with the active `EBAY_PRODUCTION_CLIENT_ID` and `EBAY_PRODUCTION_CLIENT_SECRET` (used for the Notification API app token). Set `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN` to a 32–80 character value using letters, digits, `_`, or `-`. Optionally set `EBAY_ACCOUNT_DELETION_ENDPOINT` to the exact endpoint URL saved in the portal; otherwise the route hashes the request origin + path.
   - Deploy, then open eBay Developer Portal → **Application Keys → Production App ID → Notifications**, choose **Marketplace Account Deletion**, and enter your alert email, endpoint URL (`https://<your-production-domain>/api/ebay/account-deletion`), and the same verification token. Save. eBay sends `GET ?challenge_code=...`; FlipKit responds with `{ challengeResponse }` = SHA-256(`challengeCode + verificationToken + endpoint`).
   - Click **Send Test Notification**. `POST` notifications require the `X-EBAY-SIGNATURE` header (base64 JSON with `kid` and `signature`) and are verified using eBay's Notification API public key fetched with the active environment's app token (cached one hour). Invalid/missing signatures return 412; verified notices return 204. FlipKit stores no marketplace buyer/user records keyed by username/userId/eiasToken, so valid notices are acknowledged and discarded without logging or retaining payload PII.
   - Never reuse production credentials or the verification token in previews.

### Seller flow: clicking Connect eBay

1. A signed-in user clicks **Connect eBay** in Settings (or the not-connected card on `/ebay`), which calls `GET /api/ebay/oauth/start`. FlipKit creates a random `state` and signs it into an HMAC-SHA256 token bound to the user, active environment, safe return path, and a 10-minute expiry, stores it in a callback-path-scoped `HttpOnly`, `SameSite=Lax` cookie (`Secure` on HTTPS/production), and redirects to eBay's authorize URL with `redirect_uri=<RuName>`, `response_type=code`, `state`, and scopes:
   - `https://api.ebay.com/oauth/api_scope`
   - `https://api.ebay.com/oauth/api_scope/sell.inventory`
   - `https://api.ebay.com/oauth/api_scope/sell.account`
2. eBay redirects to `/ebay/callback`. The route requires a signed-in FlipKit user, verifies the state cookie (signature, expiry, user, environment, echoed state), clears the cookie on every outcome, and exchanges the code server-side at the environment token endpoint. It verifies seller identity with Trading `GetUser`, encrypts the refresh token, and upserts the row in `ebay_connections` (one active seller per environment, so a seller already linked to another FlipKit user is rejected). Access tokens are cached in server memory only and never persisted.
3. Best-effort discovery runs automatically: it checks the `SELLING_POLICY_MANAGEMENT` opt-in program (requesting opt-in when absent and showing `pending_opt_in` with Re-check when pending/conflict), handles not-eligible responses such as `20403` with guidance, loads payment/return/fulfillment policies (including free-shipping detection) and merchant locations, and preselects defaults. The seller can adjust and click **Save setup**.
4. If no merchant location exists, Settings shows a compact warehouse address form (name, phone, address line 1, city, state/province, postal code, country defaulting to `US`) that creates a `WAREHOUSE` location (`flipkit-<random>` key) via the Inventory API and saves it. Setup is complete when payment, return, and fulfillment policies plus a location are saved; publishing without them fails closed with 409 `EBAY_SETUP_INCOMPLETE`.
5. Connection states are `connected`, `pending_opt_in`, `needs_setup`, `reconnect_required`, and `disconnected`. **Reconnect eBay** appears when the connection is marked `reconnect_required` (revoked refresh token such as `invalid_grant`, or an undecryptable token). **Disconnect** clears the encrypted token and saved policy/location selections, sets `disconnected_at`, and keeps a display-only tombstone so the last account/date can be shown and legacy fallback does not silently take over.

### Security notes

- Callback responses set `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow` (also configured in `next.config.ts`) and redirect only to allowlisted same-origin `/settings` or `/ebay` paths with a sanitized `?ebay=` notice. The state cookie is cleared on every path.
- Refresh tokens are encrypted as `v1.<iv>.<tag>.<ciphertext>` using AES-256-GCM with a 32-byte HKDF-SHA256 key derived from the active environment's client secret (purpose/environment-specific info) and AAD binding format version, environment, and user ID. Tokens/ciphertexts cannot be reused across users or environments.
- Tokens, ciphertexts, raw authorization codes, and seller PII never appear in connection API responses, audit logs, or account exports. Rotating the active `EBAY_<ENV>_CLIENT_SECRET` invalidates stored connections for that environment, marking them `reconnect_required` so users reconnect.
- Misconfigured, not-connected, reconnect-required, or incomplete-setup routes return 409 with `EBAY_NOT_CONNECTED`, `EBAY_RECONNECT_REQUIRED`, or `EBAY_SETUP_INCOMPLETE` and render in-app connection guidance; missing app credentials fail closed with 503.

### Configured is not verified

All adapters and the **Connect eBay** flow are tested with mocked HTTP/XML/Supabase responses and migration source assertions only. No live eBay consent, token exchange, `GetUser`, or policy/location discovery round-trip has been run in this repo. Start with `EBAY_API_ENV=sandbox`, connect a sandbox seller from Settings, finish setup, and run one low-risk listing before switching to production.

## 5. Deploy and verify

1. Deploy from GitHub (merge to `main` for production) or promote a verified Preview deployment. Add each preview domain to Supabase Auth redirect URLs. Env changes require a redeploy.
2. Check service health:

   ```bash
   curl -i https://<your-domain>/api/health
   curl -i https://<your-domain>/api/ready
   ```

   `/api/health` is liveness (200). `/api/ready` checks Supabase with a short timeout and returns 200 or 503 when degraded, without exposing secrets or URLs.

3. Check `GET https://<your-domain>/api/config`: it returns browser-safe status only (app version/environment, Supabase URL + publishable key when valid, storage status, `auth.signupEnabled`, provider statuses/notes/env var names). It must not expose secrets. For eBay, the marketplace provider status shows as configured once the active environment's client ID, client secret, and RuName are present — status only, never values.
4. Confirm security headers include CSP and `Strict-Transport-Security` (`next.config.ts` sets CSP, `max-age=63072000; includeSubDomains; preload`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`).
5. Sign in, open an inventory item, and run a sandbox flow:
   - From `/inventory/new`, run an async capture and confirm the pending item moves from `analyzing` to a finished status. For a finished item, open its public share JSON and photo URLs and confirm `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.
   - Open **Settings → eBay connection**, click **Connect eBay** with a sandbox seller, and confirm `/ebay/callback` completes without an error notice. Confirm the card shows the connected seller, discovery runs, setup saves (create a location through the minimal address form if none exists), **Setup complete** appears, **Re-check eBay** works, and **Disconnect** asks for confirmation and leaves a disconnected state.
   - Run one low-risk sandbox listing/publish before trusting production.
6. For production eBay keysets, verify account-deletion setup: `GET https://<your-domain>/api/ebay/account-deletion?challenge_code=test` returns 200 JSON with `challengeResponse` once `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN` is set, and the portal's **Send Test Notification** succeeds (FlipKit returns 204 for a valid signed notice).

## 6. Privacy and data flows

- **Supabase** stores auth/email session data, inventory items (including capture-flow fields, warnings/errors, and public share tokens), minimized settings, private photos and metadata, rate-limit counters, and per-user `ebay_connections` rows (encrypted eBay refresh token, seller identity, selected policy/location IDs, status) under owner-only RLS. Public share reads use the publishable-key client and only the migration-0005 RPCs/storage policy for finished items (`ready`/`listed`/`sold`); JSON never includes storage paths. Account export includes only client-safe eBay connection summaries; account erasure deletes `ebay_connections` rows before deleting the Auth user.
- **OpenCode Console** receives item hints, listing fields, requested analysis text, and up to four compressed photo data URLs to generate analysis/drafts, including from the async capture worker (seller photos first; stock only as fallback).
- **eBay** receives OAuth consent redirects, authorization-code/token exchange requests, refresh-token exchanges (for the signed-in seller's own connection or the optional legacy fallback), `GetUser` identity lookup, policy/location discovery and opt-in requests, location creation, listing fields (title, description, condition, item specifics, price/quantity, policy/location IDs, SKU, category ID), and signed photo URLs. Only the active `EBAY_SANDBOX_*` or `EBAY_PRODUCTION_*` block selected by `EBAY_API_ENV` is used. For stock photos, the server searches new fixed-price listings via live eBay Browse and downloads images only over HTTPS from allowlisted eBay hosts (`*.ebayimg.com`, default port, no credentials, no redirects), streams at most 10 MiB, validates JPEG/PNG/WebP content type and decoded format, caps attempts (12–30) with a 60s deadline, and stores ≤1600 px JPEGs privately as `stock` photos.
- The unauthenticated `/api/ebay/account-deletion` endpoint handles eBay Marketplace Account Deletion/Closure challenges and notifications, verifies signatures with the active environment's app token/public key, returns 412 for invalid signatures and 204 for verified notices, and never logs or retains notification PII.
- No analytics, advertisements, or other third-party processors are included.

## Advanced: environments and credential isolation

| Environment                            | Supabase                                                                                          | AI                                                                                                 | eBay                                                                                          | Notes                                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Production (`VERCEL_ENV=production`)   | Production project; optional secret key only if account erasure is used                           | OpenCode Console with explicit `AI_PROVIDER=opencode`, `LISTING_PROVIDER=opencode`, production key | `EBAY_PRODUCTION_*` only after sandbox verification; sellers connect via **Connect eBay**     | Live customer data; restrict access.                                                                          |
| Preview (`VERCEL_ENV=preview`)         | Separate Supabase project/branch or isolated preview data; never production `SUPABASE_SECRET_KEY` | Separate isolated OpenCode key; same explicit providers                                            | `EBAY_SANDBOX_*` block only (sandbox keyset + sandbox RuName); never production seller tokens | Vercel sets `NODE_ENV=production`; providers are still explicit OpenCode. Never reuse production credentials. |
| Development (`VERCEL_ENV=development`) | Separate dev project if used                                                                      | OpenCode key with explicit providers                                                               | `EBAY_SANDBOX_*` if used                                                                      | Production remains Vercel + Supabase.                                                                         |

- `AI_PROVIDER`, `LISTING_PROVIDER`, and `EBAY_API_ENV` are strict. Unset or invalid values fail closed and show unconfigured status in `/api/config`.
- Research requires the active environment + client ID + client secret. In-app seller OAuth/listing/publishing requires the active environment + client ID + client secret + RuName.
- Seller listing/publishing routes resolve the signed-in user's `ebay_connections` row first. Missing connections map to 409 `EBAY_NOT_CONNECTED`, `EBAY_RECONNECT_REQUIRED`, or `EBAY_SETUP_INCOMPLETE`.
- Rate limits: `/api/ai/analyze`, `/api/capture/process`, `/api/listings/generate`, `/api/research`, and `/api/images/enhance` enforce atomic per-user hourly quotas via Supabase RPC `consume_api_rate_limit` (429 + `Retry-After`; fail closed 503 if unavailable). The async capture worker also enforces per-step quotas before AI analysis, research, listing generation, Sharp enhancement, and stock photo search (stock shares the `research` bucket).

### Legacy deployment-wide fallback (optional)

Existing single-seller deployments can keep using deployment-wide seller settings during migration. This is **not** required for **Connect eBay** and no normal user needs an allowlist entry. It works only for Supabase user UUIDs listed in `EBAY_SELLER_USER_IDS` (comma/whitespace-separated) who have **no** `ebay_connections` row for the active environment. A disconnected tombstone counts as a row and opts that user out of legacy fallback. Missing allowlist makes legacy seller actions unconfigured (503); authenticated users not on the allowlist are denied legacy access (403).

`<ENV>` is `SANDBOX` or `PRODUCTION` selected by `EBAY_API_ENV`; there is no unsuffixed legacy key fallback.

- `EBAY_<ENV>_REFRESH_TOKEN` — manually obtained seller OAuth refresh token with `api_scope`, `sell.inventory`, and `sell.account` scopes.
- `EBAY_<ENV>_FULFILLMENT_POLICY_ID`, `EBAY_<ENV>_PAYMENT_POLICY_ID`, `EBAY_<ENV>_RETURN_POLICY_ID`, `EBAY_<ENV>_MERCHANT_LOCATION_KEY` — legacy policy/location IDs copied manually from eBay.
- `EBAY_<ENV>_FREE_SHIPPING_FULFILLMENT_POLICY_ID` — optional for legacy, required for `free_shipping` drafts under legacy fallback.

For per-user connections, the seller instead selects policies and location in Settings (auto-discovered, defaults preselected, missing warehouse location creatable). Drafts using `buyer_pays` use the selected fulfillment policy; `free_shipping` drafts require a selected free-shipping fulfillment policy (auto-selected when a discovered fulfillment policy offers domestic free shipping) and otherwise fail with 409 `EBAY_FULFILLMENT_POLICY_UNSUPPORTED`. Draft shipping cost/return notes are not sent separately; publication messages report applied policy IDs.

## Release and rollback

### Release procedure

1. Locally (Node 24), run `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. `npm run check` runs lint + typecheck + tests. CI runs format check, lint, typecheck, tests, and production build on pushes to `main` and PRs with read-only permissions.
2. Apply any new Supabase migrations in order in SQL Editor (production first if additive; verify in preview before production when possible). Migrations are idempotent; there are no down migrations.
3. Deploy by merging to `main` (Vercel production) or promoting a verified Preview deployment. **Every PR must land as exactly one commit via squash merge** with a clean commit message; merge commits and rebase-multi-commit merges are disabled.
4. Run the [Deploy and verify](#5-deploy-and-verify) checks.
5. Record the deployed commit SHA and deployment URL.

### Rollback and recovery

- **Application rollback (Vercel):** Project → Deployments → select the last known-good Production deployment → **Promote to Production** (or **Instant Rollback**). This switches the production alias without rebuilding. Environment variables stay as configured, so revert env changes separately and redeploy.
- **Environment rollback:** restore previous values in Vercel → Environment Variables and redeploy; values are captured at deploy time. Setting `EBAY_API_ENV=sandbox` stops production eBay actions.
- **Database/storage recovery:** Supabase backups and Point-in-Time Recovery (PITR) depend on your plan. Prefer forward-fix, additive, idempotent migrations. If a bad migration or data loss occurs, restore to a verified backup/PITR point (coordinating to avoid overwriting new writes) and keep Storage object metadata aligned.
- **Secret exposure:** immediately revoke/rotate the affected Supabase secret/publishable key, OpenCode key, or environment-scoped eBay keyset/legacy refresh token in the provider dashboard, update Vercel env vars for each environment, and redeploy. If both eBay blocks exist, rotate the affected block (or both if unsure). Rotating the active eBay client secret invalidates all encrypted per-user connections for that environment — users see `reconnect_required` and click **Reconnect eBay**. RuName changes must be updated in both Vercel and the developer portal.
- **eBay connection recovery:** if migration `0006_ebay_seller_connections.sql` is missing, connection routes, account export, and account erasure fail closed when querying `ebay_connections`; apply it in SQL Editor and retry. Disconnected users can reconnect via **Connect eBay** (a new OAuth completion updates the row/tombstone). An `already_linked` callback means another FlipKit account holds that seller connection for the environment — disconnect it there first.
- **Account erasure failure:** if Storage cleanup fails, erasure aborts before deleting rows and logs `ACCOUNT_STORAGE_*`; investigate Storage permissions/outage and retry. If auth deletion fails after data rows are removed, the audit log records `ACCOUNT_AUTH_DELETE_FAILED`; delete the remaining Auth user in the Supabase dashboard and document it.
- **Rate limiting/capture recovery:** if the rate-limit RPC is missing or Supabase is unreachable, guarded routes return 503. Verify migration `0002_audit_hardening.sql` and Supabase reachability. For interrupted background captures, open the pending item and use **Retry processing** (reclaims claims older than 10 minutes) or **Delete item**. Enhancement/stock step-quota failures become persisted warnings where the pipeline can continue; analysis failures return the item to `draft` with a safe `processingError` so it is not locked. Public share links stay hidden/404 until the item is `ready`, `listed`, or `sold`.

## Troubleshooting quick reference

| Symptom                                                                             | What to check                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/config` shows AI or eBay unconfigured                                         | Missing or invalid env var for the active block. Check exact names, strict values (`opencode`, `sandbox`/`production`), then redeploy.                                                                                                                                                                                            |
| Sign-in redirect fails or loops                                                     | Supabase **Authentication → URL Configuration** must include the exact production/preview domains with `/auth/callback`. Create users in Supabase Auth when public signups are disabled. `/ebay/callback` is only for eBay OAuth.                                                                                                 |
| **Connect eBay** reports missing config                                             | Set the active environment's `CLIENT_ID`, `CLIENT_SECRET`, and `RUNAME`, then redeploy. Research alone does not need RuName.                                                                                                                                                                                                      |
| Callback shows `invalid_state`, `session_expired`, or `declined`                    | Restart from **Connect eBay** in Settings, stay signed in, finish within 10 minutes, and allow the callback cookie. Sign in again if your session expired.                                                                                                                                                                        |
| Callback shows `already_linked`                                                     | Another FlipKit user linked that eBay seller in the same environment. Disconnect it there first.                                                                                                                                                                                                                                  |
| Connection shows `reconnect_required`                                               | Refresh token was revoked/invalid (`invalid_grant`), could not be decrypted, or the active client secret was rotated. Click **Reconnect eBay**.                                                                                                                                                                                   |
| Connection, export, or erasure routes fail on `ebay_connections`                    | Apply `supabase/migrations/0006_ebay_seller_connections.sql` in SQL Editor, then retry.                                                                                                                                                                                                                                           |
| Publishing returns `EBAY_SETUP_INCOMPLETE` or `EBAY_FULFILLMENT_POLICY_UNSUPPORTED` | Save payment, return, and fulfillment policies plus a merchant location in Settings. `free_shipping` drafts need a selected free-shipping fulfillment policy.                                                                                                                                                                     |
| `DELETE /api/account` returns 503                                                   | A valid server-only `SUPABASE_SECRET_KEY` is missing/invalid for that environment. Add it, redeploy, and retry.                                                                                                                                                                                                                   |
| Capture stays `analyzing`                                                           | Use **Retry processing** on the pending item (reclaims claims older than 10 minutes) or **Delete item**. Worker failure returns the item to `draft` with a safe error.                                                                                                                                                            |
| AI/capture/research/enhance returns 429 or 503                                      | 429 means the per-user hourly quota is exhausted (honor `Retry-After`). 503 means rate limiting failed closed — verify migration `0002_audit_hardening.sql` created `consume_api_rate_limit` and Supabase is reachable.                                                                                                           |
| Public share link returns 404 or 503                                                | Shares exist only for `ready`, `listed`, or `sold` items. Apply `0005_capture_flows_public_sharing.sql`; without its RPCs/storage policy these routes fail closed.                                                                                                                                                                |
| Account-deletion endpoint challenge/signature fails                                 | Token must be 32–80 chars (`[A-Za-z0-9_-]`), match the portal value, and be paired with the exact saved HTTPS endpoint if `EBAY_ACCOUNT_DELETION_ENDPOINT` is set. Use the active production block and redeploy. Missing/invalid signature returns 412; verified notices return 204 and their payload PII is not logged/retained. |
| A live call fails even though status says configured                                | "Configured" only means env vars are present; live provider calls have not been verified by this repo. Start with eBay sandbox and double-check keyset/app settings, Callback URLs, and provider account status.                                                                                                                  |

---

Built for [Satelliting LLC](https://github.com/SatellitingLLC) · FlipKit v0.2.0

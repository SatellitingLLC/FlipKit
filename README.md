# FlipKit

**From camera roll to listed.** FlipKit is a mobile-first resale inventory and AI listing studio for independent resellers. Photograph an item, let AI identify it and draft a listing, check live eBay asking prices and shipping estimates, publish or manage eBay listings, and share finished items — all from one workspace.

FlipKit runs as a deployed Next.js 16 app on Vercel (Node 24) with Supabase for authentication, Postgres, and private photo storage. It is built with React 19, TypeScript, Tailwind CSS v4, Radix UI, Zod, and Sharp.

> **Live services only.** FlipKit calls OpenCode Console for AI and live eBay APIs for research, listings, and publishing. Missing or invalid credentials fail closed with clear "unconfigured" status — nothing is faked or substituted. The repo's tests use mocks, so no live credentials or live OAuth round-trips have been verified here. Treat "configured" as "settings are present," not "live calls have been proven." Start with eBay sandbox and a low-risk listing. Full setup is in **[SETUP.md](SETUP.md)**.

## What you can do

- **Capture items from your phone.** Use **New in box + stock photos** (optional matching stock product photos first; seller photos after) or **My photos only** (Auto/New/Used condition). The UI accepts up to 8 seller photos (12 server-side); the item gallery stays within 10 photos total.
- **Let AI analyze and draft.** Server-side OpenCode calls identify the item, assess condition, and draft editable listing copy while processing runs in the background.
- **Enhance photos.** One conservative Sharp preset auto-rotates, lifts exposure/saturation, sharpens mildly, bounds size, and saves an optimized JPEG while keeping originals.
- **Price and plan shipping.** Deterministic comp pricing (median × condition multiplier, rounded to `.99`) and planning estimates for common carriers, plus listing readiness checks.
- **Connect eBay in-app.** Each signed-in seller clicks **Connect eBay** in Settings or the eBay page, approves on eBay, and lets FlipKit discover policies and a merchant location automatically. Refresh tokens are encrypted per user in Postgres; no manual token copying is needed.
- **Manage and publish eBay listings.** See every active listing on the connected seller account (including listings created on eBay), label FlipKit-created `FK-` listings, make edits or AI refresh drafts, end listings, and publish new ones through live eBay APIs.
- **Share finished items.** Items with status `ready`, `listed`, or `sold` get public JSON/photo share links keyed by a per-item token for AI tools and marketplaces such as eBay and Facebook.
- **Control your account data.** Export your data with short-lived signed photo links, or erase your account after confirming deletion.

## Quick start

FlipKit is configured in hosted dashboards (Supabase + Vercel), not through a local runtime env file. For click-by-click detail and credential sources, follow **[SETUP.md](SETUP.md)**.

1. **Supabase (one-time):** create a project. In **SQL Editor → New query**, run these files in order (SQL Editor only — there is no Supabase CLI config):
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_audit_hardening.sql`
   - `supabase/migrations/0003_drop_photo_metadata.sql`
   - `supabase/migrations/0004_normalize_legacy_live_only.sql`
   - `supabase/migrations/0005_capture_flows_public_sharing.sql`
   - `supabase/migrations/0006_ebay_seller_connections.sql`

   Then set **Authentication → URL Configuration** (production Site URL plus `/auth/callback` redirect URLs for production and previews), keep Email enabled, and **disable public signups** in Supabase Auth. Migrations are idempotent and there are no down migrations.

2. **Vercel + environment variables (one-time):** import this repo into Vercel with the Next.js defaults and configure **Production**, **Preview**, and **Development** separately. Never share production Supabase keys, the production OpenCode key, or production eBay credentials/tokens with previews — use a separate Supabase project/branch, isolated OpenCode key, and eBay sandbox keyset for previews. Environment changes require a redeploy.

3. **AI (one-time):** get an OpenCode Console API key and set `AI_PROVIDER=opencode`, `LISTING_PROVIDER=opencode`, and `OPENCODE_API_KEY`. Optional: `OPENCODE_MODEL` (default `gpt-6-luna`).

4. **eBay developer portal + env (one-time):** create an eBay Developers Program app and start with a **sandbox keyset**. Set `EBAY_API_ENV=sandbox`, `EBAY_SANDBOX_CLIENT_ID`, `EBAY_SANDBOX_CLIENT_SECRET`, and `EBAY_SANDBOX_RUNAME` (the keyset's Redirect URI alias). In the keyset's User Tokens/Auth settings, set both **Auth Accepted URL** and **Auth Declined URL** to `https://<your-domain>/ebay/callback`, and the **Privacy Policy URL** to `https://<your-domain>/privacy`. For production keysets, also configure Marketplace Account Deletion/Closure Notifications against FlipKit's `/api/ebay/account-deletion` endpoint.

5. **Deploy and connect (seller action):** deploy/redeploy, sign in, open **Settings → eBay connection** (or the eBay page), click **Connect eBay**, and approve on eBay. FlipKit discovers selling policies and your location; review and save them (a minimal warehouse address form appears only if no location exists).

6. **Verify:** check `GET /api/health` (200) and `GET /api/ready` (200; 503 means Supabase is unreachable), then run a capture and a sandbox eBay connection/listing flow before relying on production.

| Task                                                                                                                                    | Who         | When                    |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------- |
| Supabase project, migrations, Auth URLs; Vercel env vars; AI key; eBay developer keyset, RuName callback URLs, production notifications | App owner   | One time per deployment |
| Sign in, click **Connect eBay**, approve, save policies/location, reconnect or disconnect                                               | Each seller | Per eBay account        |

## How it works

1. **Capture** — Upload seller photos and choose a capture flow. Saving creates a pending item (`analyzing`) with a UUID public token, locks it from editing, and hands processing to the `/api/capture/process` background worker. Pending items sort first and poll for updates; failures save a safe error and return the item to `draft` so you can retry or delete it.
2. **Analyze and draft** — The server loads up to four private photos by id (seller originals first; stock photos only as fallback when an item has no seller originals) and sends item hints plus those images to OpenCode Console. Analysis, condition, and an editable listing draft come back normalized to shared schemas. Listing generation receives only a minimal, allowlisted DTO.
3. **Research, price, and ship** — Research uses live eBay Browse results, which are **active asking prices, not sold comps**. Pricing compares percentiles and applies a condition multiplier plus a default **13.25% + $0.30** fee estimate. Shipping uses deterministic planning formulas, **not carrier rates**; live shipping and listing generation require packed weight and positive box dimensions.
4. **Connect and publish on eBay** — **Connect eBay** starts an OAuth flow with scopes `api_scope`, `sell.inventory`, and `sell.account`. The `/ebay/callback` route verifies the signed-in user and signed state cookie, exchanges the code server-side, checks the seller with Trading `GetUser`, encrypts the refresh token, and stores a per-user/per-environment row in `public.ebay_connections`. FlipKit then auto-discovers policy opt-in, business policies, and merchant locations. Publishing requires saved payment, return, and fulfillment policies plus a merchant location; incomplete setup returns 409 `EBAY_SETUP_INCOMPLETE` with in-app guidance. One eBay seller can be linked to only one FlipKit user per environment.
5. **Manage listings** — The eBay workspace lists all active listings on the connected seller account via Trading API `GetMyeBaySelling`. FlipKit-created `FK-` listings use the Sell Inventory API; imported listings use Trading API calls. Live publications are persisted and reconciled server-side before responding, and retries reconcile existing offers by SKU instead of duplicating them.
6. **Share and manage data** — Finished items (`ready`, `listed`, `sold`) expose sanitized share JSON and selected-gallery photos through migration-0005 RPCs and storage policies, with no storage paths and no service-role key. Account export returns your own data and photo metadata with short-lived links plus sanitized eBay connection summaries. Erasure verifies Storage cleanup first, deletes app rows including `ebay_connections`, and finally deletes the Supabase Auth user with a server-only secret key.

**Connection states:** `connected`, `pending_opt_in`, `needs_setup`, `reconnect_required`, and `disconnected`. Disconnecting clears secrets and policy/location selections but keeps a display-only tombstone so legacy fallback cannot silently take over. Rotating the active eBay client secret invalidates stored connections for that environment, so sellers must reconnect.

## Configuration summary

All variables and comments live in [`.env.example`](.env.example); full explanations are in **[SETUP.md](SETUP.md#2-vercel-and-environment-variables-app-owner)**.

| Area                          | Variables                                                                                                                                         | Notes                                                                                                                                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase                      | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`                                                                                | Required. The public slot rejects service-role JWTs and `sb_secret_` values.                                                                                                                                                       |
| Optional server secret        | `SUPABASE_SECRET_KEY`                                                                                                                             | Server-only; needed only for account erasure (`DELETE /api/account`). Never expose to the browser or previews.                                                                                                                     |
| Signup UI                     | `AUTH_SIGNUP_ENABLED`                                                                                                                             | Defaults to `false`; also disable public signups in Supabase Auth.                                                                                                                                                                 |
| AI                            | `AI_PROVIDER=opencode`, `LISTING_PROVIDER=opencode`, `OPENCODE_API_KEY`                                                                           | Required. Optional `OPENCODE_MODEL` (default `gpt-6-luna`) and `OPENCODE_SESSION_ID` (sent as `x-opencode-session` only when explicitly set). Strict values; invalid or unset fails closed.                                        |
| eBay app credentials          | `EBAY_API_ENV` (`sandbox` or `production`) plus the active block: `EBAY_SANDBOX_CLIENT_ID` / `_CLIENT_SECRET` / `_RUNAME`, or `EBAY_PRODUCTION_*` | Research needs active environment + client ID + client secret. **Connect eBay** and seller actions also need RuName. Both blocks can coexist; only the block selected by `EBAY_API_ENV` is read — there is no unsuffixed fallback. |
| eBay shared settings          | `EBAY_MARKETPLACE_ID` (`EBAY_US`), `EBAY_TRADING_COMPATIBILITY_LEVEL` (`1323`)                                                                    | Optional overrides.                                                                                                                                                                                                                |
| eBay production notifications | `EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN`, optional `EBAY_ACCOUNT_DELETION_ENDPOINT`                                                             | Required for production keysets to subscribe to Marketplace Account Deletion/Closure Notifications via `/api/ebay/account-deletion`. Token is 32–80 characters (`[A-Za-z0-9_-]`).                                                  |
| Legacy migration fallback     | `EBAY_SELLER_USER_IDS`, `EBAY_<ENV>_REFRESH_TOKEN`, policy IDs, `EBAY_<ENV>_MERCHANT_LOCATION_KEY`                                                | Optional only for existing allowlisted users with no `ebay_connections` row. Not needed for **Connect eBay**. See [SETUP.md](SETUP.md#legacy-deployment-wide-fallback-optional).                                                   |

`GET /api/config` returns browser-safe status only: app version/environment, Supabase URL/publishable key when valid, storage status, signup flag, and provider statuses/notes/env var names. It never returns secrets.

## Security and privacy

- **Accounts and isolation:** Supabase `auth.getUser()` verifies users server-side; `src/proxy.ts` gates routes and API handlers require a server-verified user. Row-level security and explicit user filters scope items, photos, settings, and `ebay_connections` to their owner. The `item-photos` bucket is private and served through signed or scoped public-share access.
- **Secrets stay server-side:** AI keys, eBay client secrets/legacy tokens, encrypted per-user eBay refresh tokens, and `SUPABASE_SECRET_KEY` are read only in server-only modules. Errors are mapped to user-safe messages with no keys, tokens, raw provider bodies, or PII. `.env*` files are gitignored except `.env.example`.
- **eBay OAuth and token storage:** The OAuth `state` is random and carried in an HMAC-SHA256 signed payload bound to the FlipKit user, active environment, safe return path, and a 10-minute expiry. The state cookie is `HttpOnly`, `SameSite=Lax`, scoped to `/ebay/callback`, `Secure` on HTTPS/production, and cleared on every callback outcome. Refresh tokens are encrypted with AES-256-GCM using an HKDF-SHA256 key derived from the active client secret, with AAD binding user, environment, and version. Access tokens stay in server memory only. Tokens and ciphertext never appear in API responses, audit logs, or account exports.
- **Public shares:** Only finished items (`ready`, `listed`, `sold`) are served by `/api/public/share/<token>/<platform>` and its photo route. Responses omit costs, internal notes, acquisition/location details, user/parent ids, and storage paths; they set `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.
- **Account controls:** Export exposes only the signed-in user's data plus sanitized eBay connection summaries. Erasure requires `{"confirmation":"DELETE"}`, verifies storage removal before deleting rows, deletes `ebay_connections`, then deletes the Auth user. Audit logs use request ID + hashed user ID + result.
- **Abuse and headers:** Paid/external-call routes enforce per-user hourly rate limits in Supabase and fail closed (503) when unavailable; over-limit requests get 429 with `Retry-After`. `next.config.ts` sets CSP, explicit HSTS, and standard security headers. `/api/health` is liveness; `/api/ready` checks Supabase.
- **Third parties:** Supabase stores app data; OpenCode Console receives item hints, listing fields, requested text, and up to four compressed photo data URLs; eBay receives OAuth/token calls, seller identity and setup lookups, listing fields, signed photo URLs, research queries, and optional stock-photo searches/downloads (HTTPS eBay image hosts only, size/format bounds). The public `/api/ebay/account-deletion` endpoint verifies eBay challenges/signatures and acknowledges notices without retaining or logging their PII. No analytics, ads, or other third-party processors are included.

## Testing and development

Requires Node.js 24.

```bash
npm ci
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

`npm run check` runs lint + typecheck + tests. Shared types and pure logic live in `src/features/*`; `src/app` holds pages and API routes; `src/server` holds server-only adapters and services; database changes live in `supabase/migrations/`.

Current verified suite: **607 Vitest unit/integration tests across 59 files**. Tests run with mocked HTTP, XML, and Supabase responses; no live credentials are assumed.

CI (`.github/workflows/ci.yml`) runs format check, lint, typecheck, tests, and a production build on pushes to `main` and pull requests, with read-only permissions and Node 24. **Every PR must land as exactly one commit via squash merge**; merge commits and rebase-multi-commit merges are disabled.

## Troubleshooting and limitations

- **"Configured" is not "live-verified."** Migrations, auth, rate limits, account controls, live eBay adapters, public shares, stock-photo downloads, and the in-app **Connect eBay** flow are covered by mocked tests and SQL-source assertions only. No live Supabase project, OpenCode key, or eBay OAuth round-trip has been exercised in this repo. Start in sandbox and verify with your own accounts.
- **Apply all six migrations in order via SQL Editor.** `0004_normalize_legacy_live_only.sql` normalizes legacy demo data; `0005_capture_flows_public_sharing.sql` adds capture/processing fields, the `stock` photo role, public share tokens, and selected-gallery share SQL; `0006_ebay_seller_connections.sql` adds `public.ebay_connections` with encryption/status constraints, active-seller uniqueness, owner-only RLS, and authenticated CRUD. Without `0006`, connection/export/erasure routes fail closed. Without `0005`, public share routes fail closed.
- **Missing or invalid settings fail closed.** Check `/api/config` for which variables are missing for the active environment, fix Vercel env vars, and redeploy. Provider values (`opencode`) and `EBAY_API_ENV` (`sandbox` or `production`) are strict.
- **eBay connection recovery.** Missing active `CLIENT_ID`/`CLIENT_SECRET`/`RUNAME` blocks OAuth with a config-missing notice. An `already_linked` outcome means another FlipKit user holds that seller connection for the environment. `reconnect_required` appears after an invalid/revoked refresh grant, a decryption failure, or rotating the active client secret; use **Reconnect eBay** in Settings.
- **Setup and publish errors.** Incomplete policy/location setup returns 409 `EBAY_SETUP_INCOMPLETE`. `free_shipping` drafts need a selected free-shipping fulfillment policy or fail with 409 `EBAY_FULFILLMENT_POLICY_UNSUPPORTED`. Publishing also needs a numeric category ID. Shipping stays `null` with a warning when packed weight or box dimensions are missing, and live listing generation fails fast.
- **Account erasure needs `SUPABASE_SECRET_KEY`.** Without a valid server-only secret key, `DELETE /api/account` returns 503 before deleting anything.
- **Async capture recovery.** Processing runs in Next `after()` within `maxDuration = 300`. If interrupted, the item can stay `analyzing`; use **Retry processing** (reclaims claims older than 10 minutes) or **Delete item**. Step-quota or enhancement/stock failures where the pipeline can continue become persisted warnings; failures that stop processing return the item to `draft` with an error.
- **AI refresh limits.** Refresh drafts are copy + formula price suggestions for fixed-price USD listings; they do not upload new photos, change category, or rewrite formats. Non-USD or unusable research skips formula pricing with a warning. Research shows active asking prices, not sold comps or sell-through.
- **Estimates, not guarantees.** Shipping estimates are planning formulas, not carrier rates. Fees are a default planning estimate. Image enhancement has one preset. No billing/subscription or multi-tenant admin is included. Photo blob paths still include the owner UUID prefix even though filenames are opaque; removing that requires a coordinated path/RLS migration.

Full release, rollback, and troubleshooting procedures are in **[SETUP.md](SETUP.md#release-and-rollback)** and **[SETUP.md](SETUP.md#troubleshooting-quick-reference)**.

---

Built for [Satelliting LLC](https://github.com/SatellitingLLC) · FlipKit v0.2.0

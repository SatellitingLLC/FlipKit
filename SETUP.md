# FlipKit Deployment Setup (Vercel + Supabase)

FlipKit is a deployed Next.js app. Configure environment variables in Vercel and test
on preview deployments — there is no local setup path. Secrets stay server-side;
never commit `.env*` files (only `.env.example` is tracked) or real credentials.

## Environment matrix (keep credentials isolated)

| Set            | Production (`VERCEL_ENV=production`)                                                                             | Preview (`VERCEL_ENV=preview`)                                                                         | Development (`VERCEL_ENV=development`) |
| -------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| Supabase       | Production project URL + anon/publishable key; optional service-role key only if account erasure is enabled      | Use a **separate** Supabase project/branch, never production service-role key                          | Optional separate dev project          |
| AI             | `OPENROUTER_API_KEY` (production `auto` route)                                                                   | Separate budgeted `OPENCODE_API_KEY` for preview `auto`, or `AI_PROVIDER=demo`/`LISTING_PROVIDER=demo` | OpenCode key or explicit demo          |
| eBay           | Only after sandbox verification; production keyset/token                                                         | **Sandbox keyset only**, never production refresh token                                                | Sandbox or explicit `demo` overrides   |
| Required enums | `AI_PROVIDER`, `LISTING_PROVIDER`, `RESEARCH_PROVIDER`, `MARKETPLACE_PROVIDER`; `EBAY_ENVIRONMENT` for live eBay | Same strict values                                                                                     | Same strict values                     |

Never share production Supabase/OpenRouter/eBay credentials with Preview deployments.
Provider selections are strict after trim/case-normalization; unset/invalid values fail
closed as unconfigured. Vercel Preview runs `NODE_ENV=production`, so FlipKit checks
`VERCEL_ENV=preview` to route `auto` AI to OpenCode Console (or explicit demo) rather
than production OpenRouter. Environment variable changes require a redeploy.

## 1. Supabase set (required)

1. Create a project in the [Supabase dashboard](https://supabase.com/dashboard).
2. Open **Project Settings → API** (or **Data API**) and copy:
   - **Project URL** → `SUPABASE_URL`
   - **anon / publishable key** → `SUPABASE_ANON_KEY` (aliases accepted:
     `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_PUBLISHABLE_KEY`,
     `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`).
     Service-role JWTs and `sb_secret_` values are rejected from this public slot.
3. Apply all three migrations **in order in the Supabase SQL Editor** — this project uses
   the SQL Editor setup path only (no CLI config/link/push):
   - Open **SQL Editor → New query**, paste and run
     [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql).
   - Run [`supabase/migrations/0002_audit_hardening.sql`](supabase/migrations/0002_audit_hardening.sql)
     next (idempotent; tightens photo RLS, reasserts private bucket settings, enforces
     SKU/title constraints, adds rate-limit table/RPC).
   - Run [`supabase/migrations/0003_drop_photo_metadata.sql`](supabase/migrations/0003_drop_photo_metadata.sql)
     last (drops the obsolete derived photo columns; safe to re-run).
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
7. **Optional server-only service role (required only for account erasure):**
   - In Supabase **Project Settings → API**, copy the `service_role` secret (or
     create an `sb_secret_...` key) → `SUPABASE_SERVICE_ROLE_KEY`.
   - Add it only to the Vercel environment where `DELETE /api/account` will be used;
     never expose it to browser/public config, and never share it with previews.
   - If absent/invalid, account deletion fails closed with HTTP 503 before touching
     any data. The key is validated to be a service-role/secret key, not an anon key.

## 2. Vercel set

1. Create a [Vercel](https://vercel.com) account and connect your GitHub account.
2. **Add New → Project**, import the `FlipKit` repository, and keep the detected
   **Next.js** framework defaults.
3. In **Project Settings → Environment Variables**, add variables for **Production**,
   **Preview**, and **Development** separately following the matrix above:
   - Required: `SUPABASE_URL`, `SUPABASE_ANON_KEY`.
   - Required strict enums: `AI_PROVIDER`, `LISTING_PROVIDER`, `RESEARCH_PROVIDER`,
     `MARKETPLACE_PROVIDER`; `EBAY_ENVIRONMENT` if using live eBay.
   - Optional: `OPENROUTER_API_KEY`, `OPENCODE_API_KEY` (preview/non-production),
     `SUPABASE_SERVICE_ROLE_KEY` (server-only, account deletion), `AUTH_SIGNUP_ENABLED=false`,
     and the live eBay variables (section 4).
4. Deploy. Use **preview deployments** for testing before promoting to production;
   add each preview domain to Supabase Authentication redirect URLs.
5. **Vercel CLI automation (optional, not runtime config):** create a token under
   **Account Settings → Tokens**, and find **Organization ID** / **Project ID** under
   **Project Settings**. These are only needed if deploying from the Vercel CLI; do
   not add them to the runtime environment. Environment changes take effect on the
   next deployment/redeploy.

## 3. AI set

1. Create an [OpenRouter](https://openrouter.ai) account, open **API Keys**, and
   create a key for Production → `OPENROUTER_API_KEY`. Default model:
   `openai/gpt-6-luna`; override with `OPENROUTER_MODEL`.
2. **Production** `AI_PROVIDER=auto`/`LISTING_PROVIDER=auto` routes to OpenRouter.
   **Preview / non-production** auto routes to OpenCode Console: obtain an OpenCode
   Console API key and set `OPENCODE_API_KEY`; optional `OPENCODE_MODEL` (default
   `gpt-6-luna`), `OPENCODE_SESSION_ID` (sent as `x-opencode-session`, default
   `ses_flipkit_gateway`), `OPENCODE_BASE_URL` (default
   `https://opencode.ai/inference/openai/v1`).
3. Valid values for `AI_PROVIDER`/`LISTING_PROVIDER`: `auto`, `opencode`,
   `openrouter`, `demo` (case-insensitive). Legacy `openai` and unknown/unset values
   fail closed as unconfigured; legacy `OPENAI_*` env vars are ignored.
4. For preview/demo testing without paid AI keys, explicitly set `AI_PROVIDER=demo`
   and `LISTING_PROVIDER=demo`. Demo AI is deterministic and clearly labeled; no
   external model is called.
5. Request privacy/limits: `POST /api/ai/analyze` accepts only `{ itemId, photoIds
(≤4), hint (≤240), photoCount }` (ids-only; images are loaded server-side by id);
   `POST /api/listings/generate` accepts only the minimal `ListingGenerationInput`
   DTO. Photo enhancement accepts up to 3.5 MB per file within a 4 MB request body.
   `OPENCODE_SESSION_ID` is sent as `x-opencode-session` only when explicitly set.

## 4. eBay set (optional; start with sandbox)

Live eBay actions are deployment-wide and restricted to `EBAY_SELLER_USER_IDS`.
Leave eBay credentials unset or use explicit `RESEARCH_PROVIDER=demo` /
`MARKETPLACE_PROVIDER=demo` for labeled demo testing.

1. Join the [eBay Developers Program](https://developer.ebay.com) and create an
   application with a **sandbox keyset**. Copy **App ID (Client ID)** → `EBAY_CLIENT_ID`
   and **Cert ID (Client Secret)** → `EBAY_CLIENT_SECRET`.
2. In the keyset's **User Tokens / Auth Accepted URL** configuration, set the
   Auth Accepted URL (e.g., `https://<your-domain>/auth/callback` or a dedicated
   local callback page you control) and note the **RuName** (Redirect URI alias).
   The RuName — not the raw callback URL — is passed as `redirect_uri` to eBay OAuth.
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
     Store the returned `refresh_token` as `EBAY_REFRESH_TOKEN` (server-only secret).
     The app refreshes access tokens with `grant_type=refresh_token` at the same token
     endpoint; access tokens are cached in server memory only.
5. In eBay Seller Hub / Account API, create and copy:
   - Fulfillment policy → `EBAY_FULFILLMENT_POLICY_ID`
   - Payment policy → `EBAY_PAYMENT_POLICY_ID`
   - Return policy → `EBAY_RETURN_POLICY_ID`
   - Merchant location key → `EBAY_MERCHANT_LOCATION_KEY`
   - Optional free-shipping fulfillment policy → `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID`
     (required for `free_shipping` drafts; fails closed before any eBay call if unset)
   - `EBAY_MARKETPLACE_ID=EBAY_US` (default) and `EBAY_ENVIRONMENT=sandbox`.
6. Add allowed Supabase user UUID(s) (from Authentication → Users) as a
   comma/whitespace-separated list in `EBAY_SELLER_USER_IDS`. Missing allowlist =
   HTTP 503 unconfigured; authenticated users not listed = HTTP 403. Other users can
   still use their own inventory with demo providers.
7. Set `RESEARCH_PROVIDER=ebay_browse` and `MARKETPLACE_PROVIDER=ebay` (strict
   values); invalid/unset values fail closed. **Configured does not equal verified**:
   all adapters are tested with mocked HTTP/XML only in this repo. Start with
   `EBAY_ENVIRONMENT=sandbox` and one low-risk listing before production.

## Third-party data flows

- **Supabase** stores auth/email session data, inventory items, minimized settings,
  private photos + metadata, and rate-limit counters; RLS scopes each user's rows.
- **OpenRouter (Production) / OpenCode Console (Preview/non-production)** receives
  item hints, listing fields, requested analysis text, and up to four compressed
  photo data URLs to generate analysis/drafts. Explicit `demo` sends nothing.
- **eBay** receives OAuth credentials, listing fields (title, description, condition,
  specifics, price/quantity, policy/location IDs, SKU, category ID), and signed photo
  URLs for enabled research/listing/publish actions. Explicit `demo` sends nothing.
- No analytics, ads, or other third-party processors are included.

## Release and rollback

### Environments and credentials

| Environment | `VERCEL_ENV`                           | AI `auto` route                                                         | Supabase                                                      | eBay                                  | Notes                                                                                                                                                                         |
| ----------- | -------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production  | `production`                           | OpenRouter                                                              | Production project                                            | Sandbox first, then production keyset | Live customer data; restrict access.                                                                                                                                          |
| Preview     | `preview` (Node `NODE_ENV=production`) | OpenCode Console when `OPENCODE_API_KEY` is set; otherwise unconfigured | Separate staging/preview project **or** isolated preview data | Sandbox keyset only                   | **Never reuse production Supabase service-role keys, production OpenRouter keys, or production eBay seller tokens in Preview.** Use budgeted/trial keys and a sandbox seller. |
| Development | `development`                          | OpenCode Console                                                        | Local/staging project if used                                 | Sandbox or explicit `demo`            | Local CLI is optional; production remains Vercel + Supabase.                                                                                                                  |

- Provider selections (`AI_PROVIDER`, `LISTING_PROVIDER`, `RESEARCH_PROVIDER`,
  `MARKETPLACE_PROVIDER`, `EBAY_ENVIRONMENT`) are strict; unset or invalid values
  fail closed and show unconfigured status in `/api/config`. Use explicit `demo`
  values for previews without paid/live credentials.
- Apply database migrations in the Supabase SQL Editor **before** deploying code
  that depends on them, in order: `0001_initial_schema.sql`, then
  `0002_audit_hardening.sql`, then `0003_drop_photo_metadata.sql`. Migrations are
  idempotent; `0003` drops the obsolete derived photo columns; there are no down
  migrations.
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
   - Sign in, open an inventory item, and run a sandbox/demo flow.
   - Confirm response headers include CSP and `Strict-Transport-Security`.
5. Record the deployed commit SHA and deployment URL.

### Rollback / recovery

- **Instant application rollback (Vercel):** Project → Deployments → select the last
  known-good Production deployment → **Promote to Production** (or **Instant
  Rollback** from the deployment menu). This switches the production alias without
  rebuilding; environment variables stay as currently configured, so revert env
  changes separately if needed and redeploy.
- **Environment variable rollback:** restore the previous value in Vercel Project
  Settings → Environment Variables and redeploy; values are captured at deploy time.
- **Database / storage recovery:** Supabase provides backups and Point-in-Time
  Recovery (PITR) depending on plan. Prefer **forward-fix migrations** (additive,
  idempotent) — never rely on destructive down migrations. If a bad migration or
  data loss occurs, restore to a verified backup/PITR point in Supabase (coordinate
  to avoid overwriting new writes) and keep Storage object metadata aligned.
- **Secret exposure:** revoke/rotate the affected Supabase service-role key, anon
  key, OpenRouter key, or eBay keyset/refresh token immediately in the provider
  dashboard, update Vercel env vars for each environment, and redeploy.
- **Account erasure failure:** if Storage cleanup fails, the erasure route aborts
  before row deletion and logs `ACCOUNT_STORAGE_*` failure; investigate Storage
  permissions/outage and retry. If auth deletion fails after data removal, records
  are already erased and the audit log records `ACCOUNT_AUTH_DELETE_FAILED`; use the
  Supabase dashboard to delete the remaining auth user and document it.
- **Rate limiting outage:** routes fail closed with 503; verify migration 0002 RPC
  `consume_api_rate_limit` exists and the Supabase project is reachable.

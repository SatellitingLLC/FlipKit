# FlipKit Release & Rollback Runbook

## Environments and credentials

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
  `0002_audit_hardening.sql`. Migrations are additive/idempotent; there are no down
  migrations.
- Environment variable changes in Vercel do not apply to an existing deployment:
  save the changes, then redeploy (or push a new commit).
- Configure Supabase **Authentication → URL Configuration** with the production Site
  URL and redirect URLs for both production and preview `/auth/callback` domains.
  Disable public signups in Supabase Auth; `AUTH_SIGNUP_ENABLED` defaults to `false`
  and only controls the app UI.

## Release procedure

1. Run locally: `npm run format:check`, `npm run lint`, `npm run typecheck`,
   `npm test`, `npm run build`.
2. Apply any new Supabase migrations in the SQL Editor (production first if
   additive; verify in preview before production when possible).
3. Deploy via GitHub merge to `main` (Vercel production deployment) or promote a
   verified Preview deployment to Production.
4. Verify:
   - `GET /api/health` → 200 liveness.
   - `GET /api/ready` → 200 ready (Supabase reachable); 503 means degraded.
   - Sign in, open an inventory item, and run a sandbox/demo flow.
   - Confirm response headers include CSP and `Strict-Transport-Security`.
5. Record the deployed commit SHA and deployment URL.

## Rollback / recovery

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

# FlipKit Coding Agent Guide

FlipKit is a deployed, mobile-first resale inventory and AI-assisted listing studio.
Users sign in with Supabase, manage inventory/photos/settings in Postgres + Storage,
and can analyze items, draft listings, and manage eBay listings through server-side
routes.

## Stack and deployment

- Next.js 16 App Router, React 19, TypeScript (strict), Tailwind CSS v4 + Radix UI.
- Supabase Auth, Postgres (RLS), and private Storage (`item-photos` bucket).
- Deployed on Vercel; the app is always in deployed/Supabase mode. There is no
  local-first, IndexedDB, or `APP_MODE` runtime.
- Supabase env vars (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) are required for auth and
  storage. Explicit `*_PROVIDER=demo` overrides remain supported for deployed
  preview/demo testing and must stay clearly labeled in the UI and provider status.

## Repo layout and boundaries

- `src/app/**` — App Router pages, layouts, and API route handlers. Handlers
  authenticate, validate, call feature/server services, and return `jsonOk`/`jsonError`.
- `src/features/*` — domain types, pure logic, demo providers, repositories, and UI
  components. Cross-feature reuse goes through exported types/helpers, not persistence
  internals.
- `src/server/**` — server-only adapters and services (AI gateways, eBay clients,
  Sharp enhancement, provider resolution, HTTP helpers). Never import `server-only`
  modules or server config into client components.
- `src/lib/**` — shared config (`src/lib/config/server.ts` is server-only), Zod schemas
  (`src/lib/schemas.ts`), auth redirect helpers, Supabase clients, errors, formatting.
- Secrets are read only in server-only modules. `/api/config` returns public status
  and env var names/notes only, never secret values. Never commit `.env` files.

## Auth and security invariants

- Verify users with Supabase `auth.getUser()` (never `getSession()`) on the server;
  `src/proxy.ts` gates routes and `requireServerUser()` guards API handlers.
- All user data is scoped by `auth.uid()` through RLS and explicit user filters.
- Seller-scoped eBay operations (listing sync/detail/revise/end, AI refresh, live
  publish) require a server-verified user plus membership in the
  `EBAY_SELLER_USER_IDS` allowlist. Missing allowlist -> unconfigured (503); other
  authenticated users -> 403.
- Post-auth and login redirects must resolve same-origin via `resolveSafeNextUrl`
  (`src/lib/auth/redirect.ts`); reject protocol-relative, backslash, control-character,
  and off-origin targets.
- Live publication is persisted and reconciled server-side before responding. Map
  external errors to safe `AppError` responses (`jsonError`); never echo secrets, tokens,
  or raw auth headers.
- Normalize AI provider output to the shared Zod schemas before returning it.

## Configuration and provider routing

- `.env.example` groups the required Supabase variables, AI key, and optional live eBay
  settings. See `README.md` / `SETUP.md` for setup steps.
- AI routing: `AI_PROVIDER` / `LISTING_PROVIDER` default to `auto` — OpenCode Console
  only when `NODE_ENV !== "production"`, OpenRouter in production (Vercel). Missing keys
  report the provider as unconfigured (`/api/config`) and server routes fail closed
  unless an explicit `demo` override is set. Legacy `OPENAI_*` vars are ignored.
- eBay/marketplace/research default to live providers; explicit `MARKETPLACE_PROVIDER=demo`
  and `RESEARCH_PROVIDER=demo` enable labeled demo testing. eBay publishing selects the
  fulfillment policy from the draft shipping strategy (`buyer_pays` uses
  `EBAY_FULFILLMENT_POLICY_ID`; `free_shipping` requires optional
  `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID` and fails closed when unset).

## Commands and quality gates

Run from the repo root with Node 24:

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

- `npm test` runs the Vitest unit/integration suite (mocked HTTP/XML for external
  providers; no live credentials are assumed). Add or update tests for behavior changes
  and config/auth changes.
- Format with Prettier (`npm run format` or `npx prettier --write <files>`); CI runs
  `format:check`, lint, typecheck, tests, and the production build.
- There is no Playwright/E2E or sample-generation script in this repo; validate UI
  changes through the Vitest suite and preview deployments.

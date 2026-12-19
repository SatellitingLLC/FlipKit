# FlipKit Architecture Charter (CTO)

This charter is the governance baseline for the engineering team. It summarizes the
system design and module ownership; detailed implementation notes live in
[`docs/architecture.md`](../architecture.md) and shared interfaces live in
[`docs/contracts/shared-contracts.md`](../contracts/shared-contracts.md).

## System design

FlipKit is a **modular monolith** built on Next.js 16 (App Router), React 19,
TypeScript, Tailwind CSS v4, Zod, Dexie (local mode), and Supabase
(connected mode).

```text
Browser (mobile-first React app)
  │  runtime config from GET /api/config (never baked at build time)
  ├─ Local mode: IndexedDB (Dexie) repos + demo providers + DemoEbayGateway
  └─ Connected mode: Supabase Auth/Postgres/Storage + Remote provider gateways
                         │
                         ▼
               Same-origin Next.js API routes
               (auth + Zod validation + server-only provider resolution)
                         │
        ┌────────────────┼────────────────────┬──────────────────────┐
        ▼                ▼                    ▼                      ▼
   AI gateways      eBay Browse/Taxonomy   eBay Trading/Sell     Supabase Admin-less
   OpenCode         (app token)            Inventory (user token) user-scoped clients
   OpenRouter
```

### Layers and dependency rules

1. **`src/app`** — routes, layouts, and API handlers. Handlers authenticate,
   validate with shared Zod schemas, call a feature service/server provider, and
   return `jsonOk`/`jsonError`.
2. **`src/features/*`** — domain modules (inventory, photos, analysis, condition,
   research, shipping, listings, marketplace, capture, settings, demo, ebay).
   Each module owns its types, pure logic, local adapters, and provider
   interfaces. Cross-feature reuse goes through exported types/helpers, never
   direct persistence internals.
3. **`src/server/*`** — server-only adapters and orchestration. No browser module
   may import `server-only` code or server config.
4. **`src/lib/*`** — shared contracts and utilities: configuration status
   (`config/server.ts`), Zod API/domain schemas (`schemas.ts`), format helpers,
   errors, IDs, and auth redirect sanitization. Secret values are read only in
   `server-only` modules; `/api/config` returns public status/notes only.

### Runtime modes and provider boundaries

| Area                    | Local mode                                              | Connected mode                                                     |
| ----------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ |
| Storage / identity      | IndexedDB, `local-owner`                                | Supabase Auth/Postgres/Storage with RLS (`auth.uid()`)             |
| AI analysis + writer    | Demo, or OpenCode Console when `OPENCODE_API_KEY`       | OpenCode Console when `NODE_ENV !== "production"`, else OpenRouter |
| eBay research/taxonomy  | Demo research; taxonomy API may be called if configured | eBay app-token APIs; demo only when explicitly requested           |
| eBay listings + publish | `DemoEbayGateway` (labeled synthetic seller account)    | Trading API + Sell Inventory API; **owner allowlist required**     |
| Photo enhancement       | Local Sharp route                                       | Same Sharp route (authenticated)                                   |
| Marketplace demo        | Always demo                                             | Explicit `MARKETPLACE_PROVIDER=demo` only                          |

Missing live credentials fail closed with explicit configuration errors
(`ProviderNotConfiguredError`, HTTP 503), except local-mode `auto` AI which is
deliberately allowed to fall back to clearly labeled demo providers.

## Specialists and ownership

| Specialist                     | Owns                                                                                                                                       | Primary paths                                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frontend Engineer**          | Next.js UI, React components, mobile/desktop UX, PWA, capture/gallery/editor UI, accessibility                                             | `src/app/(app)/**`, `src/components/**`, `src/features/*/components/**` (except server adapters), `src/features/*/hooks.ts`                                                                                                           |
| **Platform & DevOps Engineer** | Git/worktrees/branches, GitHub PR/CI/CD, Supabase schema/RLS/migrations, auth plumbing, storage, local persistence, integration/release    | `supabase/**`, `.github/**`, `src/proxy.ts`, `src/lib/supabase/**`, `src/lib/db/**`, `src/features/*/supabase-repository.ts`, `local-repository.ts`, route integration wiring                                                         |
| **AI Product Engineer**        | AI gateways/prompts/normalization, demo providers, analysis/condition, pricing, shipping/package, listing generation, eBay AI refresh copy | `src/server/ai/**`, `src/server/ebay/revision-provider.ts`, `src/server/ebay/ai-edit-service.ts`, `src/features/analysis/**`, `src/features/research/**`, `src/features/shipping/**`, `src/features/listings/generation.ts`           |
| **Marketplace Engineer**       | eBay OAuth, Browse/Trading/Inventory/Taxonomy APIs, listing publication/sync/management, marketplace adapters                              | `src/server/ebay/**` (except AI revision copy above), `src/server/providers.ts`, `src/features/ebay/demo-*`/`remote-*`/`types.ts`/`edit-draft.ts`, `src/features/marketplace/**`, `src/app/api/ebay/**`, `src/app/api/marketplace/**` |

Additional rules:

- Shared files (`src/lib/schemas.ts`, `src/lib/config/server.ts`,
  `src/server/providers.ts`, `docs/architecture.md`, `README.md`, `.env.example`)
  are **contract-governed**: changes must preserve documented interfaces and be
  reported to the CTO. Specialists should make minimal additive edits and avoid
  concurrent conflicting edits in the same file.
- No specialist edits another specialist's files without CTO approval. If a
  needed dependency blocks you, report it rather than editing across boundaries.
- Specialists do not merge or push to `main`, do not create agents/subagents
  unless explicitly assigned, and do not touch ignored local files (`.env`,
  `supabase/.gitignore`, `supabase/README.md`, `supabase/config.jsonc` unless
  their task explicitly owns Supabase config).

## Security invariants

1. All seller-scoped eBay operations (listing sync/detail/revise/end, AI
   refresh, live publishing) require a server-verified Supabase user **and**
   membership in `EBAY_SELLER_USER_IDS`. Missing allowlist = unconfigured (503);
   other authenticated users = 403. Read-only public app-token calls (research,
   taxonomy suggestions) do not expose seller data and need only connected-mode
   authentication rules.
2. `/auth/callback` redirects only to same-origin paths via
   `resolveSafeNextUrl`; reject protocol-relative, backslash, control-character,
   and absolute off-origin targets.
3. Live publication is persisted server-side before responding, and interrupted
   attempts recover an existing published offer by SKU rather than duplicating.
4. External errors are mapped to user-safe `AppError` responses; secrets/tokens
   are never echoed or stored in browser config.

## Delivery workflow

1. CTO writes/updates architecture and shared contracts, then decomposes work.
2. Platform creates isolated worktrees/branches and reports paths to CTO.
3. Specialists implement in their worktrees, run quality gates, and **before
   every local commit** run the read-only `code-reviewer` subagent
   (`.opencode/agents/code-reviewer.md`) on the staged/working diff. Resolve
   all 🔴 blockers and must-fix 🟡 suggestions, re-run the reviewer after
   changes, commit only on `PASS`, then report back through Herdr with the
   review verdict.
4. Every change is verified by the owning specialist with the relevant tests and
   by Platform for integration (`format:check`, `lint`, `typecheck`, `test`,
   `build`, `test:e2e` as applicable) before GitHub operations. Platform also
   runs `code-reviewer` on each integration commit and the final PR diff.
5. Review cycles: address Copilot/reviewer comments in code + thread replies,
   resolve threads, push, request re-review, repeat until green. Copilot
   re-review is requested when available; if Copilot review quota is exhausted,
   a `code-reviewer` `PASS` on the final PR head (plus green CI and all threads
   resolved) is the documented fallback merge gate. Only then merge with green
   CI.
6. Architectural decisions and shared-contract changes are recorded in
   `docs/contracts/` or `docs/architecture.md` and announced to all specialists.

### Code Reviewer subagent

The pre-commit reviewer lives in `.opencode/agents/code-reviewer.md` (mirrored
in the user's global OpenCode agents for every active session). It is
read-only, prioritizes findings as 🔴 blocker / 🟡 suggestion / 💭 nit, and
returns `PASS` or `CHANGES REQUIRED`. `PASS` means zero blockers and zero
must-fix suggestions; nits are optional. The reviewer is a gate, not an
implementer: specialists own fixes and tests.

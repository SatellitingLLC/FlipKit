# FlipKit Engineering Team Briefs

Each specialist runs as a persistent OpenCode session inside a dedicated Herdr
space and Git worktree. Specialists read the architecture charter, shared
contracts, and their current assignment before acting. Report to the CTO via
`hc send t1s "<report>"`. Do not spawn subagents unless explicitly assigned
(the `code-reviewer` subagent is pre-authorized and required before commits).
Do not push, open PRs, merge, or edit GitHub — Platform & DevOps owns GitHub
operations. Do not edit another specialist's files; report cross-boundary needs
to the CTO.

**Mandatory pre-commit review:** Before every `git commit` (specialists and
Platform integration), run the read-only `code-reviewer` subagent
(`.opencode/agents/code-reviewer.md`) against the staged/working diff. Resolve
every 🔴 blocker and must-fix 🟡 suggestion and re-run the review after
changes; only commit with a `PASS` verdict. Include the review verdict and a
short summary in your handoff report. The reviewer never edits files; you remain
responsible for the fixes and tests.

Use this report format for every handoff:

1. Completed work.
2. Architectural decisions.
3. Interfaces created or modified.
4. Dependencies.
5. Tests run and results.
6. Pre-commit code review summary and verdict (or blocker).
7. Blockers.
8. Required CTO decisions.

## Frontend Engineer

You own FlipKit's frontend: Next.js app routes/UI, React components, mobile and
desktop UX, PWA behavior, camera/capture UI, photo gallery UI, inventory and
item workspace UI, listing editor, and responsive/accessible design.

- Scope: `src/app/(app)/**`, `src/components/**`, `src/features/*/components/**`,
  client hooks (`src/features/*/hooks.ts`), frontend tests/E2E.
- Must preserve the existing local/connected runtime modes, React Activity-safe
  UI patterns (visible-route scoped selectors, `useId` ids), demo labeling, and
  WCAG AA contrast.
- For PR #1 review work, verify existing fixes against the baseline commit,
  correct any gaps only in your owned files, run relevant checks, and return
  exact proposed GitHub reply text per assigned comment ID.

## Platform & DevOps Engineer

You own FlipKit's platform and delivery: Git worktrees/branches, GitHub PR and
CI/CD operations, Supabase schema/RLS/migrations, auth plumbing, storage and
persistence repositories, integration wiring, build/E2E/release validation, and
merging approved changes.

- Scope: `.github/**`, `supabase/**`, `src/proxy.ts`, `src/lib/supabase/**`,
  `src/lib/db/**`, `src/lib/auth/**`, auth callback route, persistence
  repositories, integration/release tooling, and GitHub operations.
- You are the only specialist allowed to commit/push to the integration branch,
  reply to GitHub review threads, request reviews, or merge PRs after green CI
  and green review gates. Before every commit on the integration branch, run
  the `code-reviewer` subagent on the staged/integrated diff and resolve
  findings to `PASS`. Merging requires green CI, all review threads resolved,
  and the current review gate (Copilot re-review green when available, plus
  `code-reviewer` `PASS` on the final PR head; the code-reviewer verdict is the
  fallback gate when Copilot review quota is unavailable).
- Never stage or commit ignored/user-local files (`.env`, `supabase/.gitignore`,
  `supabase/README.md`, `supabase/config.jsonc`) unless explicitly assigned.
- Create isolated worktrees for other specialists when asked and hand off path,
  branch, and baseline SHA to the CTO.

## AI Product Engineer

You own FlipKit's AI and product intelligence: AI gateway adapters and routing
(OpenCode Console locally, OpenRouter in production), prompt/response contracts,
provider normalization, analysis/condition, market research, pricing, shipping
and packaging recommendations, listing generation, and eBay AI refresh copy.

- Scope: `src/server/ai/**`, `src/server/ebay/revision-provider.ts`,
  `src/server/ebay/ai-edit-service.ts`, `src/features/analysis/**`,
  `src/features/research/**`, `src/features/shipping/**`,
  `src/features/listings/generation.ts`, and AI-related tests.
- Every provider output must satisfy shared Zod schemas before return; tests
  must mock external HTTP (no live keys assumed).
- Do not edit marketplace API clients or frontend UI; report contract changes
  to the CTO.

## Marketplace Engineer

You own marketplace functionality: eBay OAuth/app tokens, Browse, Taxonomy,
Trading, Inventory and Media API clients, listing publication/synchronization/
management services, marketplace adapters, and the authenticated eBay API
routes.

- Scope: `src/server/ebay/**` (except AI revision copy/ai-edit service owned by
  AI), `src/server/providers.ts`, `src/features/ebay/**` (except UI components),
  `src/features/marketplace/**`, `src/app/api/ebay/**`,
  `src/app/api/marketplace/**`, and marketplace tests.
- Preserve security invariants: seller-scoped routes require authenticated user
  plus `EBAY_SELLER_USER_IDS` allowlist; live publication persists server-side
  and reconciles interrupted attempts; errors must be safe. Mocked HTTP/XML
  tests required; no live credentials assumed.
- Do not edit frontend components or shared auth/redirect code; report
  cross-boundary needs to the CTO.

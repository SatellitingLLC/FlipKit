import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

const migration = read("supabase/migrations/0006_ebay_seller_connections.sql");

describe("eBay seller connections migration (0006)", () => {
  it("is SQL-Editor-only, additive, idempotent, and ordered after 0005", () => {
    const header = migration.split(/\r?\n/).slice(0, 4).join("\n");
    expect(header).not.toContain("supabase db push");
    expect(header).toContain("SQL Editor");
    expect(header).toContain("0005_capture_flows_public_sharing.sql");
    expect(migration).toContain("Idempotent");
    expect(migration).toMatch(/create table if not exists public\.ebay_connections \(/);
    expect(migration).not.toMatch(/\bdrop table\b/i);
    expect(migration).not.toMatch(/\bdelete from\b/i);
    expect(migration).not.toMatch(/\btruncate\b/i);
  });

  it("defines the per-user/per-environment connection table columns and key", () => {
    const tableSql = migration.slice(
      migration.indexOf("create table if not exists public.ebay_connections"),
      migration.indexOf("primary key (user_id, environment)"),
    );
    expect(tableSql.length).toBeGreaterThan(0);
    for (const column of [
      "user_id uuid not null references auth.users (id) on delete cascade,",
      "environment text not null,",
      "status text not null default 'needs_setup',",
      "ebay_user_id text,",
      "ebay_username text,",
      "refresh_token_encrypted text,",
      "refresh_token_expires_at timestamptz,",
      "scopes text[] not null default '{}'::text[],",
      "fulfillment_policy_id text,",
      "free_shipping_fulfillment_policy_id text,",
      "payment_policy_id text,",
      "return_policy_id text,",
      "merchant_location_key text,",
      "merchant_location_name text,",
      "connected_at timestamptz,",
      "disconnected_at timestamptz,",
      "created_at timestamptz not null default now(),",
      "updated_at timestamptz not null default now(),",
    ]) {
      expect(tableSql).toContain(column);
    }
    expect(migration).toMatch(/primary key \(user_id, environment\)/);
  });

  it("adds idempotent environment, status, state, and length constraints", () => {
    expect(migration).toMatch(
      /alter table public\.ebay_connections\s+drop constraint if exists ebay_connections_environment_check;\s+alter table public\.ebay_connections\s+add constraint ebay_connections_environment_check\s+check \(environment in \('sandbox', 'production'\)\);/,
    );
    expect(migration).toMatch(
      /alter table public\.ebay_connections\s+drop constraint if exists ebay_connections_status_check;\s+alter table public\.ebay_connections\s+add constraint ebay_connections_status_check\s+check \(\s*status in \(\s*'connected',\s*'pending_opt_in',\s*'needs_setup',\s*'reconnect_required',\s*'disconnected'\s*\)\s*\);/,
    );

    expect(migration).toMatch(
      /alter table public\.ebay_connections\s+drop constraint if exists ebay_connections_state_check;/,
    );
    const stateConstraint = migration.slice(
      migration.indexOf("add constraint ebay_connections_state_check"),
      migration.indexOf(
        ";",
        migration.indexOf("add constraint ebay_connections_state_check"),
      ),
    );
    expect(stateConstraint).toContain("status <> 'disconnected'");
    expect(stateConstraint).toContain("refresh_token_encrypted is not null");
    expect(stateConstraint).toContain("ebay_user_id is not null");
    expect(stateConstraint).toContain("connected_at is not null");
    expect(stateConstraint).toContain("status = 'disconnected'");
    expect(stateConstraint).toContain("refresh_token_encrypted is null");
    expect(stateConstraint).toContain("disconnected_at is not null");
    expect(stateConstraint).not.toMatch(/ebay_username is not null/);

    const lengthConstraints: Array<[string, RegExp]> = [
      [
        "ebay_connections_ebay_user_id_length_check",
        /check \(ebay_user_id is null or char_length\(ebay_user_id\) between 1 and 128\);/,
      ],
      [
        "ebay_connections_ebay_username_length_check",
        /check \(ebay_username is null or char_length\(ebay_username\) between 1 and 64\);/,
      ],
      [
        "ebay_connections_refresh_token_encrypted_length_check",
        /check \(\s*refresh_token_encrypted is null\s+or char_length\(refresh_token_encrypted\) between 1 and 8192\s*\);/,
      ],
      [
        "ebay_connections_fulfillment_policy_id_length_check",
        /check \(\s*fulfillment_policy_id is null\s+or char_length\(fulfillment_policy_id\) between 1 and 128\s*\);/,
      ],
      [
        "ebay_connections_free_shipping_fulfillment_policy_id_length_check",
        /check \(\s*free_shipping_fulfillment_policy_id is null\s+or char_length\(free_shipping_fulfillment_policy_id\) between 1 and 128\s*\);/,
      ],
      [
        "ebay_connections_payment_policy_id_length_check",
        /check \(\s*payment_policy_id is null\s+or char_length\(payment_policy_id\) between 1 and 128\s*\);/,
      ],
      [
        "ebay_connections_return_policy_id_length_check",
        /check \(\s*return_policy_id is null\s+or char_length\(return_policy_id\) between 1 and 128\s*\);/,
      ],
      [
        "ebay_connections_merchant_location_key_length_check",
        /check \(\s*merchant_location_key is null\s+or char_length\(merchant_location_key\) between 1 and 128\s*\);/,
      ],
      [
        "ebay_connections_merchant_location_name_length_check",
        /check \(\s*merchant_location_name is null\s+or char_length\(merchant_location_name\) between 1 and 256\s*\);/,
      ],
    ];
    for (const [name, pattern] of lengthConstraints) {
      expect(migration).toMatch(
        new RegExp(
          `alter table public\\.ebay_connections\\s+drop constraint if exists ${name};\\s+alter table public\\.ebay_connections\\s+add constraint ${name}\\s+${pattern.source}`,
        ),
      );
    }
  });

  it("creates a partial unique index preventing duplicate active seller links per environment", () => {
    expect(migration).toMatch(
      /create unique index if not exists ebay_connections_active_seller_idx\s+on public\.ebay_connections \(environment, ebay_user_id\)\s+where status <> 'disconnected' and ebay_user_id is not null;/,
    );
  });

  it("enables owner-only RLS, grants authenticated CRUD, and blocks anon access", () => {
    expect(migration).toMatch(
      /alter table public\.ebay_connections enable row level security;/,
    );
    expect(migration).toMatch(
      /drop policy if exists "ebay_connections_owner_all" on public\.ebay_connections;/,
    );
    expect(migration).toMatch(
      /create policy "ebay_connections_owner_all" on public\.ebay_connections\s+for all to authenticated\s+using \(\(select auth\.uid\(\)\) = user_id\)\s+with check \(\(select auth\.uid\(\)\) = user_id\);/,
    );
    expect(migration).toMatch(
      /revoke all on table public\.ebay_connections from public;/,
    );
    expect(migration).toMatch(/revoke all on table public\.ebay_connections from anon;/);
    expect(migration).toMatch(
      /grant select, insert, update, delete on public\.ebay_connections to authenticated;/,
    );
    expect(migration).not.toMatch(/\bto\s+anon\b/i);
    expect(migration).not.toMatch(/grant[\s\S]*?\bto\b[\s\S]*?\banon\b/i);
  });

  it("orders table, constraints, unique index, and RLS/grants safely", () => {
    const tableIndex = migration.indexOf(
      "create table if not exists public.ebay_connections",
    );
    const constraintIndex = migration.indexOf(
      "add constraint ebay_connections_state_check",
    );
    const uniqueIndex = migration.indexOf(
      "create unique index if not exists ebay_connections_active_seller_idx",
    );
    const rlsIndex = migration.indexOf(
      "alter table public.ebay_connections enable row level security",
    );
    const grantIndex = migration.indexOf(
      "grant select, insert, update, delete on public.ebay_connections to authenticated",
    );
    expect(tableIndex).toBeGreaterThan(-1);
    expect(constraintIndex).toBeGreaterThan(tableIndex);
    expect(uniqueIndex).toBeGreaterThan(constraintIndex);
    expect(rlsIndex).toBeGreaterThan(uniqueIndex);
    expect(grantIndex).toBeGreaterThan(rlsIndex);
  });
});

describe("eBay seller connections docs and env template (0006)", () => {
  it("documents 0006 in migration order across README, SETUP, and AGENTS", () => {
    for (const doc of ["README.md", "SETUP.md", "AGENTS.md"]) {
      const content = read(doc);
      expect(content, doc).toContain("0004_normalize_legacy_live_only.sql");
      expect(content, doc).toContain("0005_capture_flows_public_sharing.sql");
      expect(content, doc).toContain("0006_ebay_seller_connections.sql");
      expect(content.indexOf("0005_capture_flows_public_sharing.sql"), doc).toBeLessThan(
        content.indexOf("0006_ebay_seller_connections.sql"),
      );
      expect(content, doc).toContain("/ebay/callback");
    }
  });

  it("lists active-environment RuName variables and legacy fallback notes in .env.example", () => {
    const envExample = read(".env.example");
    expect(envExample).toContain("EBAY_SANDBOX_RUNAME=");
    expect(envExample).toContain("EBAY_PRODUCTION_RUNAME=");
    expect(envExample).toContain("EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN=");
    expect(envExample).toContain("EBAY_ACCOUNT_DELETION_ENDPOINT=");
    expect(envExample).toContain("Legacy deployment-wide seller fallback");
    expect(envExample).toContain("EBAY_SELLER_USER_IDS=");
  });
});

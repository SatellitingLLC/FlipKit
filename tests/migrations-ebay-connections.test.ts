import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

const rawMigration = read("supabase/migrations/0006_ebay_seller_connections.sql");
const migration = rawMigration.replace(/\r?\n/g, "\n").replace(/\s+/g, " ").trim();

describe("eBay seller connections migration (0006)", () => {
  it("is SQL-Editor-only, idempotent, and additive after 0005", () => {
    const header = rawMigration.split(/\r?\n/).slice(0, 4).join("\n");
    expect(header).not.toContain("supabase db push");
    expect(header).toContain("SQL Editor");
    expect(header).toContain("0005_capture_flows_public_sharing.sql");
    expect(migration).toContain("Idempotent");
    expect(migration).toContain("create table if not exists public.ebay_connections (");
    expect(migration).not.toMatch(/\b(drop table|delete from|truncate)\b/i);
  });

  it("defines the per-user/per-environment connection table columns and key", () => {
    const tableSql = migration.slice(
      migration.indexOf("create table if not exists public.ebay_connections"),
      migration.indexOf("primary key (user_id, environment)"),
    );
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
    expect(migration).toContain("primary key (user_id, environment)");
  });

  it("adds idempotent environment, status, state, and length constraints", () => {
    expect(migration).toContain(
      "alter table public.ebay_connections drop constraint if exists ebay_connections_environment_check; alter table public.ebay_connections add constraint ebay_connections_environment_check check (environment in ('sandbox', 'production'));",
    );
    expect(migration).toContain(
      "update public.ebay_connections set status = 'needs_setup' where status = 'pending_opt_in';",
    );
    expect(migration).toContain(
      "alter table public.ebay_connections add constraint ebay_connections_status_check check ( status in ( 'connected', 'needs_setup', 'reconnect_required', 'disconnected' ) );",
    );
    expect(migration).not.toContain("'pending_opt_in', 'needs_setup'");

    const stateConstraint = migration.slice(
      migration.indexOf("add constraint ebay_connections_state_check"),
      migration.indexOf(
        ";",
        migration.indexOf("add constraint ebay_connections_state_check"),
      ),
    );
    for (const clause of [
      "status <> 'disconnected'",
      "refresh_token_encrypted is not null",
      "ebay_user_id is not null",
      "connected_at is not null",
      "status = 'disconnected'",
      "refresh_token_encrypted is null",
      "disconnected_at is not null",
    ]) {
      expect(stateConstraint).toContain(clause);
    }
    expect(stateConstraint).not.toMatch(/ebay_username is not null/);

    const lengthConstraints: Array<[string, string]> = [
      [
        "ebay_connections_ebay_user_id_length_check",
        "check (ebay_user_id is null or char_length(ebay_user_id) between 1 and 128);",
      ],
      [
        "ebay_connections_ebay_username_length_check",
        "check (ebay_username is null or char_length(ebay_username) between 1 and 64);",
      ],
      [
        "ebay_connections_refresh_token_encrypted_length_check",
        "check ( refresh_token_encrypted is null or char_length(refresh_token_encrypted) between 1 and 8192 );",
      ],
      [
        "ebay_connections_fulfillment_policy_id_length_check",
        "check ( fulfillment_policy_id is null or char_length(fulfillment_policy_id) between 1 and 128 );",
      ],
      [
        "ebay_connections_free_shipping_fulfillment_policy_id_length_check",
        "check ( free_shipping_fulfillment_policy_id is null or char_length(free_shipping_fulfillment_policy_id) between 1 and 128 );",
      ],
      [
        "ebay_connections_payment_policy_id_length_check",
        "check ( payment_policy_id is null or char_length(payment_policy_id) between 1 and 128 );",
      ],
      [
        "ebay_connections_return_policy_id_length_check",
        "check ( return_policy_id is null or char_length(return_policy_id) between 1 and 128 );",
      ],
      [
        "ebay_connections_merchant_location_key_length_check",
        "check ( merchant_location_key is null or char_length(merchant_location_key) between 1 and 128 );",
      ],
      [
        "ebay_connections_merchant_location_name_length_check",
        "check ( merchant_location_name is null or char_length(merchant_location_name) between 1 and 256 );",
      ],
    ];
    for (const [name, check] of lengthConstraints) {
      expect(migration).toContain(
        `alter table public.ebay_connections drop constraint if exists ${name}; alter table public.ebay_connections add constraint ${name} ${check}`,
      );
    }
  });

  it("creates a partial unique index preventing duplicate active seller links per environment", () => {
    expect(migration).toContain(
      "create unique index if not exists ebay_connections_active_seller_idx on public.ebay_connections (environment, ebay_user_id) where status <> 'disconnected' and ebay_user_id is not null;",
    );
  });

  it("enables owner-only RLS, grants authenticated CRUD, and blocks anon access", () => {
    expect(migration).toContain(
      "alter table public.ebay_connections enable row level security;",
    );
    expect(migration).toContain(
      'drop policy if exists "ebay_connections_owner_all" on public.ebay_connections;',
    );
    expect(migration).toContain(
      'create policy "ebay_connections_owner_all" on public.ebay_connections for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);',
    );
    expect(migration).toContain(
      "revoke all on table public.ebay_connections from public;",
    );
    expect(migration).toContain("revoke all on table public.ebay_connections from anon;");
    expect(migration).toContain(
      "grant select, insert, update, delete on public.ebay_connections to authenticated;",
    );
    expect(migration).not.toMatch(/\bto\s+anon\b/i);
  });

  it("orders table, constraints, unique index, and RLS/grants safely", () => {
    const indexes = [
      "create table if not exists public.ebay_connections",
      "add constraint ebay_connections_state_check",
      "create unique index if not exists ebay_connections_active_seller_idx",
      "alter table public.ebay_connections enable row level security",
      "grant select, insert, update, delete on public.ebay_connections to authenticated",
    ].map((needle) => migration.indexOf(needle));
    expect(indexes.every((index) => index > -1)).toBe(true);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
  });
});

describe("eBay seller connections docs and env template (0006)", () => {
  it("documents 0006 in migration order across README, SETUP, and AGENTS", () => {
    for (const doc of ["README.md", "SETUP.md", "AGENTS.md"]) {
      const content = read(doc);
      expect(content, doc).toContain("0005_capture_flows_public_sharing.sql");
      expect(content, doc).toContain("0006_ebay_seller_connections.sql");
      expect(content.indexOf("0005_capture_flows_public_sharing.sql"), doc).toBeLessThan(
        content.indexOf("0006_ebay_seller_connections.sql"),
      );
      expect(content, doc).toContain("/ebay/callback");
    }
  });

  it("lists active-environment RuName and account deletion variables in .env.example", () => {
    const envExample = read(".env.example");
    for (const expected of [
      "EBAY_SANDBOX_RUNAME=",
      "EBAY_PRODUCTION_RUNAME=",
      "EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN=",
      "EBAY_ACCOUNT_DELETION_ENDPOINT=",
    ]) {
      expect(envExample).toContain(expected);
    }
  });
});

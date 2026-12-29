import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function compact(sql: string): string {
  return sql.replace(/\r?\n/g, "\n").replace(/\s+/g, " ").trim();
}

const initialMigration = read("supabase/migrations/0001_initial_schema.sql");
const normalizeMigration = compact(
  read("supabase/migrations/0004_normalize_legacy_live_only.sql"),
);
const rawPublicShareMigration = read(
  "supabase/migrations/0005_capture_flows_public_sharing.sql",
);
const publicShareMigration = compact(rawPublicShareMigration);

describe("live-only migration sequence", () => {
  it("keeps 0001 fresh installs SQL-Editor-only and free of demo_listed", () => {
    const header = initialMigration.split(/\r?\n/).slice(0, 4).join("\n");
    expect(header).not.toContain("supabase db push");
    expect(header).toContain("SQL Editor");
    expect(initialMigration).not.toContain("demo_listed");
    expect(initialMigration).toMatch(
      /check \(status in \('draft', 'analyzing', 'ready', 'listed', 'sold', 'archived'\)\)/,
    );
  });

  it("normalizes legacy demo rows before clearing docs and idempotently tightens the status constraint", () => {
    expect(normalizeMigration).toContain(
      "update public.items set status = 'ready' where status = 'demo_listed';",
    );
    expect(normalizeMigration).toContain(
      "set weight_oz = null, dimensions = null, fragile = false, shipping = null where jsonb_typeof(ai_analysis) = 'object'",
    );
    expect(normalizeMigration).toContain(
      "set listing_price_cents = null, target_price_cents = null where (",
    );

    const aiResetIndex = normalizeMigration.indexOf("set weight_oz = null");
    const priceResetIndex = normalizeMigration.indexOf("set listing_price_cents = null");
    expect(priceResetIndex).toBeGreaterThan(aiResetIndex);
    expect(aiResetIndex).toBeGreaterThan(-1);
    for (const column of [
      "ai_analysis",
      "research",
      "listing",
      "pricing",
      "publication",
    ]) {
      expect(normalizeMigration.indexOf(`set ${column} = null`)).toBeGreaterThan(
        priceResetIndex,
      );
    }

    for (const column of ["ai_analysis", "research", "listing", "pricing"]) {
      expect(normalizeMigration).toContain(
        `update public.items set ${column} = null where jsonb_typeof(${column}) = 'object'`,
      );
      expect(normalizeMigration).toContain(`coalesce(${column} ->> 'source', '')`);
      expect(normalizeMigration).toContain(`coalesce(${column} ->> 'demo', '')`);
    }
    expect(normalizeMigration).toContain("coalesce(pricing ->> 'researchSource', '')");
    expect(normalizeMigration).toContain(
      "set publication = null where jsonb_typeof(publication) = 'object'",
    );
    expect(normalizeMigration).toContain("publication ->> 'mode'");
    expect(normalizeMigration).toContain("publication ->> 'status'");
    expect(normalizeMigration).toContain("'demo_only'");

    expect(normalizeMigration).toContain(
      "alter table public.items drop constraint if exists items_status_check; alter table public.items add constraint items_status_check check (status in ('draft', 'analyzing', 'ready', 'listed', 'sold', 'archived'));",
    );
    expect(
      normalizeMigration.slice(
        normalizeMigration.indexOf("add constraint items_status_check"),
      ),
    ).not.toContain("demo_listed");
    expect(normalizeMigration).toContain("Idempotent");
  });

  it("documents 0004 and 0005 in migration order across README, SETUP, and AGENTS", () => {
    for (const doc of ["README.md", "SETUP.md", "AGENTS.md"]) {
      const content = read(doc);
      expect(content, doc).toContain("0004_normalize_legacy_live_only.sql");
      expect(content, doc).toContain("0005_capture_flows_public_sharing.sql");
      expect(content.indexOf("0004_normalize_legacy_live_only.sql"), doc).toBeLessThan(
        content.indexOf("0005_capture_flows_public_sharing.sql"),
      );
    }
  });
});

describe("public share migration (0005)", () => {
  it("is SQL-Editor-only and adds idempotent capture-flow, processing, and public-token fields", () => {
    const header = rawPublicShareMigration.split(/\r?\n/).slice(0, 4).join("\n");
    expect(header).not.toContain("supabase db push");
    expect(header).toContain("SQL Editor");
    expect(publicShareMigration).toContain("Idempotent");
    for (const column of [
      "capture_flow text not null default 'photo_only'",
      "condition_preference text not null default 'auto'",
      "stock_photos_enabled boolean not null default false",
      "auto_enhance boolean not null default true",
      "capture_hint text not null default ''",
      "processing_stage text",
      "processing_error text",
      "processing_warnings jsonb not null default '[]'::jsonb",
      "public_token uuid not null default gen_random_uuid()",
    ]) {
      expect(publicShareMigration).toContain(`add column if not exists ${column}`);
    }
    expect(publicShareMigration).toContain(
      "create unique index if not exists items_public_token_idx on public.items (public_token);",
    );
  });

  it("adds idempotent processing and capture constraints aligned with Zod", () => {
    const constraints: Array<[string, string]> = [
      [
        "items_processing_warnings_check",
        "check (jsonb_typeof(processing_warnings) = 'array')",
      ],
      ["items_capture_hint_length_check", "check (char_length(capture_hint) <= 240)"],
      [
        "items_processing_stage_length_check",
        "check (processing_stage is null or char_length(processing_stage) <= 40)",
      ],
      [
        "items_processing_error_length_check",
        "check (processing_error is null or char_length(processing_error) <= 1000)",
      ],
      [
        "items_capture_flow_check",
        "check (capture_flow in ('stock_photos', 'photo_only'))",
      ],
      [
        "items_condition_preference_check",
        "check (condition_preference in ('auto', 'new', 'used'))",
      ],
    ];
    for (const [name, check] of constraints) {
      expect(publicShareMigration).toContain(
        `alter table public.items drop constraint if exists ${name}; alter table public.items add constraint ${name} ${check};`,
      );
    }
  });

  it("adds the stock photo role and internal gallery-selection helper", () => {
    expect(publicShareMigration).toContain(
      "alter table public.photos drop constraint if exists photos_role_check; alter table public.photos add constraint photos_role_check check (role in ('original', 'enhanced', 'stock'));",
    );
    expect(publicShareMigration).toContain(
      "create or replace function public.public_share_gallery_photos(p_token uuid) returns table (",
    );
    expect(publicShareMigration).toContain(
      "revoke all on function public.public_share_gallery_photos(uuid) from public;",
    );
    expect(publicShareMigration).toContain(
      "revoke all on function public.public_share_gallery_photos(uuid) from anon, authenticated;",
    );
    expect(publicShareMigration).not.toMatch(
      /grant execute on function public\.public_share_gallery_photos/,
    );

    const helperSql = publicShareMigration.slice(
      publicShareMigration.indexOf("public_share_gallery_photos(p_token uuid)"),
      publicShareMigration.indexOf(
        "revoke all on function public.public_share_gallery_photos",
      ),
    );
    expect(helperSql).toContain("and i.status in ('ready', 'listed', 'sold')");
    expect(helperSql).toContain("where p.role = 'original'");
    expect(helperSql).toContain("where p.role = 'stock'");
    expect(helperSql).toContain("order by p.sort_order asc, p.created_at asc, p.id asc");
    expect(helperSql).toContain("where sr.rn <= 10");
    expect(helperSql).toContain("where sr.rn <= least(8, greatest(10 - sc.n, 0))");
    expect(helperSql).toContain("'stock'::text as kind");
    expect(helperSql).toContain("'user'::text as kind");
    expect(helperSql).toContain(
      "where e.role = 'enhanced' and e.parent_id = sb.id and e.item_id = sb.item_id order by e.created_at desc, e.id desc",
    );
    expect(helperSql).toContain("coalesce(enh.storage_path, sb.storage_path)");
    expect(helperSql).toContain(
      "order by sb.kind_group asc, sb.sort_order asc, sb.created_at asc, sb.id asc;",
    );
  });

  it("serves a sanitized, gallery-selected share RPC with no storage paths", () => {
    expect(publicShareMigration).toContain(
      "create or replace function public.get_public_item_share(p_token uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$",
    );
    expect(publicShareMigration).toContain(
      "where i.public_token = p_token and i.status in ('ready', 'listed', 'sold');",
    );
    expect(publicShareMigration).not.toContain("status <> 'analyzing'");
    expect(publicShareMigration).toContain(
      "revoke all on function public.get_public_item_share(uuid) from public;",
    );
    expect(publicShareMigration).toContain(
      "grant execute on function public.get_public_item_share(uuid) to anon, authenticated;",
    );

    const rpcSql = publicShareMigration.slice(
      publicShareMigration.indexOf(
        "create or replace function public.get_public_item_share",
      ),
      publicShareMigration.indexOf("revoke all on function public.get_public_item_share"),
    );
    for (const field of "title sku brand model category description status conditionGrade conditionScore conditionSummary defects quantity tags listing listingPriceCents currency createdAt updatedAt".split(
      " ",
    )) {
      expect(rpcSql).toContain(`'${field}'`);
    }
    for (const sensitive of "costBasisCents conditionNotes userId user_id location acquisitionSource targetPriceCents storagePath 'parentId' 'storage_path'".split(
      " ",
    )) {
      expect(rpcSql).not.toContain(sensitive);
    }
    expect(rpcSql).toContain(
      "jsonb_build_object( 'id', g.display_id, 'role', g.display_role, 'kind', g.kind, 'sortOrder', g.sort_order )",
    );
    expect(rpcSql).toContain("public.public_share_gallery_photos(p_token)");
    expect(publicShareMigration).not.toContain("'storagePath'");
  });

  it("resolves public photo storage paths only for selected gallery display photos", () => {
    expect(publicShareMigration).toContain(
      "create or replace function public.get_public_share_photo_path( p_token uuid, p_photo_id text ) returns text language sql stable security definer set search_path = public, pg_temp as $$",
    );
    const pathSql = publicShareMigration.slice(
      publicShareMigration.indexOf(
        "create or replace function public.get_public_share_photo_path",
      ),
      publicShareMigration.indexOf(
        "revoke all on function public.get_public_share_photo_path",
      ),
    );
    expect(pathSql).toContain("select g.display_storage_path");
    expect(pathSql).toContain("from public.public_share_gallery_photos(p_token) g");
    expect(pathSql).toContain("where g.display_id::text = p_photo_id");
    expect(publicShareMigration).toContain(
      "revoke all on function public.get_public_share_photo_path(uuid, text) from public;",
    );
    expect(publicShareMigration).toContain(
      "grant execute on function public.get_public_share_photo_path(uuid, text) to anon, authenticated;",
    );
  });

  it("guards public photo downloads with a finished-gallery storage allowlist and RLS policy", () => {
    expect(publicShareMigration).toContain(
      "create or replace function public.public_share_photo_allowed(p_name text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$",
    );
    const allowedSql = publicShareMigration.slice(
      publicShareMigration.indexOf(
        "create or replace function public.public_share_photo_allowed",
      ),
      publicShareMigration.indexOf(
        "revoke all on function public.public_share_photo_allowed",
      ),
    );
    expect(allowedSql).toContain(
      "from public.items i cross join lateral public.public_share_gallery_photos(i.public_token) g",
    );
    expect(allowedSql).toContain("where i.public_token is not null");
    expect(allowedSql).toContain("and i.status in ('ready', 'listed', 'sold')");
    expect(allowedSql).toContain("and g.display_storage_path = p_name");
    expect(allowedSql).not.toContain("p.storage_path = p_name");
    expect(allowedSql).not.toContain("<> 'analyzing'");
    expect(publicShareMigration).toContain(
      "revoke all on function public.public_share_photo_allowed(text) from public;",
    );
    expect(publicShareMigration).toContain(
      "grant execute on function public.public_share_photo_allowed(text) to anon, authenticated;",
    );
    expect(publicShareMigration).toContain(
      'drop policy if exists "item_photos_public_share_select" on storage.objects;',
    );
    expect(publicShareMigration).toContain(
      "create policy \"item_photos_public_share_select\" on storage.objects for select to anon, authenticated using ( bucket_id = 'item-photos' and public.public_share_photo_allowed(name) );",
    );
  });
});

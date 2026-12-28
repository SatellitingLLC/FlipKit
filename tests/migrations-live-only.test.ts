import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

const initialMigration = read("supabase/migrations/0001_initial_schema.sql");
const normalizeMigration = read(
  "supabase/migrations/0004_normalize_legacy_live_only.sql",
);
const publicShareMigration = read(
  "supabase/migrations/0005_capture_flows_public_sharing.sql",
);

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

  it("normalizes legacy demo rows and idempotently tightens the status constraint", () => {
    expect(normalizeMigration).toMatch(
      /update public\.items\s+set status = 'ready'\s+where status = 'demo_listed';/,
    );

    const aiResetSql =
      /update public\.items\s+set weight_oz = null,\s+dimensions = null,\s+fragile = false,\s+shipping = null\s+where jsonb_typeof\(ai_analysis\) = 'object'\s+and \(\s*lower\(coalesce\(ai_analysis ->> 'source', ''\)\) = 'demo'\s+or lower\(coalesce\(ai_analysis ->> 'demo', ''\)\) = 'true'\s*\);/;
    expect(normalizeMigration).toMatch(aiResetSql);
    expect(normalizeMigration).toMatch(
      /update public\.items\s+set listing_price_cents = null,\s+target_price_cents = null\s+where \(/,
    );
    expect(normalizeMigration).toMatch(
      /lower\(coalesce\(research ->> 'source', ''\)\) = 'demo'\s+or lower\(coalesce\(research ->> 'demo', ''\)\) = 'true'/,
    );
    expect(normalizeMigration).toMatch(
      /lower\(coalesce\(pricing ->> 'source', ''\)\) = 'demo'\s+or lower\(coalesce\(pricing ->> 'researchSource', ''\)\) = 'demo'\s+or lower\(coalesce\(pricing ->> 'demo', ''\)\) = 'true'/,
    );

    const aiResetIndex = normalizeMigration.search(aiResetSql);
    const priceResetIndex = normalizeMigration.indexOf("set listing_price_cents = null");
    expect(aiResetIndex).toBeGreaterThan(-1);
    expect(priceResetIndex).toBeGreaterThan(aiResetIndex);
    expect(normalizeMigration.indexOf("set ai_analysis = null")).toBeGreaterThan(
      priceResetIndex,
    );
    expect(normalizeMigration.indexOf("set research = null")).toBeGreaterThan(
      priceResetIndex,
    );
    expect(normalizeMigration.indexOf("set pricing = null")).toBeGreaterThan(
      priceResetIndex,
    );

    for (const column of ["ai_analysis", "research", "listing"]) {
      expect(normalizeMigration).toMatch(
        new RegExp(
          `update public\\.items\\s+set ${column} = null\\s+where jsonb_typeof\\(${column}\\) = 'object'`,
        ),
      );
      expect(normalizeMigration).toContain(`coalesce(${column} ->> 'source', '')`);
      expect(normalizeMigration).toContain(`coalesce(${column} ->> 'demo', '')`);
    }
    expect(normalizeMigration).toMatch(
      /update public\.items\s+set pricing = null\s+where jsonb_typeof\(pricing\) = 'object'\s+and \(\s*lower\(coalesce\(pricing ->> 'source', ''\)\) = 'demo'\s+or lower\(coalesce\(pricing ->> 'researchSource', ''\)\) = 'demo'\s+or lower\(coalesce\(pricing ->> 'demo', ''\)\) = 'true'\s*\);/,
    );
    expect(normalizeMigration).toMatch(
      /update public\.items\s+set publication = null\s+where jsonb_typeof\(publication\) = 'object'/,
    );
    expect(normalizeMigration).toContain("publication ->> 'mode'");
    expect(normalizeMigration).toContain("publication ->> 'status'");
    expect(normalizeMigration).toContain("'demo_only'");

    expect(normalizeMigration).toMatch(
      /alter table public\.items\s+drop constraint if exists items_status_check;/,
    );
    expect(normalizeMigration).toMatch(
      /alter table public\.items\s+add constraint items_status_check\s+check \(status in \('draft', 'analyzing', 'ready', 'listed', 'sold', 'archived'\)\);/,
    );
    const constraintSql = normalizeMigration.slice(
      normalizeMigration.indexOf("add constraint items_status_check"),
    );
    expect(constraintSql).not.toContain("demo_listed");
    expect(normalizeMigration).toContain("Idempotent");
  });

  it("documents 0004 in migration order across README, SETUP, and AGENTS", () => {
    for (const doc of ["README.md", "SETUP.md", "AGENTS.md"]) {
      const content = read(doc);
      expect(content, doc).toContain("0004_normalize_legacy_live_only.sql");
    }
  });
});

describe("public share migration (0005)", () => {
  it("documents 0005 in migration order across README, SETUP, and AGENTS", () => {
    for (const doc of ["README.md", "SETUP.md", "AGENTS.md"]) {
      const content = read(doc);
      expect(content, doc).toContain("0004_normalize_legacy_live_only.sql");
      expect(content, doc).toContain("0005_capture_flows_public_sharing.sql");
      expect(content.indexOf("0004_normalize_legacy_live_only.sql"), doc).toBeLessThan(
        content.indexOf("0005_capture_flows_public_sharing.sql"),
      );
    }
  });

  it("is SQL-Editor-only and adds idempotent capture-flow, processing, and public-token fields", () => {
    const header = publicShareMigration.split(/\r?\n/).slice(0, 4).join("\n");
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
    expect(publicShareMigration).toMatch(
      /create unique index if not exists items_public_token_idx on public\.items \(public_token\);/,
    );
  });

  it("adds idempotent processing-warning and processing field constraints aligned with Zod", () => {
    const constraints: Array<[string, RegExp]> = [
      [
        "items_processing_warnings_check",
        /check \(jsonb_typeof\(processing_warnings\) = 'array'\)/,
      ],
      ["items_capture_hint_length_check", /check \(char_length\(capture_hint\) <= 240\)/],
      [
        "items_processing_stage_length_check",
        /check \(processing_stage is null or char_length\(processing_stage\) <= 40\)/,
      ],
      [
        "items_processing_error_length_check",
        /check \(processing_error is null or char_length\(processing_error\) <= 1000\)/,
      ],
    ];
    for (const [name, checkPattern] of constraints) {
      expect(publicShareMigration).toMatch(
        new RegExp(
          `alter table public\\.items\\s+drop constraint if exists ${name};\\s+alter table public\\.items\\s+add constraint ${name}\\s+${checkPattern.source};`,
        ),
      );
    }
    expect(publicShareMigration).toMatch(
      /drop constraint if exists items_capture_flow_check;\s+alter table public\.items\s+add constraint items_capture_flow_check\s+check \(capture_flow in \('stock_photos', 'photo_only'\)\);/,
    );
    expect(publicShareMigration).toMatch(
      /drop constraint if exists items_condition_preference_check;\s+alter table public\.items\s+add constraint items_condition_preference_check\s+check \(condition_preference in \('auto', 'new', 'used'\)\);/,
    );
  });

  it("adds the stock photo role and internal gallery-selection helper", () => {
    expect(publicShareMigration).toMatch(
      /alter table public\.photos\s+drop constraint if exists photos_role_check;/,
    );
    expect(publicShareMigration).toMatch(
      /alter table public\.photos\s+add constraint photos_role_check\s+check \(role in \('original', 'enhanced', 'stock'\)\);/,
    );

    expect(publicShareMigration).toMatch(
      /create or replace function public\.public_share_gallery_photos\(p_token uuid\)\s+returns table \(/,
    );
    expect(publicShareMigration).toMatch(
      /revoke all on function public\.public_share_gallery_photos\(uuid\) from public;/,
    );
    expect(publicShareMigration).toMatch(
      /revoke all on function public\.public_share_gallery_photos\(uuid\) from anon, authenticated;/,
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
    expect(helperSql).toMatch(/seller_selected[\s\S]*where sr\.rn <= 10/);
    expect(helperSql).toContain("least(8, greatest(10 - sc.n, 0))");
    expect(helperSql).toContain("'stock'::text as kind");
    expect(helperSql).toContain("'user'::text as kind");
    expect(helperSql).toContain("e.role = 'enhanced'");
    expect(helperSql).toContain("e.parent_id = sb.id");
    expect(helperSql).toContain("e.item_id = sb.item_id");
    expect(helperSql).toContain("order by e.created_at desc, e.id desc");
    expect(helperSql).toContain("coalesce(enh.storage_path, sb.storage_path)");
    expect(helperSql).toContain(
      "order by sb.kind_group asc, sb.sort_order asc, sb.created_at asc, sb.id asc;",
    );
  });

  it("serves a sanitized, gallery-selected share RPC with no storage paths", () => {
    expect(publicShareMigration).toMatch(
      /create or replace function public\.get_public_item_share\(p_token uuid\)\s+returns jsonb\s+language sql\s+stable\s+security definer\s+set search_path = public, pg_temp\s+as \$\$/,
    );
    expect(publicShareMigration).toContain("where i.public_token = p_token");
    expect(publicShareMigration).toContain(
      "and i.status in ('ready', 'listed', 'sold');",
    );
    expect(publicShareMigration).not.toContain("status <> 'analyzing'");
    expect(publicShareMigration).toMatch(
      /revoke all on function public\.get_public_item_share\(uuid\) from public;/,
    );
    expect(publicShareMigration).toMatch(
      /grant execute on function public\.get_public_item_share\(uuid\) to anon, authenticated;/,
    );

    const rpcSql = publicShareMigration.slice(
      publicShareMigration.indexOf(
        "create or replace function public.get_public_item_share",
      ),
      publicShareMigration.indexOf("revoke all on function public.get_public_item_share"),
    );
    expect(rpcSql.length).toBeGreaterThan(0);
    for (const field of [
      "title",
      "sku",
      "brand",
      "model",
      "category",
      "description",
      "status",
      "conditionGrade",
      "conditionScore",
      "conditionSummary",
      "defects",
      "quantity",
      "tags",
      "listing",
      "listingPriceCents",
      "currency",
      "createdAt",
      "updatedAt",
    ]) {
      expect(rpcSql).toContain(`'${field}'`);
    }
    for (const sensitive of [
      "costBasisCents",
      "conditionNotes",
      "userId",
      "user_id",
      "location",
      "acquisitionSource",
      "targetPriceCents",
    ]) {
      expect(rpcSql).not.toContain(sensitive);
    }
    for (const photoField of [
      "'id', g.display_id",
      "'role', g.display_role",
      "'kind', g.kind",
      "'sortOrder', g.sort_order",
    ]) {
      expect(rpcSql).toContain(photoField);
    }
    expect(rpcSql).not.toContain("storagePath");
    expect(rpcSql).not.toContain("'parentId'");
    expect(rpcSql).not.toContain("'storage_path'");
    expect(rpcSql).toContain("public.public_share_gallery_photos(p_token)");
    expect(publicShareMigration).not.toContain("'storagePath'");
  });

  it("resolves public photo storage paths only for selected gallery display photos", () => {
    expect(publicShareMigration).toMatch(
      /create or replace function public\.get_public_share_photo_path\(\s*p_token uuid,\s*p_photo_id text\s*\)\s+returns text\s+language sql\s+stable\s+security definer\s+set search_path = public, pg_temp\s+as \$\$/,
    );
    const pathSql = publicShareMigration.slice(
      publicShareMigration.indexOf(
        "create or replace function public.get_public_share_photo_path",
      ),
      publicShareMigration.indexOf(
        "revoke all on function public.get_public_share_photo_path",
      ),
    );
    expect(pathSql).toContain("from public.public_share_gallery_photos(p_token) g");
    expect(pathSql).toContain("where g.display_id::text = p_photo_id");
    expect(pathSql).toContain("select g.display_storage_path");
    expect(publicShareMigration).toMatch(
      /revoke all on function public\.get_public_share_photo_path\(uuid, text\) from public;/,
    );
    expect(publicShareMigration).toMatch(
      /grant execute on function public\.get_public_share_photo_path\(uuid, text\) to anon, authenticated;/,
    );
  });

  it("guards public photo downloads with a finished-gallery storage allowlist and RLS policy", () => {
    expect(publicShareMigration).toMatch(
      /create or replace function public\.public_share_photo_allowed\(p_name text\)\s+returns boolean\s+language sql\s+stable\s+security definer\s+set search_path = public, pg_temp\s+as \$\$/,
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
      "from public.items i\n    cross join lateral public.public_share_gallery_photos(i.public_token) g",
    );
    expect(allowedSql).toContain("where i.public_token is not null");
    expect(allowedSql).toContain("and i.status in ('ready', 'listed', 'sold')");
    expect(allowedSql).toContain("and g.display_storage_path = p_name");
    expect(allowedSql).not.toContain("p.storage_path = p_name");
    expect(allowedSql).not.toContain("<> 'analyzing'");
    expect(publicShareMigration).toMatch(
      /revoke all on function public\.public_share_photo_allowed\(text\) from public;/,
    );
    expect(publicShareMigration).toMatch(
      /grant execute on function public\.public_share_photo_allowed\(text\) to anon, authenticated;/,
    );
    expect(publicShareMigration).toMatch(
      /drop policy if exists "item_photos_public_share_select" on storage\.objects;/,
    );
    expect(publicShareMigration).toMatch(
      /create policy "item_photos_public_share_select" on storage\.objects\s+for select to anon, authenticated\s+using \(\s*bucket_id = 'item-photos'\s+and public\.public_share_photo_allowed\(name\)\s*\);/,
    );
  });
});

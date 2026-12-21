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
      /update public\.items\s+set pricing = null\s+where jsonb_typeof\(pricing\) = 'object'/,
    );
    expect(normalizeMigration).toContain("pricing ->> 'researchSource'");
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

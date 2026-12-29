import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

function source(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

describe("frontend accessibility invariants", () => {
  it("keeps hidden file inputs out of the tab order", () => {
    const capture = source("src/app/(app)/inventory/new/page.tsx");
    expect(capture.match(/type="file"[\s\S]{0,200}?tabIndex=\{-1\}/g)?.length).toBe(2);
    const photos = source("src/features/inventory/components/photos-tab.tsx");
    expect(photos).toMatch(/type="file"[\s\S]{0,160}?tabIndex=\{-1\}/);
  });

  it("exposes non-color selection state on custom toggle groups", () => {
    const login = source("src/app/login/page.tsx");
    expect(login).toContain('aria-pressed={mode === "signin"}');
    expect(login).toContain('aria-pressed={mode === "signup"}');

    const workspace = source("src/features/inventory/components/item-workspace.tsx");
    expect(workspace).toContain('aria-label="Photo version"');
    expect(workspace).toContain("aria-pressed={showOriginal}");
    expect(workspace).toContain("aria-pressed={!showOriginal}");

    const pricing = source("src/features/inventory/components/pricing-tab.tsx");
    expect(pricing).toContain('aria-label="Pricing strategy"');
    expect(pricing).toContain("aria-pressed={active}");

    const capture = source("src/app/(app)/inventory/new/page.tsx");
    expect(capture).toContain("aria-pressed={hint === suggestion}");
  });

  it("keeps the capture live region mounted and the submit area busy-aware", () => {
    const capture = source("src/app/(app)/inventory/new/page.tsx");
    expect(capture).toContain('data-testid="capture-live-status"');
    expect(capture).toContain('role="status"');
    expect(capture).toContain('aria-live="polite"');
    expect(capture).toContain("aria-busy={submitting}");
    expect(capture).toContain('data-testid="capture-error"');
    expect(capture).toContain("errorRef.current?.focus()");
  });
});

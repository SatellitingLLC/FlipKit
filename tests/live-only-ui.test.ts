import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

function source(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

describe("live-only frontend invariants", () => {
  it("workspace provider has no demo provider wiring or demo eBay gateway", () => {
    const workspace = source("src/components/providers/workspace-provider.tsx");
    expect(workspace).not.toMatch(
      /demoAiAnalysisProvider|demoResearchProvider|demoListingGenerationProvider/,
    );
    expect(workspace).not.toMatch(
      /demoMarketplaceAdapter|DemoEbayGateway|clearDemoEbayStateForUser/,
    );
    expect(workspace).toContain("RemoteAiAnalysisProvider");
    expect(workspace).toContain("RemoteListingProvider");
    expect(workspace).toContain("RemoteMarketResearchProvider");
    expect(workspace).toContain("RemoteMarketplaceAdapter");
    expect(workspace).toContain("RemoteEbayGateway");
  });

  it("provider summary exposes live status only", () => {
    const summary = source("src/components/providers/provider-summary.ts");
    expect(summary).not.toMatch(/\.demo\b|Demo|getDemoProviderKeys|hasDemoProviders/);
    expect(summary).toContain("getProviderStatusLabel");
    expect(summary).toContain("getCaptureProviderStatus");
  });

  it("removes demo UI copy and branches from owned frontend screens", () => {
    const files = [
      "src/app/(app)/(home)/page.tsx",
      "src/app/(app)/inventory/page.tsx",
      "src/app/(app)/inventory/new/page.tsx",
      "src/app/(app)/settings/page.tsx",
      "src/app/login/page.tsx",
      "src/components/layout/app-shell.tsx",
      "src/features/inventory/components/item-workspace.tsx",
      "src/features/inventory/components/listing-tab.tsx",
      "src/features/inventory/components/overview-tab.tsx",
      "src/features/inventory/components/pricing-tab.tsx",
      "src/features/inventory/components/shipping-tab.tsx",
      "src/features/inventory/components/photos-tab.tsx",
    ];
    for (const file of files) {
      const text = source(file);
      expect(text, file).not.toMatch(
        /DemoNotice|Demo listed|demo publish|Demo marketplace|Demo analysis|Demo comps|clearDemoEbayStateForUser|Some demo providers/,
      );
    }
  });

  it("removes demo cleanup module, notice, samples assets, and proxy samples bypass", () => {
    expect(
      fs.existsSync(path.join(root, "src/features/settings/clear-demo-state.ts")),
    ).toBe(false);
    expect(source("src/components/ui/notice.tsx")).not.toMatch(
      /DemoNotice|FlaskConical|tone="demo"/,
    );
    expect(source("src/proxy.ts")).not.toContain("samples/");
    expect(fs.existsSync(path.join(root, "public/samples"))).toBe(false);
    expect(source("src/server/account.ts")).not.toContain("clearDemoEbayStateForUser");
    const ownedSources = [
      "src/app/(app)/(home)/page.tsx",
      "src/app/(app)/inventory/page.tsx",
      "src/app/(app)/inventory/new/page.tsx",
      "src/app/(app)/settings/page.tsx",
      "src/features/inventory/components/item-workspace.tsx",
      "src/features/inventory/components/listing-tab.tsx",
    ];
    for (const file of ownedSources) {
      expect(source(file), file).not.toContain("/samples/");
    }
  });
});

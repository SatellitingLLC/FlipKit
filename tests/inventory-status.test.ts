import { describe, expect, it } from "vitest";
import { inventoryStatusMeta, inventoryStatuses } from "@/features/inventory/types";
import { inventoryStatusSchema } from "@/lib/schemas";

describe("live-only inventory statuses", () => {
  it("does not expose a demo_listed status or metadata entry", () => {
    expect(inventoryStatuses).toEqual([
      "draft",
      "analyzing",
      "ready",
      "listed",
      "sold",
      "archived",
    ]);
    expect(Object.keys(inventoryStatusMeta)).not.toContain("demo_listed");
    expect(inventoryStatusSchema.safeParse("demo_listed").success).toBe(false);
  });
});

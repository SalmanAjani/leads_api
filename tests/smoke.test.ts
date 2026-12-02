import { describe, expect, it } from "vitest";

import { LEAD_SOURCES, LEAD_STATUSES } from "@/lib/validation/leads";

describe("test runner smoke check", () => {
  it("resolves TypeScript modules and path aliases in Node", () => {
    expect(LEAD_SOURCES).toContain("website");
    expect(LEAD_STATUSES).toContain("new");
  });
});

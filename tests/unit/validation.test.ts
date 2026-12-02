import { describe, expect, it } from "vitest";

import {
  createLeadSchema,
  isAllowedStatusTransition,
  LEAD_STATUSES,
  normalizeCanadianPhone,
  type LeadStatus,
} from "@/lib/validation/leads";

describe("createLeadSchema", () => {
  it("accepts a lead with all supported fields and trims/normalizes values", () => {
    const result = createLeadSchema.safeParse({
      name: "  Jane Doe  ",
      phone: "(416) 555-0123",
      email: "  jane@example.com  ",
      source: "website",
      budget: 850000,
      looking_for: "  2-bedroom condo in downtown Toronto  ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        name: "Jane Doe",
        phone: "+14165550123",
        email: "jane@example.com",
        source: "website",
        budget: 850000,
        looking_for: "2-bedroom condo in downtown Toronto",
      });
    }
  });

  it("accepts a lead with only required fields and omits optional fields", () => {
    const result = createLeadSchema.safeParse({
      name: "John Smith",
      phone: "604-555-0199",
      source: "referral",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        name: "John Smith",
        phone: "+16045550199",
        source: "referral",
      });
    }
  });

  it("rejects missing or blank required fields with structured Zod issues", () => {
    const result = createLeadSchema.safeParse({
      name: "   ",
      phone: "",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("name");
      expect(paths).toContain("phone");
      expect(paths).toContain("source");
    }
  });

  it("rejects an invalid email address", () => {
    const result = createLeadSchema.safeParse({
      name: "John Smith",
      phone: "4165550123",
      email: "not-an-email",
      source: "instagram",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["email"]);
    }
  });

  it("rejects a source outside the permitted enum", () => {
    const result = createLeadSchema.safeParse({
      name: "John Smith",
      phone: "4165550123",
      source: "tiktok",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["source"]);
    }
  });

  it("rejects negative budget and invalid budget types", () => {
    const negative = createLeadSchema.safeParse({
      name: "John Smith",
      phone: "4165550123",
      source: "facebook",
      budget: -100,
    });
    expect(negative.success).toBe(false);
    if (!negative.success) {
      expect(negative.error.issues[0]?.path).toEqual(["budget"]);
    }

    const wrongType = createLeadSchema.safeParse({
      name: "John Smith",
      phone: "4165550123",
      source: "phone",
      budget: "750000",
    });
    expect(wrongType.success).toBe(false);
    if (!wrongType.success) {
      expect(wrongType.error.issues[0]?.path).toEqual(["budget"]);
    }
  });

  it.each(["id", "status", "created_at", "updated_at", "unexpected_field"])(
    "rejects unsupported or server-managed field: %s",
    (field) => {
      const result = createLeadSchema.safeParse({
        name: "John Smith",
        phone: "4165550123",
        source: "website",
        [field]: "client-supplied-value",
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.length).toBeGreaterThan(0);
      }
    }
  );
});

describe("normalizeCanadianPhone", () => {
  it.each([
    ["(416) 555-0123", "+14165550123"],
    ["416-555-0123", "+14165550123"],
    ["416 555 0123", "+14165550123"],
    ["1-604-555-0199", "+16045550199"],
    ["+1 (514) 555-0100", "+15145550100"],
    ["6135550144", "+16135550144"],
  ])("normalizes valid Canadian number %s to %s", (input, expected) => {
    expect(normalizeCanadianPhone(input)).toBe(expected);
  });

  it.each(["", "   ", "123", "not-a-phone", "416-555-012"])(
    "rejects invalid phone number %j",
    (input) => {
      expect(normalizeCanadianPhone(input)).toBeNull();
    }
  );

  it.each(["+1 212-555-0123", "(212) 555-0199", "+44 20 7946 0958"])(
    "rejects non-Canadian phone number %s",
    (input) => {
      expect(normalizeCanadianPhone(input)).toBeNull();
    }
  );
});

describe("isAllowedStatusTransition", () => {
  it.each<[LeadStatus, LeadStatus]>([
    ["new", "contacted"],
    ["new", "closed_lost"],
    ["contacted", "qualified"],
    ["contacted", "closed_lost"],
    ["qualified", "closed_won"],
    ["qualified", "closed_lost"],
  ])("allows transition from %s to %s", (from, to) => {
    expect(isAllowedStatusTransition(from, to)).toBe(true);
  });

  it.each(LEAD_STATUSES)(
    "allows specifying the same status (%s) as a no-op",
    (status) => {
      expect(isAllowedStatusTransition(status, status)).toBe(true);
    }
  );

  it.each<[LeadStatus, LeadStatus]>([
    ["new", "qualified"],
    ["new", "closed_won"],
    ["contacted", "new"],
    ["contacted", "closed_won"],
    ["qualified", "new"],
    ["qualified", "contacted"],
    ["closed_won", "new"],
    ["closed_won", "contacted"],
    ["closed_won", "qualified"],
    ["closed_won", "closed_lost"],
    ["closed_lost", "new"],
    ["closed_lost", "contacted"],
    ["closed_lost", "qualified"],
    ["closed_lost", "closed_won"],
  ])("rejects transition from %s to %s", (from, to) => {
    expect(isAllowedStatusTransition(from, to)).toBe(false);
  });
});

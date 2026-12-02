import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: vi.fn(),
}));

import { GET } from "@/app/api/leads/route";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { encodeLeadCursor } from "@/lib/validation/leads";

const TEST_API_KEY = "integration-test-api-key";

interface LeadRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  source: "website" | "instagram" | "facebook" | "phone" | "referral";
  budget: number | null;
  looking_for: string | null;
  status: "new" | "contacted" | "qualified" | "closed_won" | "closed_lost";
  created_at: string;
  updated_at: string;
}

function makeLead(overrides: Partial<LeadRow> & { id: string; created_at: string }): LeadRow {
  return {
    name: "Test Lead",
    phone: "+14165550100",
    email: "lead@example.com",
    source: "website",
    budget: 600000,
    looking_for: "Condo",
    status: "new",
    updated_at: overrides.created_at,
    ...overrides,
  };
}

function makeGetRequest(queryString = "", apiKey?: string): Request {
  const headers: Record<string, string> = {};
  if (apiKey !== undefined) {
    headers["x-api-key"] = apiKey;
  }

  const url = queryString
    ? `http://localhost/api/leads?${queryString}`
    : "http://localhost/api/leads";

  return new Request(url, {
    method: "GET",
    headers,
  });
}

function createMockLeadsQuery(
  dataset: LeadRow[],
  dbError: { code: string; message: string; details?: string } | null = null
) {
  const calls = {
    select: [] as string[],
    order: [] as Array<{ column: string; ascending: boolean }>,
    limit: [] as number[],
    eq: [] as Array<{ column: string; value: string }>,
    or: [] as string[],
  };

  const filters: Array<{ column: keyof LeadRow; value: string }> = [];
  const orders: Array<{ column: keyof LeadRow; ascending: boolean }> = [];
  let limitCount: number | null = null;
  let orClause: string | null = null;

  const builder = {
    select(columns: string) {
      calls.select.push(columns);
      return builder;
    },
    order(column: keyof LeadRow, options?: { ascending?: boolean }) {
      const ascending = options?.ascending ?? true;
      calls.order.push({ column, ascending });
      orders.push({ column, ascending });
      return builder;
    },
    limit(count: number) {
      calls.limit.push(count);
      limitCount = count;
      return builder;
    },
    eq(column: keyof LeadRow, value: string) {
      calls.eq.push({ column, value });
      filters.push({ column, value });
      return builder;
    },
    or(clause: string) {
      calls.or.push(clause);
      orClause = clause;
      return builder;
    },
    then<TResult1 = { data: LeadRow[] | null; error: typeof dbError }>(
      onfulfilled?:
        | ((value: { data: LeadRow[] | null; error: typeof dbError }) => TResult1 | PromiseLike<TResult1>)
        | null
    ) {
      if (dbError) {
        return Promise.resolve({ data: null, error: dbError }).then(onfulfilled);
      }

      let rows = [...dataset];

      for (const f of filters) {
        rows = rows.filter((row) => row[f.column] === f.value);
      }

      if (orClause) {
        const match = orClause.match(
          /^created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)$/
        );
        if (match) {
          const cursorTime = Date.parse(match[1]);
          const cursorId = match[3];
          rows = rows.filter((row) => {
            const rowTime = Date.parse(row.created_at);
            return (
              rowTime < cursorTime ||
              (rowTime === cursorTime && row.id < cursorId)
            );
          });
        }
      }

      if (orders.length > 0) {
        rows.sort((a, b) => {
          for (const ord of orders) {
            const valA = String(a[ord.column]);
            const valB = String(b[ord.column]);
            if (valA !== valB) {
              const cmp = valA < valB ? -1 : 1;
              return ord.ascending ? cmp : -cmp;
            }
          }
          return 0;
        });
      }

      if (limitCount !== null) {
        rows = rows.slice(0, limitCount);
      }

      return Promise.resolve({ data: rows, error: null }).then(onfulfilled);
    },
  };

  return { builder, calls };
}

describe("GET /api/leads", () => {
  const originalApiKey = process.env.API_KEY;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    process.env.API_KEY = TEST_API_KEY;
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalApiKey === undefined) {
      delete process.env.API_KEY;
    } else {
      process.env.API_KEY = originalApiKey;
    }

    consoleErrorSpy.mockRestore();
    vi.clearAllMocks();
  });

  describe("authentication", () => {
    it("rejects missing API key with 401 without querying the database", async () => {
      const response = await GET(makeGetRequest());
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json).toEqual({ error: "Unauthorized" });
      expect(getSupabaseAdmin).not.toHaveBeenCalled();
    });

    it("rejects invalid API key with 401 without querying the database", async () => {
      const response = await GET(makeGetRequest("", "wrong-key"));
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json).toEqual({ error: "Unauthorized" });
      expect(getSupabaseAdmin).not.toHaveBeenCalled();
    });
  });

  describe("filtering", () => {
    const sampleLeads: LeadRow[] = [
      makeLead({
        id: "00000000-0000-4000-8000-000000000003",
        created_at: "2026-12-02T12:03:00.000Z",
        status: "qualified",
        source: "website",
      }),
      makeLead({
        id: "00000000-0000-4000-8000-000000000002",
        created_at: "2026-12-02T12:02:00.000Z",
        status: "qualified",
        source: "instagram",
      }),
      makeLead({
        id: "00000000-0000-4000-8000-000000000001",
        created_at: "2026-12-02T12:01:00.000Z",
        status: "new",
        source: "website",
      }),
    ];

    it("lists leads without filters using default limit 20", async () => {
      const { builder, calls } = createMockLeadsQuery(sampleLeads);
      const fromMock = vi.fn(() => builder);
      vi.mocked(getSupabaseAdmin).mockReturnValue({ from: fromMock } as never);

      const response = await GET(makeGetRequest("", TEST_API_KEY));
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        data: sampleLeads,
        pagination: {
          limit: 20,
          nextCursor: null,
        },
      });
      expect(fromMock).toHaveBeenCalledWith("leads");
      expect(calls.eq).toEqual([]);
      expect(calls.order).toEqual([
        { column: "created_at", ascending: false },
        { column: "id", ascending: false },
      ]);
      expect(calls.limit).toEqual([21]);
    });

    it("filters by status at the database query level", async () => {
      const { builder, calls } = createMockLeadsQuery(sampleLeads);
      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn(() => builder),
      } as never);

      const response = await GET(
        makeGetRequest("status=qualified", TEST_API_KEY)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(calls.eq).toEqual([{ column: "status", value: "qualified" }]);
      expect(json.data).toHaveLength(2);
      expect(
        json.data.every((lead: LeadRow) => lead.status === "qualified")
      ).toBe(true);
    });

    it("filters by source at the database query level", async () => {
      const { builder, calls } = createMockLeadsQuery(sampleLeads);
      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn(() => builder),
      } as never);

      const response = await GET(makeGetRequest("source=website", TEST_API_KEY));
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(calls.eq).toEqual([{ column: "source", value: "website" }]);
      expect(json.data).toHaveLength(2);
      expect(
        json.data.every((lead: LeadRow) => lead.source === "website")
      ).toBe(true);
    });

    it("combines status and source filters at the database query level", async () => {
      const { builder, calls } = createMockLeadsQuery(sampleLeads);
      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn(() => builder),
      } as never);

      const response = await GET(
        makeGetRequest("status=qualified&source=website", TEST_API_KEY)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(calls.eq).toEqual([
        { column: "status", value: "qualified" },
        { column: "source", value: "website" },
      ]);
      expect(json.data).toEqual([sampleLeads[0]]);
    });

    it.each(["status=pending", "source=tiktok"])(
      "rejects invalid filter %s with 422 without querying the database",
      async (query) => {
        const response = await GET(makeGetRequest(query, TEST_API_KEY));
        const json = await response.json();

        expect(response.status).toBe(422);
        expect(json.error).toBe("Validation failed");
        expect(getSupabaseAdmin).not.toHaveBeenCalled();
      }
    );

    it("returns 200 with empty data array and nextCursor null when no leads match", async () => {
      const { builder } = createMockLeadsQuery([]);
      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn(() => builder),
      } as never);

      const response = await GET(
        makeGetRequest("status=closed_won", TEST_API_KEY)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        data: [],
        pagination: {
          limit: 20,
          nextCursor: null,
        },
      });
    });
  });

  describe("pagination", () => {
    it("accepts limit=100 and fetches limit + 1 records", async () => {
      const { builder, calls } = createMockLeadsQuery([]);
      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn(() => builder),
      } as never);

      const response = await GET(makeGetRequest("limit=100", TEST_API_KEY));
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.pagination.limit).toBe(100);
      expect(calls.limit).toEqual([101]);
    });

    it.each(["limit=0", "limit=-1", "limit=101", "limit=1.5", "limit=abc", "limit="])(
      "rejects invalid limit %s with 422 without querying the database",
      async (query) => {
        const response = await GET(makeGetRequest(query, TEST_API_KEY));
        const json = await response.json();

        expect(response.status).toBe(422);
        expect(json.error).toBe("Validation failed");
        expect(getSupabaseAdmin).not.toHaveBeenCalled();
      }
    );

    it("paginates across multiple pages without repeating records, including identical timestamps", async () => {
      const sharedTimestamp = "2026-12-02T12:00:00.000Z";
      const leads: LeadRow[] = [
        makeLead({
          id: "00000000-0000-4000-8000-000000000005",
          name: "Lead 5",
          created_at: "2026-12-02T12:01:00.000Z",
        }),
        makeLead({
          id: "00000000-0000-4000-8000-000000000004",
          name: "Lead 4 (tie C)",
          created_at: sharedTimestamp,
        }),
        makeLead({
          id: "00000000-0000-4000-8000-000000000003",
          name: "Lead 3 (tie B)",
          created_at: sharedTimestamp,
        }),
        makeLead({
          id: "00000000-0000-4000-8000-000000000002",
          name: "Lead 2 (tie A)",
          created_at: sharedTimestamp,
        }),
        makeLead({
          id: "00000000-0000-4000-8000-000000000001",
          name: "Lead 1",
          created_at: "2026-12-02T11:59:00.000Z",
        }),
      ];

      vi.mocked(getSupabaseAdmin).mockImplementation(
        () =>
          ({
            from: () => createMockLeadsQuery(leads).builder,
          }) as never
      );

      // Page 1: limit=2 -> Lead 5, Lead 4
      const page1Res = await GET(makeGetRequest("limit=2", TEST_API_KEY));
      const page1 = await page1Res.json();
      expect(page1Res.status).toBe(200);
      expect(page1.data.map((l: LeadRow) => l.id)).toEqual([
        leads[0].id,
        leads[1].id,
      ]);
      expect(page1.pagination.limit).toBe(2);
      expect(page1.pagination.nextCursor).toEqual(expect.any(String));

      // Page 2: crosses identical timestamps -> Lead 3, Lead 2
      const page2Res = await GET(
        makeGetRequest(
          `limit=2&cursor=${encodeURIComponent(page1.pagination.nextCursor)}`,
          TEST_API_KEY
        )
      );
      const page2 = await page2Res.json();
      expect(page2Res.status).toBe(200);
      expect(page2.data.map((l: LeadRow) => l.id)).toEqual([
        leads[2].id,
        leads[3].id,
      ]);
      expect(page2.pagination.nextCursor).toEqual(expect.any(String));

      // Page 3 (final): Lead 1, nextCursor null
      const page3Res = await GET(
        makeGetRequest(
          `limit=2&cursor=${encodeURIComponent(page2.pagination.nextCursor)}`,
          TEST_API_KEY
        )
      );
      const page3 = await page3Res.json();
      expect(page3Res.status).toBe(200);
      expect(page3.data.map((l: LeadRow) => l.id)).toEqual([leads[4].id]);
      expect(page3.pagination).toEqual({
        limit: 2,
        nextCursor: null,
      });
    });

    it.each([
      "not-a-valid-cursor!",
      Buffer.from("not-json", "utf8").toString("base64url"),
      Buffer.from(JSON.stringify({ created_at: "2026-12-02T12:00:00.000Z" }), "utf8").toString("base64url"),
      Buffer.from(
        JSON.stringify({
          created_at: "not-a-date",
          id: "00000000-0000-4000-8000-000000000001",
        }),
        "utf8"
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({
          created_at: "2026-12-02T12:00:00.000Z",
          id: "not-a-uuid",
        }),
        "utf8"
      ).toString("base64url"),
      `${encodeLeadCursor({
        created_at: "2026-12-02T12:00:00.000Z",
        id: "00000000-0000-4000-8000-000000000001",
      })}==`,
    ])(
      "rejects malformed cursor %j with 422 without querying the database",
      async (badCursor) => {
        const response = await GET(
          makeGetRequest(`cursor=${encodeURIComponent(badCursor)}`, TEST_API_KEY)
        );
        const json = await response.json();

        expect(response.status).toBe(422);
        expect(json.error).toBe("Validation failed");
        expect(getSupabaseAdmin).not.toHaveBeenCalled();
      }
    );
  });

  describe("database errors", () => {
    it("returns generic 500 when Supabase query fails without leaking internals", async () => {
      const { builder } = createMockLeadsQuery([], {
        code: "42P01",
        message: 'relation "public.leads" does not exist',
        details: "Internal stack trace",
      });
      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn(() => builder),
      } as never);

      const response = await GET(makeGetRequest("", TEST_API_KEY));
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json).toEqual({ error: "Internal server error" });
      const serialized = JSON.stringify(json);
      expect(serialized).not.toContain("42P01");
      expect(serialized).not.toContain("relation");
      expect(serialized).not.toContain("Internal stack trace");
    });
  });
});

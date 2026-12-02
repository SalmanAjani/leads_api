import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: vi.fn(),
}));

import { GET } from "@/app/api/leads/[id]/route";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const TEST_API_KEY = "integration-test-api-key";
const VALID_LEAD_ID = "11111111-1111-4111-8111-111111111111";

function makeGetByIdRequest(id: string, apiKey?: string): Request {
  const headers: Record<string, string> = {};
  if (apiKey !== undefined) {
    headers["x-api-key"] = apiKey;
  }

  return new Request(`http://localhost/api/leads/${id}`, {
    method: "GET",
    headers,
  });
}

function makeContext(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

describe("GET /api/leads/[id]", () => {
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
    it("rejects missing API key with 401 without querying Supabase", async () => {
      const response = await GET(
        makeGetByIdRequest(VALID_LEAD_ID),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json).toEqual({ error: "Unauthorized" });
      expect(getSupabaseAdmin).not.toHaveBeenCalled();
    });

    it("rejects invalid API key with 401 without querying Supabase", async () => {
      const response = await GET(
        makeGetByIdRequest(VALID_LEAD_ID, "wrong-key"),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json).toEqual({ error: "Unauthorized" });
      expect(getSupabaseAdmin).not.toHaveBeenCalled();
    });
  });

  describe("successful retrieval", () => {
    const sampleLead = {
      id: VALID_LEAD_ID,
      name: "John Smith",
      phone: "+14165550123",
      email: "john@example.com",
      source: "website",
      budget: 750000,
      looking_for: "3-bedroom detached house",
      status: "contacted",
      created_at: "2026-12-01T12:00:00.000Z",
      updated_at: "2026-12-02T12:00:00.000Z",
    };

    it("returns 200 with lead details and notes ordered by created_at DESC, id DESC", async () => {
      const sampleNotes = [
        {
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          lead_id: VALID_LEAD_ID,
          content: "Second note (same timestamp, higher id)",
          created_at: "2026-12-02T10:00:00.000Z",
        },
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          lead_id: VALID_LEAD_ID,
          content: "First note (same timestamp, lower id)",
          created_at: "2026-12-02T10:00:00.000Z",
        },
      ];

      const maybeSingleMock = vi.fn().mockResolvedValue({
        data: sampleLead,
        error: null,
      });
      const leadsEqMock = vi.fn(() => ({ maybeSingle: maybeSingleMock }));
      const leadsSelectMock = vi.fn(() => ({ eq: leadsEqMock }));

      const notesResult = { data: sampleNotes, error: null };
      const notesOrderSecondMock = vi.fn().mockResolvedValue(notesResult);
      const notesOrderFirstMock = vi.fn(() => ({
        order: notesOrderSecondMock,
      }));
      const notesEqMock = vi.fn(() => ({ order: notesOrderFirstMock }));
      const notesSelectMock = vi.fn(() => ({ eq: notesEqMock }));

      const fromMock = vi.fn((table: string) => {
        if (table === "leads") {
          return { select: leadsSelectMock };
        }
        if (table === "lead_notes") {
          return { select: notesSelectMock };
        }
        throw new Error(`Unexpected table: ${table}`);
      });

      vi.mocked(getSupabaseAdmin).mockReturnValue({ from: fromMock } as never);

      const response = await GET(
        makeGetByIdRequest(VALID_LEAD_ID, TEST_API_KEY),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        data: {
          ...sampleLead,
          notes: sampleNotes,
        },
      });
      expect(leadsEqMock).toHaveBeenCalledWith("id", VALID_LEAD_ID);
      expect(notesEqMock).toHaveBeenCalledWith("lead_id", VALID_LEAD_ID);
      expect(notesOrderFirstMock).toHaveBeenCalledWith("created_at", {
        ascending: false,
      });
      expect(notesOrderSecondMock).toHaveBeenCalledWith("id", {
        ascending: false,
      });
    });

    it("returns 200 with an empty notes array when the lead has no notes", async () => {
      const maybeSingleMock = vi.fn().mockResolvedValue({
        data: sampleLead,
        error: null,
      });
      const leadsEqMock = vi.fn(() => ({ maybeSingle: maybeSingleMock }));
      const leadsSelectMock = vi.fn(() => ({ eq: leadsEqMock }));

      const notesOrderSecondMock = vi.fn().mockResolvedValue({
        data: [],
        error: null,
      });
      const notesOrderFirstMock = vi.fn(() => ({
        order: notesOrderSecondMock,
      }));
      const notesEqMock = vi.fn(() => ({ order: notesOrderFirstMock }));
      const notesSelectMock = vi.fn(() => ({ eq: notesEqMock }));

      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn((table: string) =>
          table === "leads"
            ? { select: leadsSelectMock }
            : { select: notesSelectMock }
        ),
      } as never);

      const response = await GET(
        makeGetByIdRequest(VALID_LEAD_ID, TEST_API_KEY),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        data: {
          ...sampleLead,
          notes: [],
        },
      });
    });
  });

  describe("ID validation and not found", () => {
    it.each(["not-a-uuid", "12345", "11111111-1111-1111-1111-11111111111"])(
      "returns 400 for malformed UUID %j without querying Supabase",
      async (badId) => {
        const response = await GET(
          makeGetByIdRequest(badId, TEST_API_KEY),
          makeContext(badId)
        );
        const json = await response.json();

        expect(response.status).toBe(400);
        expect(json).toEqual({ error: "Invalid lead ID" });
        expect(getSupabaseAdmin).not.toHaveBeenCalled();
      }
    );

    it("returns 404 for a valid UUID that does not exist", async () => {
      const maybeSingleMock = vi.fn().mockResolvedValue({
        data: null,
        error: null,
      });
      const leadsEqMock = vi.fn(() => ({ maybeSingle: maybeSingleMock }));
      const leadsSelectMock = vi.fn(() => ({ eq: leadsEqMock }));
      const fromMock = vi.fn(() => ({ select: leadsSelectMock }));

      vi.mocked(getSupabaseAdmin).mockReturnValue({ from: fromMock } as never);

      const response = await GET(
        makeGetByIdRequest(VALID_LEAD_ID, TEST_API_KEY),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(404);
      expect(json).toEqual({ error: "Lead not found" });
      expect(fromMock).toHaveBeenCalledTimes(1);
      expect(fromMock).toHaveBeenCalledWith("leads");
    });
  });

  describe("database errors", () => {
    it("returns generic 500 when fetching the lead fails", async () => {
      const maybeSingleMock = vi.fn().mockResolvedValue({
        data: null,
        error: {
          code: "08006",
          message: "connection failure to postgres host",
        },
      });
      const leadsEqMock = vi.fn(() => ({ maybeSingle: maybeSingleMock }));
      const leadsSelectMock = vi.fn(() => ({ eq: leadsEqMock }));

      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn(() => ({ select: leadsSelectMock })),
      } as never);

      const response = await GET(
        makeGetByIdRequest(VALID_LEAD_ID, TEST_API_KEY),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json).toEqual({ error: "Internal server error" });
      const serialized = JSON.stringify(json);
      expect(serialized).not.toContain("08006");
      expect(serialized).not.toContain("postgres");
    });

    it("returns generic 500 when fetching lead notes fails", async () => {
      const maybeSingleMock = vi.fn().mockResolvedValue({
        data: { id: VALID_LEAD_ID, name: "John Smith" },
        error: null,
      });
      const leadsEqMock = vi.fn(() => ({ maybeSingle: maybeSingleMock }));
      const leadsSelectMock = vi.fn(() => ({ eq: leadsEqMock }));

      const notesOrderSecondMock = vi.fn().mockResolvedValue({
        data: null,
        error: {
          code: "42P01",
          message: 'relation "public.lead_notes" does not exist',
        },
      });
      const notesOrderFirstMock = vi.fn(() => ({
        order: notesOrderSecondMock,
      }));
      const notesEqMock = vi.fn(() => ({ order: notesOrderFirstMock }));
      const notesSelectMock = vi.fn(() => ({ eq: notesEqMock }));

      vi.mocked(getSupabaseAdmin).mockReturnValue({
        from: vi.fn((table: string) =>
          table === "leads"
            ? { select: leadsSelectMock }
            : { select: notesSelectMock }
        ),
      } as never);

      const response = await GET(
        makeGetByIdRequest(VALID_LEAD_ID, TEST_API_KEY),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json).toEqual({ error: "Internal server error" });
      const serialized = JSON.stringify(json);
      expect(serialized).not.toContain("42P01");
      expect(serialized).not.toContain("lead_notes");
    });
  });
});

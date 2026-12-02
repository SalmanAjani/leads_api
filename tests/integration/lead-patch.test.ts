import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: vi.fn(),
}));

import { PATCH } from "@/app/api/leads/[id]/route";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { NOTE_MAX_LENGTH } from "@/lib/validation/leads";

const TEST_API_KEY = "integration-test-api-key";
const VALID_LEAD_ID = "11111111-1111-4111-8111-111111111111";

function makePatchRequest(id: string, body: string, apiKey?: string): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (apiKey !== undefined) {
    headers["x-api-key"] = apiKey;
  }

  return new Request(`http://localhost/api/leads/${id}`, {
    method: "PATCH",
    headers,
    body,
  });
}

function makeContext(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

describe("PATCH /api/leads/[id]", () => {
  const originalApiKey = process.env.API_KEY;
  let rpcMock: ReturnType<typeof vi.fn>;
  let fromMock: ReturnType<typeof vi.fn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  const baseLead = {
    id: VALID_LEAD_ID,
    name: "John Smith",
    phone: "+14165550123",
    email: "john@example.com",
    source: "website",
    budget: 750000,
    looking_for: "3-bedroom detached house",
    status: "new",
    created_at: "2026-12-01T12:00:00.000Z",
    updated_at: "2026-12-02T12:00:00.000Z",
  };

  beforeEach(() => {
    process.env.API_KEY = TEST_API_KEY;
    rpcMock = vi.fn();
    fromMock = vi.fn();

    vi.mocked(getSupabaseAdmin).mockReturnValue({
      rpc: rpcMock,
      from: fromMock,
    } as never);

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

  describe("authentication and ID validation", () => {
    it("rejects missing API key with 401 without calling the RPC", async () => {
      const response = await PATCH(
        makePatchRequest(VALID_LEAD_ID, JSON.stringify({ status: "contacted" })),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json).toEqual({ error: "Unauthorized" });
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("rejects invalid API key with 401 without calling the RPC", async () => {
      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ status: "contacted" }),
          "wrong-key"
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json).toEqual({ error: "Unauthorized" });
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("returns 400 for malformed UUID without calling the RPC", async () => {
      const response = await PATCH(
        makePatchRequest(
          "not-a-uuid",
          JSON.stringify({ status: "contacted" }),
          TEST_API_KEY
        ),
        makeContext("not-a-uuid")
      );
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json).toEqual({ error: "Invalid lead ID" });
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("returns 404 when the RPC reports lead not found (P0002)", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: { code: "P0002", message: "Lead not found" },
      });

      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ status: "contacted" }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(404);
      expect(json).toEqual({ error: "Lead not found" });
    });
  });

  describe("successful updates", () => {
    it("handles a status-only update via a single RPC call", async () => {
      const updatedLead = { ...baseLead, status: "contacted" };
      rpcMock.mockResolvedValue({
        data: { lead: updatedLead, note: null },
        error: null,
      });

      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ status: "contacted" }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        data: {
          ...updatedLead,
          note: null,
        },
      });
      expect(rpcMock).toHaveBeenCalledTimes(1);
      expect(rpcMock).toHaveBeenCalledWith("update_lead_with_note", {
        p_lead_id: VALID_LEAD_ID,
        p_status: "contacted",
        p_note: null,
      });
      expect(fromMock).not.toHaveBeenCalled();
    });

    it("handles a note-only update, trimming whitespace and returning the created note", async () => {
      const createdNote = {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        lead_id: VALID_LEAD_ID,
        content: "Called client; requested 3BR listings",
        created_at: "2026-12-02T13:00:00.000Z",
      };

      rpcMock.mockResolvedValue({
        data: { lead: baseLead, note: createdNote },
        error: null,
      });

      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ note: "  Called client; requested 3BR listings  " }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        data: {
          ...baseLead,
          note: createdNote,
        },
      });
      expect(rpcMock).toHaveBeenCalledTimes(1);
      expect(rpcMock).toHaveBeenCalledWith("update_lead_with_note", {
        p_lead_id: VALID_LEAD_ID,
        p_status: null,
        p_note: "Called client; requested 3BR listings",
      });
    });

    it("handles a combined status and note update atomically in a single RPC call", async () => {
      const updatedLead = { ...baseLead, status: "qualified" };
      const createdNote = {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        lead_id: VALID_LEAD_ID,
        content: "Pre-approved for $800k",
        created_at: "2026-12-02T14:00:00.000Z",
      };

      rpcMock.mockResolvedValue({
        data: { lead: updatedLead, note: createdNote },
        error: null,
      });

      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({
            status: "qualified",
            note: "Pre-approved for $800k",
          }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        data: {
          ...updatedLead,
          note: createdNote,
        },
      });
      expect(rpcMock).toHaveBeenCalledTimes(1);
      expect(rpcMock).toHaveBeenCalledWith("update_lead_with_note", {
        p_lead_id: VALID_LEAD_ID,
        p_status: "qualified",
        p_note: "Pre-approved for $800k",
      });
      expect(fromMock).not.toHaveBeenCalled();
    });

    it("supports repeated requests specifying the lead's current status as a no-op", async () => {
      rpcMock.mockResolvedValue({
        data: { lead: baseLead, note: null },
        error: null,
      });

      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ status: "new" }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.data.status).toBe("new");
      expect(json.data.note).toBeNull();
    });

    it("appends successive notes via the RPC without overwriting prior notes", async () => {
      const note1 = {
        id: "11111111-aaaa-4aaa-8aaa-111111111111",
        lead_id: VALID_LEAD_ID,
        content: "First follow-up",
        created_at: "2026-12-02T13:00:00.000Z",
      };
      const note2 = {
        id: "22222222-bbbb-4bbb-8bbb-222222222222",
        lead_id: VALID_LEAD_ID,
        content: "Second follow-up",
        created_at: "2026-12-02T14:00:00.000Z",
      };

      rpcMock
        .mockResolvedValueOnce({ data: { lead: baseLead, note: note1 }, error: null })
        .mockResolvedValueOnce({ data: { lead: baseLead, note: note2 }, error: null });

      const res1 = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ note: "First follow-up" }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const res2 = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ note: "Second follow-up" }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect((await res1.json()).data.note).toEqual(note1);
      expect((await res2.json()).data.note).toEqual(note2);
      expect(rpcMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("input validation", () => {
    it("returns 400 for malformed JSON without calling the RPC", async () => {
      const response = await PATCH(
        makePatchRequest(VALID_LEAD_ID, "{invalid-json", TEST_API_KEY),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json).toEqual({ error: "Invalid JSON body" });
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it.each([
      ["empty body", {}],
      ["invalid status", { status: "archived" }],
      ["unknown field", { name: "Updated Name" }],
      ["blank note", { note: "   " }],
      ["note exceeding max length", { note: "a".repeat(NOTE_MAX_LENGTH + 1) }],
    ])("rejects %s with 422 without calling the RPC", async (_label, payload) => {
      const response = await PATCH(
        makePatchRequest(VALID_LEAD_ID, JSON.stringify(payload), TEST_API_KEY),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(422);
      expect(json.error).toBe("Validation failed");
      expect(rpcMock).not.toHaveBeenCalled();
    });
  });

  describe("status-transition and database error mapping", () => {
    it("maps RPC invalid-transition error (P0422) to 422", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "P0422",
          message: "Invalid status transition from closed_won to new",
        },
      });

      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ status: "new", note: "Should roll back together" }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(422);
      expect(json).toEqual({ error: "Invalid status transition" });
    });

    it("maps unexpected RPC database errors to generic 500 without leaking internals", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "40001",
          message: "could not serialize access due to concurrent update",
          details: "Internal postgres lock info",
        },
      });

      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ status: "contacted" }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json).toEqual({ error: "Internal server error" });
      const serialized = JSON.stringify(json);
      expect(serialized).not.toContain("40001");
      expect(serialized).not.toContain("serialize");
      expect(serialized).not.toContain("Internal postgres lock info");
    });

    it("returns generic 500 when RPC returns an unexpected empty payload", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: null,
      });

      const response = await PATCH(
        makePatchRequest(
          VALID_LEAD_ID,
          JSON.stringify({ status: "contacted" }),
          TEST_API_KEY
        ),
        makeContext(VALID_LEAD_ID)
      );
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json).toEqual({ error: "Internal server error" });
    });
  });
});

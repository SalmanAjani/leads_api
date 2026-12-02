import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: vi.fn(),
}));

import { POST } from "@/app/api/leads/route";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const TEST_API_KEY = "integration-test-api-key";

function makeRequest(body: string, apiKey?: string): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (apiKey !== undefined) {
    headers["x-api-key"] = apiKey;
  }

  return new Request("http://localhost/api/leads", {
    method: "POST",
    headers,
    body,
  });
}

describe("POST /api/leads", () => {
  const originalApiKey = process.env.API_KEY;
  let singleMock: ReturnType<typeof vi.fn>;
  let selectMock: ReturnType<typeof vi.fn>;
  let insertMock: ReturnType<typeof vi.fn>;
  let fromMock: ReturnType<typeof vi.fn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    process.env.API_KEY = TEST_API_KEY;

    singleMock = vi.fn();
    selectMock = vi.fn(() => ({ single: singleMock }));
    insertMock = vi.fn(() => ({ select: selectMock }));
    fromMock = vi.fn(() => ({ insert: insertMock }));

    vi.mocked(getSupabaseAdmin).mockReturnValue({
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

  describe("successful creation", () => {
    it("creates a lead with normalized E.164 phone and returns 201", async () => {
      const createdLead = {
        id: "11111111-1111-4111-8111-111111111111",
        name: "John Smith",
        phone: "+14165550123",
        email: "john@example.com",
        source: "website",
        budget: 750000,
        looking_for: "3-bedroom detached house",
        status: "new",
        created_at: "2026-12-02T12:00:00.000Z",
        updated_at: "2026-12-02T12:00:00.000Z",
      };

      singleMock.mockResolvedValue({ data: createdLead, error: null });

      const request = makeRequest(
        JSON.stringify({
          name: "  John Smith  ",
          phone: "(416) 555-0123",
          email: "  john@example.com  ",
          source: "website",
          budget: 750000,
          looking_for: "  3-bedroom detached house  ",
        }),
        TEST_API_KEY
      );

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(201);
      expect(json).toEqual({ data: createdLead });
      expect(json.data.status).toBe("new");

      expect(fromMock).toHaveBeenCalledWith("leads");
      expect(insertMock).toHaveBeenCalledTimes(1);
      expect(insertMock).toHaveBeenCalledWith({
        name: "John Smith",
        phone: "+14165550123",
        email: "john@example.com",
        source: "website",
        budget: 750000,
        looking_for: "3-bedroom detached house",
      });
      expect(selectMock).toHaveBeenCalledWith("*");
      expect(singleMock).toHaveBeenCalledTimes(1);
    });

    it("inserts null for omitted optional fields", async () => {
      const createdLead = {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Jane Doe",
        phone: "+16045550199",
        email: null,
        source: "referral",
        budget: null,
        looking_for: null,
        status: "new",
        created_at: "2026-12-02T12:00:00.000Z",
        updated_at: "2026-12-02T12:00:00.000Z",
      };

      singleMock.mockResolvedValue({ data: createdLead, error: null });

      const request = makeRequest(
        JSON.stringify({
          name: "Jane Doe",
          phone: "604-555-0199",
          source: "referral",
        }),
        TEST_API_KEY
      );

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(201);
      expect(json).toEqual({ data: createdLead });
      expect(insertMock).toHaveBeenCalledWith({
        name: "Jane Doe",
        phone: "+16045550199",
        email: null,
        source: "referral",
        budget: null,
        looking_for: null,
      });
    });

    it.each([
      { id: "99999999-9999-4999-8999-999999999999" },
      { status: "qualified" },
      { created_at: "2020-01-01T00:00:00.000Z" },
      { updated_at: "2020-01-01T00:00:00.000Z" },
    ])(
      "rejects client-supplied server-managed field %j with 422",
      async (extraField) => {
        const request = makeRequest(
          JSON.stringify({
            name: "John Smith",
            phone: "416-555-0123",
            source: "website",
            ...extraField,
          }),
          TEST_API_KEY
        );

        const response = await POST(request);
        const json = await response.json();

        expect(response.status).toBe(422);
        expect(json.error).toBe("Validation failed");
        expect(getSupabaseAdmin).not.toHaveBeenCalled();
        expect(insertMock).not.toHaveBeenCalled();
      }
    );
  });

  describe("authentication", () => {
    it("rejects missing x-api-key with 401 without querying the database", async () => {
      const request = makeRequest(
        JSON.stringify({
          name: "John Smith",
          phone: "416-555-0123",
          source: "website",
        })
      );

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json).toEqual({ error: "Unauthorized" });
      expect(JSON.stringify(json)).not.toContain(TEST_API_KEY);
      expect(getSupabaseAdmin).not.toHaveBeenCalled();
      expect(insertMock).not.toHaveBeenCalled();
    });

    it("rejects invalid x-api-key with 401 without querying the database", async () => {
      const wrongKey = "wrong-api-key";
      const request = makeRequest(
        JSON.stringify({
          name: "John Smith",
          phone: "416-555-0123",
          source: "website",
        }),
        wrongKey
      );

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json).toEqual({ error: "Unauthorized" });
      expect(JSON.stringify(json)).not.toContain(TEST_API_KEY);
      expect(JSON.stringify(json)).not.toContain(wrongKey);
      expect(getSupabaseAdmin).not.toHaveBeenCalled();
      expect(insertMock).not.toHaveBeenCalled();
    });
  });

  describe("invalid requests", () => {
    it("returns 400 for malformed JSON without querying the database", async () => {
      const request = makeRequest("{not-valid-json", TEST_API_KEY);

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json).toEqual({ error: "Invalid JSON body" });
      expect(getSupabaseAdmin).not.toHaveBeenCalled();
      expect(insertMock).not.toHaveBeenCalled();
    });

    it("returns 422 when required fields are missing", async () => {
      const request = makeRequest(JSON.stringify({}), TEST_API_KEY);

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(422);
      expect(json.error).toBe("Validation failed");
      expect(Array.isArray(json.details)).toBe(true);
      const paths = json.details.map((d: { path: string }) => d.path);
      expect(paths).toEqual(expect.arrayContaining(["name", "phone", "source"]));
      expect(insertMock).not.toHaveBeenCalled();
    });

    it.each([
      {
        label: "invalid email",
        payload: {
          name: "John Smith",
          phone: "416-555-0123",
          email: "invalid-email",
          source: "website",
        },
        expectedPath: "email",
      },
      {
        label: "invalid source",
        payload: {
          name: "John Smith",
          phone: "416-555-0123",
          source: "tiktok",
        },
        expectedPath: "source",
      },
      {
        label: "non-Canadian phone number",
        payload: {
          name: "John Smith",
          phone: "+1 212-555-0123",
          source: "website",
        },
        expectedPath: "phone",
      },
      {
        label: "negative budget",
        payload: {
          name: "John Smith",
          phone: "416-555-0123",
          source: "website",
          budget: -500,
        },
        expectedPath: "budget",
      },
    ])(
      "returns 422 for $label without querying the database",
      async ({ payload, expectedPath }) => {
        const request = makeRequest(JSON.stringify(payload), TEST_API_KEY);

        const response = await POST(request);
        const json = await response.json();

        expect(response.status).toBe(422);
        expect(json.error).toBe("Validation failed");
        expect(
          json.details.some((d: { path: string }) => d.path === expectedPath)
        ).toBe(true);
        expect(getSupabaseAdmin).not.toHaveBeenCalled();
        expect(insertMock).not.toHaveBeenCalled();
      }
    );
  });

  describe("database errors", () => {
    it("returns 409 when unique index leads_active_phone_unique_idx is violated", async () => {
      singleMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "leads_active_phone_unique_idx"',
          details: "Key (phone)=(+14165550123) already exists.",
          hint: null,
        },
      });

      const request = makeRequest(
        JSON.stringify({
          name: "John Smith",
          phone: "(416) 555-0123",
          source: "website",
        }),
        TEST_API_KEY
      );

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(409);
      expect(json).toEqual({
        error: "An active lead with this phone number already exists",
      });
    });

    it("returns generic 500 for unrelated database errors without leaking details", async () => {
      singleMock.mockResolvedValue({
        data: null,
        error: {
          code: "42P01",
          message: 'relation "public.leads" does not exist',
          details: "Internal postgres stack detail",
          hint: null,
        },
      });

      const request = makeRequest(
        JSON.stringify({
          name: "John Smith",
          phone: "(416) 555-0123",
          source: "website",
        }),
        TEST_API_KEY
      );

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json).toEqual({ error: "Internal server error" });
      const serialized = JSON.stringify(json);
      expect(serialized).not.toContain("42P01");
      expect(serialized).not.toContain("relation");
      expect(serialized).not.toContain("Internal postgres stack detail");
    });

    it("returns generic 500 when Supabase client throws unexpectedly", async () => {
      vi.mocked(getSupabaseAdmin).mockImplementation(() => {
        throw new Error("Missing required environment variable: SUPABASE_URL");
      });

      const request = makeRequest(
        JSON.stringify({
          name: "John Smith",
          phone: "(416) 555-0123",
          source: "website",
        }),
        TEST_API_KEY
      );

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json).toEqual({ error: "Internal server error" });
      expect(JSON.stringify(json)).not.toContain("SUPABASE_URL");
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { requireApiKey } from "@/lib/auth";

describe("requireApiKey", () => {
  const originalApiKey = process.env.API_KEY;

  beforeEach(() => {
    process.env.API_KEY = "test-secret-api-key";
  });

  afterEach(() => {
    if (originalApiKey === undefined) {
      delete process.env.API_KEY;
    } else {
      process.env.API_KEY = originalApiKey;
    }
  });

  it("rejects requests missing the x-api-key header with 401", async () => {
    const request = new Request("http://localhost/api/leads");

    const response = requireApiKey(request);

    expect(response).not.toBeNull();
    expect(response?.status).toBe(401);
    const body = await response?.json();
    expect(body).toEqual({ error: "Unauthorized" });
    expect(JSON.stringify(body)).not.toContain("test-secret-api-key");
  });

  it("rejects requests with an empty x-api-key header with 401", async () => {
    const request = new Request("http://localhost/api/leads", {
      headers: { "x-api-key": "" },
    });

    const response = requireApiKey(request);

    expect(response?.status).toBe(401);
    expect(await response?.json()).toEqual({ error: "Unauthorized" });
  });

  it("rejects requests with an incorrect API key of different length with 401", async () => {
    const wrongKey = "wrong-key";
    const request = new Request("http://localhost/api/leads", {
      headers: { "x-api-key": wrongKey },
    });

    const response = requireApiKey(request);

    expect(response?.status).toBe(401);
    const body = await response?.json();
    expect(body).toEqual({ error: "Unauthorized" });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("test-secret-api-key");
    expect(serialized).not.toContain(wrongKey);
  });

  it("accepts requests with the matching x-api-key header", () => {
    const request = new Request("http://localhost/api/leads", {
      headers: { "x-api-key": "test-secret-api-key" },
    });

    const response = requireApiKey(request);

    expect(response).toBeNull();
  });

  it("fails closed with 500 when API_KEY is missing from server config", async () => {
    delete process.env.API_KEY;
    const providedKey = "client-provided-key";
    const request = new Request("http://localhost/api/leads", {
      headers: { "x-api-key": providedKey },
    });

    const response = requireApiKey(request);

    expect(response?.status).toBe(500);
    const body = await response?.json();
    expect(body).toEqual({ error: "Server configuration error" });
    expect(JSON.stringify(body)).not.toContain(providedKey);
  });

  it("fails closed with 500 when API_KEY is whitespace only", async () => {
    process.env.API_KEY = "   ";
    const request = new Request("http://localhost/api/leads", {
      headers: { "x-api-key": "   " },
    });

    const response = requireApiKey(request);

    expect(response?.status).toBe(500);
    expect(await response?.json()).toEqual({
      error: "Server configuration error",
    });
  });
});

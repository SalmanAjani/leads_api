import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

function safeEqual(a: string, b: string): boolean {
  const digestA = createHash("sha256").update(a, "utf8").digest();
  const digestB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

/**
 * Validates the incoming `x-api-key` header against `process.env.API_KEY`.
 * Returns `null` when authorized, or a `NextResponse` (401/500) to return early.
 */
export function requireApiKey(request: Request): NextResponse | null {
  const expectedApiKey = process.env.API_KEY?.trim();
  if (!expectedApiKey) {
    return NextResponse.json(
      { error: "Server configuration error" },
      { status: 500 }
    );
  }

  const providedApiKey = request.headers.get("x-api-key");
  if (!providedApiKey || !safeEqual(providedApiKey, expectedApiKey)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return null;
}

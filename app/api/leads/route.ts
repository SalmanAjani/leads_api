import { NextResponse } from "next/server";
import type { ZodError } from "zod";

import { requireApiKey } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import {
  createLeadSchema,
  encodeLeadCursor,
  listLeadsQuerySchema,
} from "@/lib/validation/leads";

const ACTIVE_PHONE_UNIQUE_INDEX = "leads_active_phone_unique_idx";

function validationErrorResponse(error: ZodError): NextResponse {
  return NextResponse.json(
    {
      error: "Validation failed",
      details: error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    },
    { status: 422 }
  );
}

function isDuplicateActiveLeadError(error: {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
}): boolean {
  if (error.code !== "23505") {
    return false;
  }

  const context = `${error.message ?? ""} ${error.details ?? ""} ${error.hint ?? ""}`;
  return context.includes(ACTIVE_PHONE_UNIQUE_INDEX);
}

export async function POST(request: Request): Promise<NextResponse> {
  const authError = requireApiKey(request);
  if (authError) {
    return authError;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createLeadSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("leads")
      .insert({
        name: parsed.data.name,
        phone: parsed.data.phone,
        email: parsed.data.email ?? null,
        source: parsed.data.source,
        budget: parsed.data.budget ?? null,
        looking_for: parsed.data.looking_for ?? null,
      })
      .select("*")
      .single();

    if (error) {
      if (isDuplicateActiveLeadError(error)) {
        return NextResponse.json(
          { error: "An active lead with this phone number already exists" },
          { status: 409 }
        );
      }

      console.error("POST /api/leads database error:", {
        code: error.code,
        message: error.message,
      });

      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }

    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    console.error(
      "POST /api/leads unexpected error:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  const authError = requireApiKey(request);
  if (authError) {
    return authError;
  }

  const { searchParams } = new URL(request.url);
  const rawQuery: Record<string, string | undefined> = {
    status: searchParams.get("status") ?? undefined,
    source: searchParams.get("source") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  };

  const parsed = listLeadsQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { status, source, limit, cursor } = parsed.data;

  try {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from("leads")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);

    if (status) {
      query = query.eq("status", status);
    }

    if (source) {
      query = query.eq("source", source);
    }

    if (cursor) {
      query = query.or(
        `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`
      );
    }

    const { data, error } = await query;

    if (error) {
      console.error("GET /api/leads database error:", {
        code: error.code,
        message: error.message,
      });

      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }

    const rows = data ?? [];
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const lastItem = items.at(-1);
    const nextCursor =
      hasMore && lastItem
        ? encodeLeadCursor({
            created_at: lastItem.created_at,
            id: lastItem.id,
          })
        : null;

    return NextResponse.json(
      {
        data: items,
        pagination: {
          limit,
          nextCursor,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error(
      "GET /api/leads unexpected error:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

import { NextResponse } from "next/server";

import { requireApiKey } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { createLeadSchema } from "@/lib/validation/leads";

const ACTIVE_PHONE_UNIQUE_INDEX = "leads_active_phone_unique_idx";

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
    return NextResponse.json(
      {
        error: "Validation failed",
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 422 }
    );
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

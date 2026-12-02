import { NextResponse } from "next/server";

import { requireApiKey } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { leadIdSchema, updateLeadSchema } from "@/lib/validation/leads";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = requireApiKey(request);
  if (authError) {
    return authError;
  }

  const { id } = await context.params;
  const parsedId = leadIdSchema.safeParse(id);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Invalid lead ID" }, { status: 400 });
  }

  try {
    const supabase = getSupabaseAdmin();

    const { data: lead, error: leadError } = await supabase
      .from("leads")
      .select("*")
      .eq("id", parsedId.data)
      .maybeSingle();

    if (leadError) {
      console.error("GET /api/leads/[id] lead query error:", {
        code: leadError.code,
        message: leadError.message,
      });
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }

    if (!lead) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const { data: notes, error: notesError } = await supabase
      .from("lead_notes")
      .select("*")
      .eq("lead_id", lead.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    if (notesError) {
      console.error("GET /api/leads/[id] notes query error:", {
        code: notesError.code,
        message: notesError.message,
      });
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        data: {
          ...lead,
          notes: notes ?? [],
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error(
      "GET /api/leads/[id] unexpected error:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = requireApiKey(request);
  if (authError) {
    return authError;
  }

  const { id } = await context.params;
  const parsedId = leadIdSchema.safeParse(id);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Invalid lead ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsedBody = updateLeadSchema.safeParse(body);
  if (!parsedBody.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        details: parsedBody.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 422 }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("update_lead_with_note", {
      p_lead_id: parsedId.data,
      p_status: parsedBody.data.status ?? null,
      p_note: parsedBody.data.note ?? null,
    });

    if (error) {
      if (error.code === "P0002") {
        return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      }

      if (error.code === "P0422") {
        return NextResponse.json(
          { error: "Invalid status transition" },
          { status: 422 }
        );
      }

      console.error("PATCH /api/leads/[id] rpc error:", {
        code: error.code,
        message: error.message,
      });
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }

    const result = data as {
      lead?: Record<string, unknown>;
      note?: Record<string, unknown> | null;
    } | null;

    if (!result?.lead) {
      console.error("PATCH /api/leads/[id] unexpected empty rpc result");
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        data: {
          ...result.lead,
          note: result.note ?? null,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error(
      "PATCH /api/leads/[id] unexpected error:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

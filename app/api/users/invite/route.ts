import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

// Admin-only invite flow. Verifies the caller is an admin in some org, then
// uses the service-role client to:
//   1. Create (or fetch) the auth user via auth.admin.inviteUserByEmail
//   2. Upsert a profile row in the caller's org with the requested role + name
//
// Realtime then broadcasts the new profile to every connected client in the
// org, so the admin's UI updates without a refresh and other admins see the
// change instantly.
//
// IMPORTANT: SUPABASE_SERVICE_ROLE_KEY must be set in the server env. It is
// NEVER exposed to the browser — this route runs only on the server.

export async function POST(req: Request) {
  const supa = createSupabaseServerClient();
  const { data: { user } } = await supa.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
  }

  const { data: caller } = await supa
    .from("profiles")
    .select("role, org_id")
    .eq("id", user.id)
    .single();

  if (caller?.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Admin only" }, { status: 403 });
  }
  if (!caller.org_id) {
    return NextResponse.json({ ok: false, error: "Caller has no org" }, { status: 500 });
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY not configured on the server" },
      { status: 503 },
    );
  }

  const body = await req.json().catch(() => null) as {
    full_name?: string;
    email?: string;
    role?: "admin" | "agent";
  } | null;

  if (!body?.email?.trim() || !body?.full_name?.trim()) {
    return NextResponse.json({ ok: false, error: "Email and name required" }, { status: 400 });
  }
  const role = body.role === "admin" ? "admin" : "agent";

  const svc = createSupabaseServiceClient();

  // 1. Invite — sends the welcome email and creates an auth user if one
  // doesn't already exist for this email.
  const origin = req.headers.get("origin") ?? "";
  const { data: invited, error: inviteErr } = await svc.auth.admin.inviteUserByEmail(
    body.email.trim(),
    origin ? { redirectTo: `${origin}/login` } : undefined,
  );

  // If the user already existed, inviteUserByEmail returns an error. Fall back
  // to listing users + adding them to this org instead of failing the request.
  let authUserId = invited?.user?.id ?? null;
  if (inviteErr && !authUserId) {
    // 422 = "user already exists" in Supabase auth. Look them up by email.
    const { data: existing } = await svc.auth.admin.listUsers();
    const match = existing?.users.find(
      (u) => u.email?.toLowerCase() === body.email!.trim().toLowerCase(),
    );
    if (!match) {
      return NextResponse.json(
        { ok: false, error: inviteErr.message || "Invite failed" },
        { status: 502 },
      );
    }
    authUserId = match.id;
  }
  if (!authUserId) {
    return NextResponse.json({ ok: false, error: "Could not resolve invited user id" }, { status: 502 });
  }

  // 2. Upsert profile row scoped to the admin's org.
  const profileRow = {
    id: authUserId,
    org_id: caller.org_id,
    full_name: body.full_name.trim(),
    email: body.email.trim(),
    role,
    active: true,
  };
  const { data: profile, error: profErr } = await svc
    .from("profiles")
    .upsert(profileRow)
    .select()
    .single();

  if (profErr) {
    return NextResponse.json({ ok: false, error: profErr.message }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    user: {
      id: profile.id,
      org_id: profile.org_id,
      full_name: profile.full_name,
      email: profile.email,
      role: profile.role,
      active: profile.active ?? true,
      created_at: profile.created_at,
    },
  });
}

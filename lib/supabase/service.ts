import { createClient } from "@supabase/supabase-js";

// Service-role Supabase client. Bypasses RLS — use ONLY in server routes that
// have already verified the caller (webhook signatures, signed-in user, etc.).
export function createSupabaseServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (!url || !key) throw new Error("Supabase service-role env vars missing");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

import { NextResponse, after, type NextRequest } from "next/server";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { triggerSync } from "@/lib/google";

// Google OAuth return. Stores the Google refresh token (server-only table) so
// the API can poll Calendar on the user's behalf, then kicks an initial sync.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  if (!code) return NextResponse.redirect(`${origin}/login?error=missing_code`);

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.session) {
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(error?.message ?? "auth")}`);
  }
  const { session, user } = data;
  const admin = supabaseAdmin();

  if (session.provider_refresh_token) {
    const { error: upErr } = await admin.from("google_accounts").upsert({
      user_id: user.id,
      google_email: user.email,
      refresh_token: session.provider_refresh_token,
      access_token: session.provider_token ?? null,
      access_token_expires_at: session.provider_token
        ? new Date(Date.now() + 50 * 60 * 1000).toISOString()
        : null,
      needs_reauth: false,
    });
    if (upErr) console.error("storing google tokens failed", upErr);
  } else {
    const { data: acct } = await admin.from("google_accounts").select("user_id").eq("user_id", user.id).maybeSingle();
    if (!acct) return NextResponse.redirect(`${origin}/login?error=no_refresh_token`);
  }

  after(() => triggerSync(user.id).catch((e) => console.error("initial sync failed", e)));
  return NextResponse.redirect(`${origin}/`);
}

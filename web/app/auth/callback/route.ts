import { NextResponse, type NextRequest } from "next/server";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { displayName, hasDiscord } from "@/lib/auth";

// Discord OAuth return (via Supabase Auth). Records the person in
// picalendar.users (new rows start unapproved) and sends them on.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error_description") ?? searchParams.get("error");
  if (!code) return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(oauthError ?? "missing_code")}`);

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(error?.message ?? "auth")}`);
  }
  if (!hasDiscord(data.user)) {
    await supabase.auth.signOut();
    return NextResponse.redirect(`${origin}/login?error=discord_required`);
  }

  // Insert or refresh email/name; approval flags are never touched here.
  const { error: upErr } = await supabaseAdmin().from("users").upsert(
    { id: data.user.id, email: data.user.email ?? null, name: displayName(data.user) },
    { onConflict: "id" },
  );
  if (upErr) console.error("users upsert failed", upErr);
  return NextResponse.redirect(`${origin}/`);
}

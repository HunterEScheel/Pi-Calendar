import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getSession, supabaseAdmin } from "@/lib/supabase/server";

const schema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/),
  name: z.string().trim().max(64).optional(),
  timezone: z.string().max(64).optional(),
});

// Binds a Pi showing a pairing code to the signed-in user.
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!session.canWrite) return NextResponse.json({ error: "Only admins can pair displays" }, { status: 403 });
  const { user } = session;
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Enter the 6-character code shown on the Pi." }, { status: 400 });
  const { code, name, timezone } = parsed.data;

  const { data, error } = await supabaseAdmin().from("devices")
    .update({
      user_id: user.id,
      pair_code: null,
      pair_expires_at: null,
      ...(name ? { name } : {}),
      ...(timezone ? { timezone } : {}),
    })
    .eq("pair_code", code)
    .is("user_id", null)
    .gt("pair_expires_at", new Date().toISOString())
    .select("id, name")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Code not found or expired. Restart pairing on the Pi." }, { status: 404 });
  return NextResponse.json(data);
}

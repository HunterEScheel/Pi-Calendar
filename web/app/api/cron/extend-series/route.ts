import { NextResponse, type NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { extendAllSeries } from "@/lib/events-server";

export const maxDuration = 300;

// Vercel Cron (vercel.json) calls this daily with "Authorization: Bearer $CRON_SECRET",
// extending recurring events so there are always ~2 years of occurrences ahead.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const result = await extendAllSeries(supabaseAdmin());
  return NextResponse.json(result);
}

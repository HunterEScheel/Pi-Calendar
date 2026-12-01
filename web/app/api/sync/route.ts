import { NextResponse } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { triggerSync } from "@/lib/google";

export const maxDuration = 60;

export async function POST() {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const result = await triggerSync(user.id);
  return NextResponse.json(result);
}

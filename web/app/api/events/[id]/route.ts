import { NextResponse, type NextRequest } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { deleteEvent, updateEvent } from "@/lib/google";
import { errorResponse, eventInputSchema } from "@/lib/api";

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/events/[id]">) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const { id } = await ctx.params;
    const input = eventInputSchema.partial().parse(await req.json());
    const newId = await updateEvent(user.id, id, input);
    return NextResponse.json({ id: newId });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/events/[id]">) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const { id } = await ctx.params;
    await deleteEvent(user.id, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}

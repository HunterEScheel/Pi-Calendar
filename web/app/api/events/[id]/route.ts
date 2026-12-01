import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/supabase/server";
import { deleteEvent, updateEvent } from "@/lib/events-server";
import { errorResponse, eventInputSchema, scopeSchema, unauthorized, forbidden } from "@/lib/api";

export const maxDuration = 30;

// ?scope=this (default) edits one occurrence; ?scope=all edits the whole series.
export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/events/[id]">) {
  const session = await getSession();
  if (!session) return unauthorized();
  if (!session.canWrite) return forbidden();
  try {
    const { id } = await ctx.params;
    const scope = scopeSchema.parse(req.nextUrl.searchParams.get("scope") ?? undefined);
    const input = eventInputSchema.parse(await req.json());
    const newId = await updateEvent(session.db, id, input, scope);
    return NextResponse.json({ id: newId });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/events/[id]">) {
  const session = await getSession();
  if (!session) return unauthorized();
  if (!session.canWrite) return forbidden();
  try {
    const { id } = await ctx.params;
    const scope = scopeSchema.parse(req.nextUrl.searchParams.get("scope") ?? undefined);
    await deleteEvent(session.db, id, scope);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import OpenAI from "openai";
import { z } from "zod";
import { getSession } from "@/lib/supabase/server";
import { runAssistant } from "@/lib/assistant";

export const maxDuration = 120;

const schema = z.object({
  timeZone: z.string().max(64),
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(8000) }))
    .min(1)
    .max(40),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.canRead) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
  const { timeZone, messages } = parsed.data;
  if (messages[messages.length - 1].role !== "user") {
    return NextResponse.json({ error: "last message must be from the user" }, { status: 400 });
  }

  try {
    const result = await runAssistant(session.db, session.user.id, session.canWrite, timeZone, messages);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof OpenAI.RateLimitError) {
      return NextResponse.json({ error: "The assistant is busy. Try again in a moment." }, { status: 429 });
    }
    if (e instanceof OpenAI.APIError) {
      console.error("openai error", e.status, e.message);
      return NextResponse.json({ error: "The assistant is unavailable right now." }, { status: 502 });
    }
    console.error(e);
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
  }
}

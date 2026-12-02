// Scheduling assistant (OpenAI). Approved users can ask; only admins' requests can create/change events.
import OpenAI from "openai";
import { z } from "zod";
import { caller, HttpError, json, serve } from "../_shared/http.ts";
import { runAssistant } from "../_shared/assistant.ts";

const schema = z.object({
  timeZone: z.string().max(64),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(8000) })).min(1).max(40),
});

serve(async (req) => {
  const c = await caller(req);
  if (!c.canRead) throw new HttpError(403, "Waiting for approval");
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw new HttpError(400, "invalid input");
  const { timeZone, messages } = parsed.data;
  if (messages[messages.length - 1].role !== "user") throw new HttpError(400, "last message must be from the user");
  try {
    return json(await runAssistant(c.db, c.userId, c.canWrite, timeZone, messages));
  } catch (e) {
    if (e instanceof OpenAI.RateLimitError) throw new HttpError(429, "The assistant is busy. Try again in a moment.");
    if (e instanceof OpenAI.APIError) {
      console.error("openai error", e.status, e.message);
      // Setup problems (bad key, model access, billing) are worth showing as-is.
      if (e.status && [401, 403, 404].includes(e.status)) {
        throw new HttpError(502, `OpenAI: ${e.message.replace(/^\d+\s*/, "")}`);
      }
      throw new HttpError(502, "The assistant is unavailable right now.");
    }
    throw e;
  }
});

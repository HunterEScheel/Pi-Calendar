import { userClient, type Db } from "./db.ts";

// Browser-called functions: CORS + caller authentication + access level.

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface Caller {
  db: Db;
  userId: string;
  canRead: boolean;
  canWrite: boolean;
}

/** Verifies the caller's Supabase JWT and loads their picalendar.users flags. */
export async function caller(req: Request): Promise<Caller> {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpError(401, "Not signed in");
  const db = userClient(jwt);
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, "Not signed in");
  const { data: p } = await db.from("users").select("is_approved, is_admin").eq("id", data.user.id).maybeSingle();
  const canWrite = Boolean(p?.is_admin);
  return { db, userId: data.user.id, canWrite, canRead: canWrite || Boolean(p?.is_approved) };
}

/** Wraps a handler with CORS preflight and error -> JSON mapping. */
export function serve(handler: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    try {
      return await handler(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: e instanceof Error ? e.message : "Unexpected error" }, 500);
    }
  });
}

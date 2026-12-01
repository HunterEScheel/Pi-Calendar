import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// deno-lint-ignore no-explicit-any
export type Db = SupabaseClient<any, any, any>;

const URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;

/** Client acting as the caller (their JWT), so RLS applies. Bound to the picalendar schema. */
export function userClient(jwt: string): Db {
  return createClient(URL, ANON, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: "picalendar" },
  });
}

export const PALETTE = ["#4285f4", "#f4511e", "#33b679", "#8e24aa", "#f6bf26", "#039be5", "#e67c73", "#0b8043", "#3f51b5", "#616161"];

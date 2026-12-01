import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { isAllowed } from "../auth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = SupabaseClient<any, any, any>;

/** Per-request client acting as the signed-in user (RLS applies), bound to the picalendar schema. */
export async function supabaseServer(): Promise<Db> {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      db: { schema: "picalendar" },
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet) => {
          try {
            toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Called from a Server Component: proxy.ts refreshes the session instead.
          }
        },
      },
    },
  );
}

/** The verified, allowed user plus a user-scoped client, or null. */
export async function getSession() {
  const db = await supabaseServer();
  const { data } = await db.auth.getUser();
  if (!data.user || !isAllowed(data.user)) return null;
  return { user: data.user, db };
}

/** Service-role client (bypasses RLS). Only for device pairing and the cron job. */
export function supabaseAdmin(): Db {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: "picalendar" },
  });
}

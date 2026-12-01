import { createClient, FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";

// This app's tables live in the `picalendar` schema of a shared Supabase project.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const supabase: SupabaseClient<any, any, any> = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  {
    db: { schema: "picalendar" },
    auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  },
);

/** Calls a picalendar edge function, turning error responses into thrown Errors with the server's message. */
export async function callFunction<T = unknown>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown> });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const j = await error.context.json().catch(() => null);
      throw new Error(j?.error ?? `Request failed (${error.context.status})`);
    }
    throw new Error(error.message);
  }
  return data as T;
}

export const supabaseConfigured = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY);

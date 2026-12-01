import type { User } from "@supabase/supabase-js";

// The Supabase project is shared with other apps, so auth.users holds people
// from those apps too. This app requires a Discord identity; picalendar.users
// then decides access (is_approved = read, is_admin = write).

export interface Profile {
  id: string;
  email: string | null;
  name: string | null;
  is_approved: boolean;
  is_admin: boolean;
}

export function hasDiscord(user: User | null): boolean {
  return Boolean(user?.identities?.some((i) => i.provider === "discord"));
}

export function displayName(user: User): string {
  const m = user.user_metadata ?? {};
  return m.custom_claims?.global_name ?? m.full_name ?? m.name ?? m.user_name ?? user.email ?? "You";
}

export const canRead = (p: Profile | null) => Boolean(p && (p.is_approved || p.is_admin));
export const canWrite = (p: Profile | null) => Boolean(p?.is_admin);

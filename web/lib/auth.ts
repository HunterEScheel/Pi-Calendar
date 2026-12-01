import type { User } from "@supabase/supabase-js";

// The Supabase project is shared with other apps, so auth.users holds people
// from those apps too. This app requires a Discord identity, optionally limited
// to an allowlist of Discord user ids (ALLOWED_DISCORD_IDS="123,456").

export function discordId(user: User): string | null {
  const ident = user.identities?.find((i) => i.provider === "discord");
  if (!ident) return null;
  const data = ident.identity_data ?? {};
  return String(data.provider_id ?? data.sub ?? ident.id);
}

export function isAllowed(user: User | null): boolean {
  if (!user) return false;
  const id = discordId(user);
  if (!id) return false;
  const list = (process.env.ALLOWED_DISCORD_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.length === 0 || list.includes(id);
}

export function displayName(user: User): string {
  const m = user.user_metadata ?? {};
  return m.custom_claims?.global_name ?? m.full_name ?? m.name ?? m.user_name ?? user.email ?? "You";
}

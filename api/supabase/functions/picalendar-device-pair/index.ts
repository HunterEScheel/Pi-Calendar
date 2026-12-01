// Pi pairing, step 1. The Pi generates a random secret locally and sends only
// its SHA-256 hash. We return a short code the user types into the website
// (Settings -> Devices), plus the broadcast channel the Pi should listen on.
// Once claimed, the Pi authenticates device-feed calls with the raw secret.
//
// POST { secret_hash: string(64 hex) } -> { device_id, pair_code, expires_at, channel, paired }

import { adminClient, json } from "../_shared/admin.ts";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const CODE_TTL_MS = 15 * 60 * 1000;

function makeCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  let secretHash: string;
  try {
    secretHash = String((await req.json()).secret_hash ?? "").toLowerCase();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  if (!/^[0-9a-f]{64}$/.test(secretHash)) return json({ error: "secret_hash must be 64 hex chars" }, 400);

  const db = adminClient();
  const { data: existing } = await db.from("devices")
    .select("id, user_id, channel").eq("secret_hash", secretHash).maybeSingle();

  if (existing?.user_id) {
    return json({ device_id: existing.id, channel: existing.channel, paired: true });
  }

  const expires = new Date(Date.now() + CODE_TTL_MS).toISOString();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = makeCode();
    const res = existing
      ? await db.from("devices").update({ pair_code: code, pair_expires_at: expires })
        .eq("id", existing.id).select("id, channel").single()
      : await db.from("devices").insert({ secret_hash: secretHash, pair_code: code, pair_expires_at: expires })
        .select("id, channel").single();
    if (!res.error) {
      return json({
        device_id: res.data.id,
        pair_code: code,
        expires_at: expires,
        channel: res.data.channel,
        paired: false,
      });
    }
    if (res.error.code !== "23505") return json({ error: res.error.message }, 500); // retry only on code collision
  }
  return json({ error: "could not allocate pair code" }, 500);
});

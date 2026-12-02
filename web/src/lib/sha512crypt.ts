// SHA-512 crypt ("$6$"), as used in /etc/shadow, so the SD-card installer can
// set the Pi's login password without writing it to the card in plain text.
// Implements Ulrich Drepper's spec with WebCrypto (works in browsers and Node 18+).

const ITOA64 = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const enc = new TextEncoder();

async function sha512(...parts: Uint8Array[]): Promise<Uint8Array> {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-512", buf));
}

/** `src` repeated/truncated to exactly n bytes. */
function stretch(src: Uint8Array, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = src[i % src.length];
  return out;
}

export function randomSalt(length = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => ITOA64[b % 64]).join("");
}

export async function sha512crypt(password: string, salt = randomSalt()): Promise<string> {
  const P = enc.encode(password);
  const S = enc.encode(salt.slice(0, 16));
  const rounds = 5000;

  const B = await sha512(P, S, P);
  const aParts: Uint8Array[] = [P, S, stretch(B, P.length)];
  for (let n = P.length; n > 0; n >>= 1) aParts.push(n & 1 ? B : P);
  let A = await sha512(...aParts);

  const DP = await sha512(...Array.from({ length: P.length }, () => P));
  const Pp = stretch(DP, P.length);
  const DS = await sha512(...Array.from({ length: 16 + A[0] }, () => S));
  const Sp = DS.slice(0, S.length);

  for (let i = 0; i < rounds; i++) {
    const parts: Uint8Array[] = [i & 1 ? Pp : A];
    if (i % 3) parts.push(Sp);
    if (i % 7) parts.push(Pp);
    parts.push(i & 1 ? A : Pp);
    A = await sha512(...parts);
  }

  const order = [
    [0, 21, 42], [22, 43, 1], [44, 2, 23], [3, 24, 45], [25, 46, 4], [47, 5, 26], [6, 27, 48],
    [28, 49, 7], [50, 8, 29], [9, 30, 51], [31, 52, 10], [53, 11, 32], [12, 33, 54], [34, 55, 13],
    [56, 14, 35], [15, 36, 57], [37, 58, 16], [59, 17, 38], [18, 39, 60], [40, 61, 19], [62, 20, 41],
  ];
  let out = "";
  const b64 = (w: number, n: number) => {
    for (let i = 0; i < n; i++, w >>= 6) out += ITOA64[w & 0x3f];
  };
  for (const [a, b, c] of order) b64((A[a] << 16) | (A[b] << 8) | A[c], 4);
  b64(A[63], 2);
  return `$6$${new TextDecoder().decode(S)}$${out}`;
}

// Who counts as the site's owner, for the private pages (/brand, /universe) and the
// universe's data. Two ways in, either is enough:
// - "Sign in with Google" at /login, with the one Google account named in OWNER_EMAIL
//   (set in Vercel, kept out of this public code). That gives the browser a signed pass
//   for 30 days: laptop, PC and phone each sign in once.
// - Being signed in to the editor (/keystatic) with the GitHub account that owns the repo.
//
// On your own computer with `npm run dev` the editor has no sign-in, so everything opens.

export const OWNER = "ishenalievi"; // the GitHub account that owns the repo
export const ACCESS = "keystatic-gh-access-token"; // set by Keystatic when you sign in, lasts about 8 hours
export const REFRESH = "keystatic-gh-refresh-token"; // lets Keystatic renew the sign-in without asking again

export const localEditor = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_KEYSTATIC_STORAGE !== "github";

// GitHub is asked once per sign-in every few minutes, not on every picture the universe loads.
// Only a fingerprint of the sign-in is kept, never the sign-in itself.
const known = new Map<string, number>();
const REMEMBER_MS = 5 * 60 * 1000;

async function fingerprint(token: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function isOwner(token: string) {
  const key = await fingerprint(token);
  const until = known.get(key);
  if (until && until > Date.now()) return true;
  try {
    const res = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "ishenaliev-site" },
      cache: "no-store",
    });
    if (!res.ok) return false;
    const user: { login?: unknown } = await res.json();
    const ok = typeof user.login === "string" && user.login.toLowerCase() === OWNER;
    if (ok) {
      if (known.size > 50) known.clear();
      known.set(key, Date.now() + REMEMBER_MS);
    }
    return ok;
  } catch {
    return false;
  }
}

// ---------- the Google sign-in's pass ----------

export const SESSION = "owner-session";
export const SESSION_DAYS = 30;

/** Google sign-in works once Vercel has its three settings. */
export const googleReady = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.OWNER_EMAIL);

const enc = new TextEncoder();
const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// The pass is signed with a key made from the Google app's secret, so there's no extra secret
// to look after. Making a new Google secret signs everyone out.
async function passKey() {
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!secret) return null;
  return crypto.subtle.importKey("raw", enc.encode(`owner-session:v1:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** A signed pass that says "this browser is the owner's" until it runs out. */
export async function makeSession() {
  const key = await passKey();
  if (!key) throw new Error("Google sign-in isn't set up");
  const body = b64url(enc.encode(JSON.stringify({ v: 1, until: Date.now() + SESSION_DAYS * 86_400_000 })));
  const sig = b64url(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return `${body}.${sig}`;
}

export async function checkSession(pass: string | undefined) {
  if (!pass || pass.length > 400) return false;
  const [body, sig] = pass.split(".");
  const key = await passKey();
  if (!key || !body || !sig) return false;
  try {
    if (!(await crypto.subtle.verify("HMAC", key, unb64url(sig), enc.encode(body)))) return false;
    const data: { v?: unknown; until?: unknown } = JSON.parse(new TextDecoder().decode(unb64url(body)));
    return data.v === 1 && typeof data.until === "number" && data.until > Date.now();
  } catch {
    return false;
  }
}

export const passCookie = (value: string, maxAge: number) => ({
  name: SESSION,
  value,
  maxAge,
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
});

/** Where a sign-in may send you back to: the private pages only, never another site. */
export const safeNext = (next: string | null | undefined) =>
  next && /^\/(universe|brand)(\/[\w\-./]*)?$/.test(next) && !next.includes("..") ? next : "/universe";

type WithCookies = { cookies: { get(name: string): { value: string } | undefined } };

/** True when the request comes from the owner (or from `npm run dev` on your own computer). */
export async function fromOwner(req: WithCookies) {
  if (localEditor) return true;
  if (await checkSession(req.cookies.get(SESSION)?.value)) return true;
  const token = req.cookies.get(ACCESS)?.value;
  return !!token && (await isOwner(token));
}

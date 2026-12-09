// Who counts as the site's owner, for the private pages (/brand, /universe) and the
// universe's data. The owner is whoever is signed in to the editor (/keystatic) with
// the GitHub account that owns the repo.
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

type WithCookies = { cookies: { get(name: string): { value: string } | undefined } };

/** True when the request comes from the owner (or from `npm run dev` on your own computer). */
export async function fromOwner(req: WithCookies) {
  if (localEditor) return true;
  const token = req.cookies.get(ACCESS)?.value;
  return !!token && (await isOwner(token));
}

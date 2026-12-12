// Keeps the private pages private: /brand (the brand booklet) and /universe (the visual
// universe). Only the site's owner gets in: signed in with Google at /login, or signed in to
// the editor (/keystatic) with GitHub. See lib/owner.ts.
// Everyone else: /universe shows the sign-in card, /brand shows "page not found".
// The universe's data (/api/universe/…) checks the same sign-ins itself.
//
// On your own computer with `npm run dev` the editor has no sign-in, so the pages just open.

import { NextResponse, type NextRequest } from "next/server";
import { ACCESS, REFRESH, SESSION, checkSession, isOwner, localEditor } from "@/lib/owner";

const RENEWING = "private-renewing"; // stops a renew → come back → renew loop if cookies are blocked

/** Shows the normal 404 page, as if the page didn't exist. */
const notFound = (req: NextRequest) => NextResponse.rewrite(new URL("/_private", req.url));

/** Not signed in: the universe asks you to sign in, the brand booklet pretends not to exist. */
const turnAway = (req: NextRequest) => {
  if (!req.nextUrl.pathname.startsWith("/universe")) return notFound(req);
  const login = new URL("/login", req.url);
  login.searchParams.set("next", req.nextUrl.pathname);
  return NextResponse.redirect(login);
};

const letIn = () => {
  const res = NextResponse.next();
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
};

export async function proxy(req: NextRequest) {
  if (localEditor) return NextResponse.next();

  if (await checkSession(req.cookies.get(SESSION)?.value)) return letIn();

  const token = req.cookies.get(ACCESS)?.value;
  if (token) return (await isOwner(token)) ? letIn() : turnAway(req);

  // Signed in to the editor before, but the 8-hour sign-in ran out: renew it the same way the editor does, then come back.
  if (req.cookies.has(REFRESH) && !req.cookies.has(RENEWING)) {
    const renewed = await fetch(new URL("/api/keystatic/github/refresh-token", req.url), {
      method: "POST",
      headers: { cookie: req.headers.get("cookie") ?? "" },
    }).catch(() => null);
    if (renewed?.ok) {
      const back = NextResponse.redirect(req.nextUrl);
      const page = `/${req.nextUrl.pathname.split("/")[1]}`; // /brand or /universe
      back.cookies.set(RENEWING, "1", { maxAge: 20, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: page });
      // after cookies.set, which rewrites the Set-Cookie headers it knows about
      for (const c of renewed.headers.getSetCookie()) back.headers.append("Set-Cookie", c);
      return back;
    }
  }

  return turnAway(req);
}

export const config = {
  matcher: ["/brand", "/brand/:path*", "/universe", "/universe/:path*"],
};

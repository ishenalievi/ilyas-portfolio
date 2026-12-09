// Keeps the private pages private: /brand (the brand booklet) and /universe (the visual
// universe). Only the site's owner, signed in to the editor (/keystatic) with GitHub, can
// open them. Everyone else gets "page not found".
// The universe's data (/api/universe/…) checks the same sign-in itself, in lib/owner.ts.
//
// On your own computer with `npm run dev` the editor has no sign-in, so the pages just open.

import { NextResponse, type NextRequest } from "next/server";
import { ACCESS, REFRESH, isOwner, localEditor } from "@/lib/owner";

const RENEWING = "private-renewing"; // stops a renew → come back → renew loop if cookies are blocked

/** Shows the normal 404 page, as if the page didn't exist. */
const notFound = (req: NextRequest) => NextResponse.rewrite(new URL("/_private", req.url));

export async function proxy(req: NextRequest) {
  if (localEditor) return NextResponse.next();

  const token = req.cookies.get(ACCESS)?.value;
  if (token) {
    if (!(await isOwner(token))) return notFound(req);
    const res = NextResponse.next();
    res.headers.set("Cache-Control", "private, no-store");
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }

  // Signed in before, but the 8-hour sign-in ran out: renew it the same way the editor does, then come back.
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

  return notFound(req);
}

export const config = {
  matcher: ["/brand", "/brand/:path*", "/universe", "/universe/:path*"],
};

import { NextResponse, type NextRequest } from "next/server";
import { STATE, STATE_PATH, callbackUrl, idTokenClaims } from "@/lib/google-auth";
import { SESSION_DAYS, googleReady, makeSession, passCookie, safeNext } from "@/lib/owner";

// Step 2 of "Sign in with Google": Google sends you back here with a code. The server trades
// it with Google for who you are (straight from Google, over HTTPS, with the app's secret),
// and only OWNER_EMAIL gets the 30-day pass. Anyone else goes back to the sign-in card.

export async function GET(req: NextRequest) {
  const saved = req.cookies.get(STATE)?.value?.split("~") ?? [];
  const [state, verifier] = saved;
  const next = safeNext(saved[2] ? decodeURIComponent(saved[2]) : null);
  const done = (to: URL) => {
    const res = NextResponse.redirect(to);
    res.cookies.set({ name: STATE, value: "", maxAge: 0, path: STATE_PATH });
    res.headers.set("Cache-Control", "no-store");
    return res;
  };
  const login = (error: string) => done(new URL(`/login?error=${error}&next=${encodeURIComponent(next)}`, req.url));

  const params = req.nextUrl.searchParams;
  if (params.get("error")) return login("cancelled");
  const code = params.get("code");
  const redirectUri = callbackUrl(req);
  if (!googleReady() || !redirectUri) return login("setup");
  if (!code || !state || !verifier || params.get("state") !== state) return login("failed");

  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!,
        client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }),
      cache: "no-store",
    });
    if (!res.ok) return login("failed");
    const { id_token: idToken }: { id_token?: unknown } = await res.json();
    const who = typeof idToken === "string" ? idTokenClaims(idToken) : null;
    const owner = process.env.OWNER_EMAIL!.trim().toLowerCase();
    const ok =
      !!who &&
      (who.iss === "https://accounts.google.com" || who.iss === "accounts.google.com") &&
      who.aud === process.env.GOOGLE_CLIENT_ID &&
      typeof who.exp === "number" &&
      who.exp * 1000 > Date.now() &&
      who.email_verified === true &&
      typeof who.email === "string" &&
      who.email.toLowerCase() === owner;
    if (!ok) return login("account");

    const back = done(new URL(next, req.url));
    back.cookies.set(passCookie(await makeSession(), SESSION_DAYS * 86_400));
    return back;
  } catch {
    return login("failed");
  }
}

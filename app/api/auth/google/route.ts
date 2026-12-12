import { NextResponse, type NextRequest } from "next/server";
import { STATE, STATE_PATH, callbackUrl, challengeFor, randomCode } from "@/lib/google-auth";
import { googleReady, safeNext } from "@/lib/owner";

// Step 1 of "Sign in with Google": off to Google's account picker, with a one-time code
// (kept in a cookie) so the answer can only come back to this browser's sign-in.

export async function GET(req: NextRequest) {
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  const login = (error: string) => NextResponse.redirect(new URL(`/login?error=${error}&next=${encodeURIComponent(next)}`, req.url));
  if (!googleReady()) return login("setup");
  const redirectUri = callbackUrl(req);
  if (!redirectUri) return login("address");

  const state = randomCode(24);
  const verifier = randomCode(48);
  const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  google.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state,
    code_challenge: await challengeFor(verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();

  const res = NextResponse.redirect(google);
  res.cookies.set({
    name: STATE,
    value: [state, verifier, encodeURIComponent(next)].join("~"), // none of the three can contain ~
    maxAge: 600,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: STATE_PATH,
  });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

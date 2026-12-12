// "Sign in with Google" for the owner's private pages, done by hand (no sign-in library):
// /api/auth/google sends you to Google with a one-time check code, Google sends you back to
// /api/auth/google/callback, which asks Google who you are and lets in only OWNER_EMAIL.
//
// Settings, in Vercel (and .env to try it on your own computer):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET — from the Google Cloud project's OAuth client
//   OWNER_EMAIL — the one Google account allowed in

import "server-only";
import type { NextRequest } from "next/server";

/** Short-lived cookie that ties Google's answer to the sign-in this browser started. */
export const STATE = "owner-google";
export const STATE_PATH = "/api/auth/google";

// Addresses Google may send you back to. Each one must also be listed in the Google OAuth client.
const HOSTS = ["ishenaliev.vercel.app", "www.ishenalievi.com", "ishenalievi.com", "localhost:3000", "127.0.0.1:3000"];

export function callbackUrl(req: NextRequest) {
  const { host, protocol } = req.nextUrl;
  if (!HOSTS.includes(host)) return null;
  const local = host.startsWith("localhost") || host.startsWith("127.0.0.1");
  return `${local ? protocol : "https:"}//${host}/api/auth/google/callback`;
}

export const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export const randomCode = (bytes: number) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

export async function challengeFor(verifier: string) {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

/** Reads the part of Google's answer that says who signed in. */
export function idTokenClaims(idToken: string): Record<string, unknown> | null {
  const part = idToken.split(".")[1];
  if (!part) return null;
  try {
    const json = new TextDecoder().decode(Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
    const claims: unknown = JSON.parse(json);
    return claims && typeof claims === "object" ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

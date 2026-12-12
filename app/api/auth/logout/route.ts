import { NextResponse, type NextRequest } from "next/server";
import { passCookie } from "@/lib/owner";

// "Sign out" in the universe: forgets the Google sign-in's pass on this browser only.
// (Being signed in to the editor with GitHub is separate: sign out of that in /keystatic.)

export async function POST(req: NextRequest) {
  const res = NextResponse.redirect(new URL("/", req.url), 303);
  res.cookies.set(passCookie("", 0));
  return res;
}

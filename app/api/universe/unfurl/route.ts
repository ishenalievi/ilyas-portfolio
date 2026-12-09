import type { NextRequest } from "next/server";
import { fromOwner } from "@/lib/owner";
import { storage } from "@/lib/universe/store";
import { unfurlLink } from "@/lib/universe/unfurl";

// Turns a pasted link into something for the universe: a page's title and preview picture,
// someone's account (name, profile picture, bio), a post or video, or the picture or clip
// itself. Pictures are saved privately. See lib/universe/unfurl.ts.

export const maxDuration = 30;
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  if (!(await fromOwner(req))) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  if (storage === "none") return Response.json({ error: "storage" }, { status: 503, headers: noStore });
  const body: unknown = await req.json().catch(() => null);
  const raw = body && typeof body === "object" ? (body as { url?: unknown }).url : null;
  if (typeof raw !== "string" || raw.length > 2000) return Response.json({ error: "No link" }, { status: 400, headers: noStore });
  return Response.json(await unfurlLink(raw), { headers: noStore });
}

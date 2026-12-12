import type { NextRequest } from "next/server";
import { fromOwner } from "@/lib/owner";
import { storage } from "@/lib/universe/store";
import { identify } from "@/lib/universe/identify";

// Says what a newly added thing is (a game, a book, a film, a design style…) and saves a
// picture of it, from its Wikipedia article. See lib/universe/identify.ts.

export const maxDuration = 30;
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  if (!(await fromOwner(req))) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  if (storage === "none") return Response.json({ error: "storage" }, { status: 503, headers: noStore });
  const body: unknown = await req.json().catch(() => null);
  const o = body && typeof body === "object" ? (body as { title?: unknown; picture?: unknown }) : {};
  if (typeof o.title !== "string" || !o.title.trim() || o.title.length > 300) return Response.json({ error: "No title" }, { status: 400, headers: noStore });
  try {
    return Response.json(await identify(o.title, o.picture !== false), { headers: noStore });
  } catch (e) {
    // not knowing is fine: the card keeps its guess and its scrap of paper
    return Response.json({ failed: e instanceof Error ? e.message : "Couldn't look it up" }, { headers: noStore });
  }
}

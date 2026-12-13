import type { NextRequest } from "next/server";
import { fromOwner } from "@/lib/owner";
import { checkSpace, storage } from "@/lib/universe/store";

// How full the universe's store is, and clearing out leftover files nothing uses
// (uploads from imports whose save never went through). Only the owner gets an answer.

export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  if (!(await fromOwner(req))) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  if (storage === "none") return Response.json({ error: "storage" }, { status: 503, headers: noStore });
  const body: unknown = await req.json().catch(() => null);
  const o = body && typeof body === "object" ? (body as { keep?: unknown; free?: unknown; drop?: unknown }) : {};
  const keep = Array.isArray(o.keep) ? o.keep.filter((p): p is string => typeof p === "string").slice(0, 20_000) : [];
  const drop = Array.isArray(o.drop) ? o.drop.filter((p): p is string => typeof p === "string").slice(0, 20_000) : [];
  try {
    return Response.json(await checkSpace(keep, o.free === true, drop), { headers: noStore });
  } catch (e) {
    console.error("universe: space check failed", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return Response.json({ error: "Couldn't check the store" }, { status: 502, headers: noStore });
  }
}

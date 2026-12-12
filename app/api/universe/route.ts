import type { NextRequest } from "next/server";
import { fromOwner } from "@/lib/owner";
import { cleanOp, type Op } from "@/lib/universe/model";
import { changeUniverse, loadUniverse, storage } from "@/lib/universe/store";

// The universe's index: everything in it and the red strings between them.
// Only the owner gets an answer; everyone else is told it doesn't exist.

const noStore = { "Cache-Control": "private, no-store" };
const hidden = () => Response.json({ error: "Not found" }, { status: 404, headers: noStore });
const notSetUp = () => Response.json({ error: "storage", storage }, { status: 503, headers: noStore });

export async function GET(req: NextRequest) {
  if (!(await fromOwner(req))) return hidden();
  if (storage === "none") return notSetUp();
  try {
    return Response.json({ universe: await loadUniverse(), storage }, { headers: noStore });
  } catch (e) {
    console.error("universe: load failed", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return Response.json({ error: "Couldn't load" }, { status: 502, headers: noStore });
  }
}

export async function POST(req: NextRequest) {
  if (!(await fromOwner(req))) return hidden();
  if (storage === "none") return notSetUp();
  const body: unknown = await req.json().catch(() => null);
  const raw = body && typeof body === "object" && Array.isArray((body as { ops?: unknown }).ops) ? (body as { ops: unknown[] }).ops : [];
  const ops = raw.slice(0, 50).map(cleanOp).filter((o): o is Op => !!o);
  if (!ops.length) return Response.json({ error: "Nothing to change" }, { status: 400, headers: noStore });
  try {
    return Response.json({ universe: await changeUniverse(ops), storage }, { headers: noStore });
  } catch (e) {
    // shows up in Vercel's logs; nothing secret in the store's error messages
    console.error("universe: save failed", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return Response.json({ error: "Couldn't save" }, { status: 502, headers: noStore });
  }
}

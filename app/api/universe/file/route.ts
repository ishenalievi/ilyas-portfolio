import type { NextRequest } from "next/server";
import { fromOwner } from "@/lib/owner";
import { ALLOWED_TYPES, openFile } from "@/lib/universe/store";

// Serves one stored file (picture, clip, font) to the owner's browser.
// Names never change once stored, so the browser keeps its copy and asks only once.

export async function GET(req: NextRequest) {
  if (!(await fromOwner(req))) return new Response("Not found", { status: 404 });
  const pathname = req.nextUrl.searchParams.get("p") ?? "";
  const file = await openFile(pathname, req.headers.get("range")).catch(() => null);
  if (!file) return new Response("Not found", { status: 404 });
  const headers = new Headers({
    "Content-Type": ALLOWED_TYPES.includes(file.type) ? file.type : "application/octet-stream",
    "Cache-Control": "private, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    // opened on its own, a file can't run anything
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  });
  if (file.length) headers.set("Content-Length", file.length);
  if (file.contentRange) headers.set("Content-Range", file.contentRange);
  return new Response(file.body, { status: file.status, headers });
}

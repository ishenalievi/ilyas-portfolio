import type { NextRequest } from "next/server";
import { fromOwner } from "@/lib/owner";
import { storage } from "@/lib/universe/store";
import { fetchPublic, readCapped, readMeta, storeRemote } from "@/lib/universe/web";

// Turns a pasted link into something for the universe: the page's title, description and
// preview picture (saved privately), or the picture or clip itself if the link points at one.

export const maxDuration = 30;
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  if (!(await fromOwner(req))) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  if (storage === "none") return Response.json({ error: "storage" }, { status: 503, headers: noStore });
  const body: unknown = await req.json().catch(() => null);
  const raw = body && typeof body === "object" ? (body as { url?: unknown }).url : null;
  if (typeof raw !== "string" || raw.length > 2000) return Response.json({ error: "No link" }, { status: 400, headers: noStore });

  try {
    const { res, url } = await fetchPublic(raw, "text/html,application/xhtml+xml,image/*,video/*;q=0.8,*/*;q=0.5");
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();

    // the link is the picture or clip itself
    if (type.startsWith("image/") || type.startsWith("video/")) {
      await res.body?.cancel();
      const stored = await storeRemote(url.toString(), type.startsWith("video/") ? 40 * 1024 * 1024 : 15 * 1024 * 1024);
      const name = decodeURIComponent(url.pathname.split("/").pop() ?? "").replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ");
      return Response.json(
        { kind: stored.type.startsWith("video/") ? "video" : "image", title: name || url.hostname, file: stored.pathname, thumb: stored.type.startsWith("image/") ? stored.pathname : undefined, mime: stored.type, url: url.toString() },
        { headers: noStore },
      );
    }

    if (!res.ok) throw new Error(`The site said ${res.status}`);
    const html = new TextDecoder().decode(await readCapped(res, 2 * 1024 * 1024).catch(() => new Uint8Array()));
    const meta = readMeta(html, url);
    let thumb: string | undefined;
    if (meta.image) thumb = (await storeRemote(meta.image).catch(() => null))?.pathname;
    return Response.json(
      { kind: "link", title: meta.title || url.hostname, note: meta.description, site: meta.site, thumb, url: url.toString() },
      { headers: noStore },
    );
  } catch (e) {
    // still worth keeping as a bare link
    return Response.json({ kind: "link", title: "", url: raw, failed: e instanceof Error ? e.message : "Couldn't read it" }, { headers: noStore });
  }
}

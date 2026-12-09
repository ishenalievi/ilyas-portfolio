import type { NextRequest } from "next/server";
import { fromOwner } from "@/lib/owner";
import { storage } from "@/lib/universe/store";
import { fetchPublic, readCapped, storeRemote } from "@/lib/universe/web";

// Pulls a public Are.na channel into the universe: pictures, links, clips and text blocks.
// Pictures are copied into the private store, so they stay even if the channel changes.

export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };
const MAX_BLOCKS = 100;

type Block = {
  class?: string;
  title?: string | null;
  generated_title?: string | null;
  description?: string | null;
  content?: string | null;
  source?: { url?: string | null } | null;
  image?: { display?: { url?: string | null } | null; original?: { url?: string | null } | null } | null;
  created_at?: string;
};

export async function POST(req: NextRequest) {
  if (!(await fromOwner(req))) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  if (storage === "none") return Response.json({ error: "storage" }, { status: 503, headers: noStore });
  const body: unknown = await req.json().catch(() => null);
  const input = body && typeof body === "object" ? (body as { channel?: unknown }).channel : null;
  // accepts "are.na/someone/channel-name" or just "channel-name"
  const slug = typeof input === "string" ? input.trim().replace(/\/+$/, "").split("/").pop()?.toLowerCase() : "";
  if (!slug || !/^[a-z0-9-]{1,120}$/.test(slug)) return Response.json({ error: "That doesn't look like a channel" }, { status: 400, headers: noStore });

  let blocks: Block[];
  let channelTitle = slug;
  try {
    const { res } = await fetchPublic(`https://api.are.na/v2/channels/${slug}?per=${MAX_BLOCKS}&page=1`, "application/json");
    if (!res.ok) throw new Error(res.status === 404 ? "No public channel by that name" : `Are.na said ${res.status}`);
    const data = JSON.parse(new TextDecoder().decode(await readCapped(res, 8 * 1024 * 1024))) as { title?: string; contents?: Block[] };
    blocks = (data.contents ?? []).slice(0, MAX_BLOCKS);
    channelTitle = data.title ?? slug;
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Couldn't reach Are.na" }, { status: 502, headers: noStore });
  }

  // copy the pictures over, a few at a time
  const drafts: Record<string, unknown>[] = [];
  let next = 0;
  const work = async () => {
    while (next < blocks.length) {
      const b = blocks[next++];
      const title = (b.title || b.generated_title || "").slice(0, 300);
      const picture = b.image?.display?.url || b.image?.original?.url;
      const thumb = picture ? (await storeRemote(picture).catch(() => null))?.pathname : undefined;
      const base = { title, added: b.created_at, source: "are.na", tags: [slug] };
      if (b.class === "Image" && thumb) drafts.push({ ...base, kind: "image", file: thumb, thumb, note: b.description ?? "" });
      else if (b.class === "Text") drafts.push({ ...base, kind: "note", note: b.content ?? "", title: title || (b.content ?? "").slice(0, 60) });
      else if (b.class === "Link" || b.class === "Media" || b.class === "Attachment")
        drafts.push({ ...base, kind: "link", url: b.source?.url ?? undefined, thumb, note: b.description ?? "" });
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  return Response.json({ channel: channelTitle, drafts }, { headers: noStore });
}

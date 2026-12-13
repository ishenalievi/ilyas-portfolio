// How the universe page talks to its private store (/api/universe/…).

import { uploadPresigned } from "@vercel/blob/client";
import type { CategoryId, Item, Op, Universe } from "@/lib/universe/model";
import type { Social } from "@/lib/universe/platforms";

export type Storage = "blob" | "local" | "none";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The address a stored file is shown from. */
export const fileUrl = (p: string) => `/api/universe/file?p=${encodeURIComponent(p)}`;

async function answer<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const fetchUniverse = () => fetch("/api/universe", { cache: "no-store" }).then(answer<{ universe: Universe; storage: Storage }>);

// Vercel turns away anything over 4.5 MB sent to the site, and the store takes 50 changes and
// 500 things per save: a whole Obsidian vault goes in several smaller saves instead.
const MAX_BODY = 1_500_000;
const MAX_ITEMS = 150;
const sizeOf = (x: unknown) => JSON.stringify(x).length;

/** Cuts big "add" changes into smaller ones (links last, once both ends are in) and groups changes into saves small enough to send. */
export function inSaves(ops: Op[]): Op[][] {
  const small: Op[] = [];
  for (const op of ops) {
    if (op.op !== "add" || (op.items.length <= MAX_ITEMS && sizeOf(op) <= MAX_BODY)) {
      small.push(op);
      continue;
    }
    let part: Item[] = [];
    let bytes = 0;
    for (const item of op.items) {
      const n = sizeOf(item);
      if (part.length && (part.length >= MAX_ITEMS || bytes + n > MAX_BODY)) {
        small.push({ op: "add", items: part, links: [] });
        part = [];
        bytes = 0;
      }
      part.push(item);
      bytes += n;
    }
    small.push({ op: "add", items: part, links: op.links ?? [] });
  }
  const saves: Op[][] = [];
  let save: Op[] = [];
  let bytes = 0;
  for (const op of small) {
    const n = sizeOf(op);
    if (save.length && (save.length >= 50 || bytes + n > MAX_BODY)) {
      saves.push(save);
      save = [];
      bytes = 0;
    }
    save.push(op);
    bytes += n;
  }
  if (save.length) saves.push(save);
  return saves;
}

/**
 * Saves changes, in as many trips as it takes. If one trip fails the error is thrown;
 * sending everything again later is safe (things already added aren't added twice).
 */
export async function sendOps(ops: Op[], onSaved?: (done: number, total: number) => void) {
  const saves = inSaves(ops);
  let last: { universe: Universe } | null = null;
  for (let i = 0; i < saves.length; i++) {
    last = await post("/api/universe", { ops: saves[i] }).then(answer<{ universe: Universe }>);
    onSaved?.(i + 1, saves.length);
  }
  if (!last) throw new ApiError(400, "Nothing to change");
  return last;
}

export type SpaceReport = {
  used: number;
  files: number;
  leftovers: { files: number; bytes: number };
  biggest: { id: string; title: string; kind: string; bytes: number }[];
  freed?: number;
};
/** How full the store is; with `free`, deletes the files nothing uses (never ones in `keep`; ones in `drop` however new). */
export const checkSpace = (keep: string[], free = false, drop: string[] = []) => post("/api/universe/space", { keep, free, drop }).then(answer<SpaceReport>);

/** Saves one file in the private store and gives back its stored name. */
export async function storeFile(storage: Storage, pathname: string, body: Blob, type: string) {
  if (storage === "blob") {
    const res = await uploadPresigned(pathname, body, {
      access: "private",
      handleUploadUrl: "/api/universe/upload",
      contentType: type,
      multipart: body.size > 20 * 1024 * 1024,
    });
    return res.pathname;
  }
  const form = new FormData();
  form.append("file", new File([body], pathname.split("/").pop() ?? "file", { type }));
  form.append("pathname", pathname);
  return (await fetch("/api/universe/upload", { method: "POST", body: form }).then(answer<{ pathname: string }>)).pathname;
}

export type Unfurled = {
  kind: "link" | "image" | "video" | "account";
  title: string;
  url: string;
  note?: string;
  site?: string;
  file?: string;
  thumb?: string;
  mime?: string;
  social?: Social;
  failed?: string;
};
export const unfurl = (url: string) => post("/api/universe/unfurl", { url }).then(answer<Unfurled>);

export const pullArena = (channel: string) =>
  post("/api/universe/arena", { channel }).then(answer<{ channel: string; drafts: Record<string, unknown>[] }>);

export type Identified = { title?: string; description?: string; page?: string; category?: CategoryId; thumb?: string; ratio?: number; failed?: string };
/** What a thing is and a picture of it, from Wikipedia. */
export const identify = (title: string, picture = true) => post("/api/universe/identify", { title, picture }).then(answer<Identified>);

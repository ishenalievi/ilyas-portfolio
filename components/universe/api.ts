// How the universe page talks to its private store (/api/universe/…).

import { uploadPresigned } from "@vercel/blob/client";
import type { CategoryId, Op, Universe } from "@/lib/universe/model";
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

export const sendOps = (ops: Op[]) => post("/api/universe", { ops }).then(answer<{ universe: Universe }>);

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

// Where the visual universe lives: a private Vercel Blob store.
// Nothing in it has a public address; the page reads it through /api/universe/…,
// which checks that it's you first.
//
// The store is connected to the Vercel project, which adds BLOB_STORE_ID: on Vercel the
// site signs in to it by itself (Vercel's OIDC), no key needed. An older-style store key
// (BLOB_READ_WRITE_TOKEN) works too. With `npm run dev` and neither, the universe saves to
// the .universe folder in the project instead (never committed).

import "server-only";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { BlobNotFoundError, BlobPreconditionFailedError, del, get, head, list, put } from "@vercel/blob";
import { applyOps, cleanUniverse, emptyUniverse, isFilePath, type Op, type Universe } from "./model";

export type Storage = "blob" | "local" | "none";
const keyless = Boolean(process.env.BLOB_STORE_ID && (process.env.VERCEL || process.env.VERCEL_OIDC_TOKEN));
export const storage: Storage =
  process.env.BLOB_READ_WRITE_TOKEN || keyless ? "blob" : process.env.NODE_ENV === "development" ? "local" : "none";

const INDEX = "universe/index.json";
const LOCAL = path.join(process.cwd(), ".universe");
const local = (p: string) => path.join(LOCAL, ...p.split("/"));

/** File types the store accepts. SVGs are turned into pictures before upload, so no scripts get stored. */
export const ALLOWED_TYPES = [
  "image/webp", "image/jpeg", "image/png", "image/gif", "image/avif",
  "video/mp4", "video/webm", "video/quicktime",
  "font/ttf", "font/otf", "font/woff", "font/woff2",
];

async function readIndex(forSaving = false): Promise<{ universe: Universe; etag?: string }> {
  if (storage === "blob" && !forSaving) {
    const res = await get(INDEX, { access: "private", useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return { universe: emptyUniverse() };
    return { universe: cleanUniverse(await new Response(res.stream).json()) };
  }
  if (storage === "blob") {
    // The version tag comes from the store's own records, asked first. The download's own tag
    // can't be trusted for "only save if nobody else did": once the list grows, the file comes
    // back compressed with a different tag, and every save would be refused.
    // (Asking first is safe: if someone saves in between, our save is refused and tried again.)
    const meta = await head(INDEX).catch((e) => {
      if (e instanceof BlobNotFoundError) return null;
      throw e;
    });
    if (!meta) return { universe: emptyUniverse() };
    const res = await get(INDEX, { access: "private", useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return { universe: emptyUniverse(), etag: meta.etag };
    return { universe: cleanUniverse(await new Response(res.stream).json()), etag: meta.etag };
  }
  try {
    return { universe: cleanUniverse(JSON.parse(await readFile(local(INDEX), "utf8"))) };
  } catch {
    return { universe: emptyUniverse() };
  }
}

/** The store said no because it's over its size limit (Vercel's free plan: 1 GB). */
export class StoreFullError extends Error {
  constructor() {
    super("The store is full");
  }
}
const isFull = (e: unknown) => e instanceof Error && /quota exceeded|storage quota/i.test(e.message);

async function writeIndex(u: Universe, etag?: string) {
  const body = JSON.stringify(u);
  if (storage === "blob") {
    await put(INDEX, body, {
      access: "private",
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 60,
      // only if nobody saved in between (another tab, the other computer)
      ...(etag ? { ifMatch: etag } : {}),
    });
    return;
  }
  await mkdir(path.dirname(local(INDEX)), { recursive: true });
  await writeFile(local(INDEX), body);
}

export async function loadUniverse() {
  return (await readIndex()).universe;
}

/** Applies changes on top of whatever is saved right now, then removes files nothing uses any more. */
export async function changeUniverse(ops: Op[]) {
  for (let attempt = 0; ; attempt++) {
    const { universe, etag } = await readIndex(true);
    const next = applyOps(universe, ops);
    try {
      await writeIndex(next.universe, etag);
    } catch (e) {
      // someone saved in between: start again from their version
      if (e instanceof BlobPreconditionFailedError && attempt < 3) continue;
      if (isFull(e)) throw new StoreFullError();
      throw e;
    }
    if (next.orphans.length) await removeFiles(next.orphans).catch(() => {});
    return next.universe;
  }
}

export async function saveFile(pathname: string, body: Buffer | Uint8Array, contentType: string) {
  if (!isFilePath(pathname)) throw new Error("Bad file name");
  if (storage === "blob") {
    await put(pathname, Buffer.from(body), { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true });
    return pathname;
  }
  await mkdir(path.dirname(local(pathname)), { recursive: true });
  await writeFile(local(pathname), body);
  await writeFile(`${local(pathname)}.type`, contentType);
  return pathname;
}

async function removeFiles(paths: string[]) {
  const ok = paths.filter(isFilePath);
  if (!ok.length) return;
  if (storage === "blob") return del(ok);
  await Promise.all(ok.flatMap((p) => [rm(local(p), { force: true }), rm(`${local(p)}.type`, { force: true })]));
}

// ---------- room in the store ----------

type StoredFile = { pathname: string; size: number; uploadedAt: Date };

async function listFiles(): Promise<StoredFile[]> {
  if (storage === "blob") {
    const out: StoredFile[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: "universe/files/", limit: 1000, cursor });
      out.push(...page.blobs.map((b) => ({ pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt) })));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  }
  const dir = local("universe/files");
  const names = await readdir(dir).catch(() => [] as string[]);
  const out: StoredFile[] = [];
  for (const name of names) {
    if (name.endsWith(".type")) continue;
    const s = await stat(path.join(dir, name)).catch(() => null);
    if (s) out.push({ pathname: `universe/files/${name}`, size: s.size, uploadedAt: s.mtime });
  }
  return out;
}

// Files this young are left alone: they may be mid-import in another tab, about to be saved.
const FRESH_MS = 15 * 60 * 1000;

export type SpaceReport = {
  used: number;
  files: number;
  leftovers: { files: number; bytes: number };
  biggest: { id: string; title: string; kind: string; bytes: number }[];
  freed?: number;
};

/**
 * How full the store is, and which files nothing uses: uploads whose save never went through
 * (a failed import leaves its pictures and clips behind). `keep` are files the page still
 * means to save (changes waiting on that device); `drop` are uploads it threw away, cleared
 * however recent. With `free`, those leftovers are deleted.
 */
export async function checkSpace(keep: string[], free: boolean, drop: string[] = []): Promise<SpaceReport> {
  const [{ universe }, files] = await Promise.all([readIndex(), listFiles()]);
  const used = new Set([...keep.filter(isFilePath), ...universe.items.flatMap((i) => [i.file, i.thumb]).filter((f): f is string => !!f)]);
  const now = Date.now();
  // files the page says it gave up on (a thrown-away import) go however new they are
  const dropped = new Set(drop);
  const leftovers = files.filter((f) => !used.has(f.pathname) && (dropped.has(f.pathname) || now - f.uploadedAt.getTime() > FRESH_MS));
  const size = new Map(files.map((f) => [f.pathname, f.size]));
  const biggest = universe.items
    .map((i) => ({ id: i.id, title: i.title, kind: i.kind, bytes: (i.file ? size.get(i.file) ?? 0 : 0) + (i.thumb && i.thumb !== i.file ? size.get(i.thumb) ?? 0 : 0) }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 8);
  const report: SpaceReport = {
    used: files.reduce((n, f) => n + f.size, 0),
    files: files.length,
    leftovers: { files: leftovers.length, bytes: leftovers.reduce((n, f) => n + f.size, 0) },
    biggest,
  };
  if (free && leftovers.length) {
    for (let i = 0; i < leftovers.length; i += 100) await removeFiles(leftovers.slice(i, i + 100).map((f) => f.pathname));
    report.freed = report.leftovers.bytes;
    report.used -= report.leftovers.bytes;
    report.files -= leftovers.length;
  }
  return report;
}

/** Opens a stored file for the page, honouring Range requests so clips can be scrubbed (Safari needs it). */
export async function openFile(pathname: string, range: string | null) {
  if (!isFilePath(pathname)) return null;
  if (storage === "blob") {
    const res = await get(pathname, { access: "private", headers: range ? { range } : undefined });
    if (!res || !res.stream) return null;
    const contentRange = res.headers.get("content-range");
    return {
      body: res.stream,
      type: res.blob.contentType ?? "application/octet-stream",
      status: contentRange ? 206 : 200,
      length: res.headers.get("content-length"),
      contentRange,
    };
  }
  try {
    const file = local(pathname);
    const { size } = await stat(file);
    const type = await readFile(`${file}.type`, "utf8").catch(() => "application/octet-stream");
    const m = range?.match(/^bytes=(\d*)-(\d*)$/);
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end || start >= size) return null;
      return {
        body: Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream,
        type,
        status: 206,
        length: String(end - start + 1),
        contentRange: `bytes ${start}-${end}/${size}`,
      };
    }
    return { body: Readable.toWeb(createReadStream(file)) as ReadableStream, type, status: 200, length: String(size), contentRange: null };
  } catch {
    return null;
  }
}

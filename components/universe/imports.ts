// Turning whatever gets dropped, pasted or picked into things for the universe:
// pictures, clips, fonts, Obsidian notes, links, colours and loose thoughts.
// Pictures are shrunk here, in the browser, before they're stored: the free store is small.

import { autosort, cleanTag, newId, type Item, type Kind, type SortHints } from "@/lib/universe/model";

export type Upload = { pathname: string; blob: Blob; type: string };
export type Prepared = { item: Item; uploads: Upload[] };

const FULL_MAX = 2400; // longest side of a stored picture
const THUMB_MAX = 640; // longest side of the picture the 3D space shows

export const fileName = (name: string) =>
  name
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Untitled";

/** A complete thing from a few known fields, sorted into a galaxy. */
export function makeItem(part: Partial<Item> & { kind: Kind }, hints?: SortHints): Item {
  const base = { title: "Untitled", tags: [], note: "", ...part };
  return {
    id: newId(),
    sorted: "auto",
    added: new Date().toISOString(),
    ...base,
    tags: [...new Set((base.tags ?? []).map(cleanTag).filter(Boolean))],
    category: part.category ?? autosort(base, hints),
  };
}

// ---------- pictures ----------

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't open that picture"));
    img.src = src;
  });
}

export async function imageFromBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    await img.decode().catch(() => {});
    return img;
  } finally {
    // the decoded picture stays usable after its address is let go
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

type Source = HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
const sizeOf = (s: Source) =>
  s instanceof HTMLVideoElement ? [s.videoWidth, s.videoHeight] : s instanceof HTMLImageElement ? [s.naturalWidth, s.naturalHeight] : [s.width, s.height];

function canvasOf(src: Source, max: number) {
  const [w, h] = sizeOf(src);
  const k = Math.min(1, max / Math.max(w, h, 1));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** Saves as WebP; browsers that can't (older Safari) get a JPEG on paper-white instead. */
async function encode(src: Source, max: number, quality: number): Promise<{ blob: Blob; type: string }> {
  const c = canvasOf(src, max);
  const webp = await new Promise<Blob | null>((r) => c.toBlob(r, "image/webp", quality));
  if (webp?.type === "image/webp") return { blob: webp, type: "image/webp" };
  const flat = document.createElement("canvas");
  flat.width = c.width;
  flat.height = c.height;
  const ctx = flat.getContext("2d")!;
  ctx.fillStyle = "#fbfaf6";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(c, 0, 0);
  const jpeg = await new Promise<Blob | null>((r) => flat.toBlob(r, "image/jpeg", quality));
  if (!jpeg) throw new Error("Couldn't save that picture");
  return { blob: jpeg, type: "image/jpeg" };
}

const ext = (type: string) => ({ "image/webp": "webp", "image/jpeg": "jpg", "image/gif": "gif" })[type] ?? "bin";

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** The main colour of a picture and a short palette, from a 40 × 40 copy of it. */
export function coloursOf(src: Source) {
  const c = canvasOf(src, 40);
  const { data } = c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const k = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    k.n++;
    k.r += r;
    k.g += g;
    k.b += b;
    buckets.set(key, k);
  }
  const list = [...buckets.values()].map((k) => {
    const [r, g, b] = [k.r / k.n, k.g / k.n, k.b / k.n];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max ? (max - min) / max : 0;
    return { r, g, b, n: k.n, score: k.n * (0.35 + sat) * (max < 24 || min > 236 ? 0.4 : 1) };
  });
  if (!list.length) return { colour: undefined, palette: undefined };
  const main = [...list].sort((a, b) => b.score - a.score)[0];
  const palette: typeof list = [];
  for (const k of [...list].sort((a, b) => b.n - a.n)) {
    if (palette.every((p) => Math.hypot(p.r - k.r, p.g - k.g, p.b - k.b) > 48)) palette.push(k);
    if (palette.length === 5) break;
  }
  return { colour: hex(main.r, main.g, main.b), palette: palette.map((p) => hex(p.r, p.g, p.b)) };
}

const ratioOf = (src: Source) => {
  const [w, h] = sizeOf(src);
  return h ? w / h : 1;
};

async function prepareImage(file: File, hints?: SortHints): Promise<Prepared> {
  const img = await imageFromBlob(file);
  const id = newId();
  const isGif = file.type === "image/gif" && file.size < 15 * 1024 * 1024;
  const full = isGif ? { blob: file as Blob, type: "image/gif" } : await encode(img, FULL_MAX, 0.88);
  const thumb = await encode(img, THUMB_MAX, 0.82);
  const filePath = `universe/files/${id}-full.${ext(full.type)}`;
  const thumbPath = `universe/files/${id}-thumb.${ext(thumb.type)}`;
  const item = makeItem({ kind: "image", title: fileName(file.name), file: filePath, thumb: thumbPath, mime: full.type, ratio: ratioOf(img), source: "upload", ...coloursOf(img) }, hints);
  item.id = id;
  return { item, uploads: [{ pathname: filePath, ...full }, { pathname: thumbPath, ...thumb }] };
}

// ---------- clips ----------

const VIDEO_TYPES: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };

function posterOf(file: File) {
  return new Promise<HTMLVideoElement | null>((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok ? v : null);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const timer = setTimeout(() => done(false), 8000);
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.onloadeddata = () => {
      v.currentTime = Math.min(1, (v.duration || 2) / 3);
    };
    v.onseeked = () => done(true);
    v.onerror = () => done(false);
    v.src = url;
  });
}

async function prepareVideo(file: File, hints?: SortHints): Promise<Prepared> {
  const type = file.type || (file.name.toLowerCase().endsWith(".mov") ? "video/quicktime" : "");
  if (!VIDEO_TYPES[type]) throw new Error(`${file.name}: only MP4, WebM and MOV clips`);
  const id = newId();
  const filePath = `universe/files/${id}-clip.${VIDEO_TYPES[type]}`;
  const uploads: Upload[] = [{ pathname: filePath, blob: file, type }];
  const poster = await posterOf(file);
  let extra: Partial<Item> = {};
  if (poster && poster.videoWidth) {
    const thumb = await encode(poster, THUMB_MAX, 0.82);
    const thumbPath = `universe/files/${id}-thumb.${ext(thumb.type)}`;
    uploads.push({ pathname: thumbPath, ...thumb });
    extra = { thumb: thumbPath, ratio: ratioOf(poster), ...coloursOf(poster) };
  }
  const item = makeItem({ kind: "video", title: fileName(file.name), file: filePath, mime: type, source: "upload", ...extra }, hints);
  item.id = id;
  return { item, uploads };
}

// ---------- fonts ----------

const FONT_TYPES: Record<string, string> = { ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2" };

function prepareFont(file: File, hints?: SortHints): Prepared {
  const e = file.name.split(".").pop()?.toLowerCase() ?? "";
  const id = newId();
  const filePath = `universe/files/${id}-font.${e}`;
  const item = makeItem({ kind: "font", title: fileName(file.name), file: filePath, mime: FONT_TYPES[e], source: "upload", tags: ["font"] }, hints);
  item.id = id;
  return { item, uploads: [{ pathname: filePath, blob: file, type: FONT_TYPES[e] }] };
}

// ---------- notes (Obsidian and friends) ----------

/** Reads a Markdown note: its title, tags (front matter and #tags) and a source link if it has one. */
export function parseMarkdown(text: string, name: string) {
  let body = text.replace(/\r\n/g, "\n");
  const front: Record<string, string | string[]> = {};
  const fm = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    body = body.slice(fm[0].length);
    let key = "";
    for (const line of fm[1].split("\n")) {
      const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
      if (kv) {
        key = kv[1].toLowerCase();
        const v = kv[2].trim();
        front[key] = v.startsWith("[") ? v.replace(/^\[|\]$/g, "").split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean) : v.replace(/^["']|["']$/g, "");
      } else {
        const li = line.match(/^\s*-\s*(.+)$/);
        if (li && key) front[key] = [...(Array.isArray(front[key]) ? (front[key] as string[]) : []), li[1].trim().replace(/^["']|["']$/g, "")];
      }
    }
  }
  const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? v.split(/[,\s]+/) : []);
  const heading = body.match(/^#\s+(.+)$/m)?.[1];
  const title = (typeof front.title === "string" && front.title) || heading || fileName(name);
  const url = [front.url, front.source, front.link].find((v): v is string => typeof v === "string" && /^https?:\/\//.test(v));
  return { title: title.slice(0, 300), note: body.trim().slice(0, 50_000), tags: [...list(front.tags), ...list(front.tag)].map(cleanTag).filter(Boolean), url };
}

// ---------- files of any kind ----------

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|svg|heic|heif|bmp)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;
const FONT_EXT = /\.(ttf|otf|woff2?)$/i;
const NOTE_EXT = /\.(md|markdown|txt)$/i;

export type FileResult = { prepared: Prepared[]; backup?: unknown; skipped: string[] };

/**
 * Prepares a pile of files: pictures, clips, fonts and notes become things,
 * a .json backup is handed back to be merged, anything else is skipped.
 */
export async function prepareFiles(files: File[], hints: SortHints | undefined, onEach: (done: number, total: number) => void): Promise<FileResult> {
  const out: FileResult = { prepared: [], skipped: [] };
  let done = 0;
  for (const f of files) {
    try {
      if (f.name.startsWith(".")) continue;
      if (f.type.startsWith("image/") || IMAGE_EXT.test(f.name)) out.prepared.push(await prepareImage(f, hints));
      else if (f.type.startsWith("video/") || VIDEO_EXT.test(f.name)) out.prepared.push(await prepareVideo(f, hints));
      else if (FONT_EXT.test(f.name)) out.prepared.push(prepareFont(f, hints));
      else if (NOTE_EXT.test(f.name)) {
        const md = parseMarkdown(await f.text(), f.name);
        out.prepared.push({ item: makeItem({ kind: "note", ...md, source: "notes" }, hints), uploads: [] });
      } else if (/\.json$/i.test(f.name)) out.backup = JSON.parse(await f.text());
      else out.skipped.push(f.name);
    } catch (e) {
      out.skipped.push(e instanceof Error && e.message.includes(":") ? e.message : f.name);
    }
    onEach(++done, files.length);
  }
  return out;
}

// ---------- pasted text ----------

export type ParsedText = { links: { url: string; note: string }[]; palettes: string[][]; arena: string[]; note: { title: string; note: string } | null };

const URL_RE = /https?:\/\/[^\s<>"')]+/gi;
// an address typed without https:// ("skylrk.com", "www.it.studio/work"): only common endings,
// so file names ("notes.md") and decimals stay words
const TLDS =
  "com|net|org|io|co|xyz|design|studio|art|app|dev|me|tv|fm|so|ai|gg|cc|ly|to|is|la|tf|uk|de|fr|jp|ca|au|nl|se|no|it|es|ch|be|at|dk|fi|pl|nz|us|kr|br|mx|info|site|website|space|works|agency|world|today|page|link|store|shop|club|online|live|media|film|ink|work|blog|news|digital|graphics|gallery|photo|photography|fashion|style|cool|fyi|one|wtf";
const BARE_RE = new RegExp(`(^|[\\s(])((?:[a-z0-9-]+\\.)+(?:${TLDS})(?:\\/[^\\s<>"')]*)?)(?=$|[\\s),;!?])`, "gi");
const HEX_RE = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
const ARENA_RE = /(?:https?:\/\/)?(?:www\.)?are\.na\/[^/\s]+\/([a-z0-9-]+)\/?|^arena:([a-z0-9-]+)$/i;

/** Splits pasted text into links, colour palettes, Are.na channels and one leftover note. */
export function parseText(text: string): ParsedText {
  const out: ParsedText = { links: [], palettes: [], arena: [], note: null };
  const rest: string[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim().replace(BARE_RE, (_, pre: string, addr: string) => `${pre}https://${addr}`);
    const arena = line.match(ARENA_RE);
    if (arena && !/\/block\//.test(line)) {
      out.arena.push(arena[1] ?? arena[2]);
      continue;
    }
    const urls = line.match(URL_RE) ?? [];
    const hexes = line.match(HEX_RE) ?? [];
    if (!urls.length && !hexes.length) {
      rest.push(raw);
      continue;
    }
    const left = line.replace(URL_RE, "").replace(HEX_RE, "").replace(/\s+/g, " ").trim();
    for (const url of urls) out.links.push({ url: url.replace(/[.,;:!?]+$/, ""), note: left });
    if (hexes.length) {
      const long = hexes.map((h) => (h.length === 4 ? `#${[...h.slice(1)].map((c) => c + c).join("")}` : h).toLowerCase());
      out.palettes.push([...new Set(long)]);
    }
  }
  const leftover = rest.join("\n").trim();
  if (leftover) {
    const [first, ...more] = leftover.split("\n");
    const title = first.replace(/^#+\s*/, "").trim();
    out.note = title.length <= 90 ? { title, note: more.join("\n").trim() || leftover } : { title: `${title.slice(0, 80).trim()}…`, note: leftover };
  }
  return out;
}

/** A pasted or dropped picture straight from the clipboard. */
export const clipboardFiles = (data: DataTransfer | null) =>
  [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/") || IMAGE_EXT.test(f.name) || VIDEO_EXT.test(f.name) || FONT_EXT.test(f.name) || NOTE_EXT.test(f.name) || /\.json$/i.test(f.name));

/** Re-makes a small thumb for a picture that came in big (link previews, Are.na). */
export async function shrinkForThumb(img: HTMLImageElement) {
  return encode(img, THUMB_MAX, 0.82);
}

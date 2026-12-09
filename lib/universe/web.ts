// Fetching things from other websites for the universe: a link's title and preview
// picture, a picture dropped in from another tab, an Are.na channel.
// Only public internet addresses are allowed, never this computer or a private network.

import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { saveFile, ALLOWED_TYPES } from "./store";
import { newId } from "./model";

const UA = "Mozilla/5.0 (compatible; UniverseFetcher/1.0; personal moodboard)";

function privateAddress(ip: string) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return privateAddress(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb");
}

async function checkUrl(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only web links");
  if (url.username || url.password) throw new Error("No sign-ins in links");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addresses.length || addresses.some((a) => privateAddress(a.address))) throw new Error("Not a public address");
  return url;
}

/** Fetches a public web address, following up to 4 redirects and checking each hop. */
export async function fetchPublic(raw: string, accept: string, timeoutMs = 9000) {
  let url = await checkUrl(raw);
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "en" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) {
      url = await checkUrl(new URL(next, url).toString());
      continue;
    }
    return { res, url };
  }
  throw new Error("Too many redirects");
}

/** Reads at most `max` bytes of a response. */
export async function readCapped(res: Response, max: number) {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > max) throw new Error("Too big");
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new Error("Too big");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

const EXT: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/avif": "avif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const mediaType = (res: Response) => (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();

/** Downloads a public picture (or short clip) into the private store. Returns its stored name and type. */
export async function storeRemote(raw: string, maxBytes = 12 * 1024 * 1024) {
  const { res } = await fetchPublic(raw, "image/avif,image/webp,image/png,image/jpeg,image/gif,video/mp4,video/webm;q=0.9,*/*;q=0.5");
  if (!res.ok) throw new Error(`The site said ${res.status}`);
  const type = mediaType(res);
  if (!ALLOWED_TYPES.includes(type) || type.startsWith("font/")) throw new Error("Not a picture or clip");
  const bytes = await readCapped(res, maxBytes);
  const pathname = `universe/files/${newId()}-web.${EXT[type]}`;
  await saveFile(pathname, bytes, type);
  return { pathname, type };
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, " ")
    .trim();

/** The title, description, site name and preview picture a page declares about itself. */
export function readMeta(html: string, base: URL) {
  // big pages (a YouTube channel) declare these a megabyte or more in, so read all of what came
  const head = html;
  const tags = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
  const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  const meta = (...keys: string[]) => {
    for (const key of keys) {
      for (const t of tags) {
        const k = attr(t, "property") ?? attr(t, "name");
        const name = k && (k[2] ?? k[3] ?? k[4]);
        if (name?.toLowerCase() !== key) continue;
        const c = attr(t, "content");
        const v = c && (c[2] ?? c[3] ?? c[4]);
        if (v) return decode(v);
      }
    }
    return "";
  };
  const title = meta("og:title", "twitter:title") || decode(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const image = meta("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src");
  let imageUrl: string | undefined;
  try {
    if (image) imageUrl = new URL(image, base).toString();
  } catch {}
  return {
    title: title.slice(0, 300),
    description: meta("og:description", "description", "twitter:description").slice(0, 1000),
    site: meta("og:site_name").slice(0, 80),
    canonical: meta("og:url").slice(0, 2000),
    image: imageUrl,
  };
}

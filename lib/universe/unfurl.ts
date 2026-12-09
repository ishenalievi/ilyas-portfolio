// Turns a pasted link into something for the universe.
// - A picture or clip: saved privately as it is.
// - Someone's account (a YouTube channel, an Instagram or TikTok profile…): their name,
//   profile picture and bio, as far as the platform shares them without signing in.
// - A post or video: its title and preview picture (from the platform's oEmbed where it
//   has a public one: YouTube, TikTok, Vimeo), tied to whoever posted it.
// - Any other page: its title, description and preview picture.

import "server-only";
import { PLATFORMS, atHandle, parseSocial, type Social, type SocialLink } from "./platforms";
import { fetchPublic, readCapped, readMeta, storeRemote } from "./web";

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

const HTML = "text/html,application/xhtml+xml,image/*,video/*;q=0.8,*/*;q=0.5";
const PAGE_MAX = 3 * 1024 * 1024;

async function readJson(url: string) {
  const { res } = await fetchPublic(url, "application/json");
  if (!res.ok) throw new Error(`The site said ${res.status}`);
  return JSON.parse(new TextDecoder().decode(await readCapped(res, 512 * 1024))) as Record<string, unknown>;
}

const text = (v: unknown, max = 300) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const picture = async (src: unknown) => (typeof src === "string" && /^https:\/\//.test(src) ? (await storeRemote(src).catch(() => null))?.pathname : undefined);

/** Drops what platforms tack onto a name: "Pentagram (@pentagram) • Instagram photos and videos" → "Pentagram". */
function cleanName(title: string, handle: string) {
  const platforms = Object.values(PLATFORMS).map((p) => p.name.replace(".", "\\.")).join("|");
  const t = title
    .replace(/\s*\(@[^)]*\).*$/, "")
    .replace(new RegExp(`\\s*[|•·–—-]\\s*(Profile\\s*[|•·–—-]\\s*)?(${platforms}|Twitter)\\b.*$`, "i"), "")
    .replace(/\s+on\s+(X|Twitter)$/i, "")
    .replace(new RegExp(`\\s*\\(@?${handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`, "i"), "")
    .trim();
  return /^(log ?in|sign ?up|page not found|error)\b/i.test(t) ? "" : t;
}

/** Bios without the "See Instagram photos and videos from…" boilerplate. */
const cleanBio = (d: string) => d.replace(/\s*[-–—]\s*See (Instagram|the latest|Threads).*$/i, "").replace(/^See .*$/i, "").trim();

async function readPage(raw: string) {
  const { res, url } = await fetchPublic(raw, HTML);
  return { res, url };
}

async function account(s: SocialLink): Promise<Unfurled> {
  const base: Unfurled = { kind: "account", title: atHandle(s), url: s.url, social: { platform: s.platform, handle: s.handle } };
  try {
    if (s.platform === "bluesky") {
      const j = await readJson(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(s.handle)}`);
      return { ...base, title: text(j.displayName) || base.title, note: text(j.description, 1000), thumb: await picture(j.avatar) };
    }
    if (s.platform === "tiktok") {
      // TikTok won't show a profile page to a plain fetch; its oEmbed still gives the name
      const j = await readJson(`https://www.tiktok.com/oembed?url=${encodeURIComponent(s.url)}`);
      return { ...base, title: text(j.author_name) || base.title };
    }
    const { res } = await readPage(s.url);
    if (!res.ok) throw new Error(`${PLATFORMS[s.platform].name} said ${res.status}`);
    const meta = readMeta(new TextDecoder().decode(await readCapped(res, PAGE_MAX).catch(() => new Uint8Array())), new URL(s.url));
    return {
      ...base,
      title: cleanName(meta.title, s.handle) || base.title,
      note: cleanBio(meta.description),
      thumb: await picture(meta.image),
    };
  } catch (e) {
    // still worth keeping: the card shows the handle, and the link works
    return { ...base, failed: e instanceof Error ? e.message : "Couldn't read it" };
  }
}

const OEMBED: Partial<Record<keyof typeof PLATFORMS, (url: string) => string>> = {
  youtube: (u) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`,
  tiktok: (u) => `https://www.tiktok.com/oembed?url=${encodeURIComponent(u)}`,
  vimeo: (u) => `https://vimeo.com/api/oembed.json?width=1280&url=${encodeURIComponent(u)}`,
};

async function post(s: SocialLink, raw: string): Promise<Unfurled> {
  const oembed = OEMBED[s.platform];
  if (oembed) {
    try {
      const j = await readJson(oembed(raw));
      const author = text(j.author_name, 120);
      const handle = (typeof j.author_url === "string" && parseSocial(j.author_url)?.handle) || s.handle;
      return {
        kind: "link",
        title: text(j.title) || (author ? `${author} on ${PLATFORMS[s.platform].name}` : ""),
        url: raw,
        thumb: await picture(j.thumbnail_url),
        social: { platform: s.platform, handle, post: true },
      };
    } catch {
      // fall through to reading the page itself
    }
  }
  const page = await unfurlPage(raw);
  const fromPage = page.canonical ? parseSocial(page.canonical) : null;
  const handle = s.handle || (fromPage?.platform === s.platform ? fromPage.handle : "");
  return { ...page.result, social: { platform: s.platform, handle, post: true } };
}

/** Any web page: its own title, description and preview picture; or the picture or clip itself. */
async function unfurlPage(raw: string): Promise<{ result: Unfurled; canonical?: string }> {
  const { res, url } = await readPage(raw);
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();

  if (type.startsWith("image/") || type.startsWith("video/")) {
    await res.body?.cancel();
    const stored = await storeRemote(url.toString(), type.startsWith("video/") ? 40 * 1024 * 1024 : 15 * 1024 * 1024);
    const name = decodeURIComponent(url.pathname.split("/").pop() ?? "").replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ");
    return {
      result: {
        kind: stored.type.startsWith("video/") ? "video" : "image",
        title: name || url.hostname,
        file: stored.pathname,
        thumb: stored.type.startsWith("image/") ? stored.pathname : undefined,
        mime: stored.type,
        url: url.toString(),
      },
    };
  }

  if (!res.ok) throw new Error(`The site said ${res.status}`);
  const html = new TextDecoder().decode(await readCapped(res, PAGE_MAX).catch(() => new Uint8Array()));
  const meta = readMeta(html, url);
  return {
    result: { kind: "link", title: meta.title || url.hostname, note: meta.description, site: meta.site, thumb: await picture(meta.image), url: url.toString() },
    canonical: meta.canonical || undefined,
  };
}

export async function unfurlLink(raw: string): Promise<Unfurled> {
  const s = parseSocial(raw);
  if (s && !s.post) return account(s);
  try {
    if (s) return await post(s, raw);
    return (await unfurlPage(raw)).result;
  } catch (e) {
    // still worth keeping as a bare link
    return {
      kind: "link",
      title: "",
      url: raw,
      social: s ? { platform: s.platform, handle: s.handle, post: true } : undefined,
      failed: e instanceof Error ? e.message : "Couldn't read it",
    };
  }
}

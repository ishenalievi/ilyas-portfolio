// Social platforms the universe understands: which links are someone's account (a YouTube
// channel, an Instagram or TikTok profile…) and which are one of their posts or videos.
// Shared by the page and the server.

export const PLATFORMS = {
  youtube: { name: "YouTube", colour: "#9b1d30", ink: "#efe6d4", video: true },
  instagram: { name: "Instagram", colour: "#f1ecdf", ink: "#14213d", video: false },
  tiktok: { name: "TikTok", colour: "#14213d", ink: "#efe6d4", video: true },
  x: { name: "X", colour: "#070605", ink: "#efe6d4", video: false },
  threads: { name: "Threads", colour: "#070605", ink: "#efe6d4", video: false },
  bluesky: { name: "Bluesky", colour: "#23365e", ink: "#efe6d4", video: false },
  behance: { name: "Behance", colour: "#23365e", ink: "#efe6d4", video: false },
  dribbble: { name: "Dribbble", colour: "#5a2a6b", ink: "#efe6d4", video: false },
  vimeo: { name: "Vimeo", colour: "#1f4d3a", ink: "#efe6d4", video: true },
  pinterest: { name: "Pinterest", colour: "#7d1424", ink: "#efe6d4", video: false },
  linkedin: { name: "LinkedIn", colour: "#1b6b73", ink: "#efe6d4", video: false },
  twitch: { name: "Twitch", colour: "#5a2a6b", ink: "#efe6d4", video: true },
  arena: { name: "Are.na", colour: "#f1ecdf", ink: "#14213d", video: false },
  substack: { name: "Substack", colour: "#d9a441", ink: "#14213d", video: false },
} as const;

export type PlatformId = keyof typeof PLATFORMS;
export const PLATFORM_IDS = Object.keys(PLATFORMS) as PlatformId[];
export const isPlatform = (v: unknown): v is PlatformId => typeof v === "string" && v in PLATFORMS;

/** Whose account a card is, or whose post. `handle` is "" when a post's author isn't known yet. */
export type Social = { platform: PlatformId; handle: string; post?: boolean };

export type SocialLink = Social & { url: string };

const HANDLE = /^[\p{L}\p{N}._-]{1,100}$/u;
export const isHandle = (h: unknown): h is string => typeof h === "string" && (h === "" || HANDLE.test(h));

const hostIs = (host: string, ...names: string[]) => names.some((n) => host === n || host.endsWith(`.${n}`));

/** The address of an account's page. */
export function profileUrl(platform: PlatformId, handle: string): string {
  const h = encodeURIComponent(handle);
  switch (platform) {
    case "youtube":
      return /^UC[\w-]{20,}$/.test(handle) ? `https://www.youtube.com/channel/${h}` : `https://www.youtube.com/@${h}`;
    case "instagram":
      return `https://www.instagram.com/${h}/`;
    case "tiktok":
      return `https://www.tiktok.com/@${h}`;
    case "x":
      return `https://x.com/${h}`;
    case "threads":
      return `https://www.threads.com/@${h}`;
    case "bluesky":
      return `https://bsky.app/profile/${h}`;
    case "behance":
      return `https://www.behance.net/${h}`;
    case "dribbble":
      return `https://dribbble.com/${h}`;
    case "vimeo":
      return `https://vimeo.com/${h}`;
    case "pinterest":
      return `https://www.pinterest.com/${h}/`;
    case "linkedin":
      return `https://www.linkedin.com/in/${h}/`;
    case "twitch":
      return `https://www.twitch.tv/${h}`;
    case "arena":
      return `https://www.are.na/${h}`;
    case "substack":
      return `https://${h}.substack.com/`;
  }
}

/** What an account is called on its own platform: "@nike", or a channel's id as it is. */
export const atHandle = (s: Pick<Social, "platform" | "handle">) =>
  !s.handle ? "" : s.platform === "youtube" && /^UC[\w-]{20,}$/.test(s.handle) ? s.handle : `@${s.handle.replace(/^@/, "")}`;

// first path parts that are a site's own pages, not somebody's account
const NOT_ACCOUNTS: Partial<Record<PlatformId, string[]>> = {
  instagram: ["explore", "accounts", "direct", "about", "developer", "legal", "stories", "web", "challenge"],
  x: ["home", "explore", "search", "i", "hashtag", "intent", "share", "settings", "messages", "notifications", "login", "signup", "tos", "privacy"],
  behance: ["search", "galleries", "joblist", "assets", "onboarding", "hire", "live", "for_you", "blog"],
  dribbble: ["designers", "jobs", "search", "tags", "stories", "learn", "pro", "signup", "session", "following", "uploads", "hiring"],
  vimeo: ["watch", "categories", "search", "features", "upload", "blog", "ott", "help", "log_in", "join", "solutions", "create", "enterprise", "manage"],
  pinterest: ["search", "ideas", "today", "business", "settings", "login", "explore", "categories"],
  twitch: ["directory", "search", "settings", "downloads", "jobs", "p", "subscriptions", "inventory", "wallet", "drops"],
  arena: ["about", "blog", "explore", "search", "settings", "block", "pricing", "sign_up", "log_in", "editorial", "notifications"],
};

/** Reads a link: is it someone's account or one of their posts, and on which platform? */
export function parseSocial(raw: string): SocialLink | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, "");
  const p = u.pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  const first = (p[0] ?? "").toLowerCase();
  const account = (platform: PlatformId, handle: string): SocialLink | null => {
    const h = handle.replace(/^@/, "");
    if (!h || !HANDLE.test(h) || NOT_ACCOUNTS[platform]?.includes(h.toLowerCase())) return null;
    return { platform, handle: h, url: profileUrl(platform, h) };
  };
  const post = (platform: PlatformId, handle = ""): SocialLink => {
    const h = handle.replace(/^@/, "");
    return { platform, handle: HANDLE.test(h) ? h : "", post: true, url: u.toString() };
  };

  if (hostIs(host, "youtu.be")) return p[0] ? post("youtube") : null;
  if (hostIs(host, "youtube.com", "youtube-nocookie.com")) {
    if (first === "watch" || first === "shorts" || first === "live" || first === "embed") return u.searchParams.get("v") || p[1] ? post("youtube") : null;
    if (first.startsWith("@")) return account("youtube", p[0]);
    if ((first === "channel" || first === "c" || first === "user") && p[1]) return account("youtube", p[1]);
    return null;
  }
  if (hostIs(host, "instagram.com")) {
    if (["p", "reel", "reels", "tv"].includes(first)) return p[1] ? post("instagram") : null;
    if (p[1] && ["p", "reel"].includes(p[1].toLowerCase())) return post("instagram", p[0]);
    return p.length >= 1 ? account("instagram", p[0]) : null;
  }
  if (hostIs(host, "vm.tiktok.com", "vt.tiktok.com")) return post("tiktok");
  if (hostIs(host, "tiktok.com")) {
    if (first === "t" && p[1]) return post("tiktok");
    if (first.startsWith("@")) return p[1] === "video" || p[1] === "photo" ? post("tiktok", p[0]) : account("tiktok", p[0]);
    return null;
  }
  if (hostIs(host, "x.com", "twitter.com")) {
    if (p[1] === "status") return post("x", p[0]);
    return p.length === 1 ? account("x", p[0]) : null;
  }
  if (hostIs(host, "threads.net", "threads.com")) {
    if (!first.startsWith("@")) return null;
    return p[1] === "post" ? post("threads", p[0]) : account("threads", p[0]);
  }
  if (hostIs(host, "bsky.app")) {
    if (first !== "profile" || !p[1]) return null;
    return p[2] === "post" ? post("bluesky", p[1]) : account("bluesky", p[1]);
  }
  if (hostIs(host, "behance.net")) {
    if (first === "gallery") return p[1] ? post("behance") : null;
    return account("behance", p[0] ?? "");
  }
  if (hostIs(host, "dribbble.com")) {
    if (first === "shots") return p[1] ? post("dribbble") : null;
    return account("dribbble", p[0] ?? "");
  }
  if (hostIs(host, "vimeo.com")) {
    if (/^\d+$/.test(first) || (first === "channels" && /^\d+$/.test(p[2] ?? ""))) return post("vimeo");
    if (first === "channels" || first === "groups") return null;
    return account("vimeo", p[0] ?? "");
  }
  if (hostIs(host, "pin.it")) return post("pinterest");
  if (hostIs(host, "pinterest.com") || /(^|\.)pinterest\.[a-z.]+$/.test(host)) {
    if (first === "pin") return p[1] ? post("pinterest") : null;
    if (p.length >= 2) return post("pinterest", p[0]); // one of their boards
    return account("pinterest", p[0] ?? "");
  }
  if (hostIs(host, "linkedin.com")) {
    if (["posts", "feed", "pulse"].includes(first)) return post("linkedin");
    if ((first === "in" || first === "company" || first === "school") && p[1]) {
      const a = account("linkedin", p[1]);
      return a && { ...a, url: `https://www.linkedin.com/${first}/${encodeURIComponent(a.handle)}/` };
    }
    return null;
  }
  if (hostIs(host, "clips.twitch.tv")) return post("twitch");
  if (hostIs(host, "twitch.tv")) {
    if (first === "videos") return p[1] ? post("twitch") : null;
    if (p[1] === "clip" || p[1] === "videos") return post("twitch", p[0]);
    return p.length === 1 ? account("twitch", p[0]) : null;
  }
  if (hostIs(host, "are.na")) return p.length === 1 ? account("arena", p[0]) : null;
  if (host.endsWith(".substack.com")) {
    const name = host.slice(0, -".substack.com".length);
    if (name === "www" || name.includes(".")) return null;
    return first === "p" ? post("substack", name) : account("substack", name);
  }
  if (hostIs(host, "substack.com") && first.startsWith("@")) return account("substack", p[0]);
  return null;
}

/** For posts that are videos: the platform's own player, to watch it in the side sheet. */
export function playerUrl(url: string | undefined, social: Social | undefined): string | null {
  if (!url || !social?.post) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const p = u.pathname.split("/").filter(Boolean);
  if (social.platform === "youtube") {
    const id = u.hostname.endsWith("youtu.be") ? p[0] : u.searchParams.get("v") || (["shorts", "live", "embed"].includes(p[0]) ? p[1] : "");
    return id && /^[\w-]{6,20}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}?rel=0` : null;
  }
  if (social.platform === "vimeo") {
    const id = p.find((s) => /^\d+$/.test(s));
    return id ? `https://player.vimeo.com/video/${id}?dnt=1` : null;
  }
  if (social.platform === "tiktok") {
    const i = p.indexOf("video");
    const id = i >= 0 ? p[i + 1] : "";
    return id && /^\d+$/.test(id) ? `https://www.tiktok.com/player/v1/${id}?music_info=1&description=1` : null;
  }
  return null;
}

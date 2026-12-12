// The visual universe's data: what a thing in it looks like, how changes are applied,
// how things sort themselves into galaxies, and which threads tie them together.
// Shared by the page (in the browser) and the private store (on the server).

import { PLATFORMS, atHandle, isHandle, isPlatform, type Social } from "./platforms";

export const CATEGORIES = [
  { id: "concept", label: "Concepts", colour: "#1b6b73" },
  { id: "campaign", label: "Campaigns", colour: "#9b1d30" },
  { id: "type", label: "Typography", colour: "#d9a441" },
  { id: "designer", label: "Designers", colour: "#23365e" },
  { id: "aesthetic", label: "Design styles", colour: "#5a2a6b" },
  { id: "motion", label: "Motion", colour: "#1f4d3a" },
  { id: "game", label: "Games", colour: "#2f5fd0" },
  { id: "book", label: "Books", colour: "#b08d57" },
  { id: "film", label: "Film & TV", colour: "#a62bc0" },
  { id: "misc", label: "Loose ends", colour: "#7d1424" },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]["id"];
export const categoryOf = (id: string) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];

export const KINDS = ["image", "video", "link", "note", "font", "colour", "account"] as const;
export type Kind = (typeof KINDS)[number];

export type Item = {
  id: string;
  kind: Kind;
  title: string;
  category: CategoryId;
  /** "auto": autosort may move it. "manual": the owner picked the galaxy, autosort leaves it alone. */
  sorted: "auto" | "manual";
  tags: string[];
  note: string;
  url?: string;
  /** the full file in the private store (picture, clip or font) */
  file?: string;
  /** the small picture the 3D space shows */
  thumb?: string;
  mime?: string;
  /** main colour and a few more, "#rrggbb" */
  colour?: string;
  palette?: string[];
  /** width / height of the thumb */
  ratio?: number;
  source?: string;
  /** a social account (kind "account"), or a post on one (kind "link") */
  social?: Social;
  /** what the encyclopedia says the thing is (a game, a book…), looked up when it was added */
  identified?: CategoryId;
  added: string;
};

/** A red string the owner tied by hand. */
export type Link = { id: string; a: string; b: string };

export type Universe = { version: 1; items: Item[]; links: Link[]; updated: string };

export type Op =
  | { op: "add"; items: Item[]; links?: Link[] }
  | { op: "update"; id: string; patch: Partial<Omit<Item, "id" | "added">> }
  | { op: "remove"; ids: string[] }
  | { op: "link"; link: Link }
  | { op: "unlink"; id: string };

export const emptyUniverse = (): Universe => ({ version: 1, items: [], links: [], updated: new Date(0).toISOString() });

export const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
};

// ---------- checking what comes in ----------

const FILE = /^universe\/files\/[a-z0-9][a-z0-9._-]{0,80}$/i;
const HEX = /^#[0-9a-f]{6}$/i;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const httpUrl = (v: unknown) => {
  if (typeof v !== "string" || v.length > 2000) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
};
export const isFilePath = (p: unknown): p is string => typeof p === "string" && FILE.test(p) && !p.includes("..");
export const cleanTag = (t: string) =>
  t
    .toLowerCase()
    .replace(/^#/, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 40);

/** Keeps only the fields a thing may have, in the shapes they must have. */
export function cleanItem(x: unknown): Item | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const id = str(o.id, 24);
  if (!/^[a-z0-9]{4,24}$/.test(id)) return null;
  const kind = KINDS.includes(o.kind as Kind) ? (o.kind as Kind) : null;
  if (!kind) return null;
  const tags = Array.isArray(o.tags) ? [...new Set(o.tags.map((t) => cleanTag(str(t, 60))).filter(Boolean))].slice(0, 30) : [];
  const palette = Array.isArray(o.palette) ? o.palette.filter((c): c is string => typeof c === "string" && HEX.test(c)).slice(0, 6) : undefined;
  const ratio = typeof o.ratio === "number" && o.ratio > 0.05 && o.ratio < 20 ? o.ratio : undefined;
  const so = o.social && typeof o.social === "object" ? (o.social as Record<string, unknown>) : null;
  const social: Social | undefined =
    so && isPlatform(so.platform) && isHandle(so.handle) && (so.handle || so.post === true)
      ? { platform: so.platform, handle: so.handle, ...(so.post === true ? { post: true } : {}) }
      : undefined;
  return {
    id,
    kind,
    title: str(o.title, 300).trim() || "Untitled",
    category: CATEGORIES.some((c) => c.id === o.category) ? (o.category as CategoryId) : "misc",
    sorted: o.sorted === "manual" ? "manual" : "auto",
    tags,
    note: str(o.note, 50_000),
    url: httpUrl(o.url),
    file: isFilePath(o.file) ? o.file : undefined,
    thumb: isFilePath(o.thumb) ? o.thumb : undefined,
    mime: str(o.mime, 80) || undefined,
    colour: typeof o.colour === "string" && HEX.test(o.colour) ? o.colour.toLowerCase() : undefined,
    palette: palette?.length ? palette.map((c) => c.toLowerCase()) : undefined,
    ratio,
    source: str(o.source, 40) || undefined,
    social: kind === "account" && social?.post ? undefined : social,
    identified: CATEGORIES.some((c) => c.id === o.identified && c.id !== "misc") ? (o.identified as CategoryId) : undefined,
    added: typeof o.added === "string" && !Number.isNaN(Date.parse(o.added)) ? new Date(o.added).toISOString() : new Date().toISOString(),
  };
}

function cleanLink(x: unknown): Link | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const [id, a, b] = [str(o.id, 24), str(o.a, 24), str(o.b, 24)];
  if (!id || !a || !b || a === b) return null;
  return { id, a, b };
}

export function cleanUniverse(x: unknown): Universe {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const items = (Array.isArray(o.items) ? o.items : []).map(cleanItem).filter((i): i is Item => !!i);
  const ids = new Set(items.map((i) => i.id));
  const links = (Array.isArray(o.links) ? o.links : []).map(cleanLink).filter((l): l is Link => !!l && ids.has(l.a) && ids.has(l.b));
  return { version: 1, items, links, updated: typeof o.updated === "string" ? o.updated : new Date().toISOString() };
}

/** Checks one change sent from the page. Returns null for anything malformed. */
export function cleanOp(x: unknown): Op | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  switch (o.op) {
    case "add": {
      const items = (Array.isArray(o.items) ? o.items : []).slice(0, 500).map(cleanItem).filter((i): i is Item => !!i);
      const links = (Array.isArray(o.links) ? o.links : []).slice(0, 1000).map(cleanLink).filter((l): l is Link => !!l);
      return items.length || links.length ? { op: "add", items, links } : null;
    }
    case "update": {
      const id = str(o.id, 24);
      if (!id || !o.patch || typeof o.patch !== "object") return null;
      // check the patch by cleaning a whole thing made from it, then keep only the fields that were sent
      const sent = o.patch as Record<string, unknown>;
      const probe = cleanItem({ id: "probe", kind: "note", ...sent });
      if (!probe) return null;
      const patch: Record<string, unknown> = {};
      for (const k of Object.keys(sent)) if (k !== "id" && k !== "added" && k in probe) patch[k] = probe[k as keyof Item];
      // a field sent as null or "" means "clear it"
      for (const k of ["url", "file", "thumb", "colour", "palette", "ratio", "social", "identified"] as const) if (k in sent && (sent[k] === null || sent[k] === "")) patch[k] = undefined;
      return { op: "update", id, patch: patch as Partial<Item> };
    }
    case "remove": {
      const ids = (Array.isArray(o.ids) ? o.ids : []).map((i) => str(i, 24)).filter(Boolean).slice(0, 500);
      return ids.length ? { op: "remove", ids } : null;
    }
    case "link": {
      const link = cleanLink(o.link);
      return link ? { op: "link", link } : null;
    }
    case "unlink": {
      const id = str(o.id, 24);
      return id ? { op: "unlink", id } : null;
    }
  }
  return null;
}

// ---------- applying changes ----------

/** Applies changes and lists the stored files nothing uses any more. */
export function applyOps(u: Universe, ops: Op[]): { universe: Universe; orphans: string[] } {
  let items = u.items;
  let links = u.links;
  const before = new Set(u.items.flatMap((i) => [i.file, i.thumb]).filter((f): f is string => !!f));
  for (const op of ops) {
    if (op.op === "add") {
      const have = new Set(items.map((i) => i.id));
      items = [...items, ...op.items.filter((i) => !have.has(i.id))];
      const ids = new Set(items.map((i) => i.id));
      const pairs = new Set(links.map((l) => pairKey(l.a, l.b)));
      for (const l of op.links ?? []) {
        if (!ids.has(l.a) || !ids.has(l.b) || pairs.has(pairKey(l.a, l.b))) continue;
        pairs.add(pairKey(l.a, l.b));
        links = [...links, l];
      }
    } else if (op.op === "update") {
      items = items.map((i) => (i.id === op.id ? { ...i, ...op.patch, id: i.id, added: i.added } : i));
    } else if (op.op === "remove") {
      const gone = new Set(op.ids);
      items = items.filter((i) => !gone.has(i.id));
      links = links.filter((l) => !gone.has(l.a) && !gone.has(l.b));
    } else if (op.op === "link") {
      const { a, b } = op.link;
      const ids = new Set(items.map((i) => i.id));
      if (ids.has(a) && ids.has(b) && !links.some((l) => pairKey(l.a, l.b) === pairKey(a, b))) links = [...links, op.link];
    } else if (op.op === "unlink") {
      links = links.filter((l) => l.id !== op.id);
    }
  }
  const after = new Set(items.flatMap((i) => [i.file, i.thumb]).filter((f): f is string => !!f));
  return {
    universe: { version: 1, items, links, updated: new Date().toISOString() },
    orphans: [...before].filter((f) => !after.has(f)),
  };
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// ---------- autosort ----------

export const hostOf = (url?: string) => {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

const HOSTS: Record<CategoryId, string[]> = {
  type: [
    "fonts.google.com", "fontsinuse.com", "typewolf.com", "klim.co.nz", "commercialtype.com", "pangrampangram.com", "grillitype.com",
    "abcdinamo.com", "colophon-foundry.org", "futurefonts.xyz", "myfonts.com", "fontshare.com", "typotheque.com", "ohnotype.co",
    "productiontype.com", "vj-type.com", "displaay.net", "monotype.com", "typography.com", "fontstand.com", "losttype.com",
    "fontfabric.com", "sharptype.co", "velvetyne.fr", "205.tf", "typeforyou.org", "fonts.adobe.com", "xyztype.com",
  ],
  designer: ["behance.net", "dribbble.com", "cargo.site", "readymag.com", "itsnicethat.com", "linkedin.com", "layers.to", "posters.studio"],
  campaign: [
    "adsoftheworld.com", "lbbonline.com", "adage.com", "campaignlive.co.uk", "campaignlive.com", "shots.net", "dandad.org", "canneslions.com",
    "theinspirationroom.com", "adweek.com", "oneclub.org", "thedrum.com", "creativereview.co.uk", "musebycl.io", "adforum.com",
  ],
  motion: ["vimeo.com", "youtube.com", "youtu.be", "motionographer.com", "stashmedia.tv", "lottiefiles.com", "tiktok.com", "artofthetitle.com"],
  aesthetic: ["pinterest.com", "pin.it", "are.na", "cosmos.so", "savee.it", "tumblr.com", "unsplash.com", "flickr.com", "instagram.com", "siteinspire.com", "godly.website", "awwwards.com"],
  concept: ["wikipedia.org", "medium.com", "substack.com", "arxiv.org", "aeon.co", "lesswrong.com", "notion.site"],
  game: [
    "store.steampowered.com", "steamcommunity.com", "itch.io", "igdb.com", "backloggd.com", "howlongtobeat.com", "gog.com", "epicgames.com",
    "nintendo.com", "playstation.com", "xbox.com", "boardgamegeek.com", "mobygames.com",
  ],
  book: ["goodreads.com", "openlibrary.org", "thestorygraph.com", "bookshop.org", "literal.club", "penguinrandomhouse.com", "isbndb.com"],
  film: ["imdb.com", "letterboxd.com", "themoviedb.org", "mubi.com", "criterion.com", "rottentomatoes.com", "trakt.tv", "myanimelist.net", "anilist.co"],
  misc: [],
};

const WORDS: Record<CategoryId, RegExp> = {
  type: /\b(type ?face|typefaces|fonts?|foundry|serif|sans|glyphs?|lettering|typograph\w*|specimen|kerning|letterforms?|grotesk|grotesque|display face)\b/i,
  designer: /\b(designers?|studio|art director|creative director|illustrators?|portfolio|photographers?|directors?|founders?)\b/i,
  campaign: /\b(campaigns?|ads?|advert\w*|commercials?|billboards?|ooh|activation|spots?|agency|brand film|launch|stunt|guerrilla)\b/i,
  motion: /\b(motion|animat\w*|mograph|cgi|3d|title sequence|vfx|loops?|gifs?|kinetic|frame by frame|showreel|reel)\b/i,
  aesthetic: /\b(aesthetics?|design styles?|moodboard|mood|[a-z]+core|vibes?|palettes?|textures?|interiors?|fashion|photography|editorial|look ?book|colou?rs?)\b/i,
  concept: /\b(concepts?|ideas?|theory|theories|principles?|frameworks?|essays?|philosophy|thinking|mental model|thesis|why|manifesto)\b/i,
  game: /\b(video ?games?|games?|gaming|rpg|jrpg|roguelike|metroidvania|soulslike|indie game|playstation|nintendo|xbox|switch 2|steam deck|speedrun)\b/i,
  book: /\b(books?|novels?|novella|authors?|reading list|memoir|manga|comics?|graphic novel|isbn|paperback|hardcover|chapters?)\b/i,
  film: /\b(films?|movies?|cinema|cinematography|tv series|tv show|television|sitcom|anime|episodes?|seasons? \d+|trailer|screenplay)\b/i,
  misc: /$^/,
};

/** What the owner's own picks teach autosort: which sites and tags belong to which galaxy. */
export type SortHints = { hosts: Map<string, CategoryId>; tags: Map<string, Map<CategoryId, number>> };

export function sortHints(items: Item[]): SortHints {
  const hosts = new Map<string, CategoryId>();
  const tags = new Map<string, Map<CategoryId, number>>();
  for (const i of items) {
    if (i.sorted !== "manual") continue;
    const h = hostOf(i.url);
    if (h) hosts.set(h, i.category);
    for (const t of i.tags) {
      const m = tags.get(t) ?? new Map<CategoryId, number>();
      m.set(i.category, (m.get(i.category) ?? 0) + 1);
      tags.set(t, m);
    }
  }
  return { hosts, tags };
}

/** Picks a galaxy from what the thing is, where it came from and the words around it. */
export function autosort(item: Pick<Item, "kind" | "url" | "title" | "tags" | "note" | "mime" | "social" | "identified">, hints?: SortHints): CategoryId {
  const score = new Map<CategoryId, number>();
  const add = (c: CategoryId, n: number) => score.set(c, (score.get(c) ?? 0) + n);

  // looked up and known for sure: a game is a game, whatever the note around it says
  if (item.identified) add(item.identified, 12);

  if (item.kind === "font") add("type", 10);
  if (item.kind === "colour") add("aesthetic", 6);
  if (item.kind === "video" || item.mime === "image/gif") add("motion", 3);
  if (item.kind === "note") add("concept", 1.5);
  if (item.kind === "image") add("aesthetic", 1);
  // accounts are people and studios
  if (item.kind === "account") add("designer", 4);
  if (item.social?.post && PLATFORMS[item.social.platform].video) add("motion", 1);

  const host = hostOf(item.url);
  if (host) {
    for (const [c, list] of Object.entries(HOSTS) as [CategoryId, string[]][]) {
      if (list.some((h) => host === h || host.endsWith(`.${h}`))) add(c, 3);
    }
    const learnt = hints?.hosts.get(host);
    if (learnt) add(learnt, 5);
  }

  const text = `${item.title} ${item.tags.join(" ")} ${item.note.slice(0, 2000)}`;
  for (const [c, re] of Object.entries(WORDS) as [CategoryId, RegExp][]) {
    const hits = text.match(new RegExp(re.source, "gi"))?.length ?? 0;
    if (hits) add(c, Math.min(hits, 3) * 1.6);
  }
  for (const t of item.tags) {
    for (const [c, n] of hints?.tags.get(t) ?? []) add(c, Math.min(n, 3));
  }

  let best: CategoryId = item.kind === "note" ? "concept" : item.kind === "account" ? "designer" : item.kind === "link" ? "misc" : "aesthetic";
  let top = 0;
  for (const [c, n] of score) if (n > top) [best, top] = [c, n];
  return best;
}

/**
 * What an encyclopedia's one-line description says a thing is: "2017 video game" → game,
 * "1949 dystopian novel by George Orwell" → book, "Art movement" → design style.
 * Reads the head of the line first (before "by", "of", "developed"…), where the noun that names it sits.
 */
const DESCRIBED: [CategoryId, RegExp][] = [
  ["game", /\b(video ?games?|board games?|card games?|tabletop|role-playing games?|game series|game franchise|esports?|mobile games?|games?)\b/gi],
  ["book", /\b(novels?|novellas?|books?|memoirs?|short stor(?:y|ies)|poems?|poetry|comics?|comic book|manga|graphic novels?|light novels?|literary works?|non-?fiction|essays?|treatises?|plays?|book series|fairy tales?)\b/gi],
  ["film", /\b(films?|movies?|television series|tv series|television programs?|television shows?|miniseries|sitcoms?|anime|animated series|web series|documentar(?:y|ies)|film series|soap opera)\b/gi],
  ["type", /\b(typefaces?|fonts?|type foundry|typeface family|font family)\b/gi],
  ["campaign", /\b(advertising campaigns?|ad campaigns?|advertisements?|commercials?|slogans?|marketing campaigns?)\b/gi],
  ["motion", /\b(motion graphics|animation techniques?|title sequences?|visual effects)\b/gi],
  ["designer", /\b(designers?|art directors?|creative directors?|illustrators?|photographers?|architects?|typographers?|artists?|painters?|animators?|design studios?|design firms?|design agency|creative agency|advertising agency|filmmakers?|directors?)\b/gi],
  ["aesthetic", /\b(art movements?|design movements?|architectural styles?|styles?|aesthetics?|subcultures?|fashion|art genres?|genre of (?:art|design|architecture)|artistic movements?|movements? in (?:art|design|architecture))\b/gi],
  ["concept", /\b(concepts?|theor(?:y|ies)|principles?|ideas?|philosophy|philosophical|phenomen(?:on|a)|paradox(?:es)?|fallac(?:y|ies)|bias|effect|laws?|heuristics?|methods?|terms?|ideolog(?:y|ies)|thought experiments?|models?|frameworks?)\b/gi],
];

function lastHit(text: string): CategoryId | null {
  let best: CategoryId | null = null;
  let at = -1;
  for (const [c, re] of DESCRIBED) {
    for (const m of text.matchAll(re)) {
      const end = (m.index ?? 0) + m[0].length;
      // the later the word, the more it's the head noun ("video game developer" is a designer… well, a studio)
      if (end > at) [best, at] = [c, end];
    }
  }
  return best;
}

export function categoryFromDescription(description: string): CategoryId | null {
  const d = description.toLowerCase().replace(/\s+/g, " ").trim();
  if (!d || /disambiguation|topics referred to by the same term/.test(d)) return null;
  const head = d.split(/\s(?:by|of|from|developed|published|written|directed|created|produced|based|set|featuring|about|for|in which|starring|that|which|who)\s|[,;(]/)[0];
  return lastHit(head) ?? lastHit(d);
}

// ---------- threads ----------

export type Why = "string" | "wiki" | "tag" | "account" | "source" | "colour";
export type Thread = { key: string; source: string; target: string; why: Why; label: string; linkId?: string };

export const WHY_LABEL: Record<Why, string> = {
  string: "Red string",
  wiki: "[[Linked]] in a note",
  tag: "Shared tags",
  account: "Same account",
  source: "Same source",
  colour: "Same colours",
};

const hashTags = (note: string) => [...note.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]{2,40})/gu)].map((m) => cleanTag(m[1]));
/** The owner's tags plus any #tags written in the note. */
export const allTags = (i: Item) => [...new Set([...i.tags, ...hashTags(i.note)])];
export const wikiLinks = (note: string) => [...note.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => m[1].trim().toLowerCase());

// Big sites where two things from the same address have nothing else in common,
// unless it's the same profile (behance.net/someone).
const PROFILE_HOSTS = ["behance.net", "dribbble.com", "instagram.com", "x.com", "twitter.com", "vimeo.com", "youtube.com", "are.na", "tiktok.com", "linkedin.com", "pinterest.com", "medium.com", "github.com"];
const GENERIC_HOSTS = ["youtu.be", "google.com", "wikipedia.org", "pin.it", "t.co", "bit.ly", "substack.com", "notion.site", "unsplash.com", "flickr.com", "tumblr.com"];

function sourceKey(i: Item) {
  // social accounts and their posts tie up by account instead
  if (i.social) return "";
  const url = i.url;
  const host = hostOf(url);
  if (!host || GENERIC_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return "";
  if (PROFILE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
    const first = new URL(url!).pathname.split("/").filter(Boolean)[0];
    if (!first || ["watch", "p", "reel", "status", "pin", "in", "gallery", "shots", "video", "channel"].includes(first)) return "";
    return `${host}/${first.toLowerCase()}`;
  }
  return host;
}

function lab(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v: number) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const [x, y, z] = [f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), f(r * 0.2126 + g * 0.7152 + b * 0.0722), f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883)];
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/**
 * Every thread in the universe: the red strings the owner tied, plus the ones that tie
 * themselves (a [[link]] in a note, shared tags, the same source, and close colours if asked).
 */
export function threads(u: Universe, opts: { colour: boolean }): Thread[] {
  const out: Thread[] = [];
  const seen = new Set<string>();
  const ids = new Set(u.items.map((i) => i.id));
  const push = (a: string, b: string, why: Why, label: string, linkId?: string) => {
    if (a === b || !ids.has(a) || !ids.has(b)) return;
    const key = pairKey(a, b);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, source: a, target: b, why, label, linkId });
  };

  for (const l of u.links) push(l.a, l.b, "string", WHY_LABEL.string, l.id);

  const byTitle = new Map(u.items.map((i) => [i.title.trim().toLowerCase(), i.id]));
  for (const i of u.items) for (const w of wikiLinks(i.note)) {
    const target = byTitle.get(w);
    if (target) push(i.id, target, "wiki", `[[${w}]]`);
  }

  // shared tags: each thing ties itself to the few that share the most tags with it
  const tags = new Map(u.items.map((i) => [i.id, allTags(i)]));
  const byTag = new Map<string, string[]>();
  for (const [id, ts] of tags) for (const t of ts) byTag.set(t, [...(byTag.get(t) ?? []), id]);
  for (const [id, ts] of tags) {
    const shared = new Map<string, string[]>();
    for (const t of ts) for (const other of byTag.get(t) ?? []) if (other !== id) shared.set(other, [...(shared.get(other) ?? []), t]);
    [...shared.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 4)
      .forEach(([other, common]) => push(id, other, "tag", common.map((t) => `#${t}`).join(" ")));
  }

  // same account: every post ties to the account's own card, or they chain up if it has none
  const byAccount = new Map<string, Item[]>();
  for (const i of u.items) {
    if (!i.social?.handle) continue;
    const k = `${i.social.platform}:${i.social.handle.toLowerCase()}`;
    byAccount.set(k, [...(byAccount.get(k) ?? []), i]);
  }
  for (const list of byAccount.values()) {
    const s = list[0].social!;
    const label = `${atHandle(s)} · ${PLATFORMS[s.platform].name}`;
    const hub = list.find((i) => i.kind === "account");
    const posts = list.filter((i) => i !== hub).sort((a, b) => a.added.localeCompare(b.added));
    if (hub) for (const i of posts) push(hub.id, i.id, "account", label);
    else for (let n = 1; n < posts.length; n++) push(posts[n - 1].id, posts[n].id, "account", label);
  }

  // same source: chained in the order they were added
  const bySource = new Map<string, Item[]>();
  for (const i of u.items) {
    const k = sourceKey(i);
    if (k) bySource.set(k, [...(bySource.get(k) ?? []), i]);
  }
  for (const [k, list] of bySource) {
    list.sort((a, b) => a.added.localeCompare(b.added));
    for (let n = 1; n < list.length; n++) push(list[n - 1].id, list[n].id, "source", k);
  }

  if (opts.colour) {
    const coloured = u.items.filter((i) => i.colour).map((i) => ({ id: i.id, hex: i.colour!, lab: lab(i.colour!) }));
    for (const a of coloured) {
      coloured
        .filter((b) => b.id !== a.id)
        .map((b) => ({ b, d: Math.hypot(a.lab[0] - b.lab[0], a.lab[1] - b.lab[1], a.lab[2] - b.lab[2]) }))
        .filter((x) => x.d < 14)
        .sort((x, y) => x.d - y.d)
        .slice(0, 2)
        .forEach(({ b }) => push(a.id, b.id, "colour", `${a.hex} ≈ ${b.hex}`));
    }
  }
  return out;
}

/** Hue, saturation and lightness (0–1 each) of "#rrggbb". */
export function hsl(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h / 6, s, l };
}

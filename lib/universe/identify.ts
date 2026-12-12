// Works out what a newly added thing is and finds a picture of it.
// Looks its title up on Wikipedia (free, no key, no account): the article's one-line
// description says what it is ("2017 video game", "1949 novel by George Orwell"), and its
// lead picture (a box art, a book cover, a poster, a painting) becomes the card's picture.
// Pinterest has no public search a site may use (its API only searches your own pins, and
// copying its search pages breaks its terms), so Pinterest pictures come in by pasting a pin
// link on the card instead (see Panel.tsx).

import "server-only";
import { categoryFromDescription, type CategoryId } from "./model";
import { fetchPublic, readCapped, storeRemote } from "./web";

export type Identified = {
  /** the article it matched */
  title?: string;
  description?: string;
  page?: string;
  category?: CategoryId;
  thumb?: string;
  ratio?: number;
};

type Page = {
  pageid: number;
  title: string;
  index?: number;
  description?: string;
  thumbnail?: { source: string; width: number; height: number };
  pageprops?: { disambiguation?: string };
};

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !["the", "a", "an", "of", "and", "by", "on", "in"].includes(w));

/**
 * Only takes an article that is plainly the same thing: "Hollow Knight" finds Hollow Knight,
 * but "thoughts on brutalism for the kitchen" doesn't get some random article's picture.
 */
export function sameThing(asked: string, article: string) {
  const a = words(asked);
  const b = words(article);
  if (!a.length || !b.length) return false;
  const inA = b.filter((w) => a.includes(w)).length;
  const inB = a.filter((w) => b.includes(w)).length;
  // every word of the article's name is in what was typed, and what was typed is mostly the name
  return inA === b.length && inB / a.length >= 0.6;
}

/** What to look up: the title, without what sites and file names tack on. */
export function lookupText(title: string) {
  return title
    .replace(/\s*[|•·–—]\s.*$/, "")
    .replace(/\s+on\s+(Steam|Goodreads|IMDb|Letterboxd|Netflix|Amazon)\b.*$/i, "")
    .replace(/\s*-\s*(Wikipedia|IMDb|Goodreads)$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

async function search(q: string): Promise<Page[]> {
  const api = new URL("https://en.wikipedia.org/w/api.php");
  const params: Record<string, string> = {
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrsearch: q,
    gsrlimit: "5",
    gsrnamespace: "0",
    prop: "pageimages|description|pageprops",
    piprop: "thumbnail",
    // covers, box art and posters are "non-free" on Wikipedia; fine for a private moodboard
    pilicense: "any",
    pithumbsize: "900",
    ppprop: "disambiguation",
    redirects: "1",
  };
  for (const [k, v] of Object.entries(params)) api.searchParams.set(k, v);
  const { res } = await fetchPublic(api.toString(), "application/json", 7000);
  if (!res.ok) throw new Error(`Wikipedia said ${res.status}`);
  const j = JSON.parse(new TextDecoder().decode(await readCapped(res, 512 * 1024))) as { query?: { pages?: Page[] } };
  return (j.query?.pages ?? []).sort((x, y) => (x.index ?? 99) - (y.index ?? 99));
}

/** Looks a thing up. `picture: false` skips saving a picture (it already has one). */
export async function identify(title: string, picture = true): Promise<Identified> {
  const q = lookupText(title);
  if (q.length < 2 || q.split(" ").length > 10) return {};
  const pages = await search(q);
  const page = pages.find((p) => !("disambiguation" in (p.pageprops ?? {})) && sameThing(q, p.title));
  if (!page) return {};
  const out: Identified = {
    title: page.title,
    description: page.description,
    page: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
    category: categoryFromDescription(page.description ?? "") ?? undefined,
  };
  const t = page.thumbnail;
  // skip tiny icons and logos-as-svg-renders under 120px
  if (picture && t?.source && t.width >= 120 && t.height >= 120) {
    const stored = await storeRemote(t.source).catch(() => null);
    if (stored?.type.startsWith("image/")) {
      out.thumb = stored.pathname;
      out.ratio = t.width / t.height;
    }
  }
  return out;
}

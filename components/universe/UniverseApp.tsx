"use client";

// The visual universe: the owner's private 3D net of concepts, campaigns, typefaces,
// designers and aesthetics. Everything around the 3D space lives here: loading and saving,
// importing, autosort, search, filters and the picked card's sheet.

import dynamic from "next/dynamic";
import NextLink from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Torn } from "@/components/collage";
import {
  CATEGORIES,
  applyOps,
  autosort,
  categoryOf,
  cleanItem,
  cleanUniverse,
  hostOf,
  newId,
  sortHints,
  threads as findThreads,
  type CategoryId,
  type Item,
  type Link,
  type Op,
  type Universe,
} from "@/lib/universe/model";
import { atHandle, parseSocial, profileUrl, type PlatformId } from "@/lib/universe/platforms";
import { ApiError, checkSpace, fetchUniverse, fileUrl, identify, pullArena, sendOps, storeFile, unfurl, type Identified, type SpaceReport, type Storage, type Unfurled } from "./api";
import { clipboardFiles, coloursOf, makeItem, parseText, prepareFiles, shrinkForThumb, type Prepared } from "./imports";
import { ImportSheet } from "./ImportSheet";
import { Panel } from "./Panel";
import type { Layout, ViewState } from "./Scene";

const Scene = dynamic(() => import("./Scene"), { ssr: false });

const LAYOUTS: { id: Layout; label: string }[] = [
  { id: "galaxies", label: "Galaxies" },
  { id: "web", label: "Web" },
  { id: "colour", label: "Colour" },
  { id: "time", label: "Timeline" },
];

const motionQuery = "(prefers-reduced-motion: reduce)";
function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(motionQuery);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => matchMedia(motionQuery).matches,
    () => false,
  );
}

/** Runs jobs a few at a time. */
async function inBatches<T, R>(list: T[], size: number, job: (x: T, i: number) => Promise<R>) {
  const out: R[] = new Array(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, list.length) }, async () => {
      while (next < list.length) {
        const i = next++;
        out[i] = await job(list[i], i);
      }
    }),
  );
  return out;
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

type Problem = "gone" | "storage" | "offline";

// Changes that didn't reach the store (signed out, offline, the store hiccuped) wait here,
// on this device, until they can be saved. Nothing gets quietly lost.
const UNSAVED = "uv-unsaved";
const readUnsaved = (): Op[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(UNSAVED) ?? "[]");
    return Array.isArray(v) ? (v as Op[]) : [];
  } catch {
    return [];
  }
};
/** Keeps changes that couldn't be saved on this device. False when they're too big for the browser to keep. */
const writeUnsaved = (ops: Op[]) => {
  try {
    if (ops.length) localStorage.setItem(UNSAVED, JSON.stringify(ops));
    else localStorage.removeItem(UNSAVED);
    return true;
  } catch {
    return false;
  }
};
/** Stored files that changes waiting on this device still point to: never cleared out as leftovers. */
const waitingFiles = (ops: Op[]) =>
  ops.flatMap((o) => (o.op === "add" ? o.items.flatMap((i) => [i.file, i.thumb]) : o.op === "update" ? [o.patch.file, o.patch.thumb] : [])).filter((f): f is string => !!f);
const storeFullError = (e: unknown) => e instanceof ApiError && e.status === 507;
const mb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.ceil(bytes / 1e3)} KB`);
const signedOutError = (e: unknown) => e instanceof ApiError && e.status === 404;
// worth trying again later: no connection, or the store/server failed (not "your change was malformed")
const retryable = (e: unknown) => e instanceof TypeError || (e instanceof ApiError && (e.status === 404 || e.status === 502 || e.status === 504 || e.status === 507 || e.status >= 520));

export function UniverseApp() {
  const [universe, setUniverse] = useState<Universe | null>(null);
  const [storage, setStorage] = useState<Storage>("blob");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("galaxies");
  const [hidden, setHidden] = useState<ReadonlySet<CategoryId>>(new Set());
  const [colourThreads, setColourThreads] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [dropping, setDropping] = useState(false);
  const [aim, setAim] = useState<{ n: number; to: "selected" | "all" }>({ n: 0, to: "all" });
  const [unsaved, setUnsaved] = useState(0);
  const [signedOut, setSignedOut] = useState(false);
  const [storeFull, setStoreFull] = useState(false);
  const [space, setSpace] = useState<SpaceReport | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const saving = useRef(0);
  const loadedAt = useRef(0);
  const reduced = useReducedMotion();
  const search = useRef<HTMLInputElement>(null);
  const current = useRef<Universe | null>(null);
  const tried = useRef(new Set<string>());

  useEffect(() => {
    current.current = universe;
  }, [universe]);

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5200);
  }, []);

  const fail = useCallback(
    (e: unknown) => {
      if (signedOutError(e)) {
        if (current.current) setSignedOut(true);
        else setProblem("gone");
      } else if (e instanceof ApiError && e.status === 503) setProblem("storage");
      else toast(e instanceof Error ? `That didn't work: ${e.message}` : "That didn't work.");
    },
    [toast],
  );

  const load = useCallback(() => {
    loadedAt.current = Date.now();
    return fetchUniverse()
      .then(({ universe, storage }) => {
        setUniverse(universe);
        setStorage(storage);
        setProblem(null);
        setSignedOut(false);
        // how the owner last had it arranged
        const saved = localStorage.getItem("uv-layout") as Layout | null;
        if (saved && LAYOUTS.some((l) => l.id === saved) && !current.current) setLayout(saved);
        if (!current.current) setColourThreads(localStorage.getItem("uv-colour-threads") === "1");
      })
      .catch((e) => {
        if (signedOutError(e) && current.current) setSignedOut(true);
        else if (signedOutError(e)) setProblem("gone");
        else if (e instanceof ApiError && e.status === 503) setProblem("storage");
        else if (!current.current) setProblem("offline");
      });
  }, []);

  /** Saves whatever was waiting on this device, oldest first. */
  const flush = useCallback(async () => {
    let queue = readUnsaved();
    if (!queue.length) return setUnsaved(0);
    const total = queue.length;
    saving.current++;
    try {
      const { universe } = await sendOps(queue, (d, t) => t > 1 && setBusy(`Saving ${d} of ${t}`));
      setUniverse(universe);
      queue = [];
      writeUnsaved(queue);
      setSignedOut(false);
      setStoreFull(false);
      setTooBig(false);
      toast(`Saved ${total === 1 ? "the change" : `${total} changes`} that ${total === 1 ? "was" : "were"} waiting.`);
    } catch (e) {
      if (signedOutError(e)) setSignedOut(true);
      else if (storeFullError(e)) setStoreFull(true);
      else toast("Still couldn't save. It's kept here; try again in a bit.");
    } finally {
      setBusy(null);
      saving.current--;
      setUnsaved(readUnsaved().length);
    }
  }, [toast]);

  /** Files that must never be cleared out: everything on screen, plus changes waiting on this device. */
  const keepFiles = useCallback(
    () => [...(current.current?.items ?? []).flatMap((i) => [i.file, i.thumb]).filter((f): f is string => !!f), ...waitingFiles(readUnsaved())],
    [],
  );

  /** The full-store banner: first see what's taking the room, then (on a second press) clear the leftovers and save. */
  const freeSpace = useCallback(
    async (free: boolean) => {
      setBusy(free ? "Clearing out leftovers" : "Checking the store");
      try {
        const report = await checkSpace(keepFiles(), free);
        setSpace(report);
        if (free) {
          toast(`Cleared ${mb(report.freed ?? 0)} of leftovers. ${mb(report.used)} in use now.`);
          if (report.used < 0.97e9) {
            setStoreFull(false);
            setSpace(null);
            await flush();
          }
        }
      } catch (e) {
        if (signedOutError(e)) setSignedOut(true);
        else toast(e instanceof Error ? `Couldn't check the store: ${e.message}` : "Couldn't check the store.");
      } finally {
        setBusy(null);
      }
    },
    [flush, keepFiles, toast],
  );

  /**
   * Second press of "Throw them away": forgets the changes waiting on this device (an import
   * the owner changed their mind about), deletes the files only they used, and shows what's saved.
   */
  const discardWaiting = useCallback(async () => {
    setDiscarding(false);
    const files = waitingFiles(readUnsaved());
    writeUnsaved([]);
    setUnsaved(0);
    setTooBig(false);
    setBusy("Throwing them away");
    try {
      await load();
      if (files.length) {
        // the screen may still show the thrown-away things for a moment; the store itself
        // still refuses to delete anything the saved list uses
        const gone = new Set(files);
        const report = await checkSpace(keepFiles().filter((f) => !gone.has(f)), true, files);
        setStoreFull(report.used >= 0.97e9);
        setSpace(report.used >= 0.97e9 ? report : null);
        toast(`Thrown away, along with ${mb(report.freed ?? 0)} of uploads nothing uses. ${mb(report.used)} in the store now.`);
      } else toast("Thrown away.");
    } catch (e) {
      if (signedOutError(e)) setSignedOut(true);
      toast("Thrown away here. Couldn't clear their uploads from the store yet; try See what's taking the room.");
    } finally {
      setBusy(null);
    }
  }, [keepFiles, load, toast]);

  useEffect(() => {
    load().then(() => {
      setUnsaved(readUnsaved().length);
      if (readUnsaved().length) flush();
    });
  }, [load, flush]);

  // back on this tab after a while (another device may have changed things): fetch the latest,
  // unless something is mid-save
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== "visible" || saving.current || Date.now() - loadedAt.current < 15_000) return;
      load().then(() => {
        if (readUnsaved().length && !saving.current) flush();
      });
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    window.addEventListener("online", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
      window.removeEventListener("online", back);
    };
  }, [load, flush]);

  const arrange = (l: Layout) => {
    setLayout(l);
    localStorage.setItem("uv-layout", l);
  };
  const showColourThreads = (on: boolean) => {
    setColourThreads(on);
    localStorage.setItem("uv-colour-threads", on ? "1" : "0");
  };

  /** Shows the change straight away, saves it, then shows whatever the store ended up with. */
  const change = useCallback(
    async (ops: Op[]) => {
      const before = current.current;
      if (before) setUniverse(applyOps(before, ops).universe);
      saving.current++;
      try {
        const { universe } = await sendOps(ops, (d, t) => t > 1 && setBusy(`Saving ${d} of ${t}`));
        setUniverse(universe);
        return true;
      } catch (e) {
        if (retryable(e)) {
          // keep it on screen and on this device, and say so: the banner offers to sign in or try again
          const queue = [...readUnsaved(), ...ops];
          if (!writeUnsaved(queue)) setTooBig(true);
          setUnsaved(queue.length);
          if (signedOutError(e)) setSignedOut(true);
          if (storeFullError(e)) setStoreFull(true);
          return false;
        }
        fail(e);
        load();
        return false;
      } finally {
        saving.current--;
      }
    },
    [fail, load],
  );

  const items = useMemo(() => new Map((universe?.items ?? []).map((i) => [i.id, i])), [universe]);
  const threads = useMemo(() => (universe ? findThreads(universe, { colour: colourThreads }) : []), [universe, colourThreads]);
  const hints = useMemo(() => sortHints(universe?.items ?? []), [universe]);
  const counts = useMemo(() => {
    const m = new Map<CategoryId, number>();
    for (const i of universe?.items ?? []) m.set(i.category, (m.get(i.category) ?? 0) + 1);
    return m;
  }, [universe]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !universe) return null;
    const words = q.split(/\s+/);
    return universe.items.filter((i) => {
      const hay = `${i.title} ${i.tags.map((t) => `#${t}`).join(" ")} ${i.note} ${categoryOf(i.category).label} ${hostOf(i.url)} ${i.colour ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [query, universe]);
  const matches = useMemo(() => (results ? new Set(results.map((r) => r.id)) : null), [results]);

  const view: ViewState = useMemo(() => ({ hidden, selected, matches, linking: !!linkFrom }), [hidden, selected, matches, linkFrom]);

  // ---------- picking and tying ----------

  const tie = useCallback(
    (a: string, b: string) => {
      if (a === b) return;
      change([{ op: "link", link: { id: newId(), a, b } }]).then((ok) => ok && toast("Tied with red string."));
    },
    [change, toast],
  );

  const pick = useCallback(
    (id: string | null, shift = false) => {
      if (linkFrom && id && id !== linkFrom) {
        tie(linkFrom, id);
        setLinkFrom(null);
        return;
      }
      if (shift && selected && id && id !== selected) {
        tie(selected, id);
        return;
      }
      setLinkFrom(null);
      setSelected(id);
      if (id) setAim((a) => ({ n: a.n + 1, to: "selected" }));
    },
    [linkFrom, selected, tie],
  );

  // ---------- looking things up ----------

  /**
   * Applies what a lookup found to a card, if the card is still there: what it is (which moves it,
   * unless the owner picked its galaxy) and its picture (unless it has one by now).
   */
  const applyLookup = useCallback(
    async (id: string, r: Identified, picture: { thumb?: string; ratio?: number } = r) => {
      const now = current.current?.items.find((i) => i.id === id);
      if (!now) return null;
      const patch: Partial<Item> = {};
      if (r.category && r.category !== "misc" && r.category !== now.identified) patch.identified = r.category;
      if (now.sorted === "auto") {
        const c = autosort({ ...now, ...patch }, sortHints(current.current?.items ?? []));
        if (c !== now.category) patch.category = c;
      }
      if (picture.thumb && !now.thumb) Object.assign(patch, { thumb: picture.thumb, ratio: picture.ratio });
      if (!Object.keys(patch).length) return null;
      return (await change([{ op: "update", id, patch }])) ? patch : null;
    },
    [change],
  );

  /** New notes and bare links get looked up on Wikipedia: what they are, and a picture. */
  const lookUp = useCallback(
    async (added: Item[]) => {
      const want = added.filter((i) => i.kind === "note" || (i.kind === "link" && !i.thumb && !i.social));
      // a big import (a vault of notes, a backup) isn't worth a hundred lookups
      if (!want.length || want.length > 12) return;
      const found = await inBatches(want, 3, async (i) => {
        const r = await identify(i.title, !i.thumb).catch(() => null);
        if (!r || r.failed) return null;
        const patch = await applyLookup(i.id, r);
        return patch ? { title: i.title, patch } : null;
      });
      const done = found.filter((f): f is NonNullable<typeof f> => !!f);
      if (!done.length) return;
      if (done.length === 1) {
        const { title, patch } = done[0];
        const where = patch.category ? `Moved to ${categoryOf(patch.category).label}` : "";
        const pic = patch.thumb ? "found a picture" : "";
        toast(`Looked up “${title}”: ${[where, pic].filter(Boolean).join(", ").replace(/^f/, "F")}.`);
      } else {
        const pics = done.filter((d) => d.patch.thumb).length;
        const moved = done.filter((d) => d.patch.category).length;
        toast(`Looked up ${done.length}: ${[moved && `${moved} sorted`, pics && `${pics} with pictures`].filter(Boolean).join(", ")}.`);
      }
    },
    [applyLookup, toast],
  );

  /** The picked card's "Find a picture": a fresh Wikipedia lookup. */
  const findPicture = useCallback(
    async (item: Item) => {
      setBusy("Looking it up");
      try {
        const r = await identify(item.title, true);
        if (r.failed) return toast(`Couldn't reach Wikipedia: ${r.failed}`);
        if (!r.title) return toast(`Wikipedia has never heard of “${item.title}”. Paste a Pinterest pin instead.`);
        const patch = await applyLookup(item.id, r);
        if (patch?.thumb) toast(`Found ${r.title}${r.description ? `, ${r.description}` : ""}.`);
        else toast(`${r.title} has no picture on Wikipedia. Paste a Pinterest pin instead.`);
      } catch (e) {
        toast(e instanceof Error ? e.message : "Couldn't look it up");
      } finally {
        setBusy(null);
      }
    },
    [applyLookup, toast],
  );

  /** A picture for the picked card from a pasted link: a Pinterest pin, any page, or a picture itself. */
  const pictureFrom = useCallback(
    async (item: Item, url: string) => {
      setBusy("Fetching the picture");
      try {
        const u = await unfurl(url);
        const thumb = u.thumb ?? (u.kind === "image" ? u.file : undefined);
        if (!thumb) return toast(`${hostOf(url) || "That link"} wouldn't share a picture.`);
        const ratio = await new Promise<number | undefined>((resolve) => {
          const img = new Image();
          img.onload = () => resolve(img.naturalWidth / Math.max(1, img.naturalHeight));
          img.onerror = () => resolve(undefined);
          img.src = fileUrl(thumb);
        });
        // a pasted picture replaces the old one
        if (await change([{ op: "update", id: item.id, patch: { thumb, ...(ratio ? { ratio } : {}) } }])) toast("Picture swapped.");
      } catch (e) {
        if (signedOutError(e)) setSignedOut(true);
        toast(e instanceof Error ? e.message : "Couldn't fetch it");
      } finally {
        setBusy(null);
      }
    },
    [change, toast],
  );

  // ---------- importing ----------

  /** Uploads what was prepared, then adds it all in one save. */
  const addPrepared = useCallback(
    async (prepared: Prepared[], links: Link[] = []) => {
      const total = prepared.reduce((n, p) => n + p.uploads.length, 0);
      // a full store still takes uploads for a while, then refuses to save the list that uses them:
      // every try would leave another copy of each file behind
      if (total && storeFull) {
        toast("The store is full, so nothing was uploaded. Free up space first (the banner below).");
        prepared = prepared.filter((p) => !p.uploads.length);
        if (!prepared.length && !links.length) return;
      }
      let done = 0;
      const ok = await inBatches(prepared, 3, async (p) => {
        try {
          for (const u of p.uploads) {
            await storeFile(storage, u.pathname, u.blob, u.type);
            setBusy(`Uploading ${++done} of ${total}`);
          }
          return p.item;
        } catch (e) {
          // an upload refused because the sign-in ran out says only "Failed to retrieve…": ask the store who we are
          const out = await fetchUniverse().then(
            () => false,
            (err: unknown) => signedOutError(err),
          );
          if (out) setSignedOut(true);
          toast(out ? `Signed out, so “${p.item.title}” didn't upload. Sign in, then drop it in again.` : `${p.item.title}: ${e instanceof Error ? e.message : "upload failed"}`);
          return null;
        }
      });
      const added = ok.filter((i): i is Item => !!i);
      if (!added.length) return;
      if (await change([{ op: "add", items: added, links }])) {
        const by = new Map<string, number>();
        for (const i of added) by.set(categoryOf(i.category).label, (by.get(categoryOf(i.category).label) ?? 0) + 1);
        toast(`Added ${added.length}. Sorted into ${[...by].map(([k, v]) => `${k} ${v}`).join(", ")}.`);
        void lookUp(added);
      }
    },
    [change, lookUp, storage, storeFull, toast],
  );

  const mergeBackup = useCallback(
    async (data: unknown) => {
      const backup = cleanUniverse(data);
      const have = new Set(current.current?.items.map((i) => i.id));
      const fresh = backup.items.filter((i) => !have.has(i.id));
      if (!fresh.length && !backup.links.length) return toast("Nothing new in that backup.");
      if (await change([{ op: "add", items: fresh, links: backup.links }])) toast(`Merged ${fresh.length} things from the backup.`);
    },
    [change, toast],
  );

  const importFiles = useCallback(
    async (files: File[]) => {
      if (!files.length || busy) return;
      setImportOpen(false);
      setBusy(`Reading 0 of ${files.length}`);
      try {
        const res = await prepareFiles(files, hints, (d, t) => setBusy(`Reading ${d} of ${t}`));
        if (res.prepared.length) await addPrepared(res.prepared);
        if (res.backup) await mergeBackup(res.backup);
        if (res.skipped.length) toast(`Skipped ${res.skipped.slice(0, 4).join(", ")}${res.skipped.length > 4 ? ` and ${res.skipped.length - 4} more` : ""}.`);
      } finally {
        setBusy(null);
      }
    },
    [addPrepared, busy, hints, mergeBackup, toast],
  );

  const importText = useCallback(
    async (text: string) => {
      if (!text.trim() || busy) return;
      setImportOpen(false);
      const p = parseText(text);
      const made: Item[] = [];
      const links: Link[] = [];
      // an account that's already in here gets picked instead of added twice
      const accounts = new Map(
        (current.current?.items ?? []).filter((i) => i.kind === "account" && i.social).map((i) => [`${i.social!.platform}:${i.social!.handle.toLowerCase()}`, i]),
      );
      const known: Item[] = [];
      p.links = p.links.filter((l) => {
        const s = parseSocial(l.url);
        const had = s && !s.post ? accounts.get(`${s.platform}:${s.handle.toLowerCase()}`) : undefined;
        if (had) known.push(had);
        return !had;
      });
      if (known.length) {
        toast(`Already in here: ${known.map((i) => atHandle(i.social!)).join(", ")}.`);
        if (!p.links.length && !p.palettes.length && !p.arena.length && !p.note) pick(known[0].id, false);
      }
      setBusy("Reading the links");
      try {
        const unfurled = await inBatches(p.links, 3, async (l, i) => {
          setBusy(`Reading link ${i + 1} of ${p.links.length}`);
          return {
            line: l,
            u: await unfurl(l.url).catch((e: unknown): Unfurled => {
              if (signedOutError(e)) setSignedOut(true);
              // keep the link anyway: it gets saved (or waits for the sign-in) as a bare link
              return { kind: "link", title: "", url: l.url, failed: "unread" };
            }),
          };
        });
        for (const { line, u } of unfurled) {
          if (!u) continue;
          made.push(
            makeItem(
              {
                kind: u.kind,
                title: u.title || hostOf(u.url) || "A link",
                url: u.url,
                note: [line.note, u.note].filter(Boolean).join("\n\n"),
                file: u.file,
                thumb: u.thumb,
                mime: u.mime,
                social: u.social,
                source: u.kind === "account" ? "account" : "link",
              },
              hints,
            ),
          );
          if (u.failed && u.kind === "account") toast(`${atHandle(u.social!)} wouldn't share a picture, so it's just the name.`);
          else if (u.failed) toast(`${hostOf(u.url)} wouldn't share a preview, so it's a bare link.`);
        }
        for (const palette of p.palettes) {
          const chips = palette.map((hex) => makeItem({ kind: "colour", title: hex, colour: hex, palette, source: "paste" }, hints));
          made.push(...chips);
          for (let i = 1; i < chips.length; i++) links.push({ id: newId(), a: chips[i - 1].id, b: chips[i].id });
        }
        for (const slug of p.arena) {
          setBusy(`Pulling in ${slug} from Are.na`);
          try {
            const { drafts } = await pullArena(slug);
            for (const d of drafts) {
              const clean = cleanItem({ id: newId(), category: "misc", ...d });
              if (clean) made.push(makeItem({ ...clean, category: undefined }, hints));
            }
          } catch (e) {
            toast(`Are.na: ${e instanceof Error ? e.message : "couldn't reach it"}`);
          }
        }
        if (p.note) made.push(makeItem({ kind: "note", title: p.note.title, note: p.note.note, source: "paste" }, hints));
        if (made.length) await addPrepared(made.map((item) => ({ item, uploads: [] })), links);
      } finally {
        setBusy(null);
      }
    },
    [addPrepared, busy, hints, pick, toast],
  );

  const importAccount = useCallback(
    (platform: PlatformId, handle: string) => {
      const h = handle.trim();
      // a pasted link to the profile works too
      importText(/^https?:\/\//i.test(h) ? h : profileUrl(platform, h.replace(/^@/, "").replace(/\/+$/, "")));
    },
    [importText],
  );

  const importArena = useCallback((channel: string) => importText(`arena:${channel.trim().replace(/\/+$/, "").split("/").pop()}`), [importText]);

  const exportBackup = useCallback(() => {
    if (!universe) return;
    const blob = new Blob([JSON.stringify(universe, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `universe-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, [universe]);

  const autosortAll = useCallback(async () => {
    if (!universe) return;
    const ops: Op[] = [];
    let kept = 0;
    for (const i of universe.items) {
      if (i.sorted === "manual") {
        kept++;
        continue;
      }
      const c = autosort(i, hints);
      if (c !== i.category) ops.push({ op: "update", id: i.id, patch: { category: c } });
    }
    if (!ops.length) return toast(`Already sorted.${kept ? ` Your ${kept} picks stay where you put them.` : ""}`);
    // a save takes at most 50 changes
    for (let i = 0; i < ops.length; i += 50) await change(ops.slice(i, i + 50));
    toast(`Moved ${ops.length}.${kept ? ` Left your ${kept} picks alone.` : ""}`);
  }, [change, hints, toast, universe]);

  // ---------- filling in colours and small thumbs for things that arrived without ----------

  useEffect(() => {
    if (!universe || busy) return;
    const todo = universe.items.filter((i) => i.thumb && (!i.colour || !i.ratio) && !tried.current.has(i.id)).slice(0, 12);
    if (!todo.length) return;
    todo.forEach((i) => tried.current.add(i.id));
    let live = true;
    (async () => {
      const ops = await inBatches(todo, 3, async (i): Promise<Op | null> => {
        try {
          const img = new Image();
          img.src = fileUrl(i.thumb!);
          await img.decode();
          const patch: Partial<Item> = { ratio: img.naturalWidth / Math.max(1, img.naturalHeight) };
          if (!i.colour) Object.assign(patch, coloursOf(img));
          // big previews from other sites get a small copy for the 3D space
          if (img.naturalWidth > 900 || img.naturalHeight > 900) {
            const small = await shrinkForThumb(img);
            patch.thumb = await storeFile(storage, `universe/files/${i.id}-thumb${newId().slice(0, 4)}.${small.type === "image/webp" ? "webp" : "jpg"}`, small.blob, small.type);
          }
          return { op: "update", id: i.id, patch };
        } catch {
          return null;
        }
      });
      const real = ops.filter((o): o is Op => !!o);
      if (live && real.length) {
        try {
          const { universe } = await sendOps(real);
          setUniverse(universe);
        } catch {}
      }
    })();
    return () => {
      live = false;
    };
  }, [universe, busy, storage]);

  // ---------- drop, paste and keys anywhere on the page ----------

  useEffect(() => {
    const carries = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].some((t) => t === "Files" || t === "text/uri-list" || t === "text/plain");
    const over = (e: DragEvent) => {
      if (!carries(e)) return;
      e.preventDefault();
      setDropping(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropping(false);
    };
    const drop = (e: DragEvent) => {
      if (!carries(e)) return;
      e.preventDefault();
      setDropping(false);
      const files = clipboardFiles(e.dataTransfer);
      if (files.length) importFiles(files);
      else {
        const text = e.dataTransfer?.getData("text/uri-list") || e.dataTransfer?.getData("text/plain");
        if (text) importText(text.split("\n").filter((l) => !l.startsWith("#") || /^#[0-9a-f]{3,6}\b/i.test(l)).join("\n"));
      }
    };
    const paste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || importOpen) return;
      const files = clipboardFiles(e.clipboardData);
      if (files.length) {
        e.preventDefault();
        importFiles(files);
        return;
      }
      const text = e.clipboardData?.getData("text/plain");
      if (text?.trim()) {
        e.preventDefault();
        importText(text);
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (importOpen) setImportOpen(false);
        else if (linkFrom) setLinkFrom(null);
        else if (query) setQuery("");
        else setSelected(null);
        return;
      }
      if (isTyping(e.target)) return;
      if (e.key === "/" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
      window.removeEventListener("keydown", key);
    };
  }, [importFiles, importText, importOpen, linkFrom, query]);

  // ---------- what's on screen ----------

  if (problem && problem !== "offline" && !universe) return <Trouble problem={problem} />;

  const picked = selected ? items.get(selected) : undefined;
  const total = universe?.items.length ?? 0;

  return (
    <div className="uv" data-linking={linkFrom ? "" : undefined}>
      {universe && (
        <Scene universe={universe} threads={threads} layout={layout} view={view} reduced={reduced} aim={aim} onPick={(id, shift) => pick(id, shift)} />
      )}

      <header className="uv-top">
        <div className="uv-brand">
          <p className="eyebrow">Private · for your eyes only</p>
          <h1 className="ransom uv-ransom" aria-label="Universe">
            <Torn as="span" className="r1" seed="uv-r1" amp={5}>
              UNIVERSE
            </Torn>
            <Torn as="span" className="r2 paper-2" seed="uv-r2" amp={4}>
              of borrowed taste
            </Torn>
          </h1>
          <p className="uv-count">
            {total} {total === 1 ? "thing" : "things"} · {threads.length} {threads.length === 1 ? "thread" : "threads"}
          </p>
        </div>

        <div className="uv-search" role="search">
          <input
            ref={search}
            type="search"
            value={query}
            placeholder="Find anything  /"
            aria-label="Find a card"
            aria-controls="uv-results"
            aria-activedescendant={results?.[cursor] ? `uv-r-${results[cursor].id}` : undefined}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (!results?.length) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => (c + (e.key === "ArrowDown" ? 1 : -1) + Math.min(results.length, 8)) % Math.min(results.length, 8));
              } else if (e.key === "Enter") {
                const r = results[cursor];
                if (r) {
                  pick(r.id);
                  setQuery("");
                  search.current?.blur();
                }
              }
            }}
          />
          {results && (
            <ul id="uv-results" className="uv-results paper" role="listbox" aria-label="Matches">
              {results.length ? (
                results.slice(0, 8).map((r, i) => (
                  <li key={r.id} id={`uv-r-${r.id}`} role="option" aria-selected={i === cursor}>
                    <button
                      type="button"
                      tabIndex={-1}
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => {
                        pick(r.id);
                        setQuery("");
                      }}
                    >
                      <span className="uv-dot" style={{ background: categoryOf(r.category).colour }} />
                      {r.title}
                      <span className="uv-results-kind">{r.kind}</span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="uv-quiet uv-results-none">Nothing. Maybe you only thought about saving it.</li>
              )}
            </ul>
          )}
        </div>

        <div className="uv-tools">
          <button type="button" className="btn" onClick={() => setImportOpen((o) => !o)} aria-expanded={importOpen}>
            + Add stuff
          </button>
          <button type="button" className="btn btn-ghost" onClick={autosortAll} disabled={!total || !!busy}>
            Autosort
          </button>
          <NextLink className="uv-back" href="/">
            Back to the site
          </NextLink>
          {/* forgets the Google sign-in on this browser */}
          <form action="/api/auth/logout" method="post">
            <button type="submit" className="uv-back uv-signout">
              Sign out
            </button>
          </form>
        </div>
      </header>

      <nav className="uv-filters" aria-label="Galaxies">
        {CATEGORIES.map((c) => {
          const n = counts.get(c.id) ?? 0;
          const off = hidden.has(c.id);
          return (
            <button
              key={c.id}
              type="button"
              className="uv-filter"
              data-c={c.id}
              aria-pressed={!off}
              style={{ "--c": c.colour } as CSSProperties}
              onClick={(e) => {
                setHidden((h) => {
                  // alt/option-click: show only this one
                  if (e.altKey) return new Set(CATEGORIES.map((x) => x.id).filter((x) => x !== c.id));
                  const next = new Set(h);
                  if (off) next.delete(c.id);
                  else next.add(c.id);
                  return next;
                });
              }}
            >
              <span>{c.label}</span>
              <span className="uv-filter-n">{n}</span>
            </button>
          );
        })}
        <label className="uv-toggle">
          <input type="checkbox" checked={colourThreads} onChange={(e) => showColourThreads(e.target.checked)} />
          <span>Colour threads</span>
        </label>
      </nav>

      <div className="uv-bottom">
        <div className="uv-layouts" role="radiogroup" aria-label="Arrange by">
          {LAYOUTS.map((l) => (
            <button key={l.id} type="button" role="radio" aria-checked={layout === l.id} onClick={() => arrange(l.id)}>
              {l.label}
            </button>
          ))}
          <button type="button" className="uv-fit" onClick={() => setAim((a) => ({ n: a.n + 1, to: "all" }))}>
            Show all
          </button>
        </div>
        <p className="uv-hint">{linkFrom ? "Pick another card to tie the red string. Esc to chicken out." : "Drag to orbit · scroll to zoom · shift-click a second card to tie them"}</p>
      </div>

      {universe && total === 0 && !busy && (
        <div className="uv-empty">
          <Torn className="uv-empty-card paper" seed="uv-empty" amp={7}>
            <h2>Nothing up here yet.</h2>
            <p>Drop pictures, clips, fonts or Obsidian notes anywhere. Paste a link or a few hex codes. It sorts itself, which is more than the downloads folder ever did.</p>
            <button type="button" className="btn" onClick={() => setImportOpen(true)}>
              + Add stuff
            </button>
          </Torn>
        </div>
      )}

      {!universe && !problem && <p className="uv-loading">Unpacking the universe…</p>}
      {problem === "offline" && !universe && (
        <div className="uv-empty">
          <Torn className="uv-empty-card paper" seed="uv-offline" amp={7}>
            <h2>Couldn&apos;t reach the store.</h2>
            <p>The internet, probably. Try again in a second.</p>
            <button type="button" className="btn" onClick={load}>
              Try again
            </button>
          </Torn>
        </div>
      )}

      {picked && universe && (
        <Panel
          item={picked}
          items={items}
          threads={threads}
          hints={hints}
          linking={linkFrom === picked.id}
          reduced={reduced}
          onChange={(patch) => change([{ op: "update", id: picked.id, patch }])}
          busy={!!busy}
          onFindPicture={() => findPicture(picked)}
          onPictureFrom={(url) => pictureFrom(picked, url)}
          onPick={(id) => pick(id)}
          onClose={() => setSelected(null)}
          onTie={() => setLinkFrom((f) => (f ? null : picked.id))}
          onCut={(linkId) => change([{ op: "unlink", id: linkId }])}
          onDelete={() => {
            setSelected(null);
            change([{ op: "remove", ids: [picked.id] }]).then((ok) => ok && toast(`Deleted “${picked.title}”.`));
          }}
        />
      )}

      {importOpen && <ImportSheet busy={busy} onClose={() => setImportOpen(false)} onFiles={importFiles} onText={importText} onArena={importArena} onAccount={importAccount} onExport={exportBackup} />}

      {dropping && (
        <div className="uv-drop" aria-hidden="true">
          <p className="uv-drop-big">DROP IT.</p>
          <p className="uv-drop-small">It&apos;s yours now. Legally questionable, aesthetically correct.</p>
        </div>
      )}

      {(unsaved > 0 || signedOut || storeFull) && universe && (
        <div className="uv-unsaved" role="alert">
          <p>
            {unsaved > 0
              ? `${unsaved === 1 ? "1 change isn't" : `${unsaved} changes aren't`} saved yet${signedOut ? ": you're signed out" : storeFull ? ": the store is full (Vercel's free plan holds 1 GB)" : ": couldn't reach the store"}. ${tooBig ? "Too big for this browser to keep, so use + Add stuff → Download backup before you close this tab." : "Kept on this device until it can be."}`
              : signedOut
                ? "You're signed out, so nothing you change will save."
                : "The store is full (Vercel's free plan holds 1 GB), so nothing new will save."}
          </p>
          {storeFull && space && (
            <p>
              {mb(space.used)} stored in {space.files} files.{" "}
              {space.leftovers.files
                ? `${space.leftovers.files === 1 ? "1 file" : `${space.leftovers.files} files`} (${mb(space.leftovers.bytes)}) ${space.leftovers.files === 1 ? "is a leftover" : "are leftovers"} that nothing uses, from uploads that never got saved. Clearing them deletes them for good.`
                : "No leftovers to clear."}
              {space.used - space.leftovers.bytes > 0.97e9 &&
                ` Still too full after that: the biggest things are ${space.biggest
                  .filter((b) => b.bytes)
                  .slice(0, 5)
                  .map((b) => `“${b.title}” (${mb(b.bytes)})`)
                  .join(", ")}. Deleting some of them makes room.`}
            </p>
          )}
          {signedOut ? (
            <a className="btn" href="/login?next=/universe">
              Sign in to save
            </a>
          ) : storeFull && !space ? (
            <button type="button" className="btn" onClick={() => freeSpace(false)} disabled={!!busy}>
              See what&apos;s taking the room
            </button>
          ) : storeFull && space?.leftovers.files ? (
            <button type="button" className="btn" onClick={() => freeSpace(true)} disabled={!!busy}>
              Delete {mb(space.leftovers.bytes)} of leftovers, then save
            </button>
          ) : (
            <button type="button" className="btn" onClick={flush}>
              Try again
            </button>
          )}
          {unsaved > 0 &&
            !signedOut &&
            (discarding ? (
              <button type="button" className="btn" onClick={discardWaiting} disabled={!!busy}>
                Sure? Deletes them and their uploads for good
              </button>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setDiscarding(true)} disabled={!!busy}>
                Throw them away
              </button>
            ))}
        </div>
      )}

      <div className="uv-toasts" role="status" aria-live="polite">
        {busy && <p className="uv-toast uv-busy">{busy}</p>}
        {toasts.map((t) => (
          <p key={t.id} className="uv-toast">
            {t.text}
          </p>
        ))}
      </div>
      {storage === "local" && <p className="uv-local">Test copy: saves to this computer only (.universe folder). The real one lives on the live site.</p>}
    </div>
  );
}

function Trouble({ problem }: { problem: Problem }) {
  return (
    <div className="uv">
      <div className="uv-empty">
        <Torn className="uv-empty-card paper" seed="uv-trouble" amp={7}>
          {problem === "gone" ? (
            <>
              <h2>Your sign-in ran out.</h2>
              <p>It lasts 30 days on each device, then asks again. One click.</p>
              <a className="btn" href="/login?next=/universe">
                Sign in again
              </a>
            </>
          ) : (
            <>
              <h2>The private store isn&apos;t set up yet.</h2>
              <p>The universe saves to a private Vercel Blob store, and this site isn&apos;t connected to one. Vercel → the project → Storage → Create → Blob, set to private, then connect it to the project.</p>
            </>
          )}
        </Torn>
      </div>
    </div>
  );
}

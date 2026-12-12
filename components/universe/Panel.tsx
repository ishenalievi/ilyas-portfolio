"use client";

// The sheet that slides in when a card is picked: the thing up close, its galaxy,
// tags, notes and every thread tied to it.

import { useEffect, useState, type CSSProperties } from "react";
import { Torn } from "@/components/collage";
import { CATEGORIES, WHY_LABEL, allTags, autosort, cleanTag, hostOf, type CategoryId, type Item, type SortHints, type Thread } from "@/lib/universe/model";
import { PLATFORMS, atHandle, playerUrl } from "@/lib/universe/platforms";
import { fileUrl } from "./api";

type Props = {
  item: Item;
  items: Map<string, Item>;
  threads: Thread[];
  hints: SortHints;
  linking: boolean;
  reduced: boolean;
  onChange: (patch: Partial<Item>) => void;
  busy: boolean;
  onFindPicture: () => void;
  onPictureFrom: (url: string) => void;
  onPick: (id: string) => void;
  onClose: () => void;
  onTie: () => void;
  onCut: (linkId: string) => void;
  onDelete: () => void;
};

const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function Preview({ item, reduced }: { item: Item; reduced: boolean }) {
  const [family, setFamily] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // the platform's player loads only when asked: nothing from YouTube or TikTok until then
  const [playing, setPlaying] = useState<string | null>(null);
  const player = playerUrl(item.url, item.social);

  useEffect(() => {
    if (item.kind !== "font" || !item.file) return;
    const name = `uv-${item.id}`;
    let live = true;
    const ready = [...document.fonts].some((f) => f.family === name);
    const load = ready
      ? Promise.resolve()
      : new FontFace(name, `url(${fileUrl(item.file)})`).load().then((f) => {
          document.fonts.add(f);
        });
    load.then(() => live && setFamily(name)).catch(() => {});
    return () => {
      live = false;
    };
  }, [item.id, item.kind, item.file]);

  const copy = (hex: string) => {
    navigator.clipboard?.writeText(hex).then(() => {
      setCopied(hex);
      setTimeout(() => setCopied(null), 1200);
    });
  };

  if (item.kind === "video" && item.file)
    return (
      <video
        className="uv-preview"
        src={fileUrl(item.file)}
        poster={item.thumb ? fileUrl(item.thumb) : undefined}
        controls
        muted
        loop
        playsInline
        autoPlay={!reduced}
        style={{ aspectRatio: item.ratio ?? 16 / 9 }}
      />
    );
  if (item.kind === "account") {
    const p = item.social ? PLATFORMS[item.social.platform] : null;
    const handle = item.social ? atHandle(item.social) : "";
    return (
      <div className="uv-account" style={{ "--plat": p?.colour ?? "var(--ink)", "--plat-ink": p?.ink ?? "var(--paper)" } as CSSProperties}>
        {item.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- private files, served only to the owner
          <img className="uv-account-pic" src={fileUrl(item.thumb)} alt="" />
        ) : (
          <span className="uv-account-pic" aria-hidden="true">
            {(item.title.replace(/^@/, "")[0] ?? "?").toUpperCase()}
          </span>
        )}
        <p className="uv-account-who">
          {p && <span className="uv-plat">{p.name}</span>}
          {handle}
        </p>
      </div>
    );
  }
  if (player && item.id === playing)
    return (
      <iframe
        className="uv-player"
        src={player}
        title={item.title}
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        style={{ aspectRatio: item.social?.platform === "tiktok" ? 9 / 16 : 16 / 9 }}
      />
    );
  if (player)
    return (
      <button type="button" className="uv-play" onClick={() => setPlaying(item.id)} style={{ aspectRatio: item.ratio ?? 16 / 9 }}>
        {item.thumb && (
          // eslint-disable-next-line @next/next/no-img-element -- private files, served only to the owner
          <img src={fileUrl(item.thumb)} alt="" />
        )}
        <span className="uv-play-label">▶ Play it here</span>
      </button>
    );
  if ((item.kind === "image" || item.kind === "link" || item.kind === "note") && (item.file || item.thumb))
    // eslint-disable-next-line @next/next/no-img-element -- private files, served only to the owner
    return <img className="uv-preview" src={fileUrl(item.kind === "image" ? (item.file ?? item.thumb)! : item.thumb!)} alt={item.title} style={{ aspectRatio: item.ratio }} />;
  if (item.kind === "font")
    return (
      <div className="uv-specimen" style={{ fontFamily: family ? `"${family}", var(--f-serif)` : "var(--f-serif)" }}>
        <p className="uv-specimen-big" aria-hidden="true">
          Aa Gg
        </p>
        <p className="uv-specimen-line" contentEditable suppressContentEditableWarning spellCheck={false} aria-label="Type to try the font">
          Sphinx of black quartz, judge my vow
        </p>
      </div>
    );
  if (item.kind === "colour" && item.colour)
    return (
      <div className="uv-chip">
        <button type="button" className="uv-chip-main" style={{ background: item.colour }} onClick={() => copy(item.colour!)}>
          <span>{copied === item.colour ? "Copied" : item.colour.toUpperCase()}</span>
        </button>
        {item.palette && item.palette.length > 1 && (
          <div className="uv-chip-row">
            {item.palette.map((c) => (
              <button type="button" key={c} style={{ background: c }} onClick={() => copy(c)} aria-label={`Copy ${c}`} title={c} />
            ))}
          </div>
        )}
      </div>
    );
  return null;
}

/** Where the card's picture comes from: Wikipedia, or a Pinterest pin (or any picture) pasted in. */
function PictureFinder({ item, busy, onFind, onFrom }: { item: Item; busy: boolean; onFind: () => void; onFrom: (url: string) => void }) {
  const [link, setLink] = useState("");
  const send = () => {
    const url = link.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return;
    setLink("");
    onFrom(url);
  };
  return (
    <div className="uv-field uv-picture">
      <span className="eyebrow">Picture</span>
      <div className="uv-row">
        {!item.thumb && (
          <button type="button" className="btn btn-ghost" onClick={onFind} disabled={busy}>
            Find a picture
          </button>
        )}
        <a className="uv-link-btn" href={`https://www.pinterest.com/search/pins/?q=${encodeURIComponent(item.title)}`} target="_blank" rel="noopener noreferrer">
          Search Pinterest ↗
        </a>
      </div>
      <input
        value={link}
        placeholder={item.thumb ? "Paste a pin or picture link to swap it" : "Or paste a pin or picture link"}
        aria-label="Paste a Pinterest pin or picture link"
        inputMode="url"
        disabled={busy}
        onChange={(e) => setLink(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            send();
          }
        }}
        onPaste={(e) => {
          const t = e.clipboardData.getData("text").trim();
          if (/^https?:\/\/\S+$/i.test(t)) {
            e.preventDefault();
            onFrom(t);
          }
        }}
      />
    </div>
  );
}

export function Panel({ item, items, threads, hints, linking, reduced, onChange, busy, onFindPicture, onPictureFrom, onPick, onClose, onTie, onCut, onDelete }: Props) {
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note);
  const [tag, setTag] = useState("");
  const [sure, setSure] = useState(false);

  // a different card was picked: show its words
  const [shown, setShown] = useState(item.id);
  if (shown !== item.id) {
    setShown(item.id);
    setTitle(item.title);
    setNote(item.note);
    setTag("");
    setSure(false);
  }

  useEffect(() => {
    if (!sure) return;
    const t = setTimeout(() => setSure(false), 3000);
    return () => clearTimeout(t);
  }, [sure]);

  const mine = threads.filter((t) => t.source === item.id || t.target === item.id);
  const addTag = () => {
    const t = cleanTag(tag);
    if (t && !item.tags.includes(t)) onChange({ tags: [...item.tags, t] });
    setTag("");
  };
  const suggestion = autosort(item, hints);
  const fromNote = allTags(item).filter((t) => !item.tags.includes(t));

  return (
    <aside className="uv-panel" aria-label="The picked card">
      <Torn className="uv-panel-sheet paper" seed={`panel-${item.id}`} amp={7} sides="tlb">
        <div className="uv-panel-scroll">
          <button type="button" className="uv-x" onClick={onClose} aria-label="Close">
            ×
          </button>
          <Preview item={item} reduced={reduced} />

          <label className="uv-field">
            <span className="eyebrow">Title</span>
            <input
              className="uv-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => title.trim() && title !== item.title && onChange({ title: title.trim() })}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </label>

          <div className="uv-row">
            <label className="uv-field uv-grow">
              <span className="eyebrow">Galaxy</span>
              <select value={item.category} onChange={(e) => onChange({ category: e.target.value as CategoryId, sorted: "manual" })}>
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            {item.sorted === "auto" ? (
              <span className="uv-stamp">{item.identified ? "Looked up" : "Autosorted"}</span>
            ) : (
              <button type="button" className="uv-link-btn" onClick={() => onChange({ category: suggestion, sorted: "auto" })}>
                Let autosort decide
              </button>
            )}
          </div>

          {(item.kind === "note" || item.kind === "link") && (
            <PictureFinder item={item} busy={busy} onFind={onFindPicture} onFrom={onPictureFrom} />
          )}

          <div className="uv-field">
            <span className="eyebrow" id="uv-tags">
              Tags
            </span>
            <ul className="uv-tags" aria-labelledby="uv-tags">
              {item.tags.map((t) => (
                <li key={t}>
                  #{t}
                  <button type="button" onClick={() => onChange({ tags: item.tags.filter((x) => x !== t) })} aria-label={`Remove #${t}`}>
                    ×
                  </button>
                </li>
              ))}
              {fromNote.map((t) => (
                <li key={t} className="uv-tag-note" title="Written in the notes">
                  #{t}
                </li>
              ))}
              <li className="uv-tag-new">
                <input
                  value={tag}
                  placeholder="add a tag"
                  aria-label="Add a tag"
                  onChange={(e) => setTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  onBlur={addTag}
                />
              </li>
            </ul>
          </div>

          <label className="uv-field">
            <span className="eyebrow">Notes</span>
            <textarea
              value={note}
              rows={5}
              placeholder="Why it's in here. [[Title]] ties it to another card, #tags count as tags."
              onChange={(e) => setNote(e.target.value)}
              onBlur={() => note !== item.note && onChange({ note })}
            />
          </label>

          {item.url && (
            <a className="uv-source" href={item.url} target="_blank" rel="noopener noreferrer">
              {item.social ? `Open on ${PLATFORMS[item.social.platform].name}` : hostOf(item.url) || "Source"} ↗
            </a>
          )}

          <h2 className="uv-h">Threads · {mine.length}</h2>
          {mine.length ? (
            <ul className="uv-threads">
              {mine.map((t) => {
                const other = items.get(t.source === item.id ? t.target : t.source);
                if (!other) return null;
                return (
                  <li key={t.key} data-why={t.why}>
                    <button type="button" onClick={() => onPick(other.id)}>
                      <span className="uv-why">{t.why === "string" ? WHY_LABEL.string : t.label}</span>
                      {other.title}
                    </button>
                    {t.linkId && (
                      <button type="button" className="uv-cut" onClick={() => onCut(t.linkId!)} aria-label={`Cut the string to ${other.title}`}>
                        Cut
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="uv-quiet">Tied to nothing. Very independent.</p>
          )}

          <div className="uv-actions">
            <button type="button" className="btn" onClick={onTie} aria-pressed={linking}>
              {linking ? "Pick a card…" : "Tie a red string"}
            </button>
            <button type="button" className={`btn btn-ghost uv-delete${sure ? " is-sure" : ""}`} onClick={() => (sure ? onDelete() : setSure(true))}>
              {sure ? "Sure? Gone for good" : "Delete"}
            </button>
          </div>
          <p className="uv-meta">
            Added {date(item.added)}
            {item.source ? ` · from ${item.source}` : ""}
          </p>
        </div>
      </Torn>
    </aside>
  );
}

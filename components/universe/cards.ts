// Draws each thing in the universe as a scrap of the collage: torn paper with a hard
// shadow, pinned with crooked tape. Pictures become clippings, notes become scraps with
// a highlighter swipe, fonts become specimens, colours become paint chips, and someone's
// account becomes a name card with their profile picture cut out round.
// The drawings are painted onto the 3D cards (sprites) as pictures.

import { rng } from "@/lib/torn";
import { categoryOf, hostOf, type Item } from "@/lib/universe/model";
import { PLATFORMS, atHandle } from "@/lib/universe/platforms";

const C = {
  paper: "#fbfaf6",
  paper2: "#f1ecdf",
  ink: "#14213d",
  inkSoft: "#4a5672",
  shade: "#070605",
  ivory: "#efe6d4",
  tape: "rgba(217, 164, 65, 0.62)",
  a1: "#9b1d30",
};

export type Fonts = { display: string; serif: string; body: string; mono: string };

/** The site's four typefaces, as the browser knows them (next/font gives them generated names). */
export async function siteFonts(): Promise<Fonts> {
  const s = getComputedStyle(document.documentElement);
  const f = (v: string, fallback: string) => s.getPropertyValue(v).trim() || fallback;
  const fonts = {
    display: f("--f-display", "Impact, sans-serif"),
    serif: f("--f-serif", "Georgia, serif"),
    body: f("--f-body", "system-ui, sans-serif"),
    mono: f("--f-mono", "monospace"),
  };
  await Promise.all([
    document.fonts.load(`40px ${fonts.display}`),
    document.fonts.load(`italic 40px ${fonts.serif}`),
    document.fonts.load(`40px ${fonts.body}`),
    document.fonts.load(`700 40px ${fonts.mono}`),
  ]).catch(() => {});
  return fonts;
}

/** A ragged outline inside the box: every side torn inwards by up to `amp`. Same seed, same tear. */
function tornPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, amp: number, seed: string) {
  const r = rng(seed);
  ctx.beginPath();
  let first = true;
  const edge = (x0: number, y0: number, x1: number, y1: number, nx: number, ny: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    for (let d = 0; d < len; d += 5 + r() * 10) {
      const t = d / len;
      const j = r() * amp;
      const px = x0 + (x1 - x0) * t + nx * j;
      const py = y0 + (y1 - y0) * t + ny * j;
      if (first) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
      first = false;
    }
  };
  edge(x, y, x + w, y, 0, 1);
  edge(x + w, y, x + w, y + h, -1, 0);
  edge(x + w, y + h, x, y + h, 0, -1);
  edge(x, y + h, x, y, 1, 0);
  ctx.closePath();
}

/** A strip of translucent tape with chewed ends. */
function tape(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, angle: number, seed: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  tornPath(ctx, -w / 2, -15, w, 30, 4, `${seed}-tape`);
  ctx.fillStyle = C.tape;
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fillRect(-w / 2 + 6, -10, w - 12, 5);
  ctx.restore();
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number) {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > width && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else line = next;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(`${last}…`).width > width && last.length > 1) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

const plain = (md: string) =>
  md
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\[([^\]|#]+)(?:[#|]([^\]]*))?\]\]/g, (_, a, b) => b || a)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#+\s*|[*_`>~]/gm, "")
    .replace(/\s+/g, " ")
    .trim();

function cover(ctx: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, x: number, y: number, w: number, h: number) {
  const k = Math.max(w / sw, h / sh);
  const dw = sw * k;
  const dh = sh * k;
  ctx.drawImage(src, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

const W = 400; // card width in canvas pixels
const PAD = 22; // room around the card for the tape and the shadow
const SHADOW = { x: 9, y: 11 };

function sheet(ctx: CanvasRenderingContext2D, h: number, fill: string, seed: string) {
  tornPath(ctx, PAD + SHADOW.x, PAD + SHADOW.y, W, h, 7, seed);
  ctx.fillStyle = C.shade;
  ctx.fill();
  tornPath(ctx, PAD, PAD, W, h, 7, seed);
  ctx.fillStyle = fill;
  ctx.fill();
}

function stamp(ctx: CanvasRenderingContext2D, fonts: Fonts, text: string, x: number, y: number, bg: string, fg: string, angle = -0.06) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.font = `700 15px ${fonts.mono}`;
  const w = ctx.measureText(text).width + 18;
  ctx.fillStyle = bg;
  ctx.fillRect(0, -14, w, 26);
  // light stamps on light paper get an ink edge
  if (bg === C.paper2 || bg === C.paper || bg === "#f1ecdf") {
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, -13, w - 2, 24);
  }
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 9, 0);
  ctx.restore();
}

/** Navy ink on the light galaxy colours (amber, brass), ivory on the dark ones. */
function inkOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum > 135 ? C.ink : C.ivory;
}

/** Draws one thing as its card. `picture` is its thumb (or a loaded font's family for fonts). */
export function drawCard(item: Item, fonts: Fonts, picture?: CanvasImageSource & { width: number; height: number }, fontFamily?: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const r = rng(item.id);
  const seed = item.id;
  const cat = categoryOf(item.category);
  const platform = item.social ? PLATFORMS[item.social.platform] : null;
  const host = platform ? platform.name.toUpperCase() : hostOf(item.url).toUpperCase();
  const size = (h: number) => {
    canvas.width = W + PAD * 2 + SHADOW.x;
    canvas.height = h + PAD * 2 + SHADOW.y;
  };

  // someone's account: a name card, profile picture cut out round
  if (item.kind === "account") {
    const p = platform ?? { name: "Account", colour: cat.colour, ink: C.ivory };
    const handle = item.social ? atHandle(item.social) : "";
    const R = 92;
    ctx.font = `italic 36px ${fonts.serif}`;
    const nameLines = wrap(ctx, item.title, W - 60, 2);
    const h = 44 + R * 2 + 44 + nameLines.length * 42 + (handle && handle !== item.title ? 30 : 0) + 30;
    size(h);
    sheet(ctx, h, C.paper, seed);
    const cx = PAD + W / 2;
    const cy = PAD + 44 + R;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R + 7, 0, Math.PI * 2);
    ctx.fillStyle = p.colour === "#f1ecdf" ? C.ink : p.colour;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    if (picture) cover(ctx, picture, picture.width, picture.height, cx - R, cy - R, R * 2, R * 2);
    else {
      ctx.fillStyle = p.colour === "#f1ecdf" ? C.paper2 : p.colour;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      ctx.fillStyle = p.colour === "#f1ecdf" ? C.ink : p.ink;
      ctx.font = `110px ${fonts.display}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText((item.title.replace(/^@/, "")[0] ?? "?").toUpperCase(), cx, cy + 8);
    }
    ctx.restore();
    ctx.save();
    tornPath(ctx, PAD, PAD, W, h, 7, seed);
    ctx.clip();
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = C.ink;
    ctx.font = `italic 36px ${fonts.serif}`;
    let y = cy + R + 56;
    for (const line of nameLines) {
      ctx.fillText(line, cx, y);
      y += 42;
    }
    if (handle && handle !== item.title) {
      ctx.font = `700 17px ${fonts.mono}`;
      ctx.fillStyle = C.inkSoft;
      ctx.fillText(wrap(ctx, handle, W - 60, 1)[0] ?? "", cx, y - 6);
    }
    ctx.restore();
    stamp(ctx, fonts, p.name.toUpperCase(), PAD + 18, PAD + 28, p.colour, p.ink);
    tape(ctx, PAD + W - 80, PAD + 6, 120, 0.4 + r() * 0.2, seed);
    return canvas;
  }

  // clippings: pictures, clips and links with a preview
  if (picture && item.kind !== "font" && item.kind !== "colour" && item.kind !== "note") {
    const border = 14;
    const ratio = Math.min(1.9, Math.max(0.55, picture.width / Math.max(1, picture.height)));
    const innerW = W - border * 2;
    const innerH = innerW / ratio;
    const label = item.kind === "link" ? 46 : 0;
    const h = innerH + border * 2 + label;
    size(h);
    sheet(ctx, h, C.paper, seed);
    ctx.save();
    tornPath(ctx, PAD, PAD, W, h, 7, seed);
    ctx.clip();
    cover(ctx, picture, picture.width, picture.height, PAD + border, PAD + border, innerW, innerH);
    if (label) {
      ctx.font = `700 15px ${fonts.mono}`;
      ctx.fillStyle = C.ink;
      ctx.textBaseline = "middle";
      const by = item.social?.handle ? `${atHandle(item.social)} · ` : "";
      ctx.fillText(wrap(ctx, `${by}${host || "LINK"}`, innerW, 1)[0] ?? "", PAD + border, PAD + border + innerH + label / 2 + 2);
    }
    ctx.restore();
    if (item.kind === "video") stamp(ctx, fonts, "CLIP", PAD + 24, PAD + 40, C.a1, C.ivory);
    if (platform) stamp(ctx, fonts, platform.video ? `▶ ${platform.name.toUpperCase()}` : platform.name.toUpperCase(), PAD + 24, PAD + 40, platform.colour, platform.ink);
    if (item.mime === "image/gif") stamp(ctx, fonts, "GIF", PAD + 24, PAD + 40, C.a1, C.ivory);
    tape(ctx, PAD + W / 2 + (r() - 0.5) * 80, PAD + 4, 120 + r() * 50, (r() - 0.5) * 0.22, seed);
    return canvas;
  }

  if (item.kind === "colour" && item.colour) {
    const h = 330;
    size(h);
    sheet(ctx, h, C.paper, seed);
    ctx.save();
    tornPath(ctx, PAD, PAD, W, h, 7, seed);
    ctx.clip();
    ctx.fillStyle = item.colour;
    ctx.fillRect(PAD, PAD, W, h - 86);
    ctx.fillStyle = C.ink;
    ctx.textBaseline = "alphabetic";
    ctx.font = `700 24px ${fonts.mono}`;
    ctx.fillText(item.colour.toUpperCase(), PAD + 22, PAD + h - 46);
    ctx.font = `italic 22px ${fonts.serif}`;
    ctx.fillStyle = C.inkSoft;
    if (item.title.toLowerCase() !== item.colour) ctx.fillText(wrap(ctx, item.title, W - 44, 1)[0] ?? "", PAD + 22, PAD + h - 18);
    ctx.restore();
    tape(ctx, PAD + 40, PAD + 10, 110, -0.5 + r() * 0.2, seed);
    return canvas;
  }

  if (item.kind === "font") {
    const h = 320;
    size(h);
    sheet(ctx, h, C.paper, seed);
    ctx.save();
    tornPath(ctx, PAD, PAD, W, h, 7, seed);
    ctx.clip();
    ctx.fillStyle = C.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.font = `150px ${fontFamily ? `"${fontFamily}", ` : ""}${fonts.serif}`;
    ctx.fillText("Aa", PAD + W / 2, PAD + 190);
    ctx.font = `700 15px ${fonts.mono}`;
    ctx.fillStyle = C.inkSoft;
    ctx.fillText(wrap(ctx, item.title.toUpperCase(), W - 50, 1)[0] ?? "", PAD + W / 2, PAD + h - 36);
    ctx.restore();
    stamp(ctx, fonts, "SPECIMEN", PAD + W - 150, PAD + 34, cat.colour, inkOn(cat.colour), 0.05);
    tape(ctx, PAD + W / 2, PAD + 4, 140, (r() - 0.5) * 0.2, seed);
    return canvas;
  }

  if (item.kind === "note" || !picture) {
    // a scrap of paper: notes, and links still waiting for (or without) a preview
    const dark = item.kind !== "note";
    ctx.font = `italic 38px ${fonts.serif}`;
    const titleLines = wrap(ctx, item.title, W - 56, 4);
    ctx.font = `20px ${fonts.body}`;
    const body = plain(item.note);
    // a note that was looked up carries its picture taped on top (box art, a cover, a poster)
    const pic = item.kind === "note" && picture ? picture : null;
    const picW = W - 28;
    const picH = pic ? Math.min(380, picW / Math.min(1.9, Math.max(0.55, pic.width / Math.max(1, pic.height)))) : 0;
    const top = pic ? picH + 14 : 0;
    const bodyLines = body && item.kind === "note" ? wrap(ctx, body, W - 56, pic ? 2 : 4) : [];
    const h = top + 64 + titleLines.length * 44 + (bodyLines.length ? 16 + bodyLines.length * 28 : 0) + 34;
    size(h);
    sheet(ctx, h, dark ? cat.colour : C.paper2, seed);
    ctx.save();
    tornPath(ctx, PAD, PAD, W, h, 7, seed);
    ctx.clip();
    if (pic) cover(ctx, pic, pic.width, pic.height, PAD + 14, PAD + 14, picW, picH);
    ctx.textBaseline = "alphabetic";
    let y = PAD + top + 72;
    ctx.font = `italic 38px ${fonts.serif}`;
    titleLines.forEach((line, n) => {
      if (n === 0 && !dark) {
        // highlighter swipe under the first line
        const w = ctx.measureText(line).width;
        ctx.fillStyle = `${cat.colour}55`;
        ctx.fillRect(PAD + 24, y - 16, w + 8, 20);
      }
      ctx.fillStyle = dark ? inkOn(cat.colour) : C.ink;
      ctx.fillText(line, PAD + 28, y);
      y += 44;
    });
    if (bodyLines.length) {
      y += 6;
      ctx.font = `20px ${fonts.body}`;
      ctx.fillStyle = C.inkSoft;
      for (const line of bodyLines) {
        ctx.fillText(line, PAD + 28, y);
        y += 28;
      }
    }
    ctx.restore();
    if (platform) stamp(ctx, fonts, host, PAD + 22, PAD + 26, platform.colour, platform.ink);
    else stamp(ctx, fonts, dark ? host || "LINK" : "NOTE", PAD + 22, PAD + 26, dark ? C.paper : cat.colour, dark ? C.ink : inkOn(cat.colour));
    tape(ctx, PAD + W - 70, PAD + 8, 110, 0.35 + r() * 0.2, seed);
    return canvas;
  }

  return canvas;
}

/** The big torn label floating over each galaxy. */
export function drawLabel(text: string, count: number, colour: string, fonts: Fonts): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  ctx.font = `64px ${fonts.display}`;
  const tw = ctx.measureText(text.toUpperCase()).width;
  const w = tw + 70;
  const h = 128;
  canvas.width = w + 30;
  canvas.height = h + 30;
  const seed = `label-${text}`;
  tornPath(ctx, 10 + 8, 10 + 10, w, h, 6, seed);
  ctx.fillStyle = C.shade;
  ctx.fill();
  tornPath(ctx, 10, 10, w, h, 6, seed);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.fillStyle = inkOn(colour);
  ctx.textBaseline = "alphabetic";
  ctx.font = `64px ${fonts.display}`;
  ctx.fillText(text.toUpperCase(), 10 + 35, 10 + 76);
  ctx.font = `700 17px ${fonts.mono}`;
  ctx.fillText(`${count} ${count === 1 ? "THING" : "THINGS"}`, 10 + 37, 10 + 106);
  return canvas;
}

/** The backdrop: the site's thick vertical stripes, dimmed into the dark. */
export function drawStripes(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 500;
  canvas.height = 4;
  const ctx = canvas.getContext("2d")!;
  ["#23365e", "#9b1d30", "#7d1424", "#1b6b73", "#1f4d3a"].forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(i * 100, 0, 100, 4);
  });
  // let the ground colour back over them so they stay a backdrop
  ctx.fillStyle = "rgba(21, 18, 15, 0.8)";
  ctx.fillRect(0, 0, 500, 4);
  return canvas;
}

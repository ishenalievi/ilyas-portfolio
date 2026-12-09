"use client";

// The 3D space itself: every thing is a torn paper card floating in the dark, tied to
// others with threads (red string for the ones tied by hand). Inside a slowly turning
// drum of the site's stripes. Built on 3d-force-graph (three.js + a physics layout).
//
// Arrangements:
//   galaxies: things gather around their category, labelled with a torn strip
//   web:      only the threads pull, like Obsidian's graph
//   colour:   a colour wheel: hue around, saturation outwards, light up and down
//   time:     a helix from oldest (bottom) to newest (top)

import { useEffect, useRef, useState } from "react";
import ForceGraph3D, { type ForceGraph3DInstance } from "3d-force-graph";
import * as THREE from "three";
import { CATEGORIES, categoryOf, hsl, type CategoryId, type Item, type Thread, type Universe, type Why } from "@/lib/universe/model";
import { fileUrl } from "./api";
import { drawCard, drawLabel, drawStripes, siteFonts, type Fonts } from "./cards";

export type Layout = "galaxies" | "web" | "colour" | "time";

type Tween = { from: number; to: number; start: number; dur: number; ease: (t: number) => number };
type N = {
  id: string;
  item: Item;
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  fx?: number;
  fy?: number;
  fz?: number;
  group: THREE.Group;
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  key: string;
  phase: number;
  tilt: number;
  opacity: number;
  opacityTo: number;
  scale: number;
  tween?: Tween;
  worldW: number;
  aspect: number;
};
type L = { key: string; source: string | N; target: string | N; why: Why; label: string };

export type ViewState = {
  hidden: ReadonlySet<CategoryId>;
  selected: string | null;
  matches: ReadonlySet<string> | null;
  linking: boolean;
};

// ---------- the site's easing curves ----------

function bezier(x1: number, y1: number, x2: number, y2: number) {
  const a = (p1: number, p2: number) => 1 - 3 * p2 + 3 * p1;
  const b = (p1: number, p2: number) => 3 * p2 - 6 * p1;
  const c = (p1: number) => 3 * p1;
  const at = (t: number, p1: number, p2: number) => ((a(p1, p2) * t + b(p1, p2)) * t + c(p1)) * t;
  const slope = (t: number, p1: number, p2: number) => 3 * a(p1, p2) * t * t + 2 * b(p1, p2) * t + c(p1);
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const s = slope(t, x1, x2);
      if (Math.abs(s) < 1e-6) break;
      t -= (at(t, x1, x2) - x) / s;
    }
    return at(Math.min(1, Math.max(0, t)), y1, y2);
  };
}
const OUT = bezier(0.23, 1, 0.32, 1);
const IN_OUT = bezier(0.77, 0, 0.175, 1);
const POP = bezier(0.3, 1.6, 0.5, 1);

// ---------- thread colours ----------

const THREAD: Record<Why, [number, number, number, number]> = {
  string: [204, 48, 64, 0.95], // red string
  wiki: [239, 230, 212, 0.5], // ivory
  tag: [176, 141, 87, 0.42], // brass
  account: [217, 164, 65, 0.55], // amber: a post and whoever made it
  source: [72, 160, 168, 0.45], // teal
  colour: [217, 164, 65, 0.3], // amber
};
const rgba = (why: Why, k = 1) => {
  const [r, g, b, a] = THREAD[why];
  return `rgba(${r},${g},${b},${Math.max(0.03, Math.min(1, a * k))})`;
};

const idOf = (end: string | N) => (typeof end === "string" ? end : end.id);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What a card's drawing depends on: when this changes, the card is redrawn. */
const cardKey = (i: Item) => [i.kind, i.title, i.thumb, i.file, i.colour, i.category, i.url, i.note.slice(0, 200), i.mime, i.social?.platform, i.social?.handle].join("|");

// ---------- the scene ----------

type Callbacks = { onPick: (id: string | null, shift: boolean) => void };

function createScene(el: HTMLElement, fonts: Fonts, reduced: boolean, cb: Callbacks) {
  const graph = new ForceGraph3D(el, {
    controlType: "orbit",
    rendererConfig: { antialias: true, powerPreference: "high-performance" },
  }) as unknown as ForceGraph3DInstance<N, L>;

  const nodes = new Map<string, N>();
  const links = new Map<string, L>();
  let simNodes: N[] = [];
  let membership = "";
  let hovered: string | null = null;
  let view: ViewState = { hidden: new Set(), selected: null, matches: null, linking: false };
  let layout: Layout = "galaxies";
  let firstData = true;
  let fitOnStop = true;
  let lastInput = performance.now();
  let fly: { from: THREE.Vector3; to: THREE.Vector3; lookFrom: THREE.Vector3; lookTo: THREE.Vector3; start: number; dur: number } | null = null;
  let fitTimer = 0;

  const renderer = graph.renderer();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const camera = graph.camera() as THREE.PerspectiveCamera;
  const controls = () => graph.controls() as unknown as { target: THREE.Vector3 };

  // backdrop: the site's stripes on the inside of a huge drum, plus drifting paper dust
  const scene = graph.scene();
  scene.fog = new THREE.FogExp2(0x15120f, 0.0009);
  const stripeTex = new THREE.CanvasTexture(drawStripes());
  stripeTex.colorSpace = THREE.SRGBColorSpace;
  stripeTex.wrapS = THREE.RepeatWrapping;
  stripeTex.repeat.set(9, 1);
  stripeTex.generateMipmaps = false;
  stripeTex.minFilter = THREE.LinearFilter;
  const drum = new THREE.Mesh(
    new THREE.CylinderGeometry(3200, 3200, 7000, 90, 1, true),
    new THREE.MeshBasicMaterial({ map: stripeTex, side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  drum.renderOrder = -10;
  scene.add(drum);

  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(1500 * 3);
  for (let i = 0; i < dustPos.length; i += 3) {
    const r = 300 + Math.random() * 2200;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    dustPos[i] = r * Math.sin(ph) * Math.cos(th);
    dustPos[i + 1] = r * Math.cos(ph) * 0.7;
    dustPos[i + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0xefe6d4, size: 2.6, transparent: true, opacity: 0.4, depthWrite: false }));
  scene.add(dust);

  // galaxy labels
  const labels = new Map<CategoryId, { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; count: number; opacity: number; aspect: number; width: number }>();
  for (const c of CATEGORIES) {
    const mat = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0 });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 20;
    sprite.visible = false;
    scene.add(sprite);
    labels.set(c.id, { sprite, mat, count: -1, opacity: 0, aspect: 0.3, width: 60 });
  }
  const setLabel = (id: CategoryId, count: number) => {
    const l = labels.get(id)!;
    if (l.count === count) return;
    l.count = count;
    const c = categoryOf(id);
    const canvas = drawLabel(c.label, count, c.colour, fonts);
    l.mat.map?.dispose();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    l.mat.map = tex;
    l.mat.needsUpdate = true;
    l.aspect = canvas.height / canvas.width;
    l.width = canvas.width * 0.13; // same letter size on every label, long names just get longer
  };

  // ---------- cards ----------

  const setTexture = (n: N, canvas: HTMLCanvasElement) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = anisotropy;
    n.mat.map?.dispose();
    n.mat.map = tex;
    n.mat.needsUpdate = true;
    n.aspect = canvas.height / canvas.width;
  };

  const queue: N[] = [];
  let loading = 0;
  const pump = () => {
    while (loading < 6 && queue.length) {
      const n = queue.shift()!;
      const key = n.key;
      loading++;
      loadAsset(n)
        .then((draw) => {
          // only if the card hasn't changed (or gone) while its picture loaded
          if (draw && nodes.get(n.id) === n && n.key === key) setTexture(n, draw());
        })
        .catch(() => {})
        .finally(() => {
          loading--;
          pump();
        });
    }
  };
  async function loadAsset(n: N): Promise<(() => HTMLCanvasElement) | null> {
    const i = n.item;
    if (i.kind === "font" && i.file) {
      const family = `uv-${i.id}`;
      if (![...document.fonts].some((f) => f.family === family)) {
        const face = new FontFace(family, `url(${fileUrl(i.file)})`);
        await face.load();
        document.fonts.add(face);
      }
      return () => drawCard(i, fonts, undefined, family);
    }
    if (!i.thumb) return null;
    const img = new Image();
    img.decoding = "async";
    img.src = fileUrl(i.thumb);
    await img.decode();
    return () => drawCard(i, fonts, img);
  }

  function makeNode(item: Item, spawn?: THREE.Vector3): N {
    const mat = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0 });
    const sprite = new THREE.Sprite(mat);
    const group = new THREE.Group();
    group.add(sprite);
    let h = 0;
    for (const ch of item.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const n: N = {
      id: item.id,
      item,
      group,
      sprite,
      mat,
      key: "",
      phase: (h % 628) / 100,
      tilt: (((h >> 3) % 100) / 100 - 0.5) * 0.14,
      opacity: 0,
      opacityTo: 1,
      scale: 1,
      worldW: 24,
      aspect: 1,
    };
    if (spawn) {
      // new arrivals come out of the middle of the view and fly to where they belong
      n.x = spawn.x + (Math.random() - 0.5) * 30;
      n.y = spawn.y + (Math.random() - 0.5) * 30;
      n.z = spawn.z + (Math.random() - 0.5) * 30;
      if (!reduced) n.tween = { from: 0.55, to: 1, start: performance.now(), dur: 650, ease: POP };
    }
    return n;
  }

  // ---------- forces ----------

  let targetOf: (n: N) => { x: number; y: number; z: number } | null = () => null;
  let pull = 0;
  const target = Object.assign(
    (alpha: number) => {
      if (!pull) return;
      for (const n of simNodes) {
        const t = targetOf(n);
        if (!t || n.x === undefined || n.y === undefined || n.z === undefined) continue;
        n.vx = (n.vx ?? 0) + (t.x - n.x) * pull * alpha;
        n.vy = (n.vy ?? 0) + (t.y - n.y) * pull * alpha;
        n.vz = (n.vz ?? 0) + (t.z - n.z) * pull * alpha;
      }
    },
    { initialize: (ns: N[]) => (simNodes = ns) },
  );

  const radius = () => 190 + 22 * Math.sqrt(Math.max(1, nodes.size));

  function applyLayout() {
    const R = radius();
    const linkForce = graph.d3Force("link");
    const charge = graph.d3Force("charge");
    const strength: Record<Why, number> = { string: 0.9, wiki: 0.6, tag: 0.3, account: 0.7, source: 0.4, colour: 0.15 };

    if (layout === "galaxies") {
      const anchors = new Map(
        CATEGORIES.map((c, i) => {
          const y = 1 - ((i + 0.5) / CATEGORIES.length) * 2;
          const r = Math.sqrt(1 - y * y);
          const th = i * 2.39996;
          return [c.id, { x: Math.cos(th) * r * R, y: y * R * 0.7, z: Math.sin(th) * r * R }] as const;
        }),
      );
      targetOf = (n) => anchors.get(n.item.category) ?? null;
      pull = 0.07;
      linkForce?.distance(60).strength((l: L) => strength[l.why] * 0.35);
      charge?.strength(-110);
    } else if (layout === "web") {
      // weak gravity, so cards with no threads stay in sight instead of drifting off
      const middle = { x: 0, y: 0, z: 0 };
      targetOf = () => middle;
      pull = 0.03;
      linkForce?.distance((l: L) => (l.why === "string" ? 55 : 75)).strength((l: L) => strength[l.why]);
      charge?.strength(-160);
    } else if (layout === "colour") {
      let spare = 0;
      const spots = new Map<string, { x: number; y: number; z: number }>();
      for (const n of nodes.values()) {
        if (n.item.colour) {
          const { h, s, l } = hsl(n.item.colour);
          const r = 50 + s * R * 1.2;
          spots.set(n.id, { x: Math.cos(h * Math.PI * 2) * r, y: (l - 0.5) * R * 1.8, z: Math.sin(h * Math.PI * 2) * r });
        } else {
          // no colour: a pile underneath the wheel
          const a = spare++ * 2.39996;
          spots.set(n.id, { x: Math.cos(a) * 12 * Math.sqrt(spare), y: -R * 1.25, z: Math.sin(a) * 12 * Math.sqrt(spare) });
        }
      }
      targetOf = (n) => spots.get(n.id) ?? null;
      pull = 0.14;
      linkForce?.distance(50).strength(0.01);
      charge?.strength(-35);
    } else {
      const order = [...nodes.values()].sort((a, b) => a.item.added.localeCompare(b.item.added));
      const H = Math.min(1400, 60 + order.length * 9);
      const spots = new Map(
        order.map((n, i) => {
          const a = i * 0.42;
          const k = order.length > 1 ? i / (order.length - 1) : 0.5;
          return [n.id, { x: Math.cos(a) * 170, y: (k - 0.5) * H, z: Math.sin(a) * 170 }] as const;
        }),
      );
      targetOf = (n) => spots.get(n.id) ?? null;
      pull = 0.16;
      linkForce?.distance(50).strength(0.01);
      charge?.strength(-30);
    }
    graph.d3ReheatSimulation();
  }

  // ---------- highlighting ----------

  function paint() {
    const focus = view.linking ? null : (hovered ?? view.selected);
    const near = new Set<string>();
    const hot = new Set<L>();
    if (focus) {
      near.add(focus);
      for (const l of links.values()) {
        const [s, t] = [idOf(l.source), idOf(l.target)];
        if (s === focus || t === focus) {
          near.add(s);
          near.add(t);
          hot.add(l);
        }
      }
    }
    for (const n of nodes.values()) {
      n.opacityTo = view.matches ? (view.matches.has(n.id) ? 1 : 0.12) : focus ? (near.has(n.id) ? 1 : 0.2) : 1;
      // the picked card stays crisp, out of the haze that softens the distance
      const crisp = n.id === view.selected;
      if (n.mat.fog === crisp) {
        n.mat.fog = !crisp;
        n.mat.needsUpdate = true;
      }
    }
    const dim = !!focus || !!view.matches;
    graph
      .linkColor((l) => rgba(l.why, hot.has(l) ? 2 : dim ? 0.12 : 1))
      .linkWidth((l) => (l.why === "string" ? (hot.has(l) ? 1.7 : 1.1) : hot.has(l) ? 0.5 : 0))
      .linkDirectionalParticles((l) => (!reduced && hot.has(l) ? (l.why === "string" ? 4 : 2) : 0))
      .linkDirectionalParticleColor((l) => rgba(l.why, 3));
  }

  const visible = (n: N) => !view.hidden.has(n.item.category);

  graph
    .backgroundColor("#15120f")
    .showNavInfo(false)
    .nodeId("id")
    .nodeThreeObject((n) => n.group)
    .nodeThreeObjectExtend(false)
    .nodeLabel((n) => `<b>${esc(n.item.title)}</b><span>${esc(categoryOf(n.item.category).label)}</span>`)
    .nodeVisibility(visible)
    .linkVisibility((l) => typeof l.source !== "string" && typeof l.target !== "string" ? visible(l.source) && visible(l.target) : true)
    .linkOpacity(1)
    .linkCurvature((l) => (l.why === "string" ? 0.12 : 0))
    .linkDirectionalParticleSpeed(0.006)
    .linkDirectionalParticleWidth(1.8)
    .linkDirectionalParticleResolution(6)
    .enableNodeDrag(true)
    .onNodeClick((n, e) => cb.onPick(n.id, e.shiftKey))
    .onNodeHover((n) => {
      hovered = n?.id ?? null;
      el.style.cursor = n ? "pointer" : "";
      paint();
    })
    .onNodeDragEnd((n) => {
      n.fx = n.fy = n.fz = undefined;
    })
    .onBackgroundClick(() => cb.onPick(null, false))
    .d3VelocityDecay(0.3)
    .warmupTicks(reduced ? 200 : 30)
    .cooldownTime(reduced ? 1500 : 12000)
    .onEngineStop(() => {
      if (fitOnStop && !view.selected) fitAll();
      fitOnStop = false;
    });
  graph.d3Force("target", target);
  paint();

  // ---------- camera ----------

  function moveCamera(to: THREE.Vector3, lookTo: THREE.Vector3, dur: number) {
    if (reduced || dur === 0) {
      graph.cameraPosition(to, lookTo);
      fly = null;
      return;
    }
    fly = { from: camera.position.clone(), to, lookFrom: controls().target.clone(), lookTo, start: performance.now(), dur };
  }

  function flyTo(id: string) {
    const n = nodes.get(id);
    if (!n || n.x === undefined || n.y === undefined || n.z === undefined) return;
    const at = new THREE.Vector3(n.x, n.y, n.z);
    const dir = camera.position.clone().sub(at);
    if (dir.length() < 1) dir.set(0, 0, 1);
    const w = el.clientWidth;
    const h = Math.max(1, el.clientHeight);
    const phone = w <= 760;
    // the card's sheet covers the right side on wide screens and the bottom 64% on phones:
    // stand back far enough that the picked card fits in the space that's left
    const sheet = phone ? 0 : Math.min(460, Math.max(300, w * 0.3));
    const roomW = phone ? w * 0.7 : (w - sheet) * 0.36;
    const roomH = phone ? h * 0.14 : h * 0.4;
    const cardW = n.worldW * 1.35;
    const worldPerPx = (2 * Math.tan(((camera.fov / 2) * Math.PI) / 180)) / h; // at distance 1
    dir.setLength(Math.max(60, cardW / (roomW * worldPerPx), (cardW * n.aspect) / (roomH * worldPerPx)));
    const perPx = worldPerPx * dir.length();
    const forward = dir.clone().negate().normalize();
    const right = new THREE.Vector3().crossVectors(forward, camera.up).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();
    // keep the card clear of the sheet: left of it on wide screens, above it on phones
    const look = phone ? at.clone().sub(up.multiplyScalar(h * 0.2 * perPx)) : at.clone().add(right.multiplyScalar((sheet / 2) * perPx));
    moveCamera(look.clone().add(dir), look, 1100);
  }

  function fitAll() {
    // measured from the cards' own positions, so it works before the next frame has drawn them
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
    const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const n of nodes.values()) {
      if (!visible(n) || n.x === undefined || n.y === undefined || n.z === undefined) continue;
      const half = (n.worldW * n.scale) / 2;
      lo.min(new THREE.Vector3(n.x - half, n.y - half, n.z - half));
      hi.max(new THREE.Vector3(n.x + half, n.y + half, n.z + half));
    }
    if (lo.x === Infinity) return;
    const centre = lo.clone().add(hi).multiplyScalar(0.5);
    const r = Math.max(80, lo.distanceTo(hi) / 2);
    // narrow screens see less sideways than up and down: fit to the tighter of the two
    const halfUp = ((camera.fov / 2) * Math.PI) / 180;
    const halfSide = Math.atan(Math.tan(halfUp) * camera.aspect);
    const dist = (r / Math.sin(Math.min(halfUp, halfSide))) * 0.85;
    const dir = camera.position.clone().sub(controls().target);
    if (dir.length() < 1) dir.set(0.3, 0.25, 1);
    dir.setLength(dist);
    moveCamera(centre.clone().add(dir), centre, 1200);
  }

  // frame everything once the cards have roughly settled, unless the owner grabbed the camera meanwhile
  // (and keep following for a few seconds while the cards spread out)
  function fitSoon(delay: number) {
    clearTimeout(fitTimer);
    const asked = performance.now();
    const go = (left: number) => {
      if (view.selected || lastInput > asked) return;
      fitAll();
      if (left > 0) fitTimer = window.setTimeout(() => go(left - 1), 1300);
    };
    fitTimer = window.setTimeout(() => go(reduced ? 0 : 4), reduced ? 0 : delay);
  }

  const touched = () => {
    lastInput = performance.now();
    fly = null;
  };
  el.addEventListener("pointerdown", touched);
  el.addEventListener("wheel", touched, { passive: true });

  // ---------- every frame ----------

  let raf = 0;
  let last = performance.now();
  const sums = new Map<CategoryId, { x: number; y: number; z: number; n: number }>();
  const ahead = new THREE.Vector3();
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = now / 1000;

    sums.clear();
    for (const n of nodes.values()) {
      if (n.tween) {
        const p = Math.min(1, (now - n.tween.start) / n.tween.dur);
        n.scale = n.tween.from + (n.tween.to - n.tween.from) * n.tween.ease(p);
        if (p >= 1) n.tween = undefined;
      }
      n.opacity += (n.opacityTo - n.opacity) * Math.min(1, dt * 9);
      n.mat.opacity = n.opacity;
      n.sprite.scale.set(n.worldW * n.scale, n.worldW * n.aspect * n.scale, 1);
      if (!reduced) {
        n.sprite.position.y = Math.sin(t * 0.55 + n.phase) * 1.6;
        n.mat.rotation = n.tilt + Math.sin(t * 0.35 + n.phase) * 0.015;
      } else n.mat.rotation = n.tilt;
      if (visible(n) && n.x !== undefined) {
        const s = sums.get(n.item.category) ?? { x: 0, y: 0, z: 0, n: 0 };
        s.x += n.x;
        s.y += n.y ?? 0;
        s.z += n.z ?? 0;
        s.n++;
        sums.set(n.item.category, s);
      }
    }

    for (const [id, l] of labels) {
      const s = sums.get(id);
      const want = layout === "galaxies" && s ? 0.95 : 0;
      l.opacity += (want - l.opacity) * Math.min(1, dt * 6);
      l.mat.opacity = l.opacity;
      l.sprite.visible = l.opacity > 0.01;
      if (s) {
        ahead.set(s.x / s.n, s.y / s.n + 30 + Math.sqrt(s.n) * 6, s.z / s.n);
        if (l.sprite.position.lengthSq() === 0) l.sprite.position.copy(ahead);
        else l.sprite.position.lerp(ahead, Math.min(1, dt * 3));
      }
      l.sprite.scale.set(l.width, l.width * l.aspect, 1);
    }

    if (fly) {
      const p = Math.min(1, (now - fly.start) / fly.dur);
      const e = IN_OUT(p);
      graph.cameraPosition(fly.from.clone().lerp(fly.to, e), fly.lookFrom.clone().lerp(fly.lookTo, e));
      if (p >= 1) fly = null;
    } else if (!reduced && !hovered && now - lastInput > 9000) {
      // left alone: drift slowly around whatever is in the middle
      const tgt = controls().target;
      const off = camera.position.clone().sub(tgt).applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.045);
      camera.position.copy(tgt).add(off);
      camera.lookAt(tgt);
    }

    if (!reduced) {
      drum.rotation.y += dt * 0.01; // the stripes pan sideways forever
      dust.rotation.y -= dt * 0.004;
    }
  };
  raf = requestAnimationFrame(frame);

  const ro = new ResizeObserver(([e]) => {
    graph.width(e.contentRect.width).height(e.contentRect.height);
  });
  ro.observe(el);

  return {
    setData(u: Universe, threads: Thread[]) {
      const spawn = firstData ? undefined : controls().target.clone();
      // the first cards in an empty universe get framed, like a fresh page load
      const wasEmpty = nodes.size === 0;
      const ids = new Set(u.items.map((i) => i.id));
      for (const [id, n] of nodes) {
        if (ids.has(id)) continue;
        n.mat.map?.dispose();
        n.mat.dispose();
        nodes.delete(id);
      }
      const degree = new Map<string, number>();
      for (const t of threads) {
        degree.set(t.source, (degree.get(t.source) ?? 0) + 1);
        degree.set(t.target, (degree.get(t.target) ?? 0) + 1);
      }
      for (const item of u.items) {
        let n = nodes.get(item.id);
        if (!n) {
          n = makeNode(item, spawn);
          nodes.set(item.id, n);
        }
        n.item = item;
        n.worldW = 34 * (1 + Math.min(degree.get(item.id) ?? 0, 10) * 0.07);
        const key = cardKey(item);
        if (n.key !== key) {
          n.key = key;
          setTexture(n, drawCard(item, fonts));
          if (item.thumb || (item.kind === "font" && item.file)) {
            queue.push(n);
            pump();
          }
        }
      }
      const keys = new Set(threads.map((t) => t.key));
      for (const k of links.keys()) if (!keys.has(k)) links.delete(k);
      for (const t of threads) {
        const l = links.get(t.key);
        if (l) {
          l.why = t.why;
          l.label = t.label;
        } else links.set(t.key, { key: t.key, source: t.source, target: t.target, why: t.why, label: t.label });
      }

      const counts = new Map<CategoryId, number>();
      for (const i of u.items) counts.set(i.category, (counts.get(i.category) ?? 0) + 1);
      for (const c of CATEGORIES) setLabel(c.id, counts.get(c.id) ?? 0);

      // only restart the physics when something arrived, left or got tied up
      const next = [...ids].sort().join(",") + "#" + [...keys].sort().join(",") + "#" + u.items.map((i) => i.category).join("");
      if (next !== membership) {
        membership = next;
        graph.graphData({ nodes: [...nodes.values()], links: [...links.values()] });
        applyLayout();
      }
      if (firstData || (wasEmpty && nodes.size)) {
        firstData = false;
        fitOnStop = true;
        fitSoon(900);
      }
      paint();
    },
    setLayout(next: Layout) {
      if (next === layout) return;
      layout = next;
      fitOnStop = !view.selected;
      applyLayout();
      fitSoon(1400);
    },
    setView(next: ViewState) {
      const prev = view.selected;
      view = next;
      if (prev !== next.selected) {
        const now = performance.now();
        const old = prev ? nodes.get(prev) : undefined;
        if (old) old.tween = { from: old.scale, to: 1, start: now, dur: 300, ease: OUT };
        const n = next.selected ? nodes.get(next.selected) : undefined;
        if (n) n.tween = reduced ? undefined : { from: n.scale, to: 1.35, start: now, dur: 420, ease: POP };
        if (n && reduced) n.scale = 1.35;
      }
      graph.nodeVisibility(visible);
      paint();
    },
    flyTo,
    fitAll,
    destroy() {
      cancelAnimationFrame(raf);
      clearTimeout(fitTimer);
      ro.disconnect();
      el.removeEventListener("pointerdown", touched);
      el.removeEventListener("wheel", touched);
      for (const n of nodes.values()) {
        n.mat.map?.dispose();
        n.mat.dispose();
      }
      for (const l of labels.values()) {
        l.mat.map?.dispose();
        l.mat.dispose();
      }
      stripeTex.dispose();
      dustGeo.dispose();
      graph._destructor();
      el.replaceChildren();
    },
  };
}

type SceneApi = ReturnType<typeof createScene>;

type Props = {
  universe: Universe;
  threads: Thread[];
  layout: Layout;
  view: ViewState;
  reduced: boolean;
  /** bumps when the camera should go somewhere: fly to `selected`, or frame everything */
  aim: { n: number; to: "selected" | "all" };
  onPick: (id: string | null, shift: boolean) => void;
};

export default function Scene({ universe, threads, layout, view, reduced, aim, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<SceneApi | null>(null);
  const pick = useRef(onPick);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    pick.current = onPick;
  }, [onPick]);

  useEffect(() => {
    let gone = false;
    const el = box.current!;
    siteFonts().then((fonts) => {
      if (gone) return;
      api.current = createScene(el, fonts, reduced, { onPick: (id, shift) => pick.current(id, shift) });
      setReady(true);
    });
    return () => {
      gone = true;
      api.current?.destroy();
      api.current = null;
      setReady(false);
    };
  }, [reduced]);

  useEffect(() => {
    if (ready) api.current?.setData(universe, threads);
  }, [ready, universe, threads]);

  useEffect(() => {
    if (ready) api.current?.setLayout(layout);
  }, [ready, layout]);

  useEffect(() => {
    if (ready) api.current?.setView(view);
  }, [ready, view]);

  useEffect(() => {
    if (!ready || !aim.n) return;
    if (aim.to === "all") api.current?.fitAll();
    else if (view.selected) api.current?.flyTo(view.selected);
    // only when asked, not whenever the selection changes for other reasons
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, aim]);

  return <div ref={box} className="uv-scene" aria-hidden="true" />;
}

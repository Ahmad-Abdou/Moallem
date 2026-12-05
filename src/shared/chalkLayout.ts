/**
 * Geometry check and repair for chalk scenes.
 *
 * The scene model writes coordinates by eye, so connected diagrams come out
 * slightly wrong: a bulb drawn 30 px beside the gap its wire leaves for it, a
 * battery next to a wire instead of in it, a "−" mark far from its terminal.
 * In JSON those numbers look plausible, so a model reviewing the JSON misses
 * them. This measures every element on the 960x540 board and:
 *
 * - FIXES the unambiguous cases deterministically (see `fixChalkLayout`);
 * - REPORTS the rest as measured problems for the fact-checker to repair.
 *
 * Shared by the server (after generation, audits and edits). Pure: no DOM.
 */
import type { ChalkElement, ChalkVisualScene } from './types';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Pt = [number, number];
type LineEl = Extract<ChalkElement, { type: 'line' }>;

const r = (n: number) => Math.round(n);
const cx = (b: Box) => b.x + b.w / 2;
const cy = (b: Box) => b.y + b.h / 2;
const union = (bs: Box[]): Box | null => {
  if (!bs.length) return null;
  const x0 = Math.min(...bs.map((b) => b.x));
  const y0 = Math.min(...bs.map((b) => b.y));
  const x1 = Math.max(...bs.map((b) => b.x + b.w));
  const y1 = Math.max(...bs.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
const ptsBox = (pts: Pt[]): Box | null =>
  pts.length ? union(pts.map(([x, y]) => ({ x, y, w: 0, h: 0 }))) : null;

/** Points of an SVG path with absolute commands (good enough for a box). */
function pathPoints(d: string): Pt[] {
  const nums = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);
  if (/[a-y]/.test(d.replace(/z/gi, ''))) return []; // relative commands: unknown box
  const pts: Pt[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
  return pts;
}

/** Board-space box of an element (group children are relative to the group). */
export function chalkBox(el: ChalkElement): Box | null {
  switch (el.type) {
    case 'line':
    case 'arrow':
      return ptsBox([[el.x1, el.y1], [el.x2, el.y2]]);
    case 'rect':
      return { x: el.x, y: el.y, w: el.width, h: el.height };
    case 'circle':
      return { x: el.cx - el.r, y: el.cy - el.r, w: 2 * el.r, h: 2 * el.r };
    case 'ellipse':
      return { x: el.cx - el.rx, y: el.cy - el.ry, w: 2 * el.rx, h: 2 * el.ry };
    case 'polygon':
      return ptsBox(el.points);
    case 'path':
      return ptsBox(pathPoints(el.d));
    case 'text': {
      const fs = el.fontSize ?? 24;
      // ~0.4 em per character in the chalk font (measured in the app).
      const w = Math.max(fs * 0.5, [...el.text].length * fs * 0.42);
      const x = el.anchor === 'middle' ? el.x - w / 2 : el.anchor === 'end' ? el.x - w : el.x;
      return { x, y: el.y - fs * 0.8, w, h: fs };
    }
    case 'equation': {
      const fs = el.fontSize ?? 22;
      return {
        x: el.x,
        y: el.y,
        w: el.width ?? Math.max(180, el.latex.length * fs * 0.65 + 40),
        h: el.height ?? Math.max(54, fs * 2.5),
      };
    }
    case 'group': {
      const inner = union(el.children.map(chalkBox).filter((b): b is Box => Boolean(b)));
      if (!inner) return null;
      const s = el.scale ?? 1;
      return { x: (el.x ?? 0) + inner.x * s, y: (el.y ?? 0) + inner.y * s, w: inner.w * s, h: inner.h * s };
    }
    case 'use': {
      const s = el.scale ?? 1;
      const w = (el.width ?? 80) * s;
      const h = (el.height ?? 60) * s;
      return { x: el.x - w / 2, y: el.y - h / 2, w, h };
    }
    default:
      return null;
  }
}

const animated = (el: ChalkElement) =>
  Boolean(el.keyframes?.x?.length || el.keyframes?.y?.length || el.motions?.some((m) => m.type !== 'pulse'));

/** Things a wire connects to: drawn objects (groups / symbols), not labels. */
const isComponent = (el: ChalkElement) => el.type === 'group' || el.type === 'use';
/** Straight, solid, axis-aligned connector lines. */
const isWire = (el: ChalkElement): el is LineEl =>
  el.type === 'line' && !el.strokeDasharray && (Math.abs(el.x1 - el.x2) < 2 || Math.abs(el.y1 - el.y2) < 2);
const horizontal = (w: LineEl) => Math.abs(w.y1 - w.y2) < 2;
const name = (el: ChalkElement) => (el.label ? `"${el.label}" [${el.id}]` : el.id);

function shift(el: ChalkElement, dx: number, dy: number): ChalkElement {
  switch (el.type) {
    case 'group':
      return { ...el, x: (el.x ?? 0) + dx, y: (el.y ?? 0) + dy };
    case 'use':
    case 'text':
    case 'equation':
    case 'emitter':
      return { ...el, x: el.x + dx, y: el.y + dy };
    default:
      return el;
  }
}

/** Distance between two boxes (0 when they touch or overlap). */
const boxGap = (a: Box, b: Box) =>
  Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));

export interface ChalkLayoutResult {
  scene: ChalkVisualScene;
  /** What was repaired (plain sentences, for logs). */
  fixes: string[];
  /** Ids of elements that were moved, split or added. */
  changedIds: string[];
  /** Measured problems that need judgement (for the fact-checker). */
  issues: string[];
}

/**
 * Measures a chalk scene's top-level elements and repairs connected-diagram
 * geometry. Only un-animated elements are moved (an animated one is placed by
 * its keyframes).
 */
export function fixChalkLayout(scene: ChalkVisualScene): ChalkLayoutResult {
  let els = scene.elements.slice();
  const fixes: string[] = [];
  const changed = new Set<string>();
  const issues: string[] = [];
  const ids = new Set(els.map((e) => e.id));

  const boxOf = (id: string) => {
    const el = els.find((e) => e.id === id);
    return el ? chalkBox(el) : null;
  };
  const components = () => els.filter((e) => isComponent(e) && chalkBox(e));
  const wires = () => els.filter(isWire);

  /**
   * Labels that belong to a component: near it, and nearer it than to any
   * other drawn thing (an arrow's caption stays with the arrow). Wires and
   * big background shapes (glows, zones) don't own labels.
   */
  const satellitesOf = (comp: ChalkElement, compBox: Box): ChalkElement[] => {
    const owners = els.filter((o) => {
      if (o.id === comp.id || o.type === 'text' || isWire(o)) return false;
      const b = chalkBox(o);
      return Boolean(b) && !(o.fill && (o.fillOpacity ?? 1) < 0.35);
    });
    return els.filter((t) => {
      if (t.type !== 'text' || animated(t)) return false;
      const tb = chalkBox(t);
      if (!tb) return false;
      const d = boxGap(tb, compBox);
      if (d > 60) return false;
      return owners.every((o) => boxGap(tb, chalkBox(o)!) > d);
    });
  };

  const moveComponent = (comp: ChalkElement, dx: number, dy: number, why: string) => {
    const box = chalkBox(comp)!;
    const sats = satellitesOf(comp, box);
    els = els.map((e) => (e.id === comp.id || sats.some((s) => s.id === e.id) ? shift(e, dx, dy) : e));
    changed.add(comp.id);
    sats.forEach((s) => changed.add(s.id));
    fixes.push(`moved ${name(comp)} by (${r(dx)},${r(dy)}) ${why}${sats.length ? `, with its labels ${sats.map((s) => s.id).join(', ')}` : ''}`);
  };

  // 1. A component belongs IN the gap its wire leaves for it.
  for (const a of wires()) {
    for (const b of wires()) {
      if (a.id >= b.id || horizontal(a) !== horizontal(b)) continue;
      const hz = horizontal(a);
      if (Math.abs(hz ? a.y1 - b.y1 : a.x1 - b.x1) > 3) continue; // not collinear
      const along = (w: LineEl) => (hz ? [Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)] : [Math.min(w.y1, w.y2), Math.max(w.y1, w.y2)]);
      const [a0, a1] = along(a);
      const [b0, b1] = along(b);
      const [lo, hi] = a1 <= b0 ? [a1, b0] : b1 <= a0 ? [b1, a0] : [NaN, NaN];
      const gap = hi - lo;
      if (!(gap >= 16 && gap <= 220)) continue;
      const g: Pt = hz ? [(lo + hi) / 2, a.y1] : [a.x1, (lo + hi) / 2];
      // Something else already bridges the gap (a switch lever, another wire)?
      const bridged = wires().some((w) => {
        if (w.id === a.id || w.id === b.id || horizontal(w) !== hz) return false;
        const [w0, w1] = along(w);
        return Math.abs(hz ? w.y1 - g[1] : w.x1 - g[0]) < 4 && w0 <= lo + 2 && w1 >= hi - 2;
      });
      if (bridged) continue;
      let best: ChalkElement | null = null;
      let bestD = Math.max(70, gap);
      for (const c of components()) {
        const cb = chalkBox(c)!;
        const d = Math.hypot(cx(cb) - g[0], cy(cb) - g[1]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (!best) {
        issues.push(`Wires ${a.id} and ${b.id} leave a ${r(gap)} px gap centred at (${r(g[0])},${r(g[1])}) with nothing in it: put the component there or close the gap.`);
        continue;
      }
      const cb = chalkBox(best)!;
      const dx = g[0] - cx(cb);
      const dy = g[1] - cy(cb);
      if (Math.hypot(dx, dy) <= 4) continue;
      if (animated(best)) {
        issues.push(`${name(best)} should sit centred in the wire gap at (${r(g[0])},${r(g[1])}) but its centre is (${r(cx(cb))},${r(cy(cb))}).`);
        continue;
      }
      moveComponent(best, dx, dy, `to sit in the gap between ${a.id} and ${b.id}`);
    }
  }

  // 2. A wire must not run through (or graze) a component: centre the component
  //    on the wire and cut the wire at the component's edges.
  for (const comp of components()) {
    for (const w of wires()) {
      const cb = boxOf(comp.id);
      const wire = els.find((e) => e.id === w.id) as LineEl | undefined;
      if (!cb || !wire) continue;
      const hz = horizontal(wire);
      const pos = hz ? wire.y1 : wire.x1; // the wire's fixed coordinate
      const [lo, hi] = hz ? [cb.y, cb.y + cb.h] : [cb.x, cb.x + cb.w];
      if (pos <= lo + 1 || pos >= hi - 1) continue; // passes beside it
      const [s0, s1] = hz ? [Math.min(wire.x1, wire.x2), Math.max(wire.x1, wire.x2)] : [Math.min(wire.y1, wire.y2), Math.max(wire.y1, wire.y2)];
      const [c0, c1] = hz ? [cb.x, cb.x + cb.w] : [cb.y, cb.y + cb.h];
      if (s1 <= c0 + 2 || s0 >= c1 - 2) continue; // ends before reaching it
      if (s0 >= c0 - 2 && s1 <= c1 + 2) continue; // a wire inside the part (its own lead)
      if (animated(comp)) {
        issues.push(`Wire ${wire.id} runs straight through ${name(comp)}: split the wire at the component's edges.`);
        continue;
      }
      // Centre on the wire.
      const off = pos - (hz ? cy(cb) : cx(cb));
      if (Math.abs(off) > 3) moveComponent(comp, hz ? 0 : off, hz ? off : 0, `to sit on wire ${wire.id}`);
      // Cut the wire around it.
      const nb = boxOf(comp.id)!;
      const [e0, e1] = hz ? [nb.x, nb.x + nb.w] : [nb.y, nb.y + nb.h];
      const make = (id: string, from: number, to: number): LineEl =>
        hz ? { ...wire, id, x1: from, y1: pos, x2: to, y2: pos } : { ...wire, id, x1: pos, y1: from, x2: pos, y2: to };
      const parts: LineEl[] = [];
      if (s0 < e0 - 4) parts.push(make(wire.id, s0, e0));
      if (s1 > e1 + 4) {
        let id2 = `${wire.id}-2`;
        while (ids.has(id2)) id2 += 'b';
        ids.add(id2);
        parts.push(make(parts.length ? id2 : wire.id, e1, s1));
      }
      const at = els.findIndex((e) => e.id === wire.id);
      els = [...els.slice(0, at), ...parts, ...els.slice(at + 1)];
      parts.forEach((p) => changed.add(p.id));
      fixes.push(`cut wire ${wire.id} where it ran through ${name(comp)}`);
    }
  }

  // 3. Tiny marks (+, −, N, S…) hug their component instead of floating.
  for (const comp of components()) {
    const cb = chalkBox(comp)!;
    for (const t of satellitesOf(comp, cb)) {
      if (t.type !== 'text' || [...t.text.trim()].length > 2) continue;
      const tb = chalkBox(t)!;
      const gapX = tb.x > cb.x + cb.w ? tb.x - (cb.x + cb.w) : cb.x > tb.x + tb.w ? -(cb.x - (tb.x + tb.w)) : 0;
      const gapY = tb.y > cb.y + cb.h ? tb.y - (cb.y + cb.h) : cb.y > tb.y + tb.h ? -(cb.y - (tb.y + tb.h)) : 0;
      const pull = (g: number) => (Math.abs(g) > 10 ? -(g - Math.sign(g) * 6) : 0);
      const dx = pull(gapX);
      const dy = pull(gapY);
      if (!dx && !dy) continue;
      els = els.map((e) => (e.id === t.id ? shift(e, dx, dy) : e));
      changed.add(t.id);
      fixes.push(`moved mark "${t.text}" [${t.id}] next to ${name(comp)}`);
    }
  }

  // 4. Labels must not sit on a wire: push them just clear of it.
  for (const t of els.filter((e) => e.type === 'text' && !animated(e))) {
    for (const w of wires()) {
      const tb = boxOf(t.id)!;
      const hz = horizontal(w);
      const pos = hz ? w.y1 : w.x1;
      const [lo, hi] = hz ? [tb.y, tb.y + tb.h] : [tb.x, tb.x + tb.w];
      const [s0, s1] = hz ? [Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)] : [Math.min(w.y1, w.y2), Math.max(w.y1, w.y2)];
      const [t0, t1] = hz ? [tb.x, tb.x + tb.w] : [tb.y, tb.y + tb.h];
      if (pos <= lo || pos >= hi || t1 <= s0 || t0 >= s1) continue;
      const mid = (lo + hi) / 2;
      const d = mid < pos ? pos - 5 - hi : pos + 5 - lo; // move the box off the line, keep its side
      els = els.map((e) => (e.id === t.id ? shift(e, hz ? 0 : d, hz ? d : 0) : e));
      changed.add(t.id);
      fixes.push(`moved label ${name(t)} off wire ${w.id}`);
    }
  }

  // 5. Labels must not cover each other: move the bigger one (never a tiny
  //    mark, which belongs exactly where it is) the shortest way out.
  const isMark = (e: ChalkElement) => e.type === 'text' && [...e.text.trim()].length <= 2;
  for (let pass = 0; pass < 2; pass++) {
    const labels = els.filter((e) => e.type === 'text' && !animated(e));
    // …nor a component's body (a tiny mark may touch its terminal).
    for (const t of labels) {
      if (isMark(t)) continue;
      for (const comp of components()) {
        const tb = boxOf(t.id)!;
        const cb = chalkBox(comp)!;
        const ox = Math.min(tb.x + tb.w, cb.x + cb.w) - Math.max(tb.x, cb.x);
        const oy = Math.min(tb.y + tb.h, cb.y + cb.h) - Math.max(tb.y, cb.y);
        if (ox <= 2 || oy <= 2) continue;
        const dx = ox < oy ? (cx(tb) < cx(cb) ? -(ox + 6) : ox + 6) : 0;
        const dy = ox < oy ? 0 : cy(tb) < cy(cb) ? -(oy + 6) : oy + 6;
        const nb = { ...tb, x: tb.x + dx, y: tb.y + dy };
        if (nb.x < 40 || nb.x + nb.w > 920 || nb.y < 35 || nb.y + nb.h > 480) continue;
        els = els.map((e) => (e.id === t.id ? shift(e, dx, dy) : e));
        changed.add(t.id);
        fixes.push(`moved label ${name(t)} off ${name(comp)}`);
      }
    }
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const A = els.find((e) => e.id === labels[i].id)!;
        const B = els.find((e) => e.id === labels[j].id)!;
        const a = chalkBox(A)!;
        const b = chalkBox(B)!;
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ox <= 2 || oy <= 2) continue;
        // Move the non-mark, else the one drawn later.
        const [mover, fixed] = isMark(A) && !isMark(B) ? [B, a] : isMark(B) && !isMark(A) ? [A, b] : [B, a];
        const mb = chalkBox(mover)!;
        const dx = ox < oy ? (cx(mb) < cx(fixed) ? -(ox + 4) : ox + 4) : 0;
        const dy = ox < oy ? 0 : cy(mb) < cy(fixed) ? -(oy + 4) : oy + 4;
        const nb = { ...mb, x: mb.x + dx, y: mb.y + dy };
        if (nb.x < 40 || nb.x + nb.w > 920 || nb.y < 35 || nb.y + nb.h > 480) continue; // would leave the board
        els = els.map((e) => (e.id === mover.id ? shift(e, dx, dy) : e));
        changed.add(mover.id);
        fixes.push(`moved label ${name(mover)} off ${name(mover === A ? B : A)}`);
      }
    }
  }

  // 6. Report what needs judgement.
  const endpoints = wires().flatMap((w) => [
    { w, p: [w.x1, w.y1] as Pt },
    { w, p: [w.x2, w.y2] as Pt },
  ]);
  const compBoxes = components().map((c) => ({ c, b: chalkBox(c)! }));
  for (const { w, p } of endpoints) {
    const touchesWire = wires().some((o) => {
      if (o.id === w.id) return false;
      const [x0, x1] = [Math.min(o.x1, o.x2) - 4, Math.max(o.x1, o.x2) + 4];
      const [y0, y1] = [Math.min(o.y1, o.y2) - 4, Math.max(o.y1, o.y2) + 4];
      return p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
    });
    const touchesComp = compBoxes.some(({ b }) => boxGap({ x: p[0], y: p[1], w: 0, h: 0 }, b) <= 6);
    if (touchesWire || touchesComp) continue;
    const near = compBoxes
      .map(({ c, b }) => ({ c, d: boxGap({ x: p[0], y: p[1], w: 0, h: 0 }, b) }))
      .sort((m, n) => m.d - n.d)[0];
    if (near && near.d < 60) {
      issues.push(`Wire ${w.id} ends at (${r(p[0])},${r(p[1])}), ${r(near.d)} px short of ${name(near.c)}: make it end exactly on the component's terminal.`);
    }
  }
  const texts = els.filter((e) => e.type === 'text');
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = chalkBox(texts[i])!;
      const b = chalkBox(texts[j])!;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 4 && oy > 4) {
        issues.push(`Labels ${name(texts[i])} and ${name(texts[j])} overlap: move one of them.`);
      }
    }
  }

  const changedIds = Array.from(changed);
  return {
    scene: changedIds.length ? { ...scene, elements: els } : scene,
    fixes,
    changedIds,
    issues: issues.slice(0, 12),
  };
}

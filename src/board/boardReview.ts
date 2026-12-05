/**
 * Board review: what the finished whiteboard really looks like.
 *
 * The board director writes coordinates blind, so a board can be "correct" as
 * JSON and still a mess on screen (things on top of each other, a frame running
 * off the edge, a matrix squeezed into a row). This renders the finished board
 * off-screen exactly as the student will see it (every part drawn), and
 * measures layout problems from the renderer's own element boxes. The picture
 * and the measured problems go to the reviewer model, which looks at it the
 * way a teacher would and asks for fixes.
 */
import type { WhiteboardVisualScene } from '../shared/types';
import { lastWhiteboardHitBoxes, renderWhiteboardFrame, type DrawHitBox } from './DrawCommandEngine';

const W = 960;
const H = 540;
const SCALE = 1.25;

/** Kinds that carry text or a solid body: two of these must never overlap. */
const SOLID_KINDS = new Set(['array', 'matrix', 'equation', 'callout', 'shape']);
/** Helper boxes that are not things on the board. */
const IGNORED_KINDS = new Set(['matrix-part', 'drag_handle', 'point', 'angle']);

export interface BoardRender {
  /** PNG, base64 without the data: prefix. */
  imageBase64: string;
  hitBoxes: DrawHitBox[];
}

/** The finished board (all parts drawn, no animation) as a PNG. */
export function renderBoardForReview(
  scene: WhiteboardVisualScene,
  params: Record<string, number>,
): BoardRender | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * SCALE);
  canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(SCALE, SCALE);
  // The renderer records hit boxes for picking; keep the live board's.
  const liveBoxes = lastWhiteboardHitBoxes.get(scene.id);
  let hitBoxes: DrawHitBox[] = [];
  try {
    hitBoxes = renderWhiteboardFrame(ctx, W, H, {
      scene: { ...scene, isBuilding: false },
      params,
      layerProgress: scene.layers.map(() => 1),
      isRunning: false,
      timeSec: 0,
    }).hitBoxes;
  } finally {
    if (liveBoxes) lastWhiteboardHitBoxes.set(scene.id, liveBoxes);
    else lastWhiteboardHitBoxes.delete(scene.id);
  }
  const dataUrl = canvas.toDataURL('image/png');
  return { imageBase64: dataUrl.slice(dataUrl.indexOf(',') + 1), hitBoxes };
}

const r = (v: number) => Math.round(v);
const describe = (b: DrawHitBox) =>
  `"${b.label}" (id ${b.id}, ${b.kind ?? 'element'}, x ${r(b.x)}..${r(b.x + b.w)}, y ${r(b.y)}..${r(b.y + b.h)})`;

function intersection(a: DrawHitBox, b: DrawHitBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const containsBox = (outer: DrawHitBox, inner: DrawHitBox) =>
  inner.x >= outer.x - 2 &&
  inner.y >= outer.y - 2 &&
  inner.x + inner.w <= outer.x + outer.w + 2 &&
  inner.y + inner.h <= outer.y + outer.h + 2;

/**
 * Layout problems measured on the rendered board: elements on top of each
 * other, and elements cut off at the board edge. Exact, not a guess.
 */
/** One box per element (some elements report several hit boxes). */
function elementBoxes(hitBoxes: DrawHitBox[]): DrawHitBox[] {
  const byId = new Map<string, DrawHitBox>();
  for (const b of hitBoxes) {
    if (IGNORED_KINDS.has(b.kind ?? '')) continue;
    const prev = byId.get(b.id);
    if (!prev) {
      byId.set(b.id, { ...b });
    } else {
      const x0 = Math.min(prev.x, b.x);
      const y0 = Math.min(prev.y, b.y);
      prev.w = Math.max(prev.x + prev.w, b.x + b.w) - x0;
      prev.h = Math.max(prev.y + prev.h, b.y + b.h) - y0;
      prev.x = x0;
      prev.y = y0;
    }
  }
  return [...byId.values()];
}

/**
 * Where every element really is and how big it is once drawn — the board
 * director only knows the anchor point it wrote (e.g. a matrix's top-left),
 * not how wide the rendered matrix is.
 */
export function describeElementBoxes(hitBoxes: DrawHitBox[]): string[] {
  return elementBoxes(hitBoxes)
    .slice(0, 60)
    .map((b) => `${b.id} (${b.kind ?? 'element'}): x ${r(b.x)}..${r(b.x + b.w)}, y ${r(b.y)}..${r(b.y + b.h)} (${r(b.w)}×${r(b.h)} px)`);
}

/** Line segments of connectors (paths, vectors, callout pointers) as drawn. */
function connectorSegments(
  scene: WhiteboardVisualScene,
  boxes: DrawHitBox[],
): Array<{ id: string; pts: [number, number][] }> {
  const out: Array<{ id: string; pts: [number, number][] }> = [];
  for (const layer of scene.layers) {
    for (const c of layer.commands) {
      if (c.op === 'path' && c.points.length >= 2) out.push({ id: c.id, pts: c.points });
      else if (c.op === 'vector') out.push({ id: c.id, pts: [[c.x1, c.y1], [c.x2, c.y2]] });
      else if (c.op === 'callout' && Number.isFinite(c.targetX) && Number.isFinite(c.targetY)) {
        const box = boxes.find((b) => b.id === c.id);
        if (box) out.push({ id: c.id, pts: [[box.x + box.w / 2, box.y + box.h / 2], [c.targetX!, c.targetY!]] });
      }
    }
  }
  return out;
}

/** Points along a polyline, without its first and last 12% (ends may touch labels). */
function innerSamples(pts: [number, number][]): [number, number][] {
  const segs: Array<[[number, number], [number, number], number]> = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    segs.push([pts[i - 1], pts[i], len]);
    total += len;
  }
  if (total < 40) return [];
  const out: [number, number][] = [];
  for (let d = total * 0.12; d <= total * 0.88; d += 8) {
    let acc = 0;
    for (const [a, b, len] of segs) {
      if (acc + len >= d) {
        const t = len ? (d - acc) / len : 0;
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        break;
      }
      acc += len;
    }
  }
  return out;
}

export function findLayoutIssues(hitBoxes: DrawHitBox[], scene?: WhiteboardVisualScene): string[] {
  const boxes = elementBoxes(hitBoxes);
  const issues: string[] = [];

  // Lines drawn straight through text (a pointer crossing a formula).
  if (scene) {
    const texts = boxes.filter((b) => b.kind === 'matrix' || b.kind === 'array' || b.kind === 'equation' || b.kind === 'callout');
    for (const seg of connectorSegments(scene, boxes)) {
      const samples = innerSamples(seg.pts);
      for (const t of texts) {
        if (t.id === seg.id) continue;
        const hits = samples.filter(([x, y]) => x > t.x + 4 && x < t.x + t.w - 4 && y > t.y + 4 && y < t.y + t.h - 4).length;
        if (hits >= 2) {
          issues.push(`The line "${seg.id}" is drawn straight through ${describe(t)}; route it around, shorten it, or remove it if it points at nothing.`);
        }
      }
    }
  }

  for (const b of boxes) {
    const cut: string[] = [];
    if (b.x < -2) cut.push('left');
    if (b.x + b.w > W + 2) cut.push('right');
    if (b.y < -2) cut.push('top');
    if (b.y + b.h > H + 2) cut.push('bottom');
    if (cut.length) issues.push(`${describe(b)} runs off the ${cut.join(' and ')} edge of the 960×540 board.`);
  }

  // A matrix or a row of cells drawn over a graph's plot area hides the graph.
  // Matrices on one line are an equation row: report the whole row's span so
  // the fix can be computed (move/shrink the graph, or move the row).
  const matrices = boxes.filter((b) => b.kind === 'matrix');
  const rowOf = (b: DrawHitBox) =>
    b.kind === 'matrix' ? matrices.filter((m) => Math.abs(m.y + m.h / 2 - (b.y + b.h / 2)) <= 40) : [b];
  const reportedRows = new Set<string>();
  for (const ax of boxes.filter((b) => b.kind === 'axes')) {
    for (const b of boxes) {
      if (b.kind !== 'matrix' && b.kind !== 'array') continue;
      if (intersection(ax, b) <= 0.3 * b.w * b.h) continue;
      const row = rowOf(b);
      const key = row.map((m) => m.id).sort().join(',');
      if (reportedRows.has(key)) continue;
      reportedRows.add(key);
      if (row.length > 1) {
        const x0 = Math.min(...row.map((m) => m.x));
        const x1 = Math.max(...row.map((m) => m.x + m.w));
        issues.push(
          `The equation row ${row.map((m) => m.id).join(' → ')} spans x ${r(x0)}..${r(x1)} (${r(x1 - x0)} px wide) and runs into the graph ${describe(ax)}. ` +
            `Fix: move the graph right so it starts at x ≥ ${r(x1 + 70)} (shrink its w so x + w ≤ 930), or put the row above or below the graph. ` +
            `(Matrices in one row are spaced automatically by their real width: changing their x values cannot make the row narrower.)`,
        );
      } else {
        issues.push(`${describe(b)} is drawn on top of the graph ${describe(ax)}; move it into free space beside the graph.`);
      }
    }
  }

  const solid = boxes.filter((b) => SOLID_KINDS.has(b.kind ?? ''));
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i];
      const b = solid[j];
      const inter = intersection(a, b);
      if (inter < 60) continue;
      const smaller = Math.min(a.w * a.h, b.w * b.h) || 1;
      if (inter / smaller < 0.12) continue;
      // A big box that holds a small label is a container, not a collision.
      const big = a.w * a.h >= b.w * b.h ? a : b;
      const small = big === a ? b : a;
      if (big.kind === 'shape' && containsBox(big, small) && big.w * big.h >= small.w * small.h * 3) continue;
      issues.push(`${describe(a)} overlaps ${describe(b)} (${Math.round((inter / smaller) * 100)}% of the smaller one is covered).`);
      if (issues.length >= 12) return issues;
    }
  }
  return issues;
}

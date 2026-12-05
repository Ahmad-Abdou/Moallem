/**
 * Turns a rough mouse stroke into the clean shape the student meant.
 *
 * Drawing a circle with a mouse gives a wobbly loop; drawing an arrow gives a
 * line with a hook at the end. This recognizes lines, arrows, circles,
 * ellipses, rectangles, triangles and polygons from one stroke, and keeps the
 * stroke as smoothed freehand when it is none of them (a curve, a tick mark,
 * handwriting).
 *
 * All maths is in board coordinates (960x540), the same space the shapes are
 * stored in.
 */
import type { StudentShape } from '../shared/types';

type Pt = [number, number];

export type RecognizedShape = Omit<StudentShape, 'id' | 'color'>;

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function pathLength(pts: Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  return len;
}

/** `n` points evenly spaced along the stroke (pointer events arrive unevenly). */
function resample(pts: Pt[], n: number): Pt[] {
  const total = pathLength(pts);
  if (total === 0) return [pts[0]];
  const step = total / (n - 1);
  const out: Pt[] = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1];
    const b = pts[i];
    let d = dist(a, b);
    while (acc + d >= step && d > 0) {
      const t = (step - acc) / d;
      const p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      out.push(p);
      a = p;
      d = dist(a, b);
      acc = 0;
    }
    acc += d;
  }
  while (out.length < n) out.push(pts[pts.length - 1]);
  return out.slice(0, n);
}

function smooth(pts: Pt[]): Pt[] {
  if (pts.length < 5) return pts;
  return pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return p;
    const a = pts[Math.max(0, i - 2)];
    const b = pts[i - 1];
    const c = pts[i + 1];
    const d = pts[Math.min(pts.length - 1, i + 2)];
    return [(a[0] + b[0] + p[0] + c[0] + d[0]) / 5, (a[1] + b[1] + p[1] + c[1] + d[1]) / 5] as Pt;
  });
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return dist(p, [a[0] + t * dx, a[1] + t * dy]);
}

/** Ramer–Douglas–Peucker: the stroke's corners. */
function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  let maxD = 0;
  let idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD <= eps) return [pts[0], pts[pts.length - 1]];
  const left = simplify(pts.slice(0, idx + 1), eps);
  const right = simplify(pts.slice(idx), eps);
  return [...left.slice(0, -1), ...right];
}

/** Corners of a closed stroke (no repeated end point). */
function closedCorners(pts: Pt[], eps: number): Pt[] {
  // Start RDP at the point farthest from the first one, so a corner is never
  // lost because the stroke happened to start in the middle of a side.
  let far = 0;
  for (let i = 1; i < pts.length; i++) if (dist(pts[i], pts[0]) > dist(pts[far], pts[0])) far = i;
  const a = simplify(pts.slice(0, far + 1), eps);
  const b = simplify([...pts.slice(far), pts[0]], eps);
  const corners = [...a.slice(0, -1), ...b.slice(0, -1)];
  // Merge corners that are almost on top of each other.
  const merged: Pt[] = [];
  for (const c of corners) {
    if (!merged.some((m) => dist(m, c) < eps * 1.5)) merged.push(c);
  }
  // Drop "corners" where the outline barely turns (one side split in two).
  const turned = merged.filter((c, i) => {
    const prev = merged[(i - 1 + merged.length) % merged.length];
    const next = merged[(i + 1) % merged.length];
    const a1 = Math.atan2(c[1] - prev[1], c[0] - prev[0]);
    const a2 = Math.atan2(next[1] - c[1], next[0] - c[0]);
    let turn = Math.abs(a2 - a1);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    return turn > (20 * Math.PI) / 180;
  });
  return turned.length >= 3 ? turned : merged;
}

function meanDistToPolygon(pts: Pt[], poly: Pt[]): number {
  let sum = 0;
  for (const p of pts) {
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) best = Math.min(best, segDist(p, poly[i], poly[(i + 1) % poly.length]));
    sum += best;
  }
  return sum / pts.length;
}

/** Snaps a line angle to 0/45/90… when the student was clearly aiming for it. */
function snapLine(a: Pt, b: Pt): [Pt, Pt] {
  const len = dist(a, b);
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const snapStep = Math.PI / 4;
  const snapped = Math.round(ang / snapStep) * snapStep;
  if (Math.abs(ang - snapped) < (7 * Math.PI) / 180) {
    return [a, [a[0] + Math.cos(snapped) * len, a[1] + Math.sin(snapped) * len]];
  }
  return [a, b];
}

export interface ClosedStrokeMetrics {
  /** Mean |normalised radius − 1| against the bounding-box ellipse (0 = perfect). */
  ellipseError: number;
  /** Mean distance to the bounding-box edges ÷ the shorter side (0 = perfect). */
  rectError: number;
  /** Corners found by simplification. */
  corners: Pt[];
  /** Mean distance to the corner polygon ÷ the diagonal (0 = perfect). */
  polygonError: number;
  /** Bounding box width ÷ height. */
  aspect: number;
}

/**
 * Which clean shape a closed stroke is. Mouse drawings are rough, so this
 * compares how well each candidate fits and keeps freehand when none fits.
 */
export function chooseClosedShape(
  m: ClosedStrokeMetrics,
): 'triangle' | 'rect' | 'circle' | 'ellipse' | 'polygon' | 'freehand' {
  const n = m.corners.length;
  if (n === 3 && m.polygonError < 0.04) return 'triangle';
  // A rectangle hugs its bounding box; an ellipse cuts its corners. Pick the
  // better fit when both are plausible.
  if (m.rectError < 0.06 && m.rectError * 1.5 < m.ellipseError) return 'rect';
  // Straight sides: a hand-drawn circle approximated by corners still misses
  // by ~0.02 of its size, a drawn polygon by well under 0.01.
  if (n >= 4 && n <= 8 && m.polygonError < 0.011) return 'polygon';
  if (m.ellipseError < 0.13) {
    const roundish = m.aspect > 0.82 && m.aspect < 1.22;
    return roundish ? 'circle' : 'ellipse';
  }
  if (n >= 4 && n <= 8 && m.polygonError < 0.03) return 'polygon';
  return 'freehand';
}

/** Recognizes one stroke. Returns null for a click or a tiny scribble. */
export function recognizeStroke(raw: Pt[]): RecognizedShape | null {
  if (raw.length < 2) return null;
  const len = pathLength(raw);
  if (len < 8) return null;

  // Mouse strokes jitter by a pixel or two per event; a light moving average
  // keeps straight lines straight without rounding real corners.
  const pts = smooth(resample(raw, 64));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const diag = Math.hypot(w, h);

  const start = pts[0];
  const end = pts[pts.length - 1];
  const closed = dist(start, end) < Math.max(22, 0.22 * diag) && len > 1.8 * diag;

  if (!closed) {
    // Straight line?
    if (dist(start, end) / len > 0.92) {
      const [a, b] = snapLine(start, end);
      return { kind: 'line', points: [a, b], recognized: true };
    }
    // Arrow drawn in one stroke: a long straight start (the shaft), then a
    // short hook or V around its end (the head).
    const pathLen = pathLength(pts);
    let shaftEnd = 0;
    let shaftLen = 0;
    for (let i = 4; i < pts.length; i++) {
      shaftLen += dist(pts[i - 1], pts[i]);
      const runLen = pathLength(pts.slice(0, i + 1));
      if (dist(start, pts[i]) / runLen > 0.95) shaftEnd = i;
      else break;
    }
    if (shaftEnd > 0) {
      const shaftPts = pts.slice(0, shaftEnd + 1);
      const tail = pts.slice(shaftEnd);
      const sLen = pathLength(shaftPts);
      const tailLen = pathLength(tail);
      // The tip is the point furthest along the shaft direction.
      const dir: Pt = [(pts[shaftEnd][0] - start[0]) / sLen, (pts[shaftEnd][1] - start[1]) / sLen];
      const along = (p: Pt) => (p[0] - start[0]) * dir[0] + (p[1] - start[1]) * dir[1];
      const tip = tail.reduce((best, p) => (along(p) > along(best) ? p : best), pts[shaftEnd]);
      if (
        sLen >= 0.55 * pathLen &&
        tailLen >= 0.06 * sLen &&
        tail.every((p) => dist(p, tip) <= 0.45 * sLen) &&
        Math.max(...tail.map((p) => segDist(p, start, tip))) >= 0.05 * sLen
      ) {
        const [a, b] = snapLine(start, tip);
        return { kind: 'arrow', points: [a, b], recognized: true };
      }
    }
    return { kind: 'freehand', points: simplify(pts, 1.2), recognized: false };
  }

  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = w / 2;
  const ry = h / 2;
  const ellipseError =
    pts.reduce((s, [x, y]) => s + Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1), 0) / pts.length;
  const rectError =
    pts.reduce((s, [x, y]) => s + Math.min(x - x0, x1 - x, y - y0, y1 - y), 0) /
    pts.length /
    Math.max(1, Math.min(w, h));
  const corners = closedCorners(pts, 0.07 * diag);
  const polygonError = corners.length >= 3 ? meanDistToPolygon(pts, corners) / diag : 1;

  const kind = chooseClosedShape({ ellipseError, rectError, corners, polygonError, aspect: w / h });
  switch (kind) {
    case 'triangle':
    case 'polygon':
      return { kind, points: corners, recognized: true };
    case 'rect':
      return { kind: 'rect', x: x0, y: y0, w, h, recognized: true };
    case 'circle': {
      const r = pts.reduce((s, p) => s + dist(p, [cx, cy]), 0) / pts.length;
      return { kind: 'circle', x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, recognized: true };
    }
    case 'ellipse':
      return { kind: 'ellipse', x: x0, y: y0, w, h, recognized: true };
    default:
      return { kind: 'freehand', points: [...simplify(pts, 1.2), pts[0]], recognized: false };
  }
}

/**
 * Two-stroke arrows: a line first, then a small "V" drawn at one of its ends.
 * Returns the index of the line to turn into an arrow and which end is the tip.
 */
export function findArrowHeadTarget(
  stroke: Pt[],
  lines: Array<{ index: number; a: Pt; b: Pt }>,
): { index: number; tipAtEnd: boolean } | null {
  if (stroke.length < 3 || lines.length === 0) return null;
  const pts = smooth(resample(stroke, 32));
  const len = pathLength(pts);
  const corners = simplify(pts, Math.max(3, 0.12 * len));
  if (corners.length !== 3) return null; // a V: start → apex → end
  const apex = corners[1];
  const armA = dist(corners[0], apex);
  const armB = dist(corners[2], apex);
  if (Math.min(armA, armB) < 0.25 * Math.max(armA, armB)) return null;
  let best: { index: number; tipAtEnd: boolean; d: number } | null = null;
  for (const l of lines) {
    const lineLen = dist(l.a, l.b);
    if (len > 0.8 * lineLen) continue; // the head is small next to its shaft
    for (const tipAtEnd of [true, false]) {
      const tip = tipAtEnd ? l.b : l.a;
      const d = dist(apex, tip);
      if (d < Math.max(18, 0.12 * lineLen) && (!best || d < best.d)) best = { index: l.index, tipAtEnd, d };
    }
  }
  return best ? { index: best.index, tipAtEnd: best.tipAtEnd } : null;
}

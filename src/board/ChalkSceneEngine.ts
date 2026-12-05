import { CHALK_MAX_PARTICLES, clampNumber } from '../shared/chalkSceneSchema';
import type {
  ChalkAnimatableProp,
  ChalkCaption,
  ChalkEasing,
  ChalkElement,
  ChalkKeyframe,
  ChalkVisualScene,
} from '../shared/types';
import { isRtlText, mergeChalkTheme, resolveChalkColor } from './ChalkTheme';

/** Shapes whose `fill` paints an area (text uses `fill` as its colour instead). */
const FILLABLE_TYPES = new Set<string>(['rect', 'circle', 'ellipse', 'polygon', 'path']);
const DEFAULT_FILL_OPACITY = 0.55;

export interface Point2D {
  x: number;
  y: number;
}

export interface SampledPathPoint {
  x: number;
  y: number;
  angleDeg: number;
  totalLength: number;
}

export interface ComputedElementState {
  id: string;
  visible: boolean;
  drawProgress: number;
  opacity: number;
  fillOpacity: number;
  x: number;
  y: number;
  rotate: number;
  scaleX: number;
  scaleY: number;
  clipProgress: number;
  strokeWidth?: number;
  r?: number;
  rx?: number;
  ry?: number;
  width?: number;
  height?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  trailProgress: number;
  trailPathD?: string;
  trailColor?: string;
  trailDash?: string;
  sparkleTip: Point2D | null;
}

export interface ComputedParticle {
  kind: 'star' | 'ring' | 'circle';
  x: number;
  y: number;
  size: number;
  opacity: number;
  color: string;
  rotateDeg: number;
}

export interface ComputedCaptionState {
  active: boolean;
  index: number;
  caption: ChalkCaption | null;
  text: string;
  revealProgress: number;
  color?: string;
}

export interface ChalkDomBinding {
  el: ChalkElement;
  rootNode: SVGGElement | null;
  strokeNode: SVGElement | null;
  geometryNode: SVGGeometryElement | null;
  clipRectNode: SVGRectElement | null;
  trailNode: SVGPathElement | null;
  trailMaskPathNode?: SVGPathElement | null;
  cachedLength?: number;
  estimatedLength?: number;
}

function getElementPivot(el: ChalkElement): Point2D {
  switch (el.type) {
    case 'circle':
    case 'ellipse':
      return { x: el.cx, y: el.cy };
    case 'rect':
      return { x: el.x + el.width / 2, y: el.y + el.height / 2 };
    case 'text':
    case 'equation':
      return { x: el.x, y: el.y };
    case 'line':
    case 'arrow':
      return { x: (el.x1 + el.x2) / 2, y: (el.y1 + el.y2) / 2 };
    case 'polygon': {
      if (el.points.length === 0) return { x: 0, y: 0 };
      let sx = 0;
      let sy = 0;
      for (const [px, py] of el.points) {
        sx += px;
        sy += py;
      }
      return { x: sx / el.points.length, y: sy / el.points.length };
    }
    default:
      return { x: 0, y: 0 };
  }
}

export function applyChalkEasing(
  rawT: number,
  easing: ChalkEasing = 'easeInOut',
): number {
  const x = clampNumber(rawT, 0, 1);
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  switch (easing) {
    case 'linear':
      return x;
    case 'easeIn':
      return x * x * x;
    case 'easeOut':
      return 1 - Math.pow(1 - x, 3);
    case 'easeInOut':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'spring': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
  }
}

export function evaluateKeyframes(
  frames: ChalkKeyframe[] | undefined,
  t: number,
  fallback: number,
): number {
  if (!frames || frames.length === 0) return fallback;
  const sorted =
    frames.length <= 1 ? frames : [...frames].sort((a, b) => a.t - b.t);
  if (t <= sorted[0].t) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (t >= last.t) return last.value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t;
      if (span <= 0) return b.value;
      const p = applyChalkEasing((t - a.t) / span, b.easing ?? 'linear');
      return a.value + (b.value - a.value) * p;
    }
  }
  return last.value;
}

/**
 * Pure TypeScript SVG path tessellator (`M/L/H/V/Q/C/Z`, upper & lowercase)
 * used for deterministic path geometry in both headless tests and as a fallback
 * when no mounted SVGGeometryElement is attached.
 */
interface PolylineCacheEntry {
  points: Point2D[];
  cumLens: number[];
  totalLength: number;
}

const polylineCache = new Map<string, PolylineCacheEntry>();

function tokenizePathD(d: string): string[] {
  const matches = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  return matches ?? [];
}

export function tessellateSvgPath(d: string): PolylineCacheEntry {
  const cached = polylineCache.get(d);
  if (cached) return cached;

  const tokens = tokenizePathD(d);
  const points: Point2D[] = [];
  let idx = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;

  const isCmd = (tok: string) => /^[a-zA-Z]$/.test(tok);
  const nextNum = (): number => {
    if (idx >= tokens.length || isCmd(tokens[idx])) return 0;
    const n = Number(tokens[idx++]);
    return Number.isFinite(n) ? n : 0;
  };
  const pushPt = (x: number, y: number) => {
    const prev = points[points.length - 1];
    if (!prev || Math.hypot(x - prev.x, y - prev.y) > 0.01) {
      points.push({ x, y });
    }
  };

  while (idx < tokens.length) {
    if (isCmd(tokens[idx])) {
      cmd = tokens[idx++];
    } else if (!cmd) {
      idx++;
      continue;
    }

    const rel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'M') {
      const nx = nextNum() + (rel ? cx : 0);
      const ny = nextNum() + (rel ? cy : 0);
      cx = nx;
      cy = ny;
      startX = nx;
      startY = ny;
      pushPt(cx, cy);
      cmd = rel ? 'l' : 'L';
    } else if (upper === 'L') {
      const nx = nextNum() + (rel ? cx : 0);
      const ny = nextNum() + (rel ? cy : 0);
      cx = nx;
      cy = ny;
      pushPt(cx, cy);
    } else if (upper === 'H') {
      cx = nextNum() + (rel ? cx : 0);
      pushPt(cx, cy);
    } else if (upper === 'V') {
      cy = nextNum() + (rel ? cy : 0);
      pushPt(cx, cy);
    } else if (upper === 'Q') {
      const x1 = nextNum() + (rel ? cx : 0);
      const y1 = nextNum() + (rel ? cy : 0);
      const nx = nextNum() + (rel ? cx : 0);
      const ny = nextNum() + (rel ? cy : 0);
      const x0 = cx;
      const y0 = cy;
      const steps = 16;
      for (let s = 1; s <= steps; s++) {
        const u = s / steps;
        const inv = 1 - u;
        pushPt(
          inv * inv * x0 + 2 * inv * u * x1 + u * u * nx,
          inv * inv * y0 + 2 * inv * u * y1 + u * u * ny,
        );
      }
      cx = nx;
      cy = ny;
    } else if (upper === 'C') {
      const x1 = nextNum() + (rel ? cx : 0);
      const y1 = nextNum() + (rel ? cy : 0);
      const x2 = nextNum() + (rel ? cx : 0);
      const y2 = nextNum() + (rel ? cy : 0);
      const nx = nextNum() + (rel ? cx : 0);
      const ny = nextNum() + (rel ? cy : 0);
      const x0 = cx;
      const y0 = cy;
      const steps = 20;
      for (let s = 1; s <= steps; s++) {
        const u = s / steps;
        const inv = 1 - u;
        pushPt(
          inv ** 3 * x0 + 3 * inv ** 2 * u * x1 + 3 * inv * u ** 2 * x2 + u ** 3 * nx,
          inv ** 3 * y0 + 3 * inv ** 2 * u * y1 + 3 * inv * u ** 2 * y2 + u ** 3 * ny,
        );
      }
      cx = nx;
      cy = ny;
    } else if (upper === 'Z') {
      cx = startX;
      cy = startY;
      pushPt(cx, cy);
    } else {
      // Skip unsupported command numbers safely
      if (idx < tokens.length && !isCmd(tokens[idx])) idx++;
    }
  }

  if (points.length === 0) {
    points.push({ x: 0, y: 0 });
  }

  const cumLens: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    cumLens.push(total);
  }

  const entry: PolylineCacheEntry = { points, cumLens, totalLength: total };
  if (polylineCache.size > 400) polylineCache.clear();
  polylineCache.set(d, entry);
  return entry;
}

function samplePolylineAtLength(entry: PolylineCacheEntry, dist: number): Point2D {
  const { points, cumLens, totalLength } = entry;
  if (points.length <= 1 || totalLength <= 0.0001) return points[0];
  const d = clampNumber(dist, 0, totalLength);
  for (let i = 1; i < cumLens.length; i++) {
    if (d <= cumLens[i] || i === cumLens.length - 1) {
      const segStart = cumLens[i - 1];
      const segLen = cumLens[i] - segStart;
      const ratio = segLen > 0.0001 ? (d - segStart) / segLen : 0;
      return {
        x: points[i - 1].x + (points[i].x - points[i - 1].x) * ratio,
        y: points[i - 1].y + (points[i].y - points[i - 1].y) * ratio,
      };
    }
  }
  return points[points.length - 1];
}

export function sampleSvgPath(
  d: string,
  fraction: number,
  geometryNode?: SVGGeometryElement | null,
  cachedLength?: number,
): SampledPathPoint {
  const p = clampNumber(fraction, 0, 1);

  if (
    geometryNode &&
    typeof geometryNode.getTotalLength === 'function' &&
    typeof geometryNode.getPointAtLength === 'function'
  ) {
    try {
      const total = cachedLength && cachedLength > 0 ? cachedLength : geometryNode.getTotalLength();
      if (Number.isFinite(total) && total > 0.01) {
        const s = p * total;
        const eps = Math.min(2, total * 0.02);
        const pt = geometryNode.getPointAtLength(s);
        const before = geometryNode.getPointAtLength(Math.max(0, s - eps));
        const after = geometryNode.getPointAtLength(Math.min(total, s + eps));
        const angleDeg =
          Math.hypot(after.x - before.x, after.y - before.y) > 0.0001
            ? (Math.atan2(after.y - before.y, after.x - before.x) * 180) / Math.PI
            : 0;
        return { x: pt.x, y: pt.y, angleDeg, totalLength: total };
      }
    } catch {
      /* fallback to pure sampler */
    }
  }

  const poly = tessellateSvgPath(d);
  const total = poly.totalLength;
  const s = p * total;
  const eps = Math.min(2, total * 0.02);
  const pt = samplePolylineAtLength(poly, s);
  const before = samplePolylineAtLength(poly, Math.max(0, s - eps));
  const after = samplePolylineAtLength(poly, Math.min(total, s + eps));
  const angleDeg =
    Math.hypot(after.x - before.x, after.y - before.y) > 0.0001
      ? (Math.atan2(after.y - before.y, after.x - before.x) * 180) / Math.PI
      : 0;
  return { x: pt.x, y: pt.y, angleDeg, totalLength: total };
}

export function estimateElementDrawLength(
  el: ChalkElement,
  geometryNode?: SVGGeometryElement | null,
  cachedLength?: number,
): number {
  if (
    geometryNode &&
    typeof geometryNode.getTotalLength === 'function'
  ) {
    try {
      const len = cachedLength && cachedLength > 0 ? cachedLength : geometryNode.getTotalLength();
      if (Number.isFinite(len) && len > 0) return len;
    } catch {
      /* fallback */
    }
  }

  switch (el.type) {
    case 'line':
      return Math.max(1, Math.hypot(el.x2 - el.x1, el.y2 - el.y1));
    case 'path':
      return Math.max(1, tessellateSvgPath(el.d).totalLength);
    case 'rect':
      return Math.max(1, 2 * (el.width + el.height));
    case 'circle':
      return Math.max(1, 2 * Math.PI * el.r);
    case 'ellipse':
      return Math.max(1, Math.PI * (3 * (el.rx + el.ry) - Math.sqrt((3 * el.rx + el.ry) * (el.rx + 3 * el.ry))));
    case 'polygon': {
      let sum = 0;
      for (let i = 0; i < el.points.length; i++) {
        const a = el.points[i];
        const b = el.points[(i + 1) % el.points.length];
        sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
      return Math.max(1, sum);
    }
    case 'arrow': {
      if (el.cx !== undefined && el.cy !== undefined) {
        return Math.max(
          1,
          tessellateSvgPath(`M ${el.x1} ${el.y1} Q ${el.cx} ${el.cy} ${el.x2} ${el.y2}`).totalLength + 24,
        );
      }
      return Math.max(1, Math.hypot(el.x2 - el.x1, el.y2 - el.y1) + 24);
    }
    default:
      return 120;
  }
}

export function buildArrowPathD(el: Extract<ChalkElement, { type: 'arrow' }>, state?: Partial<ComputedElementState>): string {
  const x1 = state?.x1 ?? el.x1;
  const y1 = state?.y1 ?? el.y1;
  const x2 = state?.x2 ?? el.x2;
  const y2 = state?.y2 ?? el.y2;
  const head = el.headSize ?? 11;

  let tx = x1;
  let ty = y1;
  if (el.cx !== undefined && el.cy !== undefined) {
    tx = el.cx;
    ty = el.cy;
  }
  const angle = Math.atan2(y2 - ty, x2 - tx);
  const hx1 = x2 - head * Math.cos(angle - Math.PI / 6);
  const hy1 = y2 - head * Math.sin(angle - Math.PI / 6);
  const hx2 = x2 - head * Math.cos(angle + Math.PI / 6);
  const hy2 = y2 - head * Math.sin(angle + Math.PI / 6);

  const shaft =
    el.cx !== undefined && el.cy !== undefined
      ? `M ${x1} ${y1} Q ${el.cx} ${el.cy} ${x2} ${y2}`
      : `M ${x1} ${y1} L ${x2} ${y2}`;

  return `${shaft} M ${hx1.toFixed(1)} ${hy1.toFixed(1)} L ${x2} ${y2} L ${hx2.toFixed(1)} ${hy2.toFixed(1)}`;
}

export function buildPolygonPointsStr(points: [number, number][]): string {
  return points.map(([px, py]) => `${px},${py}`).join(' ');
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function collectPathMap(
  elements: ChalkElement[],
  map = new Map<string, Extract<ChalkElement, { type: 'path' }>>(),
): Map<string, Extract<ChalkElement, { type: 'path' }>> {
  for (const el of elements) {
    if (el.type === 'path') {
      map.set(el.id, el);
    } else if (el.type === 'group') {
      collectPathMap(el.children, map);
    }
  }
  return map;
}

export interface ElementEvalContext {
  pathMap: Map<string, Extract<ChalkElement, { type: 'path' }>>;
  dragOffsets?: Map<string, Point2D>;
  bindings?: Map<string, ChalkDomBinding>;
}

export function computeElementState(
  el: ChalkElement,
  t: number,
  ctx: ElementEvalContext,
): ComputedElementState {
  const kf = el.keyframes;
  const evalNum = (prop: ChalkAnimatableProp, fallback: number): number =>
    evaluateKeyframes(kf?.[prop], t, fallback);

  if (t < el.start) {
    return {
      id: el.id,
      visible: false,
      drawProgress: 0,
      opacity: 0,
      fillOpacity: 0,
      x: el.x ?? 0,
      y: el.y ?? 0,
      rotate: el.rotate ?? 0,
      scaleX: el.scale ?? 1,
      scaleY: el.scale ?? 1,
      clipProgress: 0,
      trailProgress: 0,
      sparkleTip: null,
    };
  }

  const rawDraw =
    el.duration <= 0 ? 1 : clampNumber((t - el.start) / el.duration, 0, 1);
  const drawProgress = applyChalkEasing(rawDraw, el.easing ?? 'easeInOut');

  let x = evalNum('x', el.x ?? 0);
  let y = evalNum('y', el.y ?? 0);
  let rotate = evalNum('rotate', el.rotate ?? 0);
  const baseScale = evalNum('scale', el.scale ?? 1);
  let scaleX = evalNum('scaleX', baseScale);
  let scaleY = evalNum('scaleY', baseScale);
  let opacity = evalNum('opacity', el.opacity ?? 1);

  // A shape given a fill colour but no opacity is meant to show that colour
  // (e.g. "coloured pixels"); defaulting to 0 made such fills invisible.
  const defaultFillOpacity =
    el.fill && FILLABLE_TYPES.has(el.type) && el.fill !== 'none' ? DEFAULT_FILL_OPACITY : 0;
  const targetFillOpacity = evalNum('fillOpacity', el.fillOpacity ?? defaultFillOpacity);
  const fillFade =
    drawProgress <= 0.72 ? 0 : clampNumber((drawProgress - 0.72) / 0.28, 0, 1);
  const fillOpacity = targetFillOpacity * fillFade;

  let trailProgress = 0;
  let trailPathD: string | undefined;
  let trailColor: string | undefined;
  let trailDash: string | undefined;

  for (const motion of el.motions ?? []) {
    if (t < motion.start) continue;
    const dur = motion.duration ?? 2000;
    const isLooped = 'loop' in motion && Boolean(motion.loop);
    const rawM = isLooped
      ? ((t - motion.start) % dur) / dur
      : clampNumber((t - motion.start) / dur, 0, 1);

    if (motion.type === 'follow_path') {
      const mProgress = applyChalkEasing(rawM, motion.easing ?? 'easeInOut');
      const pathEl = motion.pathId ? ctx.pathMap.get(motion.pathId) : undefined;
      const d = motion.d || pathEl?.d;
      if (d) {
        const pathBinding = motion.pathId ? ctx.bindings?.get(motion.pathId) : undefined;
        const sample = sampleSvgPath(
          d,
          mProgress,
          pathBinding?.geometryNode,
          pathBinding?.cachedLength,
        );
        x = sample.x;
        y = sample.y;
        if (motion.autoRotate) {
          rotate = sample.angleDeg + (motion.rotateOffsetDeg ?? 0);
        }
        if (motion.scaleTo !== undefined) {
          const s = baseScale + (motion.scaleTo - baseScale) * mProgress;
          scaleX = s;
          scaleY = s;
        }
        if (motion.trail) {
          trailProgress = mProgress;
          trailPathD = d;
          trailColor = motion.trailColor;
          trailDash = motion.trailDash ?? '8 6';
        }
      }
    } else if (motion.type === 'rotate') {
      const mProgress = applyChalkEasing(rawM, motion.easing ?? 'linear');
      const fromDeg = motion.fromDeg ?? 0;
      rotate += fromDeg + (motion.toDeg - fromDeg) * mProgress;
    } else if (motion.type === 'orbit') {
      const mProgress = applyChalkEasing(rawM, motion.easing ?? 'linear');
      const theta =
        ((motion.startAngleDeg ?? 0) * Math.PI) / 180 +
        mProgress * Math.PI * 2 * (motion.revolutions ?? 1);
      const ry = motion.ry ?? motion.rx;
      x = motion.cx + motion.rx * Math.cos(theta);
      y = motion.cy + ry * Math.sin(theta);
    } else if (motion.type === 'oscillate') {
      const within =
        motion.duration === undefined || t <= motion.start + motion.duration;
      if (within) {
        const sec = (t - motion.start) / 1000;
        const delta =
          motion.amplitude *
          Math.sin(2 * Math.PI * motion.frequency * sec + (motion.phase ?? 0));
        if (motion.axis === 'x') x += delta;
        else if (motion.axis === 'y') y += delta;
        else if (motion.axis === 'rotate') rotate += delta;
        else if (motion.axis === 'scale') {
          scaleX += delta;
          scaleY += delta;
        }
      }
    } else if (motion.type === 'pulse') {
      const within =
        motion.duration === undefined || t <= motion.start + motion.duration;
      if (within) {
        const sec = (t - motion.start) / 1000;
        const freq = motion.frequency ?? 1.4;
        const minS = motion.minScale ?? 0.92;
        const maxS = motion.maxScale ?? 1.1;
        const wave = 0.5 + 0.5 * Math.sin(2 * Math.PI * freq * sec);
        const factor = minS + (maxS - minS) * wave;
        scaleX *= factor;
        scaleY *= factor;
      }
    }
  }

  for (const eff of el.effects ?? []) {
    if (t < eff.start) continue;
    const within = eff.duration === undefined || t <= eff.start + eff.duration;

    if (eff.type === 'shake' && within) {
      const amp = eff.amplitude ?? 3.5;
      const freq = eff.frequency ?? 28;
      const step = Math.floor(((t - eff.start) / 1000) * freq);
      x += (hash01(step * 3.1 + el.id.length) - 0.5) * 2 * amp;
      y += (hash01(step * 5.7 + el.id.length * 2) - 0.5) * 2 * amp;
    } else if (eff.type === 'flicker' && within) {
      const freq = eff.frequency ?? 16;
      const minO = eff.minOpacity ?? 0.55;
      const maxO = eff.maxOpacity ?? 1;
      const step = ((t - eff.start) / 1000) * freq;
      const idx = Math.floor(step);
      const frac = step - idx;
      const n0 = hash01(idx + 11.3);
      const n1 = hash01(idx + 12.3);
      const smooth = n0 + (n1 - n0) * frac;
      opacity *= minO + (maxO - minO) * smooth;
      const sJitter = 0.94 + 0.14 * smooth;
      scaleX *= sJitter;
      scaleY *= 0.96 + 0.16 * (1 - smooth);
    } else if (eff.type === 'pop') {
      const dur = eff.duration ?? 380;
      const rawP = clampNumber((t - eff.start) / dur, 0, 1);
      const springScale = applyChalkEasing(rawP, 'spring');
      scaleX *= springScale;
      scaleY *= springScale;
      opacity *= clampNumber(rawP * 2.5, 0, 1);
    } else if (eff.type === 'fade') {
      const rawF = clampNumber((t - eff.start) / eff.duration, 0, 1);
      const easedF = applyChalkEasing(rawF, eff.easing ?? 'linear');
      opacity *= eff.from + (eff.to - eff.from) * easedF;
    }
  }

  const drag = ctx.dragOffsets?.get(el.id);
  if (drag) {
    x += drag.x;
    y += drag.y;
  }

  // Active draw-in sparkle point calculation
  let sparkleTip: Point2D | null = null;
  if (el.sparkle && rawDraw > 0.02 && rawDraw < 0.99) {
    if (el.type === 'path') {
      const b = ctx.bindings?.get(el.id);
      const sample = sampleSvgPath(el.d, drawProgress, b?.geometryNode, b?.cachedLength);
      sparkleTip = { x: sample.x + x, y: sample.y + y };
    } else if (el.type === 'line') {
      const x1 = evalNum('x1', el.x1);
      const y1 = evalNum('y1', el.y1);
      const x2 = evalNum('x2', el.x2);
      const y2 = evalNum('y2', el.y2);
      sparkleTip = {
        x: x1 + (x2 - x1) * drawProgress + x,
        y: y1 + (y2 - y1) * drawProgress + y,
      };
    } else if (el.type === 'arrow') {
      const x1 = evalNum('x1', el.x1);
      const y1 = evalNum('y1', el.y1);
      const x2 = evalNum('x2', el.x2);
      const y2 = evalNum('y2', el.y2);
      sparkleTip = {
        x: x1 + (x2 - x1) * drawProgress + x,
        y: y1 + (y2 - y1) * drawProgress + y,
      };
    } else if (el.type === 'text') {
      const estW = Math.max(40, el.text.length * ((el.fontSize ?? 22) * 0.56));
      const startX =
        el.anchor === 'middle'
          ? el.x - estW / 2
          : el.anchor === 'end'
            ? el.x - estW
            : el.x;
      sparkleTip = {
        x: startX + estW * drawProgress,
        y: el.y - (el.fontSize ?? 22) * 0.3,
      };
    } else if (el.type === 'equation') {
      const estW = el.width ?? Math.max(80, el.latex.length * 14);
      sparkleTip = {
        x: el.x + estW * drawProgress,
        y: el.y + (el.height ?? 44) * 0.5,
      };
    } else if (el.type === 'rect') {
      const w = evalNum('width', el.width);
      const h = evalNum('height', el.height);
      const perim = 2 * (w + h);
      let rem = perim * drawProgress;
      if (rem <= w) sparkleTip = { x: el.x + rem, y: el.y };
      else if ((rem -= w) <= h) sparkleTip = { x: el.x + w, y: el.y + rem };
      else if ((rem -= h) <= w) sparkleTip = { x: el.x + w - rem, y: el.y + h };
      else sparkleTip = { x: el.x, y: el.y + h - (rem - w) };
    } else if (el.type === 'circle') {
      const r = evalNum('r', el.r);
      const theta = -Math.PI / 2 + drawProgress * Math.PI * 2;
      sparkleTip = {
        x: el.cx + r * Math.cos(theta),
        y: el.cy + r * Math.sin(theta),
      };
    }
  }

  return {
    id: el.id,
    visible: opacity > 0.005,
    drawProgress,
    opacity: clampNumber(opacity, 0, 1),
    fillOpacity: clampNumber(fillOpacity, 0, 1),
    x,
    y,
    rotate,
    scaleX,
    scaleY,
    clipProgress: drawProgress,
    ...(kf?.strokeWidth ? { strokeWidth: evalNum('strokeWidth', el.strokeWidth ?? 2.6) } : {}),
    ...(el.type === 'circle' ? { r: evalNum('r', el.r) } : {}),
    ...(el.type === 'ellipse' ? { rx: evalNum('rx', el.rx), ry: evalNum('ry', el.ry) } : {}),
    ...(el.type === 'rect' ? { width: evalNum('width', el.width), height: evalNum('height', el.height) } : {}),
    ...(el.type === 'line' || el.type === 'arrow'
      ? {
          x1: evalNum('x1', el.x1),
          y1: evalNum('y1', el.y1),
          x2: evalNum('x2', el.x2),
          y2: evalNum('y2', el.y2),
        }
      : {}),
    trailProgress,
    trailPathD,
    trailColor,
    trailDash,
    sparkleTip,
  };
}

export function computeCaptionState(
  captions: ChalkCaption[],
  t: number,
): ComputedCaptionState {
  if (!captions || captions.length === 0) {
    return { active: false, index: -1, caption: null, text: '', revealProgress: 0 };
  }

  for (let i = 0; i < captions.length; i++) {
    const cap = captions[i];
    const nextStart = captions[i + 1]?.start ?? Number.POSITIVE_INFINITY;
    const capEnd =
      cap.end ??
      (cap.duration !== undefined ? cap.start + cap.duration : nextStart);
    if (t >= cap.start && t <= capEnd) {
      const totalDur = Math.max(300, capEnd - cap.start);
      const revealDur = Math.min(900, totalDur * 0.45);
      const revealProgress = applyChalkEasing(
        clampNumber((t - cap.start) / revealDur, 0, 1),
        'easeOut',
      );
      return {
        active: true,
        index: i,
        caption: cap,
        text: cap.text,
        revealProgress,
        color: cap.color,
      };
    }
  }

  return { active: false, index: -1, caption: null, text: '', revealProgress: 0 };
}

/**
 * Deterministic pooled particle generator for emitters & draw-tip sparkles.
 * Strictly capped at CHALK_MAX_PARTICLES (150) across the entire scene.
 */
export function computeAllParticles(
  scene: ChalkVisualScene,
  t: number,
  states: Map<string, ComputedElementState>,
  ctx: ElementEvalContext,
): ComputedParticle[] {
  const theme = mergeChalkTheme(scene.theme);
  const particles: ComputedParticle[] = [];

  const emitFromList = (
    list: ChalkElement[],
    parentX = 0,
    parentY = 0,
    parentRotateDeg = 0,
    parentScale = 1,
  ) => {
    const parentRad = (parentRotateDeg * Math.PI) / 180;
    const cosP = Math.cos(parentRad);
    const sinP = Math.sin(parentRad);
    const toWorld = (lx: number, ly: number): Point2D => {
      const sx = lx * parentScale;
      const sy = ly * parentScale;
      return {
        x: parentX + sx * cosP - sy * sinP,
        y: parentY + sx * sinP + sy * cosP,
      };
    };

    for (const el of list) {
      if (particles.length >= CHALK_MAX_PARTICLES) break;
      const st = states.get(el.id);

      // Draw-tip sparkle burst when sparkle is enabled
      if (st?.visible && st.sparkleTip) {
        const worldTip = toWorld(st.sparkleTip.x, st.sparkleTip.y);
        const burstIdx = Math.floor(t / 45);
        for (let k = 0; k < 3; k++) {
          if (particles.length >= CHALK_MAX_PARTICLES) break;
          const seed = (burstIdx + k) * 19.7 + el.id.length * 7;
          const age = ((t % 45) + k * 45) / 180;
          const ang = hash01(seed) * Math.PI * 2;
          const dist = 4 + age * 16;
          particles.push({
            kind: 'star',
            x: worldTip.x + Math.cos(ang) * dist,
            y: worldTip.y + Math.sin(ang) * dist,
            size: Math.max(2, 6 * (1 - age)),
            opacity: clampNumber(1 - age, 0, 0.95),
            color: theme.palette.yellow,
            rotateDeg: hash01(seed + 1) * 90 + age * 80,
          });
        }
      }

      if (el.type === 'group') {
        const gWorld = toWorld(st?.x ?? 0, st?.y ?? 0);
        const gRot = parentRotateDeg + (st?.rotate ?? 0);
        const gScale = parentScale * (st?.scaleX ?? 1);
        emitFromList(el.children, gWorld.x, gWorld.y, gRot, gScale);
        continue;
      }

      if (el.type !== 'emitter') continue;
      if (t < el.start) continue;

      const emitterEnd = el.duration > 0 ? el.start + el.duration : scene.durationMs;
      const lifeMs = el.lifetimeMs ?? (el.preset === 'smoke' ? 1400 : el.preset === 'flame' ? 520 : 750);
      if (t > emitterEnd + lifeMs) continue;

      let localEx = st ? st.x : el.x;
      let localEy = st ? st.y : el.y;
      if (el.motions && el.motions.length > 0 && st && el.x !== undefined) {
        const hasPath = el.motions.some((m) => m.type === 'follow_path' || m.type === 'orbit');
        if (!hasPath) {
          const drag = ctx.dragOffsets?.get(el.id);
          localEx = el.x + (drag?.x ?? 0);
          localEy = el.y + (drag?.y ?? 0);
        }
      }
      const worldEmitter = toWorld(localEx, localEy);
      const ex = worldEmitter.x;
      const ey = worldEmitter.y;

      const maxCount = Math.min(el.maxParticles ?? 28, CHALK_MAX_PARTICLES - particles.length);
      const rate = el.rate ?? (el.preset === 'flame' ? 28 : el.preset === 'smoke' ? 12 : 16);
      const intervalMs = 1000 / Math.max(1, rate);
      const seedBase = el.seed ?? el.id.length * 37;
      const baseAngle =
        (((el.angleDeg ?? (el.preset === 'flame' ? 90 : -90)) + parentRotateDeg) * Math.PI) / 180;
      const spread = ((el.spreadDeg ?? (el.preset === 'sparkle' ? 360 : 42)) * Math.PI) / 180;
      const baseSpeed =
        (el.speed ?? (el.preset === 'flame' ? 95 : el.preset === 'smoke' ? 48 : 65)) * parentScale;
      const gravity = el.gravity ?? (el.preset === 'smoke' ? -18 : el.preset === 'flame' ? 10 : 25);
      const baseSize =
        (el.size ?? (el.preset === 'smoke' ? 14 : el.preset === 'flame' ? 9 : 6)) *
        Math.max(0.4, parentScale);
      const primaryColor = resolveChalkColor(
        el.color,
        theme,
        el.preset === 'flame'
          ? theme.palette.amber
          : el.preset === 'smoke'
            ? theme.palette.slate
            : theme.palette.yellow,
      );

      const latestIndex = Math.floor((Math.min(t, emitterEnd) - el.start) / intervalMs);
      const earliestIndex = Math.max(0, latestIndex - maxCount + 1);

      for (let i = earliestIndex; i <= latestIndex; i++) {
        if (particles.length >= CHALK_MAX_PARTICLES) break;
        const spawnT = el.start + i * intervalMs;
        if (spawnT > emitterEnd || spawnT > t) continue;
        const ageMs = t - spawnT;
        if (ageMs < 0 || ageMs > lifeMs) continue;

        const lifeP = ageMs / lifeMs;
        const ageSec = ageMs / 1000;
        const r1 = hash01(seedBase + i * 13.7);
        const r2 = hash01(seedBase + i * 29.3 + 4);
        const r3 = hash01(seedBase + i * 47.1 + 9);

        const theta = baseAngle + (r1 - 0.5) * spread;
        const spd = baseSpeed * (0.65 + 0.7 * r2);
        const px = ex + Math.cos(theta) * spd * ageSec;
        const py = ey + Math.sin(theta) * spd * ageSec + 0.5 * gravity * ageSec * ageSec;

        if (el.preset === 'smoke') {
          particles.push({
            kind: 'ring',
            x: px,
            y: py,
            size: baseSize * (0.65 + lifeP * 1.45) * (0.8 + 0.4 * r3),
            opacity: clampNumber((1 - lifeP) * 0.48, 0, 1),
            color: primaryColor,
            rotateDeg: r3 * 360,
          });
        } else if (el.preset === 'flame') {
          const flameColor =
            lifeP < 0.35
              ? theme.palette.yellow
              : lifeP < 0.7
                ? primaryColor
                : resolveChalkColor(el.colorEnd, theme, theme.palette.red);
          particles.push({
            kind: 'circle',
            x: px,
            y: py,
            size: Math.max(1.5, baseSize * (1 - lifeP * 0.68) * (0.8 + 0.4 * r3)),
            opacity: clampNumber((1 - lifeP) * 0.88, 0, 1),
            color: flameColor,
            rotateDeg: 0,
          });
        } else {
          particles.push({
            kind: 'star',
            x: px,
            y: py,
            size: Math.max(1.8, baseSize * (1 - lifeP * 0.55) * (0.7 + 0.5 * r3)),
            opacity: clampNumber((1 - lifeP) * 0.95, 0, 1),
            color: primaryColor,
            rotateDeg: r3 * 180 + lifeP * 120,
          });
        }
      }
    }
  };

  emitFromList(scene.elements);
  return particles;
}

export interface ChalkTimelineSnapshot {
  t: number;
  elements: Record<string, ComputedElementState>;
  caption: ComputedCaptionState;
  particleCount: number;
  particles: ComputedParticle[];
}

/**
 * Single-timeline ChalkScene engine.
 * Mutates bound SVG DOM attributes directly inside `render(t)` via refs (zero React re-renders per frame)
 * and uses a pre-allocated fixed SVG element pool for all particles.
 */
export class ChalkSceneEngine {
  private scene: ChalkVisualScene | null = null;
  private pathMap = new Map<string, Extract<ChalkElement, { type: 'path' }>>();
  private bindings = new Map<string, ChalkDomBinding>();
  private dragOffsets = new Map<string, Point2D>();
  private particlePool: SVGPathElement[] = [];
  private captionClipRect: SVGRectElement | null = null;
  private captionTextEl: SVGTextElement | null = null;
  /** Dark strip behind the caption; hidden when no caption is showing. */
  private captionBandEl: SVGRectElement | null = null;
  private lastTimeMs = 0;

  setScene(scene: ChalkVisualScene | null): void {
    this.scene = scene;
    this.pathMap = scene ? collectPathMap(scene.elements) : new Map();
  }

  getScene(): ChalkVisualScene | null {
    return this.scene;
  }

  registerBinding(id: string, binding: ChalkDomBinding): void {
    if (
      binding.geometryNode &&
      typeof binding.geometryNode.getTotalLength === 'function'
    ) {
      try {
        const len = binding.geometryNode.getTotalLength();
        if (Number.isFinite(len) && len > 0) {
          binding.cachedLength = len;
        }
      } catch {
        /* ignore detached measurement failure */
      }
    }
    this.bindings.set(id, binding);
  }

  clearBindings(): void {
    this.bindings.clear();
  }

  registerParticlePool(nodes: SVGPathElement[]): void {
    this.particlePool = nodes;
  }

  registerCaptionNodes(
    textEl: SVGTextElement | null,
    clipRect: SVGRectElement | null,
    bandEl: SVGRectElement | null = null,
  ): void {
    this.captionTextEl = textEl;
    this.captionClipRect = clipRect;
    this.captionBandEl = bandEl;
  }

  setDragOffset(id: string, dx: number, dy: number): void {
    this.dragOffsets.set(id, { x: dx, y: dy });
  }

  getDragOffset(id: string): Point2D {
    return this.dragOffsets.get(id) ?? { x: 0, y: 0 };
  }

  clearDragOffsets(): void {
    this.dragOffsets.clear();
  }

  /**
   * Computes deterministic state at timestamp `t` (in ms) without touching DOM.
   */
  getSnapshotAt(t: number): ChalkTimelineSnapshot {
    const clampedT = Math.max(0, t);
    const states = new Map<string, ComputedElementState>();

    if (!this.scene) {
      return {
        t: clampedT,
        elements: {},
        caption: { active: false, index: -1, caption: null, text: '', revealProgress: 0 },
        particleCount: 0,
        particles: [],
      };
    }

    const ctx: ElementEvalContext = {
      pathMap: this.pathMap,
      dragOffsets: this.dragOffsets,
      bindings: this.bindings,
    };

    const visit = (list: ChalkElement[]) => {
      for (const el of list) {
        const state = computeElementState(el, clampedT, ctx);
        states.set(el.id, state);
        if (el.type === 'group') {
          visit(el.children);
        }
      }
    };
    visit(this.scene.elements);

    const caption = computeCaptionState(this.scene.captions, clampedT);
    const particles = computeAllParticles(this.scene, clampedT, states, ctx);

    const elementsObj: Record<string, ComputedElementState> = {};
    for (const [id, state] of states.entries()) {
      elementsObj[id] = state;
    }

    return {
      t: clampedT,
      elements: elementsObj,
      caption,
      particleCount: particles.length,
      particles,
    };
  }

  /**
   * Single unified render(t) function invoked by requestAnimationFrame, seek(t), pause, and replay.
   */
  render(t: number): ChalkTimelineSnapshot {
    this.lastTimeMs = Math.max(0, t);
    const snapshot = this.getSnapshotAt(this.lastTimeMs);
    if (!this.scene) return snapshot;

    const visitDom = (list: ChalkElement[]) => {
      for (const el of list) {
        const st = snapshot.elements[el.id];
        const binding = this.bindings.get(el.id);
        if (st && binding) {
          this.applyDomState(el, st, binding);
        }
        if (el.type === 'group') {
          visitDom(el.children);
        }
      }
    };
    visitDom(this.scene.elements);

    // Update caption DOM text + left-to-right clip reveal
    this.captionBandEl?.setAttribute('opacity', snapshot.caption.active ? '1' : '0');
    if (this.captionTextEl) {
      if (snapshot.caption.active) {
        this.captionTextEl.textContent = snapshot.caption.text;
        // Centered, so only the reading direction changes (fixes mixed-text order).
        if (isRtlText(snapshot.caption.text)) this.captionTextEl.setAttribute('direction', 'rtl');
        else this.captionTextEl.removeAttribute('direction');
        this.captionTextEl.setAttribute('opacity', '1');
        if (this.captionClipRect) {
          this.captionClipRect.setAttribute(
            'width',
            String(880 * snapshot.caption.revealProgress),
          );
        }
      } else {
        this.captionTextEl.setAttribute('opacity', '0');
        if (this.captionClipRect) {
          this.captionClipRect.setAttribute('width', '0');
        }
      }
    }

    // Update fixed pre-allocated particle pool nodes (zero create/delete per frame)
    for (let i = 0; i < this.particlePool.length; i++) {
      const node = this.particlePool[i];
      const p = snapshot.particles[i];
      if (!p || p.opacity <= 0.01) {
        node.setAttribute('opacity', '0');
        continue;
      }

      if (p.kind === 'star') {
        const s = p.size;
        const inner = s * 0.36;
        node.setAttribute(
          'd',
          `M 0 ${-s} L ${inner} ${-inner} L ${s} 0 L ${inner} ${inner} L 0 ${s} L ${-inner} ${inner} L ${-s} 0 L ${-inner} ${-inner} Z`,
        );
        node.setAttribute('fill', p.color);
        node.setAttribute('stroke', 'none');
      } else if (p.kind === 'ring') {
        const r = p.size;
        node.setAttribute(
          'd',
          `M ${-r} 0 A ${r} ${r} 0 1 0 ${r} 0 A ${r} ${r} 0 1 0 ${-r} 0`,
        );
        node.setAttribute('fill', 'none');
        node.setAttribute('stroke', p.color);
        node.setAttribute('stroke-width', '2');
      } else {
        const r = p.size;
        node.setAttribute(
          'd',
          `M ${-r} 0 A ${r} ${r} 0 1 0 ${r} 0 A ${r} ${r} 0 1 0 ${-r} 0`,
        );
        node.setAttribute('fill', p.color);
        node.setAttribute('stroke', 'none');
      }

      node.setAttribute(
        'transform',
        `translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)}) rotate(${p.rotateDeg.toFixed(1)})`,
      );
      node.setAttribute('opacity', p.opacity.toFixed(3));
    }

    return snapshot;
  }

  private applyDomState(
    el: ChalkElement,
    st: ComputedElementState,
    binding: ChalkDomBinding,
  ): void {
    const { rootNode, strokeNode, geometryNode, clipRectNode, trailNode, trailMaskPathNode } =
      binding;
    if (rootNode) {
      if (!st.visible) {
        rootNode.setAttribute('opacity', '0');
        rootNode.setAttribute('pointer-events', 'none');
      } else {
        const effectiveOpacity =
          el.type === 'use' ? st.opacity * st.drawProgress : st.opacity;
        rootNode.setAttribute('opacity', effectiveOpacity.toFixed(3));
        rootNode.setAttribute('pointer-events', st.opacity > 0.01 ? 'auto' : 'none');

        const isOffsetEl = el.type === 'group' || el.type === 'use';
        const tx = isOffsetEl ? st.x : st.x - (el.x ?? 0);
        const ty = isOffsetEl ? st.y : st.y - (el.y ?? 0);
        const needsRotScale =
          Math.abs(st.rotate) > 0.01 ||
          Math.abs(st.scaleX - 1) > 0.002 ||
          Math.abs(st.scaleY - 1) > 0.002;
        const pivot = !isOffsetEl && needsRotScale ? getElementPivot(el) : { x: 0, y: 0 };

        const parts: string[] = [];
        if (pivot.x !== 0 || pivot.y !== 0) {
          parts.push(`translate(${(pivot.x + tx).toFixed(2)}, ${(pivot.y + ty).toFixed(2)})`);
        } else if (Math.abs(tx) > 0.01 || Math.abs(ty) > 0.01) {
          parts.push(`translate(${tx.toFixed(2)}, ${ty.toFixed(2)})`);
        }
        if (Math.abs(st.rotate) > 0.01) {
          parts.push(`rotate(${st.rotate.toFixed(2)})`);
        }
        if (Math.abs(st.scaleX - 1) > 0.002 || Math.abs(st.scaleY - 1) > 0.002) {
          parts.push(`scale(${st.scaleX.toFixed(3)}, ${st.scaleY.toFixed(3)})`);
        }
        if (pivot.x !== 0 || pivot.y !== 0) {
          parts.push(`translate(${(-pivot.x).toFixed(2)}, ${(-pivot.y).toFixed(2)})`);
        }
        if (parts.length > 0) {
          rootNode.setAttribute('transform', parts.join(' '));
        } else {
          rootNode.removeAttribute('transform');
        }
      }
    }

    if (!st.visible) {
      if (trailNode) trailNode.setAttribute('opacity', '0');
      return;
    }

    if (strokeNode) {
      if (el.fill && el.fill !== 'none') {
        strokeNode.setAttribute('fill-opacity', st.fillOpacity.toFixed(3));
      }
      if (st.strokeWidth !== undefined) {
        strokeNode.setAttribute('stroke-width', st.strokeWidth.toFixed(2));
      }
      if (el.type === 'circle' && st.r !== undefined) {
        strokeNode.setAttribute('r', st.r.toFixed(2));
      } else if (el.type === 'ellipse' && (st.rx !== undefined || st.ry !== undefined)) {
        if (st.rx !== undefined) strokeNode.setAttribute('rx', st.rx.toFixed(2));
        if (st.ry !== undefined) strokeNode.setAttribute('ry', st.ry.toFixed(2));
      } else if (el.type === 'rect' && (st.width !== undefined || st.height !== undefined)) {
        if (st.width !== undefined) strokeNode.setAttribute('width', st.width.toFixed(2));
        if (st.height !== undefined) strokeNode.setAttribute('height', st.height.toFixed(2));
      } else if (el.type === 'line') {
        if (st.x1 !== undefined) strokeNode.setAttribute('x1', st.x1.toFixed(2));
        if (st.y1 !== undefined) strokeNode.setAttribute('y1', st.y1.toFixed(2));
        if (st.x2 !== undefined) strokeNode.setAttribute('x2', st.x2.toFixed(2));
        if (st.y2 !== undefined) strokeNode.setAttribute('y2', st.y2.toFixed(2));
      } else if (el.type === 'arrow') {
        strokeNode.setAttribute('d', buildArrowPathD(el, st));
      }

      // Draw-in stroke-dasharray & stroke-dashoffset using SVGGeometryElement.getTotalLength()
      if (
        (el.type === 'path' ||
          el.type === 'line' ||
          el.type === 'arrow' ||
          el.type === 'rect' ||
          el.type === 'circle' ||
          el.type === 'ellipse' ||
          el.type === 'polygon') &&
        !el.strokeDasharray
      ) {
        const len =
          binding.cachedLength ??
          (binding.cachedLength = estimateElementDrawLength(el, geometryNode));
        if (st.drawProgress < 0.999) {
          strokeNode.setAttribute('stroke-dasharray', `${len.toFixed(2)} ${len.toFixed(2)}`);
          strokeNode.setAttribute(
            'stroke-dashoffset',
            (len * (1 - st.drawProgress)).toFixed(2),
          );
        } else {
          strokeNode.removeAttribute('stroke-dasharray');
          strokeNode.removeAttribute('stroke-dashoffset');
        }
      }
    }

    if (clipRectNode && (el.type === 'text' || el.type === 'equation')) {
      const targetW = Number(clipRectNode.getAttribute('data-target-width') || '960');
      clipRectNode.setAttribute('width', (targetW * st.clipProgress).toFixed(2));
    }

    if (trailNode && st.trailPathD && st.trailProgress > 0) {
      const len = tessellateSvgPath(st.trailPathD).totalLength;
      const drawn = len * st.trailProgress;
      trailNode.setAttribute('d', st.trailPathD);
      trailNode.setAttribute('opacity', '0.85');
      if (trailMaskPathNode) {
        trailMaskPathNode.setAttribute('d', st.trailPathD);
        trailMaskPathNode.setAttribute(
          'stroke-dasharray',
          `${drawn.toFixed(1)} ${Math.max(0, len - drawn).toFixed(1)}`,
        );
        trailNode.setAttribute('stroke-dasharray', st.trailDash ?? '8 6');
      } else {
        trailNode.setAttribute(
          'stroke-dasharray',
          `${drawn.toFixed(1)} ${Math.max(0, len - drawn).toFixed(1)}`,
        );
      }
      if (st.trailColor) {
        trailNode.setAttribute('stroke', st.trailColor);
      }
    } else if (trailNode) {
      trailNode.setAttribute('opacity', '0');
    }
  }
}

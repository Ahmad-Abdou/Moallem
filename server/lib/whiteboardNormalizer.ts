import type {
  AccentColor,
  BoardDrawCommand,
  BoardShapeKind,
  DrawColor,
  VisualRequest,
  WhiteboardLayer,
  WhiteboardVisualScene,
} from '../../src/shared/types';
import {
  asAccent,
  asFiniteNumber,
  asNonEmptyString,
  makeUniqueIdAllocator,
  normalizeParams,
} from './visualNormalizer';

export const WHITEBOARD_WIDTH = 960;
export const WHITEBOARD_HEIGHT = 540;

const VALID_DRAW_COLORS = new Set<DrawColor>([
  'sky',
  'amber',
  'emerald',
  'rose',
  'red',
  'green',
  'blue',
  'yellow',
  'purple',
  'orange',
  'cyan',
  'pink',
  'neon',
  'slate',
  'white',
]);

const COLOR_ALIASES: Record<string, DrawColor> = {
  red: 'red',
  green: 'green',
  blue: 'blue',
  yellow: 'yellow',
  purple: 'purple',
  violet: 'purple',
  orange: 'orange',
  cyan: 'cyan',
  pink: 'pink',
  magenta: 'pink',
  neon: 'neon',
  teal: 'sky',
  gold: 'amber',
  lime: 'emerald',
  coral: 'rose',
  gray: 'slate',
  grey: 'slate',
};

const VALID_SHAPE_KINDS = new Set<BoardShapeKind>([
  'circle',
  'ellipse',
  'rect',
  'pill',
  'battery',
  'bulb',
  'switch',
  'resistor',
  'capacitor',
  'lens',
  'gear',
  'wave',
  'tank',
  'piston',
  'neon',
]);

const VALID_MOTION_KINDS = new Set([
  'roll_on_curve',
  'pulse_glow',
  'oscillate',
  'orbit',
  'rotate',
  'sweep_pointers',
] as const);

export interface WhiteboardIdContext {
  allocLayerId: (candidate: unknown, prefix?: string) => string;
  allocCommandId: (candidate: unknown, prefix?: string) => string;
  width: number;
  height: number;
  knownAxesIds: Set<string>;
  knownPathIds: Set<string>;
  lastAxesId?: string;
  lastPathId?: string;
}

export function createWhiteboardIdContext(
  width = WHITEBOARD_WIDTH,
  height = WHITEBOARD_HEIGHT,
): WhiteboardIdContext {
  return {
    allocLayerId: makeUniqueIdAllocator('layer'),
    allocCommandId: makeUniqueIdAllocator('cmd'),
    width,
    height,
    knownAxesIds: new Set<string>(),
    knownPathIds: new Set<string>(),
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function asNum(val: unknown, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function coerceDrawColor(val: unknown, fallback: DrawColor = 'sky'): DrawColor {
  if (typeof val !== 'string') return fallback;
  const lower = val.trim().toLowerCase();
  if (VALID_DRAW_COLORS.has(lower as DrawColor)) {
    return lower as DrawColor;
  }
  return COLOR_ALIASES[lower] ?? fallback;
}

function sanitizeCanvasPoint(pt: unknown, width: number, height: number): [number, number] | null {
  if (!Array.isArray(pt) || pt.length < 2) return null;
  const x = asNum(pt[0], Number.NaN);
  const y = asNum(pt[1], Number.NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [clamp(x, 0, width), clamp(y, 0, height)];
}

function sanitizeDataPoint(pt: unknown): [number, number] | null {
  if (!Array.isArray(pt) || pt.length < 2) return null;
  const x = asNum(pt[0], Number.NaN);
  const y = asNum(pt[1], Number.NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

const MATRIX_WORD_RE = /matri|مصفوف|^mat(\b|[-_ ])/i;

/**
 * Rows of a matrix the director wrote as an `array`: nested values, or a row
 * named like a matrix holding 4, 9 or 16 values (2×2, 3×3, 4×4).
 */
function arrayAsMatrixRows(obj: Record<string, unknown>): unknown[][] | null {
  const values = Array.isArray(obj.values) ? obj.values : [];
  if (values.length > 0 && values.every((v) => Array.isArray(v))) return values as unknown[][];
  const named = [obj.id, obj.label, obj.name].some((v) => typeof v === 'string' && MATRIX_WORD_RE.test(v));
  const side = Math.round(Math.sqrt(values.length));
  if (!named || side < 2 || side * side !== values.length) return null;
  const rows: unknown[][] = [];
  for (let r = 0; r < side; r++) rows.push(values.slice(r * side, r * side + side));
  return rows;
}

function normalizeMatrix(
  obj: Record<string, unknown>,
  id: string,
  label: string | undefined,
  drawMs: number | undefined,
  width: number,
  height: number,
): BoardDrawCommand | null {
  const rawRows = Array.isArray(obj.rows)
    ? obj.rows
    : Array.isArray(obj.values) && obj.values.every((v) => Array.isArray(v))
      ? obj.values
      : [];
  const cell = (v: unknown): string | number =>
    typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' ? v.trim().slice(0, 14) : '';
  const rows = rawRows
    .filter((r): r is unknown[] => Array.isArray(r))
    .slice(0, 8)
    .map((r) => r.slice(0, 8).map(cell));
  if (rows.length === 0 || rows.every((r) => r.length === 0)) return null;
  const nRows = rows.length;
  const nCols = Math.max(...rows.map((r) => r.length));
  const indices = (v: unknown, max: number) =>
    Array.isArray(v)
      ? v.filter((i): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < max)
      : [];
  const highlightRows = indices(obj.highlightRows, nRows);
  const highlightCols = indices(obj.highlightCols, nCols);
  const highlightCells = Array.isArray(obj.highlightCells)
    ? obj.highlightCells
        .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2)
        .map((p) => [Math.round(asNum(p[0], -1)), Math.round(asNum(p[1], -1))] as [number, number])
        .filter(([r, c]) => r >= 0 && r < nRows && c >= 0 && c < nCols)
    : [];
  const name =
    typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 8) : undefined;
  const after =
    typeof obj.after === 'string' && obj.after.trim() ? obj.after.trim().slice(0, 3) : undefined;
  return {
    op: 'matrix',
    id,
    label,
    x: clamp(asNum(obj.x, 120), 16, width - 90),
    y: clamp(asNum(obj.y, 180), 24, height - 60),
    rows,
    ...(name ? { name } : {}),
    ...(after ? { after } : {}),
    ...(obj.cellW !== undefined ? { cellW: clamp(asNum(obj.cellW, 46), 26, 120) } : {}),
    ...(obj.cellH !== undefined ? { cellH: clamp(asNum(obj.cellH, 38), 24, 100) } : {}),
    ...(highlightRows.length ? { highlightRows } : {}),
    ...(highlightCols.length ? { highlightCols } : {}),
    ...(highlightCells.length ? { highlightCells } : {}),
    color: coerceDrawColor(obj.color, 'sky'),
    ...(drawMs ? { drawMs } : {}),
  };
}

/**
 * Normalizes a single BoardDrawCommand into valid, bounded 960x540 coordinates with a unique ID.
 */
export function normalizeDrawCommand(
  raw: unknown,
  ctx: WhiteboardIdContext,
): BoardDrawCommand | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const op = typeof obj.op === 'string' ? obj.op.trim() : '';
  const id = ctx.allocCommandId(obj.id, op || 'cmd');
  const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined;
  const drawMs =
    typeof obj.drawMs === 'number' && Number.isFinite(obj.drawMs) && obj.drawMs > 0
      ? clamp(obj.drawMs, 100, 5000)
      : undefined;

  const { width, height } = ctx;

  switch (op) {
    case 'axes': {
      const x = clamp(asNum(obj.x, 90), 20, width - 160);
      const y = clamp(asNum(obj.y, 70), 20, height - 140);
      const w = clamp(asNum(obj.w, 640), 140, width - x - 20);
      const h = clamp(asNum(obj.h, 360), 120, height - y - 20);
      const xMin = asNum(obj.xMin, -5);
      let xMax = asNum(obj.xMax, 5);
      if (xMax <= xMin) xMax = xMin + 10;
      const yMin = asNum(obj.yMin, -2);
      let yMax = asNum(obj.yMax, 10);
      if (yMax <= yMin) yMax = yMin + 10;

      ctx.knownAxesIds.add(id);
      ctx.lastAxesId = id;

      return {
        op: 'axes',
        id,
        label,
        x,
        y,
        w,
        h,
        xMin,
        xMax,
        yMin,
        yMax,
        xLabel: asNonEmptyString(obj.xLabel, 'x'),
        yLabel: asNonEmptyString(obj.yLabel, 'y'),
        color: coerceDrawColor(obj.color, 'slate'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'curve': {
      const rawAxesId = typeof obj.axesId === 'string' ? obj.axesId.trim() : '';
      const axesId =
        rawAxesId && ctx.knownAxesIds.has(rawAxesId)
          ? rawAxesId
          : rawAxesId || ctx.lastAxesId || 'axes-1';
      const expr =
        typeof obj.expr === 'string' && obj.expr.trim()
          ? obj.expr.trim()
          : typeof obj.expression === 'string' && obj.expression.trim()
            ? obj.expression.trim()
            : undefined;
      const points = Array.isArray(obj.points)
        ? obj.points
            .map(sanitizeDataPoint)
            .filter((pt): pt is [number, number] => pt !== null)
        : undefined;

      if (!expr && (!points || points.length < 2)) return null;

      return {
        op: 'curve',
        id,
        label,
        axesId,
        ...(expr ? { expr } : {}),
        ...(points && points.length >= 2 ? { points } : {}),
        ...(typeof obj.width === 'number' && Number.isFinite(obj.width)
          ? { width: clamp(obj.width, 1, 8) }
          : {}),
        ...(typeof obj.dashed === 'boolean' ? { dashed: obj.dashed } : {}),
        ...(typeof obj.fillUnder === 'boolean' ? { fillUnder: obj.fillUnder } : {}),
        color: coerceDrawColor(obj.color, 'sky'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'tangent': {
      const rawAxesId = typeof obj.axesId === 'string' ? obj.axesId.trim() : '';
      const axesId =
        rawAxesId && ctx.knownAxesIds.has(rawAxesId)
          ? rawAxesId
          : rawAxesId || ctx.lastAxesId || 'axes-1';
      const curveExpr = asNonEmptyString(obj.curveExpr ?? obj.expr, 'x^2');
      const atX = asNum(obj.atX, 2);
      const showStepArrow =
        obj.showStepArrow === 'left' || obj.showStepArrow === 'right'
          ? obj.showStepArrow
          : undefined;

      return {
        op: 'tangent',
        id,
        label,
        axesId,
        curveExpr,
        atX,
        ...(typeof obj.span === 'number' && Number.isFinite(obj.span)
          ? { span: clamp(obj.span, 0.2, 20) }
          : {}),
        ...(typeof obj.slopeLabel === 'string' && obj.slopeLabel.trim()
          ? { slopeLabel: obj.slopeLabel.trim() }
          : {}),
        ...(showStepArrow ? { showStepArrow } : {}),
        color: coerceDrawColor(obj.color, 'amber'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'path': {
      const rawPoints = Array.isArray(obj.points) ? obj.points : [];
      const points = rawPoints
        .map((pt) => sanitizeCanvasPoint(pt, width, height))
        .filter((pt): pt is [number, number] => pt !== null);

      if (points.length < 2) return null;

      ctx.knownPathIds.add(id);
      ctx.lastPathId = id;

      return {
        op: 'path',
        id,
        label,
        points,
        ...(typeof obj.smooth === 'boolean' ? { smooth: obj.smooth } : {}),
        ...(typeof obj.closed === 'boolean' ? { closed: obj.closed } : {}),
        ...(typeof obj.fill === 'string' && obj.fill.trim() ? { fill: obj.fill.trim() } : {}),
        ...(typeof obj.width === 'number' && Number.isFinite(obj.width)
          ? { width: clamp(obj.width, 1, 12) }
          : {}),
        ...(typeof obj.dashed === 'boolean' ? { dashed: obj.dashed } : {}),
        ...(typeof obj.arrowEnd === 'boolean' ? { arrowEnd: obj.arrowEnd } : {}),
        color: coerceDrawColor(obj.color, 'slate'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'shape': {
      const rawKind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : 'rect';
      const kind: BoardShapeKind = VALID_SHAPE_KINDS.has(rawKind as BoardShapeKind)
        ? (rawKind as BoardShapeKind)
        : 'rect';
      const x = clamp(asNum(obj.x, width / 2), 10, width - 10);
      const y = clamp(asNum(obj.y, height / 2), 10, height - 10);
      const w =
        obj.w !== undefined ? clamp(asNum(obj.w, 80), 16, width) : undefined;
      const h =
        obj.h !== undefined ? clamp(asNum(obj.h, 52), 16, height) : undefined;
      const r =
        obj.r !== undefined ? clamp(asNum(obj.r, 28), 6, 220) : undefined;

      return {
        op: 'shape',
        id,
        label,
        kind,
        x,
        y,
        ...(w !== undefined ? { w } : {}),
        ...(h !== undefined ? { h } : {}),
        ...(r !== undefined ? { r } : {}),
        ...(typeof obj.text === 'string' && obj.text.trim() ? { text: obj.text.trim() } : {}),
        ...(typeof obj.subtext === 'string' && obj.subtext.trim()
          ? { subtext: obj.subtext.trim() }
          : {}),
        ...(typeof obj.gateParam === 'string' && obj.gateParam.trim()
          ? { gateParam: obj.gateParam.trim() }
          : {}),
        ...(typeof obj.intensityParam === 'string' && obj.intensityParam.trim()
          ? { intensityParam: obj.intensityParam.trim() }
          : {}),
        ...(typeof obj.angle === 'number' && Number.isFinite(obj.angle) ? { angle: obj.angle } : {}),
        ...(obj.filled === true ? { filled: true } : {}),
        color: coerceDrawColor(obj.color, 'sky'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'matrix':
      return normalizeMatrix(obj, id, label, drawMs, width, height);

    case 'array': {
      // A matrix squeezed into a flat row of cells (with 0,1,2,3 index numbers
      // under it) reads as a list, not a matrix: draw a real matrix instead.
      const asRows = arrayAsMatrixRows(obj);
      if (asRows) return normalizeMatrix({ ...obj, rows: asRows }, id, label, drawMs, width, height);
      const rawValues = Array.isArray(obj.values) ? obj.values : [];
      const values = rawValues.filter(
        (v): v is string | number => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)),
      );
      if (values.length === 0) return null;

      const maxIdx = values.length - 1;
      const x = clamp(asNum(obj.x, 80), 16, width - 120);
      const y = clamp(asNum(obj.y, 180), 24, height - 80);
      const cellW =
        obj.cellW !== undefined ? clamp(asNum(obj.cellW, 64), 24, 140) : undefined;
      const cellH =
        obj.cellH !== undefined ? clamp(asNum(obj.cellH, 52), 24, 120) : undefined;

      const highlightIndices = Array.isArray(obj.highlightIndices)
        ? obj.highlightIndices
            .filter((i): i is number => typeof i === 'number' && Number.isInteger(i))
            .filter((i) => i >= 0 && i <= maxIdx)
        : undefined;

      const eliminatedIndices = Array.isArray(obj.eliminatedIndices)
        ? obj.eliminatedIndices
            .filter((i): i is number => typeof i === 'number' && Number.isInteger(i))
            .filter((i) => i >= 0 && i <= maxIdx)
        : undefined;

      const pointers = Array.isArray(obj.pointers)
        ? obj.pointers
            .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
            .map((p) => ({
              index: clamp(Math.round(asNum(p.index, 0)), 0, maxIdx),
              name: asNonEmptyString(p.name, 'ptr'),
              ...(asAccent(p.color) ? { color: asAccent(p.color) } : {}),
            }))
        : undefined;

      return {
        op: 'array',
        id,
        label,
        x,
        y,
        ...(cellW !== undefined ? { cellW } : {}),
        ...(cellH !== undefined ? { cellH } : {}),
        values,
        ...(highlightIndices && highlightIndices.length > 0 ? { highlightIndices } : {}),
        ...(eliminatedIndices && eliminatedIndices.length > 0 ? { eliminatedIndices } : {}),
        ...(pointers && pointers.length > 0 ? { pointers } : {}),
        color: coerceDrawColor(obj.color, 'sky'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'vector': {
      return {
        op: 'vector',
        id,
        label,
        x1: clamp(asNum(obj.x1, 120), 0, width),
        y1: clamp(asNum(obj.y1, 240), 0, height),
        x2: clamp(asNum(obj.x2, 320), 0, width),
        y2: clamp(asNum(obj.y2, 160), 0, height),
        ...(typeof obj.width === 'number' && Number.isFinite(obj.width)
          ? { width: clamp(obj.width, 1, 10) }
          : {}),
        ...(typeof obj.text === 'string' && obj.text.trim() ? { text: obj.text.trim() } : {}),
        color: coerceDrawColor(obj.color, 'amber'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'equation': {
      const text = asNonEmptyString(obj.text ?? obj.latex, 'f(x) = x');
      return {
        op: 'equation',
        id,
        label,
        x: clamp(asNum(obj.x, width / 2), 20, width - 20),
        y: clamp(asNum(obj.y, 70), 20, height - 20),
        text,
        ...(typeof obj.highlightText === 'string' && obj.highlightText.trim()
          ? { highlightText: obj.highlightText.trim() }
          : {}),
        ...(typeof obj.caption === 'string' && obj.caption.trim()
          ? { caption: obj.caption.trim() }
          : {}),
        color: coerceDrawColor(obj.color, 'white'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'callout': {
      const text = asNonEmptyString(obj.text, label || 'Note');
      const targetX =
        obj.targetX !== undefined ? clamp(asNum(obj.targetX, width / 2), 0, width) : undefined;
      const targetY =
        obj.targetY !== undefined ? clamp(asNum(obj.targetY, height / 2), 0, height) : undefined;

      return {
        op: 'callout',
        id,
        label,
        x: clamp(asNum(obj.x, 120), 20, width - 40),
        y: clamp(asNum(obj.y, 90), 20, height - 30),
        text,
        ...(targetX !== undefined ? { targetX } : {}),
        ...(targetY !== undefined ? { targetY } : {}),
        color: coerceDrawColor(obj.color, 'amber'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'flow': {
      const rawPathId = typeof obj.pathId === 'string' ? obj.pathId.trim() : '';
      const pathId =
        rawPathId && ctx.knownPathIds.has(rawPathId) ? rawPathId : rawPathId || undefined;
      const points = Array.isArray(obj.points)
        ? obj.points
            .map((pt) => sanitizeCanvasPoint(pt, width, height))
            .filter((pt): pt is [number, number] => pt !== null)
        : undefined;

      if (!pathId && (!points || points.length < 2)) {
        if (ctx.lastPathId) {
          return {
            op: 'flow',
            id,
            label,
            pathId: ctx.lastPathId,
            count: clamp(Math.round(asNum(obj.count, 10)), 1, 60),
            speed: clamp(asNum(obj.speed, 1), 0.1, 10),
            color: coerceDrawColor(obj.color, 'amber'),
            ...(drawMs ? { drawMs } : {}),
          };
        }
        return null;
      }

      return {
        op: 'flow',
        id,
        label,
        ...(pathId ? { pathId } : {}),
        ...(points && points.length >= 2 ? { points } : {}),
        count: clamp(Math.round(asNum(obj.count, 12)), 1, 60),
        speed: clamp(asNum(obj.speed, 1), 0.1, 10),
        ...(typeof obj.radius === 'number' && Number.isFinite(obj.radius)
          ? { radius: clamp(obj.radius, 1.5, 12) }
          : {}),
        ...(typeof obj.speedParam === 'string' && obj.speedParam.trim()
          ? { speedParam: obj.speedParam.trim() }
          : {}),
        ...(typeof obj.gateParam === 'string' && obj.gateParam.trim()
          ? { gateParam: obj.gateParam.trim() }
          : {}),
        ...(typeof obj.reverse === 'boolean' ? { reverse: obj.reverse } : {}),
        color: coerceDrawColor(obj.color, 'amber'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'motion': {
      const rawKind = typeof obj.kind === 'string' ? obj.kind.trim() : 'pulse_glow';
      const kind = VALID_MOTION_KINDS.has(rawKind as (typeof VALID_MOTION_KINDS extends Set<infer T> ? T : never))
        ? (rawKind as Extract<BoardDrawCommand, { op: 'motion' }>['kind'])
        : 'pulse_glow';

      const rawAxesId = typeof obj.axesId === 'string' ? obj.axesId.trim() : '';
      const axesId =
        rawAxesId && ctx.knownAxesIds.has(rawAxesId)
          ? rawAxesId
          : rawAxesId || ctx.lastAxesId || undefined;

      const pointerFrames = Array.isArray(obj.pointerFrames)
        ? obj.pointerFrames
            .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
            .map((f) => ({
              low: Math.max(0, Math.round(asNum(f.low, 0))),
              mid: Math.max(0, Math.round(asNum(f.mid, 0))),
              high: Math.max(0, Math.round(asNum(f.high, 0))),
              ...(Array.isArray(f.eliminated)
                ? {
                    eliminated: f.eliminated.filter(
                      (i): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0,
                    ),
                  }
                : {}),
            }))
        : undefined;

      return {
        op: 'motion',
        id,
        label,
        ...(typeof obj.targetId === 'string' && obj.targetId.trim()
          ? { targetId: obj.targetId.trim() }
          : {}),
        kind,
        ...(axesId ? { axesId } : {}),
        ...(typeof obj.curveExpr === 'string' && obj.curveExpr.trim()
          ? { curveExpr: obj.curveExpr.trim() }
          : {}),
        ...(typeof obj.startX === 'number' && Number.isFinite(obj.startX)
          ? { startX: obj.startX }
          : {}),
        // An orbit's pace comes from Kepler's law (and the board's own speed
        // button): a "speed" slider bound to it would do nothing.
        ...(typeof obj.paramKey === 'string' && obj.paramKey.trim() && kind !== 'orbit'
          ? { paramKey: obj.paramKey.trim() }
          : {}),
        ...(typeof obj.gateParam === 'string' && obj.gateParam.trim()
          ? { gateParam: obj.gateParam.trim() }
          : {}),
        ...(typeof obj.intensityParam === 'string' && obj.intensityParam.trim()
          ? { intensityParam: obj.intensityParam.trim() }
          : {}),
        ...(typeof obj.amplitude === 'number' && Number.isFinite(obj.amplitude)
          ? { amplitude: clamp(obj.amplitude, 1, 200) }
          : {}),
        ...(typeof obj.speed === 'number' && Number.isFinite(obj.speed)
          ? { speed: clamp(obj.speed, 0.1, 10) }
          : {}),
        ...(typeof obj.cx === 'number' && Number.isFinite(obj.cx)
          ? { cx: clamp(obj.cx, 0, width) }
          : {}),
        ...(typeof obj.cy === 'number' && Number.isFinite(obj.cy)
          ? { cy: clamp(obj.cy, 0, height) }
          : {}),
        ...(typeof obj.radius === 'number' && Number.isFinite(obj.radius)
          ? { radius: clamp(obj.radius, 4, 420) }
          : {}),
        ...(typeof obj.centerId === 'string' && obj.centerId.trim()
          ? { centerId: obj.centerId.trim() }
          : {}),
        ...(typeof obj.period === 'number' && Number.isFinite(obj.period) && obj.period > 0
          ? { period: obj.period }
          : {}),
        ...(typeof obj.eccentricity === 'number' && Number.isFinite(obj.eccentricity)
          ? { eccentricity: clamp(obj.eccentricity, 0, 0.9) }
          : {}),
        ...(obj.clockwise === true ? { clockwise: true } : {}),
        ...(pointerFrames && pointerFrames.length > 0 ? { pointerFrames } : {}),
        color: coerceDrawColor(obj.color, 'amber'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'annotate': {
      const targetId = asNonEmptyString(obj.targetId, '');
      if (!targetId) return null;
      const style =
        obj.style === 'underline' || obj.style === 'box' || obj.style === 'circle'
          ? obj.style
          : 'circle';
      return {
        op: 'annotate',
        id,
        label,
        targetId,
        style,
        ...(typeof obj.note === 'string' && obj.note.trim() ? { note: obj.note.trim() } : {}),
        color: coerceDrawColor(obj.color, 'amber'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'arc': {
      const cx = clamp(asNum(obj.cx, width / 2), 0, width);
      const cy = clamp(asNum(obj.cy, height / 2), 0, height);
      const r = clamp(asNum(obj.r, 48), 8, 280);
      const startDeg = asNum(obj.startDeg, 0);
      const endDeg = asNum(obj.endDeg, 90);
      return {
        op: 'arc',
        id,
        label,
        cx,
        cy,
        r,
        startDeg,
        endDeg,
        dashed: Boolean(obj.dashed),
        arrowEnd: obj.arrowEnd !== false,
        ...(typeof obj.badgeText === 'string' && obj.badgeText.trim()
          ? { badgeText: obj.badgeText.trim() }
          : {}),
        color: coerceDrawColor(obj.color, 'sky'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    case 'transform_viz': {
      const candidateAxes = typeof obj.axesId === 'string' ? obj.axesId.trim() : '';
      const axesId =
        candidateAxes && ctx.knownAxesIds.has(candidateAxes)
          ? candidateAxes
          : ctx.lastAxesId ?? '';
      if (!axesId) return null;

      const order =
        obj.order === 'scale_then_rotate' ||
        obj.order === 'rotate_then_scale' ||
        obj.order === 'rotate_only'
          ? obj.order
          : 'rotate_only';

      const rawShapePts = Array.isArray(obj.shapePoints)
        ? obj.shapePoints.map(sanitizeDataPoint).filter((pt): pt is [number, number] => pt !== null)
        : [];
      const vec = sanitizeDataPoint(obj.vector);
      const validStages = new Set(['setup', 'orbit', 'sweep', 'step1', 'step2', 'full']);
      const stage =
        typeof obj.stage === 'string' && validStages.has(obj.stage)
          ? (obj.stage as 'setup' | 'orbit' | 'sweep' | 'step1' | 'step2' | 'full')
          : undefined;

      return {
        op: 'transform_viz',
        id,
        label,
        axesId,
        order,
        ...(stage ? { stage } : {}),
        ...(rawShapePts.length >= 2 ? { shapePoints: rawShapePts } : {}),
        ...(vec ? { vector: vec } : {}),
        ...(typeof obj.angleParam === 'string' && obj.angleParam.trim()
          ? { angleParam: obj.angleParam.trim() }
          : {}),
        ...(typeof obj.angleDeg === 'number' && Number.isFinite(obj.angleDeg)
          ? { angleDeg: obj.angleDeg }
          : {}),
        ...(typeof obj.scaleParam === 'string' && obj.scaleParam.trim()
          ? { scaleParam: obj.scaleParam.trim() }
          : {}),
        ...(typeof obj.scaleVal === 'number' && Number.isFinite(obj.scaleVal)
          ? { scaleVal: obj.scaleVal }
          : {}),
        ...(typeof obj.panelTitle === 'string' && obj.panelTitle.trim()
          ? { panelTitle: obj.panelTitle.trim() }
          : {}),
        showStepEquations: obj.showStepEquations !== false,
        color: coerceDrawColor(obj.color, 'sky'),
        ...(drawMs ? { drawMs } : {}),
      };
    }

    default:
      return null;
  }
}

/**
 * Creates the initial `WhiteboardVisualScene` from a `panel` NDJSON line (or defaults).
 */
export function normalizePanelScene(
  rawPanel: Record<string, unknown> | null,
  req: VisualRequest,
  sceneId: string,
): WhiteboardVisualScene {
  const width = WHITEBOARD_WIDTH;
  const height = WHITEBOARD_HEIGHT;
  const params = rawPanel ? normalizeParams(rawPanel.params) : [];

  return {
    id: sceneId,
    kind: 'whiteboard',
    title: asNonEmptyString(rawPanel?.title, req.topic),
    ...(typeof rawPanel?.subtitle === 'string' && rawPanel.subtitle.trim()
      ? { subtitle: rawPanel.subtitle.trim() }
      : {}),
    topic: req.topic,
    createdAt: Date.now(),
    source: req.source,
    width,
    height,
    ...(params.length > 0 ? { params } : {}),
    steps: [],
    layers: [],
    runCommands: [],
    isBuilding: true,
    buildProgress: 20,
    buildStatus: 'Preparing whiteboard canvas…',
  };
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'onto', 'your', 'our',
  'are', 'was', 'were', 'will', 'can', 'have', 'has', 'how', 'why', 'what', 'when',
  'where', 'which', 'then', 'than', 'here', 'there', 'now', 'first', 'next', 'step',
  'draw', 'drawing', 'show', 'shows', 'see', 'look', 'watch',
  'في', 'من', 'إلى', 'على', 'عن', 'مع', 'هذا', 'هذه', 'ذلك', 'تلك', 'التي', 'الذي',
  'أن', 'إن', 'كان', 'ثم', 'أو', 'كما', 'هو', 'هي', 'نحن', 'أنت', 'لكن', 'عند', 'بين',
]);

const NON_LATIN_RE = /[^\u0000-\u024F]/;

function isValidKeywordToken(token: string): boolean {
  if (!token || STOPWORDS.has(token.toLowerCase())) return false;
  return NON_LATIN_RE.test(token) ? token.length >= 2 : token.length >= 3;
}

/**
 * Extracts 4-12 deduplicated sync keywords from explicit `raw` array items
 * combined with tokens from `fallbackTexts`.
 */
export function normalizeSyncKeywords(raw: unknown, fallbackTexts: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushKeyword = (candidate: string) => {
    const cleaned = candidate.replace(/^[.,!?;:()\[\]{}"'«»؟،؛]+|[.,!?;:()\[\]{}"'«»؟،؛]+$/g, '').trim();
    if (!isValidKeywordToken(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(cleaned);
  };

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && result.length < 12) {
        pushKeyword(item);
      }
    }
  }

  for (const text of fallbackTexts) {
    if (result.length >= 12) break;
    if (!text) continue;
    for (const word of text.split(/\s+/)) {
      if (result.length >= 12) break;
      pushKeyword(word);
    }
  }

  return result.slice(0, 12);
}

/**
 * Normalizes a `layer` NDJSON line into a valid `WhiteboardLayer`.
 */
export function normalizeWhiteboardLayer(
  rawLayer: Record<string, unknown>,
  ctx: WhiteboardIdContext,
  layerIndex: number,
): WhiteboardLayer | null {
  const rawCommands = Array.isArray(rawLayer.commands) ? rawLayer.commands : [];
  const commands: BoardDrawCommand[] = [];
  for (const rc of rawCommands) {
    const cmd = normalizeDrawCommand(rc, ctx);
    if (cmd) commands.push(cmd);
  }
  if (commands.length === 0) return null;

  const id = ctx.allocLayerId(rawLayer.id, `layer-${layerIndex + 1}`);
  const label = asNonEmptyString(rawLayer.label, `Step ${layerIndex + 1}`);
  const speakCue = asNonEmptyString(rawLayer.speakCue, `Drawing ${label}.`);
  const drawDurationMs =
    typeof rawLayer.drawDurationMs === 'number' && Number.isFinite(rawLayer.drawDurationMs)
      ? clamp(rawLayer.drawDurationMs, 600, 4000)
      : 1550;

  const fallbackTexts = [
    label,
    speakCue,
    ...commands.flatMap((c) => {
      const parts: string[] = [];
      if (c.label) parts.push(c.label);
      if ('text' in c && typeof c.text === 'string') parts.push(c.text);
      return parts;
    }),
  ];
  const syncKeywords = normalizeSyncKeywords(rawLayer.syncKeywords, fallbackTexts);

  return {
    id,
    label,
    speakCue,
    syncKeywords,
    drawDurationMs,
    commands,
  };
}

/**
 * Normalizes a `run` NDJSON line into `{ runCommands, runSpeakCue, runSyncKeywords }`.
 */
export function normalizeWhiteboardRun(
  rawRun: Record<string, unknown>,
  ctx: WhiteboardIdContext,
): { runCommands: BoardDrawCommand[]; runSpeakCue?: string; runSyncKeywords: string[] } {
  const rawCommands = Array.isArray(rawRun.commands) ? rawRun.commands : [];
  const runCommands: BoardDrawCommand[] = [];
  for (const rc of rawCommands) {
    const cmd = normalizeDrawCommand(rc, ctx);
    if (cmd) runCommands.push(cmd);
  }

  const runSpeakCue =
    typeof rawRun.speakCue === 'string' && rawRun.speakCue.trim()
      ? rawRun.speakCue.trim()
      : undefined;

  const runSyncKeywords = normalizeSyncKeywords(
    rawRun.syncKeywords,
    runSpeakCue ? [runSpeakCue] : [],
  );

  return { runCommands, ...(runSpeakCue ? { runSpeakCue } : {}), runSyncKeywords };
}

/**
 * Fallback whiteboard scene if streaming yielded zero valid layers.
 */
export function buildFallbackWhiteboardScene(
  req: VisualRequest,
  sceneId: string,
): WhiteboardVisualScene {
  const ctx = createWhiteboardIdContext();
  const baseScene = normalizePanelScene(null, req, sceneId);
  const fallbackLayer: WhiteboardLayer = {
    id: ctx.allocLayerId('layer-1', 'layer'),
    label: req.topic,
    speakCue: `Sketching ${req.topic}.`,
    drawDurationMs: 900,
    commands: [
      {
        op: 'callout',
        id: ctx.allocCommandId('topic-callout', 'callout'),
        label: req.topic,
        x: 160,
        y: 150,
        text: req.topic,
        color: 'sky',
      },
      {
        op: 'equation',
        id: ctx.allocCommandId('topic-summary', 'equation'),
        label: 'Prompt Summary',
        x: 480,
        y: 280,
        text: req.prompt.slice(0, 120),
        color: 'amber',
      },
    ],
  };

  return {
    ...baseScene,
    layers: [fallbackLayer],
    steps: [{ id: fallbackLayer.id, label: fallbackLayer.label, caption: fallbackLayer.speakCue }],
    runCommands: [],
    isBuilding: false,
    buildProgress: 100,
    buildStatus: 'Complete',
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Returns the set of parameter keys actually bound by at least one command
 * in `scene.layers` or `scene.runCommands` (via explicit param props or math expressions).
 */
export function getBoundWhiteboardParamKeys(scene: WhiteboardVisualScene): Set<string> {
  const bound = new Set<string>();
  const exprs: string[] = [];

  const allCommands: BoardDrawCommand[] = [
    ...scene.layers.flatMap((l) => l.commands),
    ...scene.runCommands,
  ];

  for (const cmd of allCommands) {
    const rec = cmd as Record<string, unknown>;
    for (const prop of [
      'angleParam',
      'scaleParam',
      'paramKey',
      'speedParam',
      'gateParam',
      'intensityParam',
    ]) {
      const val = rec[prop];
      if (typeof val === 'string' && val.trim()) {
        bound.add(val.trim());
      }
    }

    if (cmd.op === 'curve' && typeof cmd.expr === 'string' && cmd.expr.trim()) {
      exprs.push(cmd.expr);
    } else if (cmd.op === 'tangent' && typeof cmd.curveExpr === 'string' && cmd.curveExpr.trim()) {
      exprs.push(cmd.curveExpr);
    } else if (cmd.op === 'motion' && typeof cmd.curveExpr === 'string' && cmd.curveExpr.trim()) {
      exprs.push(cmd.curveExpr);
    }
  }

  if (exprs.length > 0 && Array.isArray(scene.params) && scene.params.length > 0) {
    for (const param of scene.params) {
      if (!param?.key || bound.has(param.key)) continue;
      const re = new RegExp(`\\b${escapeRegExp(param.key)}\\b`);
      if (exprs.some((expr) => re.test(expr))) {
        bound.add(param.key);
      }
    }
  }

  return bound;
}

/**
 * Filters `scene.params` to only parameters actually bound by drawing/animation commands,
 * omitting `params` altogether if none remain.
 */
export function filterBoundWhiteboardParams(scene: WhiteboardVisualScene): WhiteboardVisualScene {
  if (!scene.params || scene.params.length === 0) {
    return scene;
  }
  const boundKeys = getBoundWhiteboardParamKeys(scene);
  const filtered = scene.params.filter((p) => boundKeys.has(p.key));
  if (filtered.length === scene.params.length) {
    return scene;
  }
  const { params: _omitted, ...rest } = scene;
  return filtered.length > 0 ? { ...rest, params: filtered } : rest;
}

// Re-export AccentColor usage check cleanly
export type _EnsureAccentImport = AccentColor;
export type _EnsureFiniteImport = typeof asFiniteNumber;

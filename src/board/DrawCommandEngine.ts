import { applyLabelLayout, computeWhiteboardLabelLayout } from './whiteboardLayout';
import { applyTutorEdit } from './tutorEdits';
import { studentSketchStore } from '../sync/studentSketchStore';

/**
 * Hit boxes of the last frame drawn for each board, so the student's drawing
 * layer can pick a tutor element exactly where it is drawn on the canvas.
 */
export const lastWhiteboardHitBoxes = new Map<string, DrawHitBox[]>();

/** Unrotated centre of each element the student turned (`sceneId:elementId`). */
const turnCentres = new Map<string, [number, number]>();
import type {
  AccentColor,
  BoardDrawCommand,
  BoardShapeKind,
  DrawColor,
  WhiteboardVisualScene,
} from '../shared/types';
import { compileMathExpression } from './DiagramPrimitives';
import { matrixGeometry, matrixNameText, type MatrixCmd } from './matrixGeometry';
import { computeOrbitFrame } from './orbitMotion';

export interface DrawHitBox {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind?: string;
  gateParam?: string;
  dragParam?: {
    key: string;
    kind: 'angle' | 'scale';
    originX: number;
    originY: number;
    baseAngleRad?: number;
    unitPx?: number;
  };
}

export interface WhiteboardFrameState {
  scene: WhiteboardVisualScene;
  params: Record<string, number>;
  layerProgress: number[];
  commandProgress?: Record<string, number>;
  isRunning: boolean;
  timeSec: number;
  uiTimeSec?: number;
  hoveredHitId?: string | null;
  selectedPoint?: { x: number; y: number } | null;
  spotlightRect?: {
    x: number;
    y: number;
    w: number;
    h: number;
    opacity: number;
    note?: string;
    label?: string;
    style?: 'ring' | 'arrow' | 'box' | 'pulse';
    color?: string;
  } | null;
  exitingCommands?: Array<{ cmd: BoardDrawCommand; alpha: number; scale: number }>;
  changeGlowById?: Record<string, number>;
}

export interface WhiteboardFrameResult {
  hitBoxes: DrawHitBox[];
  stylusTip: [number, number] | null;
  activeCaption: string | null;
}

interface ColorSpec {
  stroke: string;
  fill: string;
  text: string;
  glow: string;
}

const DRAW_COLORS: Record<string, ColorSpec> = {
  sky: {
    stroke: '#38BDF8',
    fill: 'rgba(56, 189, 248, 0.14)',
    text: '#E0F2FE',
    glow: 'rgba(56, 189, 248, 0.36)',
  },
  amber: {
    stroke: '#F59E0B',
    fill: 'rgba(245, 158, 11, 0.15)',
    text: '#FEF3C7',
    glow: 'rgba(245, 158, 11, 0.4)',
  },
  emerald: {
    stroke: '#34D399',
    fill: 'rgba(52, 211, 153, 0.14)',
    text: '#D1FAE5',
    glow: 'rgba(52, 211, 153, 0.36)',
  },
  rose: {
    stroke: '#FB7185',
    fill: 'rgba(251, 113, 133, 0.15)',
    text: '#FFE4E6',
    glow: 'rgba(251, 113, 133, 0.36)',
  },
  red: {
    stroke: '#EF4444',
    fill: 'rgba(239, 68, 68, 0.15)',
    text: '#FEE2E2',
    glow: 'rgba(239, 68, 68, 0.38)',
  },
  green: {
    stroke: '#22C55E',
    fill: 'rgba(34, 197, 94, 0.15)',
    text: '#DCFCE7',
    glow: 'rgba(34, 197, 94, 0.36)',
  },
  blue: {
    stroke: '#3B82F6',
    fill: 'rgba(59, 130, 246, 0.15)',
    text: '#DBEAFE',
    glow: 'rgba(59, 130, 246, 0.36)',
  },
  yellow: {
    stroke: '#FACC15',
    fill: 'rgba(250, 204, 21, 0.15)',
    text: '#FEF9C3',
    glow: 'rgba(250, 204, 21, 0.38)',
  },
  purple: {
    stroke: '#A855F7',
    fill: 'rgba(168, 85, 247, 0.15)',
    text: '#F3E8FF',
    glow: 'rgba(168, 85, 247, 0.38)',
  },
  orange: {
    stroke: '#F97316',
    fill: 'rgba(249, 115, 22, 0.15)',
    text: '#FFEDD5',
    glow: 'rgba(249, 115, 22, 0.38)',
  },
  cyan: {
    stroke: '#06B6D4',
    fill: 'rgba(6, 182, 212, 0.15)',
    text: '#CFFAFE',
    glow: 'rgba(6, 182, 212, 0.38)',
  },
  pink: {
    stroke: '#EC4899',
    fill: 'rgba(236, 72, 153, 0.15)',
    text: '#FCE7F3',
    glow: 'rgba(236, 72, 153, 0.38)',
  },
  neon: {
    stroke: '#E879F9',
    fill: 'rgba(232, 121, 249, 0.18)',
    text: '#FAE8FF',
    glow: 'rgba(232, 121, 249, 0.48)',
  },
  slate: {
    stroke: '#94A3B8',
    fill: 'rgba(148, 163, 184, 0.12)',
    text: '#E2E8F0',
    glow: 'rgba(148, 163, 184, 0.25)',
  },
  white: {
    stroke: '#F8FAFC',
    fill: 'rgba(248, 250, 252, 0.1)',
    text: '#F8FAFC',
    glow: 'rgba(248, 250, 252, 0.28)',
  },
};

function getColor(c?: DrawColor | AccentColor | string): ColorSpec {
  if (!c) return DRAW_COLORS.sky;
  if (DRAW_COLORS[c]) return DRAW_COLORS[c];
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(c.trim())) {
    const hex = c.trim();
    return {
      stroke: hex,
      fill: `${hex}26`,
      text: '#F8FAFC',
      glow: `${hex}59`,
    };
  }
  const rgbMatch = c.trim().match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const [, r, g, b] = rgbMatch;
    return {
      stroke: `rgb(${r}, ${g}, ${b})`,
      fill: `rgba(${r}, ${g}, ${b}, 0.16)`,
      text: '#F8FAFC',
      glow: `rgba(${r}, ${g}, ${b}, 0.4)`,
    };
  }
  return DRAW_COLORS.sky;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

interface AxesRecord {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  toPxX: (vx: number) => number;
  toPxY: (vy: number) => number;
}

interface ShapeRecord {
  id: string;
  kind: BoardShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  color: DrawColor;
}

interface MotionOverride {
  dx: number;
  dy: number;
  dAngle: number;
  glowBoost: number;
  /** A callout's pointer tip follows a moving body. */
  pdx?: number;
  pdy?: number;
}

type ArrayCmd = Extract<BoardDrawCommand, { op: 'array' }>;
type FlowCmd = Extract<BoardDrawCommand, { op: 'flow' }>;
type MotionCmd = Extract<BoardDrawCommand, { op: 'motion' }>;

function niceTickStep(min: number, max: number, count = 5): number {
  const span = Math.abs(max - min);
  if (!Number.isFinite(span) || span <= 0) return 1;
  const raw = span / count;
  const pow10 = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / pow10;
  const nice = frac <= 1.5 ? 1 : frac <= 3 ? 2 : frac <= 7 ? 5 : 10;
  return nice * pow10;
}

function formatAxisNum(v: number): string {
  if (Math.abs(v) < 1e-8) return '0';
  if (Math.abs(v) >= 1000 || (Math.abs(v) > 0 && Math.abs(v) < 0.01)) {
    return v.toExponential(1);
  }
  return Number(v.toFixed(2)).toString();
}

function sampleCatmullRom(points: [number, number][], closed: boolean): [number, number][] {
  if (points.length < 3) {
    return closed && points.length >= 2 ? [...points, points[0]] : [...points];
  }
  const pts = closed ? [...points] : [points[0], ...points, points[points.length - 1]];
  const out: [number, number][] = [];
  const segCount = closed ? pts.length : pts.length - 3;
  const stepsPerSeg = 14;

  for (let i = 0; i < segCount; i++) {
    const p0 = closed ? pts[(i - 1 + pts.length) % pts.length] : pts[i];
    const p1 = closed ? pts[i % pts.length] : pts[i + 1];
    const p2 = closed ? pts[(i + 1) % pts.length] : pts[i + 2];
    const p3 = closed ? pts[(i + 2) % pts.length] : pts[i + 3];

    for (let s = 0; s < stepsPerSeg; s++) {
      const t = s / stepsPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  const endPt = closed ? points[0] : points[points.length - 1];
  out.push(endPt);
  return out;
}

function drawPartialPolyline(
  ctx: CanvasRenderingContext2D,
  pts: [number, number][],
  progress: number,
  stroke: string,
  width: number,
  dashed = false,
): [number, number] | null {
  if (progress <= 0 || pts.length < 2) return null;
  const p = clamp(progress, 0, 1);

  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    segLens.push(d);
    total += d;
  }
  if (total <= 0.001) return pts[0];

  let rem = p * total;
  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (dashed) ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);

  let tip: [number, number] = pts[pts.length - 1];
  for (let i = 0; i < segLens.length; i++) {
    const seg = segLens[i];
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    if (rem >= seg) {
      ctx.lineTo(x1, y1);
      rem -= seg;
      tip = [x1, y1];
    } else {
      const r = seg > 0 ? rem / seg : 0;
      const xt = x0 + (x1 - x0) * r;
      const yt = y0 + (y1 - y0) * r;
      ctx.lineTo(xt, yt);
      tip = [xt, yt];
      break;
    }
  }
  ctx.stroke();
  ctx.restore();
  return tip;
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  color: string,
  size = 9,
) {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - size * Math.cos(angle - Math.PI / 6), toY - size * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(toX - size * Math.cos(angle + Math.PI / 6), toY - size * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawPillLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  colorSpec: ColorSpec,
  fontSize = 12,
) {
  if (!text) return;
  ctx.save();
  ctx.font = `600 ${fontSize}px Inter, system-ui, sans-serif`;
  const metrics = ctx.measureText(text);
  const padX = 10;
  const w = metrics.width + padX * 2;
  const h = fontSize + 10;
  drawRoundRect(ctx, cx - w / 2, cy - h / 2, w, h, h / 2);
  ctx.fillStyle = 'rgba(11, 17, 32, 0.92)';
  ctx.fill();
  ctx.strokeStyle = colorSpec.stroke;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = colorSpec.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 0.5);
  ctx.restore();
}

function renderAxes(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'axes' }>,
  p: number,
  axesMap: Map<string, AxesRecord>,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const xMin = Number.isFinite(cmd.xMin) ? cmd.xMin : -5;
  const xMax = Number.isFinite(cmd.xMax) && cmd.xMax > xMin ? cmd.xMax : xMin + 10;
  const yMin = Number.isFinite(cmd.yMin) ? cmd.yMin : -2;
  const yMax = Number.isFinite(cmd.yMax) && cmd.yMax > yMin ? cmd.yMax : yMin + 10;

  const toPxX = (vx: number) => cmd.x + ((vx - xMin) / (xMax - xMin)) * cmd.w;
  const toPxY = (vy: number) => cmd.y + cmd.h - ((vy - yMin) / (yMax - yMin)) * cmd.h;

  axesMap.set(cmd.id, {
    id: cmd.id,
    x: cmd.x,
    y: cmd.y,
    w: cmd.w,
    h: cmd.h,
    xMin,
    xMax,
    yMin,
    yMax,
    toPxX,
    toPxY,
  });

  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || `${cmd.yLabel} vs ${cmd.xLabel}`,
      x: cmd.x,
      y: cmd.y,
      w: cmd.w,
      h: cmd.h,
      kind: 'axes',
    });
  }

  const col = getColor(cmd.color ?? 'slate');
  let tip: [number, number] | null = null;

  // Grid & Ticks fade in during final 30%
  if (p > 0.65) {
    const alpha = clamp((p - 0.65) / 0.35, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    const xStep = niceTickStep(xMin, xMax, 5);
    const yStep = niceTickStep(yMin, yMax, 4);

    ctx.font = '500 11px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#94A3B8';

    for (
      let vx = Math.ceil(xMin / xStep) * xStep;
      vx <= xMax + xStep * 1e-5;
      vx += xStep
    ) {
      const px = toPxX(vx);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, cmd.y);
      ctx.lineTo(px, cmd.y + cmd.h);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(formatAxisNum(vx), px, cmd.y + cmd.h + 6);
    }

    for (
      let vy = Math.ceil(yMin / yStep) * yStep;
      vy <= yMax + yStep * 1e-5;
      vy += yStep
    ) {
      const py = toPxY(vy);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cmd.x, py);
      ctx.lineTo(cmd.x + cmd.w, py);
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatAxisNum(vy), cmd.x - 8, py);
    }
    ctx.restore();
  }

  // Zero-axes if inside range, otherwise bottom/left frame axes
  const axisY = yMin <= 0 && yMax >= 0 ? toPxY(0) : cmd.y + cmd.h;
  const axisX = xMin <= 0 && xMax >= 0 ? toPxX(0) : cmd.x;

  // X-axis stroke
  const xProg = clamp(p / 0.38, 0, 1);
  const xTip = drawPartialPolyline(
    ctx,
    [
      [cmd.x, axisY],
      [cmd.x + cmd.w, axisY],
    ],
    xProg,
    col.stroke,
    2,
  );
  if (xProg < 1 && xTip) tip = xTip;
  if (xProg >= 0.95) {
    drawArrowHead(ctx, cmd.x, axisY, cmd.x + cmd.w + 4, axisY, col.stroke, 8);
  }

  // Y-axis stroke
  if (p > 0.35) {
    const yProg = clamp((p - 0.35) / 0.38, 0, 1);
    const yTip = drawPartialPolyline(
      ctx,
      [
        [axisX, cmd.y + cmd.h],
        [axisX, cmd.y],
      ],
      yProg,
      col.stroke,
      2,
    );
    if (yProg < 1 && yTip) tip = yTip;
    if (yProg >= 0.95) {
      drawArrowHead(ctx, axisX, cmd.y + cmd.h, axisX, cmd.y - 4, col.stroke, 8);
    }
  }

  // Axis labels
  if (p > 0.55) {
    ctx.save();
    ctx.globalAlpha = clamp((p - 0.55) / 0.35, 0, 1);
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.fillStyle = col.text;
    ctx.textAlign = 'center';
    ctx.fillText(cmd.xLabel, cmd.x + cmd.w / 2, cmd.y + cmd.h + 24);
    ctx.save();
    ctx.translate(cmd.x - 36, cmd.y + cmd.h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(cmd.yLabel, 0, 0);
    ctx.restore();
    ctx.restore();
  }

  return tip;
}

function renderCurve(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'curve' }>,
  p: number,
  axesMap: Map<string, AxesRecord>,
  params: Record<string, number>,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const axes = axesMap.get(cmd.axesId) ?? {
    id: cmd.axesId,
    x: 100,
    y: 70,
    w: 760,
    h: 380,
    xMin: -5,
    xMax: 5,
    yMin: -2,
    yMax: 10,
    toPxX: (vx: number) => 100 + ((vx + 5) / 10) * 760,
    toPxY: (vy: number) => 70 + 380 - ((vy + 2) / 12) * 380,
  };

  const col = getColor(cmd.color ?? 'sky');
  const samples = 130;
  const pts: [number, number][] = [];

  if (cmd.expr) {
    const fn = compileMathExpression(cmd.expr);
    for (let i = 0; i <= samples; i++) {
      const vx = axes.xMin + (i / samples) * (axes.xMax - axes.xMin);
      const vy = fn(vx, params);
      if (Number.isFinite(vy)) {
        const py = clamp(axes.toPxY(vy), axes.y - 24, axes.y + axes.h + 24);
        pts.push([axes.toPxX(vx), py]);
      }
    }
  } else if (cmd.points && cmd.points.length > 0) {
    for (const [vx, vy] of cmd.points) {
      if (Number.isFinite(vx) && Number.isFinite(vy)) {
        pts.push([axes.toPxX(vx), axes.toPxY(vy)]);
      }
    }
  }

  if (pts.length < 2) return null;

  ctx.save();
  ctx.beginPath();
  ctx.rect(axes.x - 4, axes.y - 4, axes.w + 8, axes.h + 8);
  ctx.clip();

  const count = Math.max(2, Math.floor(pts.length * clamp(p, 0, 1)));
  const visiblePts = pts.slice(0, count);

  if (cmd.fillUnder && visiblePts.length >= 2) {
    const baseY = axes.toPxY(clamp(0, axes.yMin, axes.yMax));
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(visiblePts[0][0], baseY);
    for (const [px, py] of visiblePts) ctx.lineTo(px, py);
    ctx.lineTo(visiblePts[visiblePts.length - 1][0], baseY);
    ctx.closePath();
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.restore();
  }

  const tip = drawPartialPolyline(
    ctx,
    visiblePts,
    1,
    col.stroke,
    cmd.width ?? 2.8,
    Boolean(cmd.dashed),
  );
  ctx.restore();

  if (p >= 0.88 && cmd.label) {
    const anchor = visiblePts[Math.max(0, Math.floor(visiblePts.length * 0.78))];
    drawPillLabel(ctx, cmd.label, anchor[0], Math.max(axes.y + 18, anchor[1] - 20), col, 11.5);
  }

  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.expr || 'Curve',
      x: axes.x,
      y: axes.y,
      w: axes.w,
      h: axes.h,
      kind: 'curve',
    });
  }

  return p < 1 ? tip : null;
}

function renderTangent(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'tangent' }>,
  p: number,
  axesMap: Map<string, AxesRecord>,
  params: Record<string, number>,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const axes = axesMap.get(cmd.axesId);
  if (!axes) return null;

  const fn = compileMathExpression(cmd.curveExpr);
  const h = Math.max(1e-4, (axes.xMax - axes.xMin) * 1e-3);
  const y0 = fn(cmd.atX, params);
  const yPlus = fn(cmd.atX + h, params);
  const yMinus = fn(cmd.atX - h, params);
  if (!Number.isFinite(y0) || !Number.isFinite(yPlus) || !Number.isFinite(yMinus)) {
    return null;
  }

  const slope = (yPlus - yMinus) / (2 * h);
  const halfSpan = (cmd.span ?? (axes.xMax - axes.xMin) * 0.28) / 2;
  const x1 = cmd.atX - halfSpan;
  const y1 = y0 - slope * halfSpan;
  const x2 = cmd.atX + halfSpan;
  const y2 = y0 + slope * halfSpan;

  const px0 = axes.toPxX(cmd.atX);
  const py0 = axes.toPxY(y0);
  const col = getColor(cmd.color ?? 'amber');

  const tip = drawPartialPolyline(
    ctx,
    [
      [axes.toPxX(x1), axes.toPxY(y1)],
      [axes.toPxX(x2), axes.toPxY(y2)],
    ],
    p,
    col.stroke,
    2.4,
    true,
  );

  // Tangent contact dot
  ctx.save();
  ctx.fillStyle = col.stroke;
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(px0, py0, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  if (p > 0.7 && cmd.showStepArrow) {
    const dir = cmd.showStepArrow === 'right' ? 1 : -1;
    const ax1 = px0 + dir * 12;
    const ax2 = px0 + dir * 56;
    const ay = py0 + 20;
    drawPartialPolyline(ctx, [[ax1, ay], [ax2, ay]], 1, '#34D399', 2.4);
    drawArrowHead(ctx, ax1, ay, ax2, ay, '#34D399', 8);
  }

  if (p > 0.75 && (cmd.slopeLabel || cmd.label)) {
    drawPillLabel(
      ctx,
      cmd.slopeLabel || cmd.label || `slope = ${slope.toFixed(2)}`,
      px0,
      Math.max(24, py0 - 26),
      col,
      11.5,
    );
  }

  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.slopeLabel || 'Tangent',
      x: px0 - 40,
      y: py0 - 30,
      w: 80,
      h: 60,
      kind: 'tangent',
    });
  }

  return p < 1 ? tip : null;
}

function renderPath(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'path' }>,
  p: number,
  pathMap: Map<string, [number, number][]>,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  if (!cmd.points || cmd.points.length < 2) return null;
  const dense = cmd.smooth
    ? sampleCatmullRom(cmd.points, Boolean(cmd.closed))
    : cmd.closed
      ? [...cmd.points, cmd.points[0]]
      : [...cmd.points];

  pathMap.set(cmd.id, dense);

  const col = getColor(cmd.color ?? 'sky');

  if (cmd.closed && cmd.fill && p >= 0.92) {
    ctx.save();
    ctx.globalAlpha = clamp((p - 0.92) / 0.08, 0, 1);
    ctx.fillStyle = cmd.fill;
    ctx.beginPath();
    ctx.moveTo(dense[0][0], dense[0][1]);
    for (let i = 1; i < dense.length; i++) ctx.lineTo(dense[i][0], dense[i][1]);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const tip = drawPartialPolyline(
    ctx,
    dense,
    p,
    col.stroke,
    cmd.width ?? 2.6,
    Boolean(cmd.dashed),
  );

  if (cmd.arrowEnd && p >= 0.95 && dense.length >= 2) {
    const prev = dense[dense.length - 2];
    const last = dense[dense.length - 1];
    drawArrowHead(ctx, prev[0], prev[1], last[0], last[1], col.stroke, 9);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of dense) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  if (cmd.label && p >= 0.8) {
    const mid = dense[Math.floor(dense.length / 2)];
    drawPillLabel(ctx, cmd.label, mid[0], mid[1] - 16, col, 11);
  }

  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.id,
      x: minX - 8,
      y: minY - 8,
      w: Math.max(20, maxX - minX + 16),
      h: Math.max(20, maxY - minY + 16),
      kind: 'path',
    });
  }

  return p < 1 ? tip : null;
}

function renderShape(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'shape' }>,
  p: number,
  params: Record<string, number>,
  timeSec: number,
  motionOverride: MotionOverride | undefined,
  shapeMap: Map<string, ShapeRecord>,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const w = cmd.w ?? (cmd.r ? cmd.r * 2 : 96);
  const h = cmd.h ?? (cmd.r ? cmd.r * 2 : 62);
  const r = cmd.r ?? Math.min(w, h) / 2;
  const cx = cmd.x + (motionOverride?.dx ?? 0);
  const cy = cmd.y + (motionOverride?.dy ?? 0);
  const angle = (cmd.angle ?? 0) + (motionOverride?.dAngle ?? 0);
  const colorKey = cmd.color ?? 'sky';
  const col = getColor(colorKey);

  shapeMap.set(cmd.id, {
    id: cmd.id,
    kind: cmd.kind,
    x: cx,
    y: cy,
    w,
    h,
    r,
    color: colorKey,
  });

  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.text || cmd.kind,
      x: cx - w / 2 - 6,
      y: cy - h / 2 - 6,
      w: w + 12,
      h: h + 12,
      kind: cmd.kind,
      gateParam: cmd.kind === 'switch' ? cmd.gateParam : undefined,
    });
  }

  const gateVal = cmd.gateParam ? (params[cmd.gateParam] ?? 1) : 1;
  const isGatedOn = gateVal > 0.5;
  const intensity = cmd.intensityParam
    ? clamp(params[cmd.intensityParam] ?? 0.75, 0, 1.5)
    : 0.8;

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.15, 0.15, 1);
  ctx.translate(cx, cy);
  if (angle !== 0) ctx.rotate(angle);

  const glowStrength = motionOverride?.glowBoost ?? 0;

  if (cmd.kind === 'battery') {
    // Dark body backing
    drawRoundRect(ctx, -w / 2, -h / 2, w, h, 10);
    ctx.fillStyle = '#0B1222';
    ctx.fill();
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Long thin (+) plate and short thick (-) plate
    ctx.strokeStyle = '#34D399';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-16, -8);
    ctx.lineTo(16, -8);
    ctx.stroke();

    ctx.strokeStyle = '#FB7185';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-10, 8);
    ctx.lineTo(10, 8);
    ctx.stroke();

    // Terminal leads
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, -h / 2);
    ctx.lineTo(0, -8);
    ctx.moveTo(0, 8);
    ctx.lineTo(0, h / 2);
    ctx.stroke();

    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#34D399';
    ctx.fillText('+', 22, -6);
    ctx.fillStyle = '#FB7185';
    ctx.fillText('−', 22, 12);
  } else if (cmd.kind === 'bulb') {
    const lit = isGatedOn && intensity > 0.04;
    const rad = Math.max(22, r);
    const activeGlow = lit ? clamp(intensity + glowStrength * 0.4, 0.2, 1.6) : 0;

    if (activeGlow > 0) {
      const grad = ctx.createRadialGradient(0, -4, 4, 0, -4, rad * 2.2);
      grad.addColorStop(0, `rgba(251, 191, 36, ${0.45 * clamp(activeGlow, 0, 1.2)})`);
      grad.addColorStop(0.55, `rgba(245, 158, 11, ${0.18 * clamp(activeGlow, 0, 1.2)})`);
      grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, -4, rad * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Glass dome
    ctx.beginPath();
    ctx.arc(0, -5, rad * 0.78, Math.PI * 0.82, Math.PI * 0.18, false);
    ctx.lineTo(rad * 0.36, rad * 0.56);
    ctx.lineTo(-rad * 0.36, rad * 0.56);
    ctx.closePath();
    ctx.fillStyle = lit ? 'rgba(251, 191, 36, 0.22)' : 'rgba(30, 41, 59, 0.75)';
    ctx.fill();
    ctx.strokeStyle = lit ? '#FBBF24' : '#64748B';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Base screw socket
    drawRoundRect(ctx, -rad * 0.34, rad * 0.56, rad * 0.68, rad * 0.32, 4);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Coiled filament
    ctx.beginPath();
    ctx.moveTo(-rad * 0.22, rad * 0.45);
    ctx.lineTo(-rad * 0.14, -rad * 0.05);
    ctx.lineTo(-rad * 0.06, -rad * 0.2);
    ctx.lineTo(0, -rad * 0.03);
    ctx.lineTo(rad * 0.06, -rad * 0.2);
    ctx.lineTo(rad * 0.14, -rad * 0.05);
    ctx.lineTo(rad * 0.22, rad * 0.45);
    ctx.strokeStyle = lit ? '#FEF08A' : '#64748B';
    ctx.lineWidth = lit ? 2.4 : 1.6;
    ctx.stroke();
  } else if (cmd.kind === 'neon') {
    const lit = isGatedOn && intensity > 0.04;
    const tw = Math.max(56, w);
    const th = Math.max(24, Math.min(44, h));
    const activeGlow = lit ? clamp(intensity + glowStrength * 0.45, 0.25, 1.6) : 0;

    if (activeGlow > 0) {
      const grad = ctx.createRadialGradient(0, 0, 6, 0, 0, tw * 0.95);
      grad.addColorStop(0, `rgba(232, 121, 249, ${0.46 * clamp(activeGlow, 0, 1.2)})`);
      grad.addColorStop(0.5, `rgba(56, 189, 248, ${0.18 * clamp(activeGlow, 0, 1.2)})`);
      grad.addColorStop(1, 'rgba(232, 121, 249, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, tw * 0.95, th * 1.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Outer glass tube capsule
    drawRoundRect(ctx, -tw / 2, -th / 2, tw, th, th / 2);
    ctx.fillStyle = lit ? 'rgba(232, 121, 249, 0.22)' : 'rgba(30, 41, 59, 0.72)';
    ctx.fill();
    ctx.strokeStyle = lit ? '#E879F9' : '#64748B';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Metallic end caps
    const capW = 9;
    drawRoundRect(ctx, -tw / 2 - 2, -th / 2 + 2, capW, th - 4, 3);
    ctx.fillStyle = '#475569';
    ctx.fill();
    drawRoundRect(ctx, tw / 2 - capW + 2, -th / 2 + 2, capW, th - 4, 3);
    ctx.fill();

    // Inner bright white-pink plasma core
    ctx.beginPath();
    ctx.moveTo(-tw / 2 + 12, 0);
    ctx.lineTo(tw / 2 - 12, 0);
    ctx.strokeStyle = lit ? '#FDF4FF' : '#475569';
    ctx.lineWidth = lit ? 4 : 2;
    ctx.lineCap = 'round';
    ctx.stroke();
  } else if (cmd.kind === 'switch') {
    const hw = w / 2;
    drawRoundRect(ctx, -hw, -h / 2, w, h, 10);
    ctx.fillStyle = 'rgba(11, 18, 34, 0.88)';
    ctx.fill();
    ctx.strokeStyle = isGatedOn ? 'rgba(52, 211, 153, 0.5)' : 'rgba(251, 113, 133, 0.5)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Left & right terminal posts
    const tx1 = -hw * 0.52;
    const tx2 = hw * 0.52;
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.arc(tx1, 4, 4.5, 0, Math.PI * 2);
    ctx.arc(tx2, 4, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Pivoting lever blade
    const liftAngle = isGatedOn ? 0 : -0.58;
    const bladeLen = tx2 - tx1;
    ctx.save();
    ctx.translate(tx1, 4);
    ctx.rotate(liftAngle);
    ctx.strokeStyle = isGatedOn ? '#34D399' : '#FB7185';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(bladeLen, 0);
    ctx.stroke();
    ctx.restore();

    // Interactive state hint
    ctx.font = '700 10.5px Inter, system-ui, sans-serif';
    ctx.fillStyle = isGatedOn ? '#6EE7B7' : '#FDA4AF';
    ctx.textAlign = 'center';
    ctx.fillText(isGatedOn ? 'CLOSED (Click)' : 'OPEN (Click)', 0, -h / 2 + 13);
  } else if (cmd.kind === 'resistor') {
    const hw = w / 2;
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-hw, 0);
    ctx.lineTo(-hw * 0.65, 0);
    const zigs = 6;
    const span = hw * 1.3;
    for (let i = 0; i < zigs; i++) {
      const zx = -hw * 0.65 + ((i + 0.5) / zigs) * span;
      const zy = i % 2 === 0 ? -12 : 12;
      ctx.lineTo(zx, zy);
    }
    ctx.lineTo(hw * 0.65, 0);
    ctx.lineTo(hw, 0);
    ctx.stroke();
  } else if (cmd.kind === 'capacitor') {
    const hw = w / 2;
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-hw, 0);
    ctx.lineTo(-8, 0);
    ctx.moveTo(8, 0);
    ctx.lineTo(hw, 0);
    ctx.stroke();

    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-8, -h * 0.42);
    ctx.lineTo(-8, h * 0.42);
    ctx.moveTo(8, -h * 0.42);
    ctx.lineTo(8, h * 0.42);
    ctx.stroke();
  } else if (cmd.kind === 'lens') {
    ctx.beginPath();
    ctx.moveTo(0, -h / 2);
    ctx.quadraticCurveTo(w * 0.48, 0, 0, h / 2);
    ctx.quadraticCurveTo(-w * 0.48, 0, 0, -h / 2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.fill();
    ctx.strokeStyle = '#7DD3FC';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Optical axis
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-w * 0.9, 0);
    ctx.lineTo(w * 0.9, 0);
    ctx.stroke();
    ctx.restore();
  } else if (cmd.kind === 'gear') {
    const teeth = 10;
    const outerR = Math.max(22, r);
    const innerR = outerR * 0.76;
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
      const a0 = (i / teeth) * Math.PI * 2;
      const a1 = ((i + 0.35) / teeth) * Math.PI * 2;
      const a2 = ((i + 0.5) / teeth) * Math.PI * 2;
      const a3 = ((i + 0.85) / teeth) * Math.PI * 2;
      if (i === 0) ctx.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      else ctx.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
      ctx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      ctx.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
    }
    ctx.closePath();
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, outerR * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.stroke();
  } else if (cmd.kind === 'wave') {
    const hw = w / 2;
    const amp = (h * 0.34) * clamp(intensity, 0.25, 1.25);
    const freq = 2.6;
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const t = i / 48;
      const wx = -hw + t * w;
      const wy = Math.sin(t * Math.PI * 2 * freq - timeSec * 4) * amp;
      if (i === 0) ctx.moveTo(wx, wy);
      else ctx.lineTo(wx, wy);
    }
    ctx.stroke();
  } else if (cmd.kind === 'tank') {
    const hw = w / 2;
    const hh = h / 2;
    const level = clamp(intensity, 0.1, 0.95);
    const liquidH = h * level;

    ctx.save();
    drawRoundRect(ctx, -hw, -hh, w, h, 8);
    ctx.clip();

    ctx.fillStyle = 'rgba(11, 18, 34, 0.9)';
    ctx.fillRect(-hw, -hh, w, h);

    // Animated water surface
    ctx.beginPath();
    ctx.moveTo(-hw, hh);
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const lx = -hw + t * w;
      const ly = hh - liquidH + Math.sin(t * Math.PI * 3 + timeSec * 3.5) * 3;
      ctx.lineTo(lx, ly);
    }
    ctx.lineTo(hw, hh);
    ctx.closePath();
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();

    drawRoundRect(ctx, -hw, -hh, w, h, 8);
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  } else if (cmd.kind === 'piston') {
    const hw = w / 2;
    const hh = h / 2;
    drawRoundRect(ctx, -hw, -hh, w, h, 8);
    ctx.fillStyle = '#0B1222';
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2;
    ctx.stroke();

    const offset = Math.sin(timeSec * 3.2) * (hh * 0.42);
    // Piston head
    drawRoundRect(ctx, -hw + 6, offset - 8, w - 12, 16, 4);
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Rod
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, offset + 8);
    ctx.lineTo(0, hh + 14);
    ctx.stroke();
  } else if (cmd.kind === 'circle') {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2 * clamp(p, 0, 1));
    if (p >= 0.9) {
      ctx.fillStyle = col.fill;
      ctx.fill();
    }
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  } else if (cmd.kind === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2 * clamp(p, 0, 1));
    if (p >= 0.9) {
      ctx.fillStyle = col.fill;
      ctx.fill();
    }
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  } else {
    // 'rect' | 'pill'
    if (cmd.filled) {
      // A solid cell (a pixel on a grid): full colour, crisp edge.
      drawRoundRect(ctx, -w / 2, -h / 2, w, h, cmd.kind === 'pill' ? h / 2 : Math.min(3, w / 6));
      ctx.fillStyle = col.stroke;
      ctx.globalAlpha *= 0.85;
      ctx.fill();
      ctx.globalAlpha /= 0.85;
      ctx.strokeStyle = '#0B1222';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      const rad = cmd.kind === 'pill' ? h / 2 : 10;
      drawRoundRect(ctx, -w / 2, -h / 2, w, h, rad);
      ctx.fillStyle = '#0B1222';
      ctx.fill();
      ctx.fillStyle = col.fill;
      ctx.fill();
      ctx.strokeStyle = col.stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // Labels & subtext
  if (p > 0.55) {
    const labelText = cmd.text || '';
    const subText = cmd.subtext || '';
    const isIconShape =
      cmd.kind === 'battery' ||
      cmd.kind === 'bulb' ||
      cmd.kind === 'neon' ||
      cmd.kind === 'switch' ||
      cmd.kind === 'resistor' ||
      cmd.kind === 'capacitor' ||
      cmd.kind === 'lens' ||
      cmd.kind === 'gear' ||
      cmd.kind === 'wave' ||
      cmd.kind === 'tank' ||
      cmd.kind === 'piston';

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (isIconShape) {
      const bottomY = h / 2 + 16;
      if (labelText) {
        ctx.font = '600 12px Inter, system-ui, sans-serif';
        ctx.fillStyle = col.text;
        ctx.fillText(labelText, 0, bottomY);
      }
      if (subText) {
        ctx.font = '500 10.5px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#94A3B8';
        ctx.fillText(subText, 0, bottomY + 14);
      }
    } else {
      if (labelText) {
        ctx.font = '600 13px Inter, system-ui, sans-serif';
        ctx.fillStyle = col.text;
        ctx.fillText(labelText, 0, subText ? -8 : 0);
      }
      if (subText) {
        ctx.font = '500 11px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#94A3B8';
        ctx.fillText(subText, 0, 10);
      }
    }
  }

  ctx.restore();
  return p < 1 ? [cx + w / 2, cy] : null;
}

function renderArray(
  ctx: CanvasRenderingContext2D,
  cmd: ArrayCmd,
  p: number,
  overrideState:
    | { low: number; mid: number; high: number; eliminated?: number[] }
    | undefined,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const cellW = cmd.cellW ?? 52;
  const cellH = cmd.cellH ?? 44;
  const gap = 6;
  const n = cmd.values.length;
  if (n === 0) return null;

  const visibleCells = Math.max(1, Math.ceil(n * clamp(p, 0, 1)));
  const eliminatedSet = new Set(overrideState?.eliminated ?? cmd.eliminatedIndices ?? []);
  const highlightSet = new Set(cmd.highlightIndices ?? []);
  if (overrideState) {
    highlightSet.add(overrideState.mid);
  }

  const pointers = overrideState
    ? [
        { index: overrideState.low, name: 'low', color: 'sky' as AccentColor },
        { index: overrideState.mid, name: 'mid', color: 'amber' as AccentColor },
        { index: overrideState.high, name: 'high', color: 'emerald' as AccentColor },
      ]
    : cmd.pointers ?? [];

  let tip: [number, number] | null = null;
  for (let i = 0; i < visibleCells; i++) {
    const cx = cmd.x + i * (cellW + gap);
    const cy = cmd.y;
    const isElim = eliminatedSet.has(i);
    const isHi = highlightSet.has(i);
    const cellCol = isHi ? getColor('amber') : getColor(cmd.color ?? 'sky');

    ctx.save();
    ctx.globalAlpha = isElim ? 0.32 : 1;
    drawRoundRect(ctx, cx, cy, cellW, cellH, 8);
    ctx.fillStyle = isHi ? 'rgba(245, 158, 11, 0.18)' : '#0B1222';
    ctx.fill();
    ctx.strokeStyle = isHi ? '#F59E0B' : isElim ? '#334155' : cellCol.stroke;
    ctx.lineWidth = isHi ? 2.4 : 1.6;
    ctx.stroke();

    // Cell value
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillStyle = isHi ? '#FEF3C7' : '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(cmd.values[i]), cx + cellW / 2, cy + cellH / 2);

    // Index below
    ctx.font = '500 10.5px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.fillText(String(i), cx + cellW / 2, cy + cellH + 13);
    ctx.restore();

    tip = [cx + cellW, cy + cellH / 2];
  }

  // Pointers above cells
  if (p > 0.75) {
    const laneOffsetByIdx = new Map<number, number>();
    for (const ptr of pointers) {
      if (ptr.index < 0 || ptr.index >= n) continue;
      const lane = laneOffsetByIdx.get(ptr.index) ?? 0;
      laneOffsetByIdx.set(ptr.index, lane + 1);

      const px = cmd.x + ptr.index * (cellW + gap) + cellW / 2;
      const py = cmd.y - 16 - lane * 22;
      const pCol = getColor(ptr.color ?? 'amber');
      drawPillLabel(ctx, ptr.name, px, py - 8, pCol, 10.5);
      if (lane === 0) {
        drawArrowHead(ctx, px, py + 2, px, cmd.y - 3, pCol.stroke, 6);
      }
    }
  }

  const totalW = n * cellW + Math.max(0, n - 1) * gap;
  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || 'Array',
      x: cmd.x - 6,
      y: cmd.y - 26,
      w: totalW + 12,
      h: cellH + 46,
      kind: 'array',
    });
  }

  return p < 1 ? tip : null;
}

/**
 * A matrix as it is written on paper: values in a grid between square
 * brackets, an optional "A =" in front, and highlighted rows / columns / cells
 * (row i of A times column j of B gives cell (i, j) of C).
 */
function renderMatrix(
  ctx: CanvasRenderingContext2D,
  cmd: MatrixCmd,
  p: number,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const g = matrixGeometry(cmd);
  const col = getColor(cmd.color ?? 'sky');
  const total = g.nRows * g.nCols;
  const visible = Math.max(1, Math.ceil(total * clamp(p, 0, 1)));
  const gridW = g.nCols * g.cellW;
  const right = g.bracketRight;

  ctx.save();
  // Name: "A ="
  const nameText = matrixNameText(cmd);
  if (nameText) {
    ctx.font = '600 18px Georgia, "Times New Roman", serif';
    ctx.fillStyle = col.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(nameText, cmd.x, g.gridY + g.h / 2);
  }

  // Highlights under the values.
  const hiRows = new Set(cmd.highlightRows ?? []);
  const hiCols = new Set(cmd.highlightCols ?? []);
  for (const r of hiRows) {
    if (r < 0 || r >= g.nRows) continue;
    drawRoundRect(ctx, g.gridX + 2, g.gridY + r * g.cellH + 3, gridW - 4, g.cellH - 6, 7);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.20)';
    ctx.fill();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  for (const c of hiCols) {
    if (c < 0 || c >= g.nCols) continue;
    drawRoundRect(ctx, g.gridX + c * g.cellW + 3, g.gridY + 2, g.cellW - 6, g.h - 4, 7);
    ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
    ctx.fill();
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  for (const [r, c] of cmd.highlightCells ?? []) {
    if (r < 0 || r >= g.nRows || c < 0 || c >= g.nCols) continue;
    drawRoundRect(ctx, g.gridX + c * g.cellW + 4, g.gridY + r * g.cellH + 4, g.cellW - 8, g.cellH - 8, 6);
    ctx.fillStyle = 'rgba(244, 63, 94, 0.18)';
    ctx.fill();
    ctx.strokeStyle = '#FB7185';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Square brackets.
  const top = g.gridY - 3;
  const bottom = g.gridY + g.h + 3;
  ctx.strokeStyle = col.stroke;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(g.bracketX + 8, top);
  ctx.lineTo(g.bracketX, top);
  ctx.lineTo(g.bracketX, bottom);
  ctx.lineTo(g.bracketX + 8, bottom);
  ctx.moveTo(right - 8, top);
  ctx.lineTo(right, top);
  ctx.lineTo(right, bottom);
  ctx.lineTo(right - 8, bottom);
  ctx.stroke();

  // Values, row by row as it draws.
  ctx.font = '700 16px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let tip: [number, number] | null = null;
  let k = 0;
  for (let r = 0; r < g.nRows; r++) {
    for (let c = 0; c < g.nCols; c++) {
      if (k++ >= visible) break;
      const v = cmd.rows[r]?.[c];
      if (v === undefined || v === null) continue;
      const cx = g.gridX + c * g.cellW + g.cellW / 2;
      const cy = g.gridY + r * g.cellH + g.cellH / 2;
      const isHi = hiRows.has(r) || hiCols.has(c);
      ctx.fillStyle = isHi ? '#FEF3C7' : '#F8FAFC';
      ctx.fillText(String(v), cx, cy);
      tip = [cx + g.cellW / 2, cy];
    }
  }

  // Operator after the brackets ("×", "="), centred in its gap.
  if (cmd.after && p >= 1) {
    ctx.font = '600 24px Georgia, "Times New Roman", serif';
    ctx.fillStyle = '#E2E8F0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cmd.after, right + g.afterW / 2, g.gridY + g.h / 2);
  }
  ctx.restore();

  if (p >= 0.45) {
    const name = cmd.name ?? cmd.label ?? 'Matrix';
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || (cmd.name ? `Matrix ${cmd.name}` : 'Matrix'),
      x: cmd.x - 4,
      y: g.gridY - 6,
      w: g.w - g.afterW + 8,
      h: g.h + 12,
      kind: 'matrix',
    });
    // Rows, columns and cells, so `annotate` can box "row 1 of A" /
    // "column 1 of B" / "cell (1,1) of C" (ids "<id>:row0", "<id>:col0", "<id>:cell0,0").
    for (let r = 0; r < g.nRows; r++) {
      hitBoxes.push({
        id: `${cmd.id}:row${r}`,
        label: `${name} row ${r + 1}`,
        x: g.gridX,
        y: g.gridY + r * g.cellH,
        w: gridW,
        h: g.cellH,
        kind: 'matrix-part',
      });
    }
    for (let c = 0; c < g.nCols; c++) {
      hitBoxes.push({
        id: `${cmd.id}:col${c}`,
        label: `${name} column ${c + 1}`,
        x: g.gridX + c * g.cellW,
        y: g.gridY,
        w: g.cellW,
        h: g.h,
        kind: 'matrix-part',
      });
      for (let r = 0; r < g.nRows; r++) {
        hitBoxes.push({
          id: `${cmd.id}:cell${r},${c}`,
          label: `${name} row ${r + 1} column ${c + 1}`,
          x: g.gridX + c * g.cellW,
          y: g.gridY + r * g.cellH,
          w: g.cellW,
          h: g.cellH,
          kind: 'matrix-part',
        });
      }
    }
  }
  return p < 1 ? tip : null;
}

function renderVector(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'vector' }>,
  p: number,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const col = getColor(cmd.color ?? 'emerald');
  const tip = drawPartialPolyline(
    ctx,
    [
      [cmd.x1, cmd.y1],
      [cmd.x2, cmd.y2],
    ],
    p,
    col.stroke,
    cmd.width ?? 2.8,
  );
  if (p >= 0.92) {
    drawArrowHead(ctx, cmd.x1, cmd.y1, cmd.x2, cmd.y2, col.stroke, 9);
  }
  if (p >= 0.8 && cmd.text) {
    drawPillLabel(ctx, cmd.text, (cmd.x1 + cmd.x2) / 2, (cmd.y1 + cmd.y2) / 2 - 14, col, 11.5);
  }
  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.text || 'Vector',
      x: Math.min(cmd.x1, cmd.x2) - 10,
      y: Math.min(cmd.y1, cmd.y2) - 10,
      w: Math.max(24, Math.abs(cmd.x2 - cmd.x1) + 20),
      h: Math.max(24, Math.abs(cmd.y2 - cmd.y1) + 20),
      kind: 'vector',
    });
  }
  return p < 1 ? tip : null;
}

function renderEquationCmd(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'equation' }>,
  p: number,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const col = getColor(cmd.color ?? 'sky');
  const text = cmd.text;
  const visibleLen = Math.max(1, Math.floor(text.length * clamp(p, 0, 1)));
  const shown = text.slice(0, visibleLen);

  ctx.save();
  ctx.font = '600 17px Georgia, "Times New Roman", serif';
  const fullW = Math.max(120, ctx.measureText(text).width + 32);
  const boxH = cmd.caption ? 62 : 42;
  const bx = clamp(cmd.x - fullW / 2, 16, 944 - fullW);
  const by = clamp(cmd.y - boxH / 2, 16, 524 - boxH);

  drawRoundRect(ctx, bx, by, fullW, boxH, 10);
  ctx.fillStyle = 'rgba(11, 18, 34, 0.92)';
  ctx.fill();
  ctx.strokeStyle = col.stroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(shown, bx + fullW / 2, by + (cmd.caption ? 20 : boxH / 2));

  if (cmd.highlightText && p >= 0.95) {
    const idx = text.indexOf(cmd.highlightText);
    if (idx !== -1) {
      const beforeW = ctx.measureText(text.slice(0, idx)).width;
      const hiW = ctx.measureText(cmd.highlightText).width;
      const totalTextW = ctx.measureText(text).width;
      const startX = bx + fullW / 2 - totalTextW / 2 + beforeW;
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(startX, by + (cmd.caption ? 31 : boxH / 2 + 11));
      ctx.lineTo(startX + hiW, by + (cmd.caption ? 31 : boxH / 2 + 11));
      ctx.stroke();
    }
  }

  if (cmd.caption && p > 0.75) {
    ctx.font = '500 11.5px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#94A3B8';
    ctx.fillText(cmd.caption, bx + fullW / 2, by + 44);
  }
  ctx.restore();

  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.text,
      x: bx,
      y: by,
      w: fullW,
      h: boxH,
      kind: 'equation',
    });
  }

  return p < 1 ? [bx + (fullW * visibleLen) / Math.max(1, text.length), by + 20] : null;
}

function renderCallout(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'callout' }>,
  p: number,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const col = getColor(cmd.color ?? 'amber');
  let tip: [number, number] | null = null;

  // An edit can leave `null` here ("no pointer"): only real numbers draw a line.
  if (Number.isFinite(cmd.targetX) && Number.isFinite(cmd.targetY) && cmd.targetX !== undefined && cmd.targetY !== undefined) {
    tip = drawPartialPolyline(
      ctx,
      [
        [cmd.x, cmd.y],
        [cmd.targetX, cmd.targetY],
      ],
      clamp(p * 1.4, 0, 1),
      col.stroke,
      1.8,
      true,
    );
    if (p > 0.65) {
      ctx.save();
      ctx.fillStyle = col.stroke;
      ctx.beginPath();
      ctx.arc(cmd.targetX, cmd.targetY, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  if (p > 0.3) {
    ctx.save();
    ctx.globalAlpha = clamp((p - 0.3) / 0.4, 0, 1);
    drawPillLabel(ctx, cmd.text, cmd.x, cmd.y, col, 12);
    ctx.restore();
  }

  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.text,
      x: cmd.x - 80,
      y: cmd.y - 18,
      w: 160,
      h: 36,
      kind: 'callout',
    });
  }

  return p < 1 ? tip : null;
}

function renderAnnotate(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'annotate' }>,
  p: number,
  shapeMap: Map<string, ShapeRecord>,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const targetShape = shapeMap.get(cmd.targetId);
  const targetBox = hitBoxes.find((b) => b.id === cmd.targetId);
  if (!targetShape && !targetBox) return null;
  const bx = targetShape ? targetShape.x - targetShape.w / 2 : targetBox!.x;
  const by = targetShape ? targetShape.y - targetShape.h / 2 : targetBox!.y;
  const bw = targetShape ? targetShape.w : targetBox!.w;
  const bh = targetShape ? targetShape.h : targetBox!.h;
  const col = getColor(cmd.color ?? 'amber');

  let tip: [number, number] | null = null;
  if (cmd.style === 'underline') {
    tip = drawPartialPolyline(
      ctx,
      [
        [bx - 4, by + bh + 6],
        [bx + bw + 4, by + bh + 6],
      ],
      p,
      col.stroke,
      3,
    );
  } else if (cmd.style === 'box') {
    tip = drawPartialPolyline(
      ctx,
      [
        [bx - 8, by - 8],
        [bx + bw + 8, by - 8],
        [bx + bw + 8, by + bh + 8],
        [bx - 8, by + bh + 8],
        [bx - 8, by - 8],
      ],
      p,
      col.stroke,
      2.6,
      true,
    );
  } else {
    // Hand-drawn ellipse circle
    const cx = bx + bw / 2;
    const cy = by + bh / 2;
    const rx = bw * 0.64;
    const ry = bh * 0.68;
    const pts: [number, number][] = [];
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
    }
    tip = drawPartialPolyline(ctx, pts, p, col.stroke, 2.8);
  }

  if (cmd.note && p > 0.75) {
    drawPillLabel(ctx, cmd.note, bx + bw / 2, Math.max(22, by - 22), col, 11.5);
  }

  return p < 1 ? tip : null;
}

function fmtNum(v: number): string {
  const clean = Math.abs(v) < 0.05 ? 0 : Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : Number(v.toFixed(1));
  return Object.is(clean, -0) ? '0' : String(clean);
}

function fmtCoord(x: number, y: number): string {
  return `(${fmtNum(x)}, ${fmtNum(y)})`;
}

function rotateMathPt(pt: [number, number], deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [pt[0] * c - pt[1] * s, pt[0] * s + pt[1] * c];
}

function renderArc(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'arc' }>,
  p: number,
  hitBoxes: DrawHitBox[],
): [number, number] | null {
  const col = getColor(cmd.color ?? 'sky');
  const startRad = (-cmd.startDeg * Math.PI) / 180;
  const endRad = (-cmd.endDeg * Math.PI) / 180;
  const deltaRad = endRad - startRad;
  const curEndRad = startRad + deltaRad * clamp(p, 0, 1);
  const anticlockwise = cmd.endDeg >= cmd.startDeg;

  ctx.save();
  ctx.strokeStyle = col.stroke;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  if (cmd.dashed) ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.arc(cmd.cx, cmd.cy, cmd.r, startRad, curEndRad, anticlockwise);
  ctx.stroke();
  ctx.setLineDash([]);

  const ex = cmd.cx + cmd.r * Math.cos(curEndRad);
  const ey = cmd.cy + cmd.r * Math.sin(curEndRad);
  if (cmd.arrowEnd !== false && p >= 0.85) {
    const eps = anticlockwise ? 0.08 : -0.08;
    const tx = cmd.cx + cmd.r * Math.cos(curEndRad + eps);
    const ty = cmd.cy + cmd.r * Math.sin(curEndRad + eps);
    drawArrowHead(ctx, tx, ty, ex, ey, col.stroke, 8);
  }

  if (cmd.badgeText && p >= 0.55) {
    const midRad = startRad + deltaRad * 0.5;
    const br = cmd.r + 22;
    drawPillLabel(
      ctx,
      cmd.badgeText,
      cmd.cx + br * Math.cos(midRad),
      cmd.cy + br * Math.sin(midRad),
      col,
      12,
    );
  }
  ctx.restore();

  if (p >= 0.45) {
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.badgeText || 'Arc',
      x: cmd.cx - cmd.r,
      y: cmd.cy - cmd.r,
      w: cmd.r * 2,
      h: cmd.r * 2,
      kind: 'arc',
    });
  }

  return p < 1 ? [ex, ey] : null;
}

function drawLabeledPolygon(
  ctx: CanvasRenderingContext2D,
  ptsPx: [number, number][],
  strokeColor: string,
  fillColor: string,
  anchorLabel: string,
  labelOffset: [number, number],
  alpha: number,
) {
  if (ptsPx.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(ptsPx[0][0], ptsPx[0][1]);
  for (let i = 1; i < ptsPx.length; i++) {
    ctx.lineTo(ptsPx[i][0], ptsPx[i][1]);
  }
  if (ptsPx.length >= 3) {
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();
  }
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  for (let i = 0; i < ptsPx.length; i++) {
    ctx.beginPath();
    ctx.arc(ptsPx[i][0], ptsPx[i][1], i === 0 ? 5.2 : 3.4, 0, Math.PI * 2);
    ctx.fillStyle = strokeColor;
    ctx.fill();
  }

  ctx.font = '700 15px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(anchorLabel, ptsPx[0][0] + labelOffset[0], ptsPx[0][1] + labelOffset[1]);
  ctx.restore();
}

function drawStepTransitionRow(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  y: number,
  fromText: string,
  opText: string,
  toText: string,
  highlightTo: boolean,
) {
  ctx.save();
  ctx.font = '600 16px Georgia, "Times New Roman", serif';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#E2E8F0';
  ctx.textAlign = 'right';
  ctx.fillText(fromText, centerX - 38, y);

  ctx.fillStyle = highlightTo ? '#6EE7B7' : '#F8FAFC';
  ctx.textAlign = 'left';
  ctx.fillText(toText, centerX + 38, y);

  // Horizontal arrow between coordinates
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(centerX - 28, y + 2);
  ctx.lineTo(centerX + 26, y + 2);
  ctx.stroke();
  drawArrowHead(ctx, centerX + 16, y + 2, centerX + 30, y + 2, '#94A3B8', 7);

  ctx.font = '600 13px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#CBD5E1';
  ctx.textAlign = 'center';
  ctx.fillText(opText, centerX, y - 13);
  ctx.restore();
}

function renderTransformViz(
  ctx: CanvasRenderingContext2D,
  cmd: Extract<BoardDrawCommand, { op: 'transform_viz' }>,
  p: number,
  axesMap: Map<string, AxesRecord>,
  params: Record<string, number>,
  hitBoxes: DrawHitBox[],
  isRunning = false,
  timeSec = 0,
): { tip: [number, number] | null; dynamicCaption?: string } {
  const axes = axesMap.get(cmd.axesId);
  if (!axes) return { tip: null };

  const stage = cmd.stage ?? 'full';
  const ox = axes.toPxX(0);
  const oy = axes.toPxY(0);
  const angleDeg = cmd.angleParam ? (params[cmd.angleParam] ?? cmd.angleDeg ?? 90) : (cmd.angleDeg ?? 90);
  const scaleVal = cmd.scaleParam ? (params[cmd.scaleParam] ?? cmd.scaleVal ?? 3) : (cmd.scaleVal ?? 3);

  const drawOriginDot = () => {
    ctx.save();
    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath();
    ctx.arc(ox, oy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('O', ox - 10, oy + 7);
    ctx.restore();
  };

  if (cmd.order === 'rotate_only') {
    const shape =
      cmd.shapePoints && cmd.shapePoints.length >= 2
        ? cmd.shapePoints
        : ([
            [2, 1],
            [5, 1],
            [4, 3],
          ] as [number, number][]);

    const origPx = shape.map(([mx, my]) => [axes.toPxX(mx), axes.toPxY(my)] as [number, number]);
    const rPx = Math.hypot(origPx[0][0] - ox, origPx[0][1] - oy);
    const baseAngleRad = Math.atan2(origPx[0][1] - oy, origPx[0][0] - ox);

    if (stage === 'setup') {
      const setupCol =
        cmd.color && cmd.color !== 'emerald' ? getColor(cmd.color) : getColor('emerald');
      const speakP = clamp(p / 0.85, 0, 1);
      ctx.save();
      ctx.strokeStyle = setupCol.stroke;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + (origPx[0][0] - ox) * speakP, oy + (origPx[0][1] - oy) * speakP);
      ctx.stroke();
      ctx.restore();

      drawLabeledPolygon(
        ctx,
        origPx,
        setupCol.stroke,
        setupCol.fill,
        'A',
        [14, 8],
        speakP,
      );
      drawOriginDot();

      if (p >= 0.35) {
        hitBoxes.push({
          id: 'rot-origin',
          label: 'Origin O (0,0)',
          x: ox - 20,
          y: oy - 20,
          w: 40,
          h: 40,
          kind: 'point',
        });
        const xs = origPx.map((pt) => pt[0]);
        const ys = origPx.map((pt) => pt[1]);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        hitBoxes.push({
          id: 'rot-shape-a',
          label: 'Original shape A',
          x: minX - 12,
          y: minY - 12,
          w: maxX - minX + 24,
          h: maxY - minY + 24,
          kind: 'shape',
        });
      }
      if (p >= 0.45) {
        hitBoxes.push({
          id: cmd.id,
          label: cmd.label || 'Original Shape A & Origin O',
          x: axes.x,
          y: axes.y,
          w: axes.w,
          h: axes.h,
          kind: 'transform_viz',
        });
      }
      return { tip: p < 1 ? origPx[0] : null };
    }

    if (stage === 'orbit') {
      const hasCustomOrbitColor = Boolean(cmd.color && cmd.color !== 'slate');
      const orbitCol = hasCustomOrbitColor ? getColor(cmd.color) : null;
      const endAngle = Math.PI * 2 * clamp(p, 0, 1);
      ctx.save();
      ctx.strokeStyle = orbitCol ? orbitCol.stroke : 'rgba(148, 163, 184, 0.42)';
      ctx.lineWidth = orbitCol ? 2.2 : 1.6;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(ox, oy, rPx, 0, endAngle);
      ctx.stroke();
      ctx.setLineDash([]);

      if (p > 0.5) {
        ctx.globalAlpha = clamp((p - 0.5) / 0.35, 0, 1);
        const mx = (ox + origPx[0][0]) / 2;
        const my = (oy + origPx[0][1]) / 2;
        ctx.font = '700 13px Inter, system-ui, sans-serif';
        ctx.fillStyle = orbitCol ? orbitCol.stroke : '#6EE7B7';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('d', mx - 8, my - 4);
      }
      ctx.restore();

      if (p >= 0.45) {
        hitBoxes.push({
          id: 'rot-orbit',
          label: 'Fixed distance d circle',
          x: ox - rPx - 8,
          y: oy - rPx - 8,
          w: rPx * 2 + 16,
          h: rPx * 2 + 16,
          kind: 'arc',
        });
      }

      const tipPt: [number, number] = [
        ox + rPx * Math.cos(endAngle),
        oy + rPx * Math.sin(endAngle),
      ];
      return { tip: p < 1 ? tipPt : null };
    }

    // stage === 'sweep' or 'full'
    const sweepT = stage === 'full' ? (p < 0.3 ? 0 : clamp((p - 0.3) / 0.65, 0, 1)) : clamp(p, 0, 1);
    const activeDeg = angleDeg * sweepT;
    const rotMath = shape.map((pt) => rotateMathPt(pt, activeDeg));
    const rotPx = rotMath.map(([mx, my]) => [axes.toPxX(mx), axes.toPxY(my)] as [number, number]);
    const rotAngleRad = baseAngleRad - (activeDeg * Math.PI) / 180;

    if (stage === 'full') {
      if (p > 0.15) {
        ctx.save();
        ctx.globalAlpha = clamp((p - 0.15) / 0.25, 0, 1);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(ox, oy, rPx, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(origPx[0][0], origPx[0][1]);
        ctx.stroke();
        ctx.restore();
      }

      drawLabeledPolygon(
        ctx,
        origPx,
        '#34D399',
        'rgba(52, 211, 153, 0.18)',
        'A',
        [14, 8],
        clamp(p / 0.35, 0, 1),
      );
    }

    if (sweepT > 0.02) {
      const sweepCol = cmd.color && cmd.color !== 'sky' ? getColor(cmd.color) : getColor('sky');
      ctx.save();
      ctx.strokeStyle = sweepCol.stroke;
      ctx.globalAlpha = 0.78;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(rotPx[0][0], rotPx[0][1]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // Angle arc + bright degree pill badge
      if (Math.abs(activeDeg) > 2) {
        const arcR = Math.max(36, rPx * 0.56);
        ctx.strokeStyle = sweepCol.stroke;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(ox, oy, arcR, baseAngleRad, rotAngleRad, activeDeg > 0);
        ctx.stroke();

        const midRad = baseAngleRad - ((activeDeg * 0.5) * Math.PI) / 180;
        const badgeDist = rPx + 24;
        const bx = ox + badgeDist * Math.cos(midRad);
        const by = oy + badgeDist * Math.sin(midRad);
        const label = `${Math.round(activeDeg)}°`;
        ctx.font = '700 13px Inter, system-ui, sans-serif';
        const bw = ctx.measureText(label).width + 20;
        drawRoundRect(ctx, bx - bw / 2, by - 14, bw, 28, 14);
        ctx.fillStyle = cmd.color && cmd.color !== 'sky' ? sweepCol.stroke : '#0284C7';
        ctx.fill();
        ctx.strokeStyle = sweepCol.text;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx, by + 0.5);
      }
      ctx.restore();

      drawLabeledPolygon(
        ctx,
        rotPx,
        sweepCol.stroke,
        sweepCol.fill,
        "A'",
        [-14, -10],
        1,
      );
    }

    // Subtle glowing sky-blue orbit tracer when full animation is running (calm 6.0s ease-in-out)
    if (isRunning && p >= 1 && Math.abs(angleDeg) > 2) {
      const cycleT = (timeSec % 6.0) / 6.0;
      const rawU = clamp(cycleT / 0.78, 0, 1);
      const moveT = rawU < 0.5 ? 2 * rawU * rawU : 1 - Math.pow(-2 * rawU + 2, 2) / 2;
      const tracerDeg = angleDeg * moveT;
      const tracerRad = baseAngleRad - (tracerDeg * Math.PI) / 180;
      const tx = ox + rPx * Math.cos(tracerRad);
      const ty = oy + rPx * Math.sin(tracerRad);
      ctx.save();
      ctx.beginPath();
      ctx.arc(tx, ty, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(tx, ty, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#7DD3FC';
      ctx.fill();
      ctx.restore();
    }

    // Subtle tactile outer halo ring around rotated vertex A' for direct dragging
    if (cmd.angleParam && p >= 1) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(rotPx[0][0], rotPx[0][1], 14, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.restore();
    }

    drawOriginDot();

    if (p >= 0.45) {
      if (stage === 'full') {
        hitBoxes.push({
          id: 'rot-origin',
          label: 'Origin O (0,0)',
          x: ox - 20,
          y: oy - 20,
          w: 40,
          h: 40,
          kind: 'point',
        });
        const oxs = origPx.map((pt) => pt[0]);
        const oys = origPx.map((pt) => pt[1]);
        hitBoxes.push({
          id: 'rot-shape-a',
          label: 'Original shape A',
          x: Math.min(...oxs) - 12,
          y: Math.min(...oys) - 12,
          w: Math.max(...oxs) - Math.min(...oxs) + 24,
          h: Math.max(...oys) - Math.min(...oys) + 24,
          kind: 'shape',
        });
        hitBoxes.push({
          id: 'rot-orbit',
          label: 'Fixed distance d circle',
          x: ox - rPx - 8,
          y: oy - rPx - 8,
          w: rPx * 2 + 16,
          h: rPx * 2 + 16,
          kind: 'arc',
        });
      }
      const rxs = rotPx.map((pt) => pt[0]);
      const rys = rotPx.map((pt) => pt[1]);
      const rMinX = Math.min(...rxs);
      const rMaxX = Math.max(...rxs);
      const rMinY = Math.min(...rys);
      const rMaxY = Math.max(...rys);
      hitBoxes.push({
        id: 'rot-shape-a-prime',
        label: "Rotated shape A'",
        x: rMinX - 12,
        y: rMinY - 12,
        w: rMaxX - rMinX + 24,
        h: rMaxY - rMinY + 24,
        kind: 'shape',
      });
      if (cmd.angleParam) {
        hitBoxes.push({
          id: `${cmd.id}-drag-angle`,
          label: `Drag ${cmd.label || "A'"} to rotate`,
          x: rotPx[0][0] - 22,
          y: rotPx[0][1] - 22,
          w: 44,
          h: 44,
          kind: 'drag_handle',
          dragParam: {
            key: cmd.angleParam,
            kind: 'angle',
            originX: ox,
            originY: oy,
            baseAngleRad,
          },
        });
      }
      hitBoxes.push({
        id: cmd.id,
        label: cmd.label || `Rotation ${Math.round(angleDeg)}°`,
        x: axes.x,
        y: axes.y,
        w: axes.w,
        h: axes.h,
        kind: 'transform_viz',
      });
    }

    const rounded = Math.round(angleDeg);
    return {
      tip: p < 1 ? rotPx[0] : null,
      dynamicCaption:
        rounded === 0 || rounded === 360
          ? `Rotation: ${rounded}° (back at A about O).`
          : `Rotation: ${rounded}° counterclockwise about origin O.`,
    };
  }

  // Side-by-side comparison panels: 'scale_then_rotate' or 'rotate_then_scale'
  const cardX = axes.x - 28;
  const cardY = axes.y - 48;
  const cardW = axes.w + 56;
  const cardH = axes.h + (cmd.showStepEquations !== false ? 156 : 56);

  if (stage === 'step1' || stage === 'full') {
    ctx.save();
    drawRoundRect(ctx, cardX, cardY, cardW, cardH, 14);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.04)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.65)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    if (cmd.panelTitle) {
      ctx.font = '700 16px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cmd.panelTitle, axes.x + axes.w / 2, axes.y - 24);
    }
    ctx.restore();
  }

  const v: [number, number] = cmd.vector ?? [2, 0];
  let step1Pt: [number, number];
  let step2Pt: [number, number];
  let op1Label: string;
  let op2Label: string;

  if (cmd.order === 'scale_then_rotate') {
    step1Pt = [v[0] * scaleVal, v[1] * scaleVal];
    step2Pt = rotateMathPt(step1Pt, angleDeg);
    op1Label = `×${fmtNum(scaleVal)}`;
    op2Label = `${Math.round(angleDeg)}°`;
  } else {
    step1Pt = rotateMathPt(v, angleDeg);
    step2Pt = [step1Pt[0] * scaleVal, step1Pt[1] * scaleVal];
    op1Label = `${Math.round(angleDeg)}°`;
    op2Label = `×${fmtNum(scaleVal)}`;
  }

  const s1Px: [number, number] = [axes.toPxX(step1Pt[0]), axes.toPxY(step1Pt[1])];
  const vPx: [number, number] = [axes.toPxX(v[0]), axes.toPxY(v[1])];
  const s2Px: [number, number] = [axes.toPxX(step2Pt[0]), axes.toPxY(step2Pt[1])];
  const cx = axes.x + axes.w / 2;

  const isArabicPanel = /[\u0600-\u06FF]/.test(cmd.panelTitle ?? '');
  const finalCoordText = fmtCoord(step2Pt[0], step2Pt[1]);
  const liveProofCaption = isArabicPanel
    ? `النتيجة واحدة في الحالتين ${finalCoordText} — التكبير ثم التدوير يساوي التدوير ثم التكبير: F(c·v) = c·F(v)`
    : `Both orders land on ${finalCoordText}: F(c·v) = c·F(v).`;

  const p1 = stage === 'full' ? clamp(p * 2.1, 0, 1) : stage === 'step1' ? clamp(p, 0, 1) : 1;
  const p2 = stage === 'full' ? clamp((p - 0.38) / 0.55, 0, 1) : stage === 'step2' ? clamp(p, 0, 1) : 0;

  let tip1: [number, number] | null = null;
  let tip2: [number, number] | null = null;

  // Step 1 draw:
  if (stage === 'step1' || stage === 'full') {
    const firstArrowTarget = cmd.order === 'scale_then_rotate' ? s1Px : vPx;
    const firstCoord = cmd.order === 'scale_then_rotate' ? step1Pt : v;
    tip1 = drawPartialPolyline(ctx, [[ox, oy], firstArrowTarget], p1, '#64748B', 3.4);

    if (cmd.order === 'scale_then_rotate' && p1 >= 0.4) {
      // Subtle tick dot showing original unscaled base vector v
      ctx.save();
      ctx.fillStyle = '#94A3B8';
      ctx.beginPath();
      ctx.arc(vPx[0], vPx[1], 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (p1 >= 0.85) {
      drawArrowHead(ctx, ox, oy, firstArrowTarget[0], firstArrowTarget[1], '#64748B', 10);
      ctx.save();
      ctx.font = '600 12.5px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#CBD5E1';
      ctx.textAlign = 'center';
      ctx.fillText(
        fmtCoord(firstCoord[0], firstCoord[1]),
        firstArrowTarget[0] + (firstCoord[0] >= 0 ? -12 : 12),
        firstArrowTarget[1] + (firstCoord[1] <= 0 ? 18 : -14),
      );
      ctx.restore();
    }

    if (cmd.order === 'rotate_then_scale') {
      // Rotate v -> step1Pt during step1 for rotate_then_scale
      const rArc = Math.hypot(vPx[0] - ox, vPx[1] - oy);
      if (rArc > 4 && Math.abs(angleDeg) > 1 && p1 > 0.15) {
        const arcSweepP = clamp((p1 - 0.15) / 0.8, 0, 1);
        const a0 = Math.atan2(vPx[1] - oy, vPx[0] - ox);
        const a1 = a0 - ((angleDeg * arcSweepP) * Math.PI) / 180;
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(ox, oy, rArc, a0, a1, angleDeg > 0);
        ctx.stroke();
        ctx.restore();
      }
      if (p1 >= 0.85) {
        ctx.save();
        ctx.fillStyle = '#94A3B8';
        ctx.beginPath();
        ctx.arc(s1Px[0], s1Px[1], 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '600 12px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#CBD5E1';
        ctx.textAlign = 'left';
        ctx.fillText(fmtCoord(step1Pt[0], step1Pt[1]), s1Px[0] + 10, s1Px[1] + 2);
        ctx.restore();
      }
    }

    if (cmd.showStepEquations !== false && p1 >= 0.45) {
      ctx.save();
      ctx.globalAlpha = clamp((p1 - 0.45) / 0.35, 0, 1);
      drawStepTransitionRow(
        ctx,
        cx,
        axes.y + axes.h + 44,
        fmtCoord(v[0], v[1]),
        op1Label,
        fmtCoord(step1Pt[0], step1Pt[1]),
        false,
      );
      ctx.restore();
    }
  }

  // Step 2 draw:
  if (stage === 'step2' || stage === 'full') {
    if (p2 > 0.02) {
      if (cmd.order === 'scale_then_rotate') {
        const arcRadius = Math.hypot(s1Px[0] - ox, s1Px[1] - oy);
        if (arcRadius > 4 && Math.abs(angleDeg) > 1) {
          const a0 = Math.atan2(s1Px[1] - oy, s1Px[0] - ox);
          const a1 = a0 - ((angleDeg * p2) * Math.PI) / 180;
          ctx.save();
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.arc(ox, oy, arcRadius, a0, a1, angleDeg > 0);
          ctx.stroke();
          ctx.restore();
        }
      }

      const step2Col =
        cmd.color && cmd.color !== 'emerald' ? cmd.color : null;
      const step2Stroke = step2Col ? getColor(step2Col).stroke : '#22C55E';
      const step2Text = step2Col ? getColor(step2Col).text : '#4ADE80';
      tip2 = drawPartialPolyline(ctx, [[ox, oy], s2Px], p2, step2Stroke, 3.6);
      if (p2 >= 0.85) {
        drawArrowHead(ctx, ox, oy, s2Px[0], s2Px[1], step2Stroke, 11);
        ctx.save();
        ctx.font = '700 13px Inter, system-ui, sans-serif';
        ctx.fillStyle = step2Text;
        ctx.textAlign = 'left';
        ctx.fillText(
          finalCoordText,
          s2Px[0] + (step2Pt[0] >= 0 ? 12 : -54),
          s2Px[1] + (step2Pt[1] >= 0 ? -4 : 14),
        );
        ctx.restore();
      }
    }

    if (cmd.showStepEquations !== false && p2 >= 0.45) {
      ctx.save();
      ctx.globalAlpha = clamp((p2 - 0.45) / 0.35, 0, 1);
      drawStepTransitionRow(
        ctx,
        cx,
        axes.y + axes.h + 88,
        fmtCoord(step1Pt[0], step1Pt[1]),
        op2Label,
        finalCoordText,
        true,
      );
      ctx.restore();
    }

    // Live 10.0s alternating tracer dot: only ONE panel's tracer moves at a time
    if (isRunning && p2 >= 1) {
      const tMod = timeSec % 10.0;
      let tx = s2Px[0];
      let ty = s2Px[1];
      if (cmd.order === 'scale_then_rotate') {
        if (tMod < 4.5) {
          const cycleT = tMod / 4.5;
          if (cycleT < 0.45) {
            const u = cycleT / 0.45;
            tx = vPx[0] + (s1Px[0] - vPx[0]) * u;
            ty = vPx[1] + (s1Px[1] - vPx[1]) * u;
          } else {
            const u = (cycleT - 0.45) / 0.55;
            const rArc = Math.hypot(s1Px[0] - ox, s1Px[1] - oy);
            const a0 = Math.atan2(s1Px[1] - oy, s1Px[0] - ox);
            const curA = a0 - ((angleDeg * u) * Math.PI) / 180;
            tx = ox + rArc * Math.cos(curA);
            ty = oy + rArc * Math.sin(curA);
          }
        }
      } else if (tMod >= 5.0 && tMod < 9.5) {
        const cycleT = (tMod - 5.0) / 4.5;
        if (cycleT < 0.55) {
          const u = cycleT / 0.55;
          const rArc = Math.hypot(vPx[0] - ox, vPx[1] - oy);
          const a0 = Math.atan2(vPx[1] - oy, vPx[0] - ox);
          const curA = a0 - ((angleDeg * u) * Math.PI) / 180;
          tx = ox + rArc * Math.cos(curA);
          ty = oy + rArc * Math.sin(curA);
        } else {
          const u = (cycleT - 0.55) / 0.45;
          tx = s1Px[0] + (s2Px[0] - s1Px[0]) * u;
          ty = s1Px[1] + (s2Px[1] - s1Px[1]) * u;
        }
      }

      ctx.save();
      ctx.beginPath();
      ctx.arc(tx, ty, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(52, 211, 153, 0.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(tx, ty, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#6EE7B7';
      ctx.fill();
      ctx.restore();
    }
  }

  if (p >= 0.45) {
    if ((stage === 'step2' || stage === 'full') && cmd.angleParam) {
      hitBoxes.push({
        id: `${cmd.id}-drag-angle`,
        label: `Drag ${cmd.label || 'vector'} to rotate`,
        x: s2Px[0] - 22,
        y: s2Px[1] - 22,
        w: 44,
        h: 44,
        kind: 'drag_handle',
        dragParam: {
          key: cmd.angleParam,
          kind: 'angle',
          originX: ox,
          originY: oy,
          baseAngleRad: Math.atan2(vPx[1] - oy, vPx[0] - ox),
        },
      });
    }
    hitBoxes.push({
      id: cmd.id,
      label: cmd.label || cmd.panelTitle || 'Linearity Step',
      x: cardX,
      y: cardY,
      w: cardW,
      h: cardH,
      kind: 'transform_viz',
    });
  }

  return {
    tip: stage === 'step1' ? (p1 < 1 ? tip1 : null) : p2 < 1 ? tip2 : null,
    ...(stage === 'step2' || stage === 'full' ? { dynamicCaption: liveProofCaption } : {}),
  };
}

function renderFlow(
  ctx: CanvasRenderingContext2D,
  cmd: FlowCmd,
  pathMap: Map<string, [number, number][]>,
  params: Record<string, number>,
  timeSec: number,
) {
  const gate = cmd.gateParam ? (params[cmd.gateParam] ?? 1) > 0.5 : true;
  const pts = (cmd.pathId ? pathMap.get(cmd.pathId) : undefined) ?? cmd.points;
  if (!pts || pts.length < 2) return;

  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    segLens.push(d);
    totalLen += d;
  }
  if (totalLen <= 1) return;

  const count = Math.max(1, Math.min(36, cmd.count ?? 10));
  const baseSpeed = cmd.speed !== undefined ? cmd.speed * 0.45 : 0.14;
  const speedMult = cmd.speedParam ? Math.min(2.2, 0.5 + (params[cmd.speedParam] ?? 1) * 0.18) : 1;
  const dir = cmd.reverse ? -1 : 1;
  const phase = gate ? ((timeSec * baseSpeed * speedMult * dir) % 1 + 1) % 1 : 0;
  const col = getColor(cmd.color ?? 'amber');
  const radius = cmd.radius ?? 4.2;

  ctx.save();
  ctx.globalAlpha = gate ? 0.96 : 0.22;

  for (let k = 0; k < count; k++) {
    const u = (k / count + phase) % 1;
    let dist = u * totalLen;
    let px = pts[0][0];
    let py = pts[0][1];
    for (let i = 0; i < segLens.length; i++) {
      const seg = segLens[i];
      if (dist <= seg || i === segLens.length - 1) {
        const r = seg > 0 ? clamp(dist / seg, 0, 1) : 0;
        px = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * r;
        py = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * r;
        break;
      }
      dist -= seg;
    }

    ctx.beginPath();
    ctx.arc(px, py, radius * 2.1, 0, Math.PI * 2);
    ctx.fillStyle = col.glow;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fillStyle = col.stroke;
    ctx.fill();
  }

  ctx.restore();
}

function renderRollOnCurve(
  ctx: CanvasRenderingContext2D,
  cmd: MotionCmd,
  axesMap: Map<string, AxesRecord>,
  params: Record<string, number>,
  timeSec: number,
) {
  const axes = cmd.axesId ? axesMap.get(cmd.axesId) : Array.from(axesMap.values())[0];
  if (!axes || !cmd.curveExpr) return;

  const fn = compileMathExpression(cmd.curveExpr);
  const h = Math.max(1e-4, (axes.xMax - axes.xMin) * 1e-4);
  const lr = cmd.paramKey ? Math.max(0.005, params[cmd.paramKey] ?? 0.2) : 0.2;
  let x = cmd.startX ?? axes.xMin + (axes.xMax - axes.xMin) * 0.2;

  const steps: { x: number; y: number }[] = [];
  for (let i = 0; i < 14; i++) {
    const y = fn(x, params);
    const yp = fn(x + h, params);
    const ym = fn(x - h, params);
    if (!Number.isFinite(y) || !Number.isFinite(yp) || !Number.isFinite(ym)) break;
    steps.push({ x, y });
    const grad = (yp - ym) / (2 * h);
    if (Math.abs(grad) < 1e-4) break;
    const nx = x - lr * grad;
    if (!Number.isFinite(nx) || Math.abs(nx) > 1e5) break;
    x = nx;
  }

  if (steps.length === 0) return;

  const col = getColor(cmd.color ?? 'amber');
  const speed = (cmd.speed ?? 1.4) * 0.55;
  const cursor = (timeSec * speed) % Math.max(1, steps.length);
  const idx = Math.min(steps.length - 1, Math.floor(cursor));
  const frac = cursor - idx;
  const cur = steps[idx];
  const next = steps[Math.min(steps.length - 1, idx + 1)];
  const bx = cur.x + (next.x - cur.x) * frac;
  const by = fn(bx, params);

  ctx.save();
  ctx.beginPath();
  ctx.rect(axes.x - 10, axes.y - 10, axes.w + 20, axes.h + 20);
  ctx.clip();

  // Trail dots & segments
  for (let i = 0; i < steps.length - 1; i++) {
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(axes.toPxX(steps[i].x), axes.toPxY(steps[i].y));
    ctx.lineTo(axes.toPxX(steps[i + 1].x), axes.toPxY(steps[i + 1].y));
    ctx.stroke();
  }
  ctx.setLineDash([]);

  for (let i = 0; i < steps.length; i++) {
    ctx.fillStyle = i === steps.length - 1 ? '#34D399' : '#F59E0B';
    ctx.beginPath();
    ctx.arc(axes.toPxX(steps[i].x), axes.toPxY(steps[i].y), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  if (Number.isFinite(by)) {
    const px = axes.toPxX(bx);
    const py = axes.toPxY(by);
    ctx.fillStyle = col.glow;
    ctx.beginPath();
    ctx.arc(px, py, 14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = col.stroke;
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/** Drawn underneath text-bearing commands (see the two passes below). */
const CONNECTOR_OPS = new Set<BoardDrawCommand['op']>([
  'axes',
  'curve',
  'tangent',
  'path',
  'vector',
  'arc',
  'transform_viz',
]);

export function renderWhiteboardFrame(
  ctx: CanvasRenderingContext2D,
  logicalW: number,
  logicalH: number,
  state: WhiteboardFrameState,
): WhiteboardFrameResult {
  const {
    scene,
    params,
    layerProgress,
    commandProgress,
    isRunning,
    timeSec,
    uiTimeSec,
    hoveredHitId,
    selectedPoint,
    spotlightRect,
    exitingCommands,
    changeGlowById,
  } = state;

  // 1. Deep slate chalkboard background + subtle dot grid
  ctx.clearRect(0, 0, logicalW, logicalH);
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, logicalW, logicalH);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
  for (let gx = 16; gx < logicalW; gx += 24) {
    for (let gy = 16; gy < logicalH; gy += 24) {
      ctx.fillRect(gx, gy, 1.3, 1.3);
    }
  }

  const axesMap = new Map<string, AxesRecord>();
  const pathMap = new Map<string, [number, number][]>();
  const shapeMap = new Map<string, ShapeRecord>();
  const hitBoxes: DrawHitBox[] = [];
  // Keeps labels on the board and off each other (computed once per scene version).
  const labelLayout = computeWhiteboardLabelLayout(ctx, scene, logicalW, logicalH);
  // The student may have moved / recoloured some of the tutor's elements.
  const tutorEdits = studentSketchStore.getTutorEdits(scene.id);

  // Collect active run-phase motion overrides & pointer sweeps
  const motionOverrides = new Map<string, MotionOverride>();
  const pointerSweepMap = new Map<
    string,
    { low: number; mid: number; high: number; eliminated?: number[] }
  >();

  // Orbits follow Kepler's laws around their centre (see orbitMotion.ts).
  const orbitFrame = isRunning
    ? computeOrbitFrame(
        scene,
        (c) => applyTutorEdit(applyLabelLayout(c, labelLayout), tutorEdits[c.id]),
        timeSec,
      )
    : null;

  if (isRunning) {
    for (const cmd of scene.runCommands) {
      if (cmd.op !== 'motion') continue;
      const gate = cmd.gateParam ? (params[cmd.gateParam] ?? 1) > 0.5 : true;
      if (!gate) continue;
      const spd = (cmd.speed ?? 1.8) * 0.5;
      const amp = cmd.amplitude ?? 8;

      if (cmd.kind === 'sweep_pointers' && cmd.targetId && cmd.pointerFrames?.length) {
        const frameIdx =
          Math.floor(timeSec * ((cmd.speed ?? 0.85) * 0.5)) % cmd.pointerFrames.length;
        pointerSweepMap.set(cmd.targetId, cmd.pointerFrames[frameIdx]);
      } else if (cmd.targetId) {
        const prev = motionOverrides.get(cmd.targetId) ?? {
          dx: 0,
          dy: 0,
          dAngle: 0,
          glowBoost: 0,
        };
        if (cmd.kind === 'pulse_glow') {
          prev.glowBoost = 0.5 + 0.5 * Math.sin(timeSec * spd * 2);
        } else if (cmd.kind === 'oscillate') {
          prev.dy += Math.sin(timeSec * spd * 2) * amp;
        } else if (cmd.kind === 'rotate') {
          prev.dAngle += timeSec * spd;
        } else if (cmd.kind === 'orbit' && orbitFrame?.offsets.has(cmd.targetId)) {
          // Placed below, on its real orbit.
        } else if (cmd.kind === 'orbit') {
          // Nothing to circle around: a small loop in place.
          const rad = cmd.radius ?? 26;
          prev.dx += Math.cos(timeSec * spd) * rad;
          prev.dy += Math.sin(timeSec * spd) * rad;
        }
        motionOverrides.set(cmd.targetId, prev);
      }
    }
  }
  if (orbitFrame) {
    const overrideOf = (id: string) => {
      const prev = motionOverrides.get(id) ?? { dx: 0, dy: 0, dAngle: 0, glowBoost: 0 };
      motionOverrides.set(id, prev);
      return prev;
    };
    for (const [id, off] of orbitFrame.offsets) {
      const mo = overrideOf(id);
      mo.dx += off.dx;
      mo.dy += off.dy;
    }
    for (const [id, off] of orbitFrame.pointerOffsets) {
      const mo = overrideOf(id);
      mo.pdx = off.dx;
      mo.pdy = off.dy;
    }
  }

  let stylusTip: [number, number] | null = null;
  let activeCaption: string | null = null;

  // 2. Render each layer sequentially with piece-by-piece progress
  const hasAnyCommands = scene.layers.some((l) => l.commands.length > 0);
  if (scene.isBuilding && !hasAnyCommands) {
    const t = uiTimeSec ?? timeSec;
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
    const cx = logicalW / 2;
    const cy = logicalH / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy - 16, 18 + pulse * 6, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(56, 189, 248, ${0.22 + pulse * 0.25})`;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy - 16, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#FBBF24';
    ctx.fill();

    ctx.font = '600 15px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#E2E8F0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.title || 'Sketching live…', cx, cy + 24);
    ctx.restore();
  }

  // Orbit paths the board did not draw (elliptical orbits, missing rings),
  // under everything else.
  for (const track of orbitFrame?.tracks ?? []) {
    ctx.save();
    ctx.strokeStyle = track.color ? getColor(track.color as DrawColor).stroke : 'rgba(148, 163, 184, 0.55)';
    ctx.globalAlpha = track.color ? 0.45 : 1;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.ellipse(track.cx, track.cy, track.a, track.b, track.rotation, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Two passes: connectors (lines, arrows, curves) first, then everything that
  // carries text (nodes, arrays, formula boxes, labels) on top — so a dashed
  // connector never cuts through a label, whatever order the parts were drawn in.
  let tipOrder = -1;
  for (const pass of [0, 1] as const) {
  let order = 0;
  for (let li = 0; li < scene.layers.length; li++) {
    const layer = scene.layers[li];
    const lp = clamp(layerProgress[li] ?? 0, 0, 1);
    if (lp <= 0 && !commandProgress) continue;

    if (lp < 1 && layer.speakCue) {
      activeCaption = layer.speakCue;
    }

    const cmds = layer.commands;
    if (cmds.length === 0) continue;

    const weights = cmds.map((c) => Math.max(80, c.drawMs ?? 280));
    const totalW = weights.reduce((a, b) => a + b, 0) || 1;

    let acc = 0;
    for (let ci = 0; ci < cmds.length; ci++) {
      const cmd = applyTutorEdit(applyLabelLayout(cmds[ci], labelLayout), tutorEdits[cmds[ci].id]);
      const frac = weights[ci] / totalW;
      const cmdProg = commandProgress
        ? clamp(commandProgress[cmd.id] ?? 0, 0, 1)
        : lp >= 1
          ? 1
          : clamp((lp - acc) / frac, 0, 1);
      acc += frac;
      const cmdOrder = order++;

      if (cmdProg <= 0) continue;
      if ((CONNECTOR_OPS.has(cmd.op) ? 0 : 1) !== pass) continue;

      let tip: [number, number] | null = null;
      // The student turned this element (Draw → Select → rotate): spin the
      // canvas around the element's centre (from its hit boxes, which are
      // in unrotated coordinates) while it draws.
      const turn = tutorEdits[cmds[ci].id]?.rotate ?? 0;
      let rotated = false;
      let turnCentre: [number, number] = [0, 0];
      const hitsBefore = hitBoxes.length;
      const turnKey = `${scene.id}:${cmd.id}`;
      if (turn) {
        let c = turnCentres.get(turnKey);
        if (!c) {
          const prev = (lastWhiteboardHitBoxes.get(scene.id) ?? []).filter((h) => h.id === cmd.id);
          if (prev.length) {
            const x0 = Math.min(...prev.map((h) => h.x));
            const y0 = Math.min(...prev.map((h) => h.y));
            const x1 = Math.max(...prev.map((h) => h.x + h.w));
            const y1 = Math.max(...prev.map((h) => h.y + h.h));
            c = [(x0 + x1) / 2, (y0 + y1) / 2];
          }
        }
        if (c) {
          ctx.save();
          ctx.translate(c[0], c[1]);
          ctx.rotate((turn * Math.PI) / 180);
          ctx.translate(-c[0], -c[1]);
          turnCentre = c;
          rotated = true;
        }
      }
      if (cmd.op === 'axes') {
        tip = renderAxes(ctx, cmd, cmdProg, axesMap, hitBoxes);
      } else if (cmd.op === 'curve') {
        tip = renderCurve(ctx, cmd, cmdProg, axesMap, params, hitBoxes);
      } else if (cmd.op === 'tangent') {
        tip = renderTangent(ctx, cmd, cmdProg, axesMap, params, hitBoxes);
      } else if (cmd.op === 'path') {
        const mo = motionOverrides.get(cmd.id);
        let effPath = cmd;
        if (mo && (mo.dx !== 0 || mo.dy !== 0 || mo.dAngle !== 0)) {
          const pts = cmd.points;
          const cx = pts.reduce((s, pt) => s + pt[0], 0) / Math.max(1, pts.length);
          const cy = pts.reduce((s, pt) => s + pt[1], 0) / Math.max(1, pts.length);
          const cos = Math.cos(mo.dAngle);
          const sin = Math.sin(mo.dAngle);
          effPath = {
            ...cmd,
            points: pts.map(([px, py]) => {
              const rx = px - cx;
              const ry = py - cy;
              return [
                cx + rx * cos - ry * sin + mo.dx,
                cy + rx * sin + ry * cos + mo.dy,
              ] as [number, number];
            }),
          };
        }
        tip = renderPath(ctx, effPath, cmdProg, pathMap, hitBoxes);
      } else if (cmd.op === 'shape') {
        tip = renderShape(
          ctx,
          cmd,
          cmdProg,
          params,
          isRunning ? timeSec : 0,
          motionOverrides.get(cmd.id),
          shapeMap,
          hitBoxes,
        );
      } else if (cmd.op === 'array') {
        tip = renderArray(
          ctx,
          cmd,
          cmdProg,
          pointerSweepMap.get(cmd.id),
          hitBoxes,
        );
      } else if (cmd.op === 'matrix') {
        tip = renderMatrix(ctx, cmd, cmdProg, hitBoxes);
      } else if (cmd.op === 'vector') {
        const mo = motionOverrides.get(cmd.id);
        let effVec = cmd;
        if (mo && (mo.dx !== 0 || mo.dy !== 0 || mo.dAngle !== 0)) {
          const x1 = cmd.x1 + mo.dx;
          const y1 = cmd.y1 + mo.dy;
          const vx = cmd.x2 - cmd.x1;
          const vy = cmd.y2 - cmd.y1;
          const cos = Math.cos(mo.dAngle);
          const sin = Math.sin(mo.dAngle);
          effVec = {
            ...cmd,
            x1,
            y1,
            x2: x1 + vx * cos - vy * sin,
            y2: y1 + vx * sin + vy * cos,
          };
        }
        tip = renderVector(ctx, effVec, cmdProg, hitBoxes);
      } else if (cmd.op === 'equation') {
        const mo = motionOverrides.get(cmd.id);
        const effEq =
          mo && (mo.dx !== 0 || mo.dy !== 0)
            ? { ...cmd, x: cmd.x + mo.dx, y: cmd.y + mo.dy }
            : cmd;
        tip = renderEquationCmd(ctx, effEq, cmdProg, hitBoxes);
      } else if (cmd.op === 'callout') {
        const mo = motionOverrides.get(cmd.id);
        const effCall =
          mo && (mo.dx !== 0 || mo.dy !== 0 || mo.pdx || mo.pdy)
            ? {
                ...cmd,
                x: cmd.x + mo.dx,
                y: cmd.y + mo.dy,
                ...(typeof cmd.targetX === 'number' && typeof cmd.targetY === 'number'
                  ? { targetX: cmd.targetX + (mo.pdx ?? 0), targetY: cmd.targetY + (mo.pdy ?? 0) }
                  : {}),
              }
            : cmd;
        tip = renderCallout(ctx, effCall, cmdProg, hitBoxes);
      } else if (cmd.op === 'annotate') {
        tip = renderAnnotate(ctx, cmd, cmdProg, shapeMap, hitBoxes);
      } else if (cmd.op === 'arc') {
        const mo = motionOverrides.get(cmd.id);
        const effArc =
          mo && (mo.dx !== 0 || mo.dy !== 0 || mo.dAngle !== 0)
            ? {
                ...cmd,
                cx: cmd.cx + mo.dx,
                cy: cmd.cy + mo.dy,
                startDeg: cmd.startDeg + (mo.dAngle * 180) / Math.PI,
                endDeg: cmd.endDeg + (mo.dAngle * 180) / Math.PI,
              }
            : cmd;
        tip = renderArc(ctx, effArc, cmdProg, hitBoxes);
      } else if (cmd.op === 'transform_viz') {
        const tv = renderTransformViz(ctx, cmd, cmdProg, axesMap, params, hitBoxes, isRunning, timeSec);
        tip = tv.tip;
        if (tv.dynamicCaption) {
          activeCaption = tv.dynamicCaption;
        }
      }
      if (rotated) {
        ctx.restore();
        // Remember the centre from this frame's UNROTATED boxes (no drift).
        const own = hitBoxes.slice(hitsBefore).filter((h) => h.id === cmd.id);
        if (own.length) {
          const x0 = Math.min(...own.map((h) => h.x));
          const y0 = Math.min(...own.map((h) => h.y));
          const x1 = Math.max(...own.map((h) => h.x + h.w));
          const y1 = Math.max(...own.map((h) => h.y + h.h));
          turnCentres.set(turnKey, [(x0 + x1) / 2, (y0 + y1) / 2]);
        }
        // Hit boxes as drawn: the turned box's bounds (same centre, so stable).
        const a = (turn * Math.PI) / 180;
        const [ox, oy] = turnCentre;
        for (let h = hitsBefore; h < hitBoxes.length; h++) {
          const b = hitBoxes[h];
          const pts = [
            [b.x, b.y],
            [b.x + b.w, b.y],
            [b.x + b.w, b.y + b.h],
            [b.x, b.y + b.h],
          ].map(([px, py]) => [
            ox + (px - ox) * Math.cos(a) - (py - oy) * Math.sin(a),
            oy + (px - ox) * Math.sin(a) + (py - oy) * Math.cos(a),
          ]);
          const xs = pts.map((q) => q[0]);
          const ys = pts.map((q) => q[1]);
          hitBoxes[h] = { ...b, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
        }
      }

      if (tip && cmdOrder > tipOrder) {
        stylusTip = tip;
        tipOrder = cmdOrder;
      }
    }
  }
  }

  // 3. Running phase: execute 60fps flow & motion commands
  if (isRunning) {
    if (!activeCaption && scene.runSpeakCue) {
      activeCaption = scene.runSpeakCue;
    }

    for (const cmd of scene.runCommands) {
      if (cmd.op === 'flow') {
        renderFlow(ctx, cmd, pathMap, params, timeSec);
      } else if (cmd.op === 'motion' && cmd.kind === 'roll_on_curve') {
        renderRollOnCurve(ctx, cmd, axesMap, params, timeSec);
      } else if (cmd.op === 'motion' && cmd.kind === 'orbit' && !cmd.targetId) {
        const cx = cmd.cx ?? logicalW / 2;
        const cy = cmd.cy ?? logicalH / 2;
        const rad = cmd.radius ?? 48;
        const spd = cmd.speed ?? 1.8;
        const col = getColor(cmd.color ?? 'sky');
        const ox = cx + Math.cos(timeSec * spd) * rad;
        const oy = cy + Math.sin(timeSec * spd) * rad;
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = col.stroke;
        ctx.beginPath();
        ctx.arc(ox, oy, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (cmd.op === 'annotate') {
        renderAnnotate(ctx, cmd, 1, shapeMap, hitBoxes);
      }
    }
  }

  // 4. Glowing Chalk Stylus Tip during live piece-by-piece drawing
  if (stylusTip) {
    const [sx, sy] = stylusTip;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sx, sy, 13, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.28)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(sx, sy, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#FBBF24';
    ctx.fill();
    ctx.restore();
  }

  // 4b. Exiting commands shrinking & fading out cleanly
  if (exitingCommands && exitingCommands.length > 0) {
    for (const entry of exitingCommands) {
      if (entry.alpha <= 0.01) continue;
      ctx.save();
      ctx.globalAlpha = clamp(entry.alpha, 0, 1);
      const c = entry.cmd;
      const cx =
        'x' in c && typeof c.x === 'number'
          ? c.x
          : 'cx' in c && typeof c.cx === 'number'
            ? c.cx
            : 'x1' in c && typeof c.x1 === 'number'
              ? c.x1
              : logicalW / 2;
      const cy =
        'y' in c && typeof c.y === 'number'
          ? c.y
          : 'cy' in c && typeof c.cy === 'number'
            ? c.cy
            : 'y1' in c && typeof c.y1 === 'number'
              ? c.y1
              : logicalH / 2;
      ctx.translate(cx, cy);
      ctx.scale(entry.scale, entry.scale);
      ctx.translate(-cx, -cy);
      const tmpHits: DrawHitBox[] = [];
      if (c.op === 'shape') renderShape(ctx, c, 1, params, 0, undefined, shapeMap, tmpHits);
      else if (c.op === 'vector') renderVector(ctx, c, 1, tmpHits);
      else if (c.op === 'equation') renderEquationCmd(ctx, c, 1, tmpHits);
      else if (c.op === 'callout') renderCallout(ctx, c, 1, tmpHits);
      else if (c.op === 'arc') renderArc(ctx, c, 1, tmpHits);
      else if (c.op === 'path') renderPath(ctx, c, 1, pathMap, tmpHits);
      ctx.restore();
    }
  }

  // 4c. Causal change-glow halo pulse around recently edited commands
  if (changeGlowById) {
    for (const box of hitBoxes) {
      const glow = changeGlowById[box.id] ?? 0;
      if (glow <= 0.02) continue;
      ctx.save();
      ctx.globalAlpha = clamp(glow, 0, 1);
      drawRoundRect(ctx, box.x - 6, box.y - 6, box.w + 12, box.h + 12, 12);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.fillStyle = 'rgba(52, 211, 153, 0.08)';
      ctx.fill();
      ctx.restore();
    }
  }

  // 5. Hovered element highlight
  if (hoveredHitId) {
    const hovered = hitBoxes.find((b) => b.id === hoveredHitId);
    if (hovered) {
      ctx.save();
      drawRoundRect(ctx, hovered.x - 4, hovered.y - 4, hovered.w + 8, hovered.h + 8, 10);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 6. Selected point warm amber pulsing pin ring
  if (selectedPoint) {
    const t = uiTimeSec ?? timeSec;
    const pulse = 0.5 + 0.5 * Math.sin(t * 4.2);
    ctx.save();
    ctx.beginPath();
    ctx.arc(selectedPoint.x, selectedPoint.y, 12 + pulse * 5, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(245, 158, 11, ${0.42 + pulse * 0.35})`;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(selectedPoint.x, selectedPoint.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#F59E0B';
    ctx.fill();
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  // 7. Smoothly lerped non-blocking tutor spotlight + callout pill
  if (spotlightRect && spotlightRect.opacity > 0.02) {
    const t = uiTimeSec ?? timeSec;
    const breathe = 0.5 + 0.5 * Math.sin(t * 3.0);
    const { x, y, w, h, opacity, note, label, style = 'ring', color = 'amber' } = spotlightRect;
    const strokeCol = color === 'sky' ? '#38BDF8' : '#F59E0B';
    const glowCol =
      color === 'sky'
        ? `rgba(56, 189, 248, ${0.22 + breathe * 0.2})`
        : `rgba(245, 158, 11, ${0.24 + breathe * 0.22})`;

    ctx.save();
    ctx.globalAlpha = clamp(opacity, 0, 1);

    if (style === 'ring' || style === 'pulse') {
      const cx = x + w / 2;
      const cy = y + h / 2;
      const rx = w / 2 + 4 + breathe * 2.5;
      const ry = h / 2 + 4 + breathe * 2.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = glowCol;
      ctx.fill();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    } else {
      drawRoundRect(ctx, x - 4, y - 4, w + 8, h + 8, 12);
      ctx.fillStyle = glowCol;
      ctx.fill();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    const text = note || label;
    if (text) {
      const pillText = `👉 ${text}`;
      ctx.font = '600 12.5px Inter, system-ui, sans-serif';
      const pillW = Math.min(280, ctx.measureText(pillText).width + 22);
      const pillH = 28;
      let px = clamp(x + w / 2 - pillW / 2, 14, logicalW - pillW - 14);
      let py: number;
      let arrowFromX: number;
      let arrowFromY: number;
      let arrowToX: number;
      let arrowToY: number;

      if (y >= 54) {
        py = Math.max(14, y - pillH - 16);
        arrowFromX = clamp(x + w / 2, px + 14, px + pillW - 14);
        arrowFromY = py + pillH;
        arrowToX = x + w / 2;
        arrowToY = y - 4;
      } else if (y + h <= logicalH - 54) {
        py = Math.min(logicalH - pillH - 14, y + h + 16);
        arrowFromX = clamp(x + w / 2, px + 14, px + pillW - 14);
        arrowFromY = py;
        arrowToX = x + w / 2;
        arrowToY = y + h + 4;
      } else if (x + w + pillW + 28 <= logicalW) {
        px = x + w + 16;
        py = clamp(y + h / 2 - pillH / 2, 14, logicalH - pillH - 14);
        arrowFromX = px;
        arrowFromY = py + pillH / 2;
        arrowToX = x + w + 4;
        arrowToY = y + h / 2;
      } else {
        px = Math.max(14, x - pillW - 16);
        py = clamp(y + h / 2 - pillH / 2, 14, logicalH - pillH - 14);
        arrowFromX = px + pillW;
        arrowFromY = py + pillH / 2;
        arrowToX = x - 4;
        arrowToY = y + h / 2;
      }

      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(arrowFromX, arrowFromY);
      ctx.lineTo(arrowToX, arrowToY);
      ctx.stroke();
      drawArrowHead(ctx, arrowFromX, arrowFromY, arrowToX, arrowToY, strokeCol, 7);

      drawRoundRect(ctx, px, py, pillW, pillH, 14);
      ctx.fillStyle = 'rgba(11, 17, 32, 0.94)';
      ctx.fill();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#FEF3C7';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, px + pillW / 2, py + pillH / 2 + 0.5, pillW - 16);
    }

    ctx.restore();
  }

  lastWhiteboardHitBoxes.set(scene.id, hitBoxes);
  return { hitBoxes, stylusTip, activeCaption };
}

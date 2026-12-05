/**
 * Label layout for the whiteboard canvas.
 *
 * The board director places text by guesswork, so labels collide (a callout on top
 * of an axis title, two formula boxes stacked) or run off the board (a 12-cell
 * array wider than the space left). Canvas text cannot be moved once drawn, so
 * this pass runs BEFORE rendering and returns position overrides:
 *
 * - arrays are pulled back inside the board, and their cells shrink if needed;
 * - formula boxes (equation) and pill labels (callout) are kept inside the board
 *   and nudged to the nearest free spot when they overlap an earlier label, an
 *   array, or an axis' tick/title strips.
 *
 * Placement is greedy in drawing order, so a label that is already on screen never
 * moves when a later one streams in.
 */
import type { BoardDrawCommand, WhiteboardVisualScene } from '../shared/types';
import { latexToUnicode } from './latexText';
import { matrixGeometry } from './matrixGeometry';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LabelOverride = { x?: number; y?: number; cellW?: number; cellH?: number };

const MARGIN = 10;
const PAD = 6;
const SEARCH_STEP = 12;
const SEARCH_RINGS = 14;

const cache = new WeakMap<WhiteboardVisualScene, Map<string, LabelOverride>>();
const readableCache = new WeakMap<BoardDrawCommand, BoardDrawCommand>();

/**
 * The command with LaTeX in its visible text turned into Unicode (the canvas
 * draws text literally, so `\sum lpha_i` would show its backslashes).
 */
export function readableCmd<T extends BoardDrawCommand>(cmd: T): T {
  const hit = readableCache.get(cmd);
  if (hit) return hit as T;
  let out: BoardDrawCommand = cmd;
  const conv = (v: string | undefined) => (v ? latexToUnicode(v) : v);
  if (cmd.op === 'equation') {
    out = { ...cmd, text: conv(cmd.text) ?? '', caption: conv(cmd.caption), highlightText: conv(cmd.highlightText) };
  } else if (cmd.op === 'callout') {
    out = { ...cmd, text: conv(cmd.text) ?? '' };
  } else if (cmd.op === 'shape') {
    out = { ...cmd, text: conv(cmd.text), subtext: conv(cmd.subtext) };
  } else if (cmd.op === 'vector' && cmd.text) {
    out = { ...cmd, text: conv(cmd.text) };
  }
  readableCache.set(cmd, out);
  return out as T;
}

/** Bounding box of a shape node (shapes are centred on x, y). */
function shapeBox(cmd: Extract<BoardDrawCommand, { op: 'shape' }>): Box {
  const w = cmd.w ?? (cmd.r ? cmd.r * 2 : 96);
  const h = cmd.h ?? (cmd.r ? cmd.r * 2 : 62);
  return { x: cmd.x - w / 2, y: cmd.y - h / 2, w, h };
}

const contains = (outer: Box, inner: Box) =>
  inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/**
 * Shapes a label must not cover. A large shape that fully contains the label is
 * a container (a "Data Center" region with its title inside) and is skipped.
 */
function blockingShapes(label: Box, shapes: Box[]): Box[] {
  return shapes.filter(
    (sh) => !(contains(sh, label) && sh.w >= label.w * 2 && sh.h >= label.h * 3),
  );
}

function overlaps(a: Box, b: Box): boolean {
  return (
    a.x < b.x + b.w + PAD &&
    b.x < a.x + a.w + PAD &&
    a.y < b.y + b.h + PAD &&
    b.y < a.y + a.h + PAD
  );
}

function clampBox(box: Box, W: number, H: number): Box {
  return {
    ...box,
    x: Math.min(Math.max(box.x, MARGIN), Math.max(MARGIN, W - MARGIN - box.w)),
    y: Math.min(Math.max(box.y, MARGIN), Math.max(MARGIN, H - MARGIN - box.h)),
  };
}

/**
 * Nearest position (spiral search) where `box` fits inside the board without
 * overlaps. Labels try vertical moves first (they stay beside what they name);
 * matrices try sideways moves first (A × B = C must stay one row).
 */
function findFreeSpot(box: Box, placed: Box[], W: number, H: number, prefer: 'vertical' | 'horizontal' = 'vertical'): Box {
  const start = clampBox(box, W, H);
  if (!placed.some((p) => overlaps(start, p))) return start;
  const rings = prefer === 'horizontal' ? SEARCH_RINGS * 2 : SEARCH_RINGS;
  for (let ring = 1; ring <= rings; ring++) {
    const d = ring * SEARCH_STEP;
    const candidates: Array<[number, number]> =
      prefer === 'horizontal'
        ? [[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, d], [d, -d], [-d, -d]]
        : [[0, d], [0, -d], [d, 0], [-d, 0], [d, d], [-d, d], [d, -d], [-d, -d]];
    for (const [dx, dy] of candidates) {
      const cand = { ...start, x: start.x + dx, y: start.y + dy };
      if (cand.x < MARGIN || cand.y < MARGIN) continue;
      if (cand.x + cand.w > W - MARGIN || cand.y + cand.h > H - MARGIN) continue;
      if (!placed.some((p) => overlaps(cand, p))) return cand;
    }
  }
  return start;
}

const MATRIX_ROW_TOLERANCE = 40;
const MATRIX_GAP = 28;

/**
 * Matrices on one line (tops within 40 px) form an equation row — A × B = C —
 * and are laid out left to right with a fixed gap, centred on one line, and
 * shifted left as a whole if the row would run off the board. The director's
 * x values only give the order: it cannot know how wide a rendered matrix is.
 */
function matrixRowPositions(scene: WhiteboardVisualScene, W: number): Map<string, { x: number; y: number }> {
  const items: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];
  for (const layer of scene.layers) {
    for (const c of layer.commands) {
      if (c.op !== 'matrix') continue;
      const g = matrixGeometry(c);
      items.push({ id: c.id, x: c.x, y: c.y, w: g.w, h: g.h });
    }
  }
  const out = new Map<string, { x: number; y: number }>();
  if (items.length < 2) return out;
  const rows: Array<typeof items> = [];
  for (const it of [...items].sort((a, b) => a.y - b.y)) {
    const row = rows.find((rw) => Math.abs(rw[0].y - it.y) <= MATRIX_ROW_TOLERANCE);
    if (row) row.push(it);
    else rows.push([it]);
  }
  for (const row of rows) {
    if (row.length < 2) continue;
    row.sort((a, b) => a.x - b.x);
    const centreY = Math.max(...row.map((it) => it.y + it.h / 2));
    let cursor = -Infinity;
    const placedRow = row.map((it) => {
      const x = Math.max(it.x, cursor);
      cursor = x + it.w + MATRIX_GAP;
      return { id: it.id, x, y: centreY - it.h / 2 };
    });
    const overflow = cursor - MATRIX_GAP - (W - MARGIN);
    const shift = overflow > 0 ? Math.min(overflow, placedRow[0].x - MARGIN) : 0;
    for (const p of placedRow) out.set(p.id, { x: p.x - shift, y: p.y });
  }
  return out;
}

function measure(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  ctx.font = font;
  return ctx.measureText(text).width;
}

/** Position overrides by command id (only for commands that need to move). */
export function computeWhiteboardLabelLayout(
  ctx: CanvasRenderingContext2D,
  scene: WhiteboardVisualScene,
  W: number,
  H: number,
): Map<string, LabelOverride> {
  const cached = cache.get(scene);
  if (cached) return cached;

  const out = new Map<string, LabelOverride>();
  const placed: Box[] = [];
  const matrixRows = matrixRowPositions(scene, W);
  ctx.save();

  // Shape nodes never move, so every label avoids all of them — including the
  // ones drawn in later parts (a label must not end up under a later node).
  const shapes: Box[] = [];
  for (const layer of scene.layers) {
    for (const c of layer.commands) if (c.op === 'shape') shapes.push(shapeBox(c));
  }

  for (const layer of scene.layers) {
    for (const rawCmd of layer.commands) {
      const cmd = readableCmd(rawCmd);
      if (cmd.op === 'axes') {
        // Tick numbers + y title on the left, tick numbers + x title underneath.
        placed.push({ x: cmd.x - 50, y: cmd.y, w: 48, h: cmd.h });
        placed.push({ x: cmd.x - 10, y: cmd.y + cmd.h + 2, w: cmd.w + 20, h: 30 });
      } else if (cmd.op === 'array') {
        const n = cmd.values.length;
        if (n === 0) continue;
        const gap = 6;
        let cellW = cmd.cellW ?? 52;
        let cellH = cmd.cellH ?? 44;
        const maxW = W - 2 * MARGIN;
        if (n * cellW + (n - 1) * gap > maxW) {
          const shrunk = Math.max(18, (maxW - (n - 1) * gap) / n);
          cellH = Math.max(18, cellH * (shrunk / cellW));
          cellW = shrunk;
        }
        const width = n * cellW + (n - 1) * gap;
        // Index numbers under the cells and pointer labels need ~22 px below.
        let box = clampBox({ x: cmd.x, y: cmd.y, w: width, h: cellH + 22 }, W, H);
        // A node beside the row (e.g. the target the row flows into): end the row
        // before it, shrinking the cells, instead of running underneath it.
        const blockers = blockingShapes(box, shapes).filter((sh) => overlaps(box, sh));
        if (blockers.length > 0) {
          let left = box.x;
          let right = box.x + box.w;
          for (const sh of blockers) {
            const shCx = sh.x + sh.w / 2;
            if (shCx >= box.x + box.w / 2) right = Math.min(right, sh.x - PAD - 2);
            else left = Math.max(left, sh.x + sh.w + PAD + 2);
          }
          const avail = right - left;
          const fitW = (avail - (n - 1) * gap) / n;
          if (fitW >= 24) {
            if (fitW < cellW) {
              cellH = Math.max(22, cellH * (fitW / cellW));
              cellW = fitW;
            }
            box = { x: left, y: box.y, w: n * cellW + (n - 1) * gap, h: cellH + 22 };
          } else {
            box = findFreeSpot(box, [...placed, ...blockers], W, H);
          }
        }
        // Never on top of an earlier array, matrix or formula.
        if (placed.some((p) => overlaps(box, p))) {
          box = findFreeSpot(box, [...placed, ...blockingShapes(box, shapes)], W, H);
        }
        const changed =
          box.x !== cmd.x || box.y !== cmd.y || cellW !== (cmd.cellW ?? 52);
        if (changed) {
          out.set(cmd.id, {
            x: box.x,
            y: box.y,
            ...(cellW !== (cmd.cellW ?? 52) ? { cellW, cellH } : {}),
          });
        }
        placed.push(box);
      } else if (cmd.op === 'matrix') {
        let g = matrixGeometry(cmd);
        let cellW = g.cellW;
        let cellH = g.cellH;
        const maxW = W - 2 * MARGIN;
        if (g.w > maxW) {
          cellW = Math.max(26, (maxW - (g.w - g.nCols * g.cellW)) / g.nCols);
          cellH = Math.max(24, cellH * (cellW / g.cellW));
          g = matrixGeometry({ ...cmd, cellW, cellH });
        }
        // Brackets reach 3 px above and below the grid.
        const row = matrixRows.get(cmd.id);
        const want = { x: row?.x ?? cmd.x, y: (row?.y ?? cmd.y) - 4, w: g.w, h: g.h + 8 };
        // A matrix in an equation row stays in its row (moving one alone would
        // break "A × B = C"); a single matrix moves to free space.
        const spot = row
          ? clampBox(want, W, H)
          : findFreeSpot(want, [...placed, ...blockingShapes(want, shapes)], W, H, 'horizontal');
        const nx = spot.x;
        const ny = spot.y + 4;
        const resized = cellW !== matrixGeometry(cmd).cellW;
        if (Math.abs(nx - cmd.x) > 0.5 || Math.abs(ny - cmd.y) > 0.5 || resized) {
          out.set(cmd.id, { x: nx, y: ny, ...(resized ? { cellW, cellH } : {}) });
        }
        placed.push(spot);
      } else if (cmd.op === 'equation') {
        const textW = measure(ctx, '600 17px Georgia, "Times New Roman", serif', cmd.text);
        const capW = cmd.caption
          ? measure(ctx, '500 11.5px Inter, system-ui, sans-serif', cmd.caption) + 24
          : 0;
        const w = Math.max(120, textW + 32, capW);
        const h = cmd.caption ? 62 : 42;
        const want = { x: cmd.x - w / 2, y: cmd.y - h / 2, w, h };
        const spot = findFreeSpot(want, [...placed, ...blockingShapes(want, shapes)], W, H);
        const cx = spot.x + w / 2;
        const cy = spot.y + h / 2;
        if (Math.abs(cx - cmd.x) > 0.5 || Math.abs(cy - cmd.y) > 0.5) out.set(cmd.id, { x: cx, y: cy });
        placed.push(spot);
      } else if (cmd.op === 'callout') {
        const w = measure(ctx, '600 12px Inter, system-ui, sans-serif', cmd.text) + 20;
        const h = 22;
        const want = { x: cmd.x - w / 2, y: cmd.y - h / 2, w, h };
        const spot = findFreeSpot(want, [...placed, ...blockingShapes(want, shapes)], W, H);
        const cx = spot.x + w / 2;
        const cy = spot.y + h / 2;
        if (Math.abs(cx - cmd.x) > 0.5 || Math.abs(cy - cmd.y) > 0.5) out.set(cmd.id, { x: cx, y: cy });
        placed.push(spot);
      }
    }
  }

  ctx.restore();
  cache.set(scene, out);
  return out;
}

/** The command with readable text and its layout override applied. */
export function applyLabelLayout<T extends BoardDrawCommand>(
  cmd: T,
  layout: Map<string, LabelOverride> | null,
): T {
  const readable = readableCmd(cmd);
  const o = layout?.get(cmd.id);
  return o ? ({ ...readable, ...o } as T) : readable;
}

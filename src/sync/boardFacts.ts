/**
 * Plain-text "board facts" for the live tutor.
 *
 * The tutor gets an image of the board, but a downscaled JPEG is a weak basis for
 * precise questions ("why is the middle pixel not coloured?"). This lists what is
 * actually drawn — every shape with its coordinates and whether it is filled — so
 * the tutor can answer about THIS drawing, and notice when the drawing is wrong.
 */
import type {
  ChalkElement,
  ChalkVisualScene,
  StudentShape,
  VisualBoardScene,
  WhiteboardVisualScene,
} from '../shared/types';
import { applyLabelLayout, computeWhiteboardLabelLayout, type LabelOverride } from '../board/whiteboardLayout';
import { studentSketchStore } from './studentSketchStore';
import { applyTutorEdit, type TutorEdit } from '../board/tutorEdits';
import { matrixGeometry } from '../board/matrixGeometry';

const MAX_CHARS = 2600;

const r = (n: number | undefined) => Math.round(n ?? 0);

function describeChalkElement(el: ChalkElement): string {
  const name = el.label ? `"${el.label}"` : el.id;
  const filled =
    el.fill && el.fill !== 'none' && (el.fillOpacity === undefined || el.fillOpacity >= 0.3)
      ? `, filled ${el.fill}`
      : '';
  switch (el.type) {
    case 'rect':
      return `${name}: rect x${r(el.x)}..${r(el.x + el.width)} y${r(el.y)}..${r(el.y + el.height)}${filled}`;
    case 'circle':
      return `${name}: circle centre (${r(el.cx)},${r(el.cy)}) r${r(el.r)}${filled}`;
    case 'ellipse':
      return `${name}: ellipse centre (${r(el.cx)},${r(el.cy)})${filled}`;
    case 'polygon':
      return `${name}: polygon ${el.points.map(([x, y]) => `(${r(x)},${r(y)})`).join(' ')}${filled}`;
    case 'line':
    case 'arrow':
      return `${name}: ${el.type} (${r(el.x1)},${r(el.y1)})→(${r(el.x2)},${r(el.y2)})`;
    case 'text':
      return `text "${el.text}" at (${r(el.x)},${r(el.y)})`;
    case 'equation':
      return `formula ${el.latex} at (${r(el.x)},${r(el.y)})`;
    case 'group':
      return `${name}: group at (${r(el.x)},${r(el.y)}) of [${el.children.map(describeChalkElement).join('; ')}]`;
    case 'path':
      return `${name}: ${el.closed ? 'closed ' : ''}path${filled}`;
    default:
      return `${name}: ${el.type}`;
  }
}

function describeChalk(scene: ChalkVisualScene): string {
  const lines: string[] = [];
  scene.steps.forEach((step, i) => {
    const from = step.startMs ?? 0;
    const to = scene.steps[i + 1]?.startMs ?? Number.POSITIVE_INFINITY;
    const els = scene.elements.filter((el) => (el.start ?? 0) >= from && (el.start ?? 0) < to);
    lines.push(`Part ${i + 1} "${step.label}": ${els.map(describeChalkElement).join('; ') || '(nothing)'}`);
  });
  return lines.join('\n');
}

function describeWhiteboard(scene: WhiteboardVisualScene): string {
  return scene.layers
    .map((layer, i) => {
      const cmds = layer.commands.map((c) => {
        const label = c.label ? `"${c.label}" ` : '';
        switch (c.op) {
          case 'array':
            return `${label}${c.id}: row of values [${c.values.join(', ')}]${c.highlightIndices?.length ? ` highlighted ${c.highlightIndices.join(',')}` : ''}`;
          case 'matrix':
            return `${label}${c.id}: matrix ${c.name ? `${c.name} = ` : ''}[${c.rows.map((row) => row.join(' ')).join('; ')}] (${c.rows.length}×${Math.max(0, ...c.rows.map((row) => row.length))})${c.highlightRows?.length ? `, rows ${c.highlightRows.map((i) => i + 1).join(',')} highlighted` : ''}${c.highlightCols?.length ? `, columns ${c.highlightCols.map((i) => i + 1).join(',')} highlighted` : ''}${c.highlightCells?.length ? `, cells ${c.highlightCells.map(([i, j]) => `(${i + 1},${j + 1})`).join(' ')} highlighted` : ''}`;
          case 'path':
            return `${label}${c.id}: ${c.closed ? 'closed ' : ''}path ${c.points.map(([x, y]) => `(${r(x)},${r(y)})`).join(' ')}`;
          case 'equation':
            return `formula "${c.text}"`;
          case 'callout':
            return `label "${c.text}"`;
          case 'axes':
            return `${label}axes x ${c.xMin}..${c.xMax} ("${c.xLabel}"), y ${c.yMin}..${c.yMax} ("${c.yLabel}")`;
          case 'curve':
            return `${label}curve ${c.expr ?? ''}`;
          case 'shape':
            return `${label}${c.kind} at (${r(c.x)},${r(c.y)})${c.text ? ` "${c.text}"` : ''}`;
          case 'vector':
            return `${label}vector (${r(c.x1)},${r(c.y1)})→(${r(c.x2)},${r(c.y2)})${c.text ? ` "${c.text}"` : ''}`;
          default:
            return `${label}${c.op}`;
        }
      });
      return `Part ${i + 1} "${layer.label}": ${cmds.join('; ')}`;
    })
    .join('\n');
}

/** What is drawn on the board, part by part, with coordinates (960x540 canvas). */
export function describeBoardForTutor(scene: VisualBoardScene | null | undefined): string {
  if (!scene) return '';
  const body =
    scene.kind === 'chalk_scene'
      ? describeChalk(scene)
      : scene.kind === 'whiteboard'
        ? describeWhiteboard(scene)
        : '';
  const tutorEdits = describeTutorEdits(scene, studentSketchStore.getTutorEdits(scene.id, false));
  const sketch = describeStudentSketch(
    scene,
    studentSketchStore.get(scene.id),
    studentSketchStore.recentEdits(scene.id, 5).map((e) => e.description),
  );
  const student = [tutorEdits, sketch].filter(Boolean).join('\n');
  if (!body) return student;
  const text = `BoardFacts for "${scene.title}" (960x540 canvas, y grows downward):\n${body}`;
  const tutorPart = text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}…` : text;
  return student ? `${tutorPart}\n${student}` : tutorPart;
}

// ── The student's own drawing ─────────────────────────────────────────────────

interface Anchor {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function chalkAnchors(
  els: ChalkElement[],
  baseDx = 0,
  baseDy = 0,
  out: Anchor[] = [],
  edits?: Record<string, TutorEdit>,
): Anchor[] {
  for (const el of els) {
    const label = el.label || el.id;
    // Where the student moved it (top-level elements; children move with them).
    const dx = baseDx + (edits?.[el.id]?.dx ?? 0);
    const dy = baseDy + (edits?.[el.id]?.dy ?? 0);
    const push = (x: number, y: number, w: number, h: number, lab = label) =>
      out.push({ id: el.id, label: lab, x: x + dx, y: y + dy, w: Math.max(1, w), h: Math.max(1, h) });
    switch (el.type) {
      case 'rect':
        push(el.x, el.y, el.width, el.height);
        break;
      case 'circle':
        push(el.cx - el.r, el.cy - el.r, 2 * el.r, 2 * el.r);
        break;
      case 'ellipse':
        push(el.cx - el.rx, el.cy - el.ry, 2 * el.rx, 2 * el.ry);
        break;
      case 'polygon': {
        const xs = el.points.map((p) => p[0]);
        const ys = el.points.map((p) => p[1]);
        push(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        break;
      }
      case 'line':
      case 'arrow':
        push(Math.min(el.x1, el.x2), Math.min(el.y1, el.y2), Math.abs(el.x2 - el.x1), Math.abs(el.y2 - el.y1));
        break;
      case 'text': {
        const fs = el.fontSize ?? 22;
        const w = el.text.length * fs * 0.55;
        push(el.x - w / 2, el.y - fs, w, fs * 1.3, `"${el.text}"`);
        break;
      }
      case 'group': {
        const before = out.length;
        chalkAnchors(el.children, dx + (el.x ?? 0), dy + (el.y ?? 0), out);
        // The group as a whole too (what a student drags / circles).
        const kids = out.slice(before);
        if (kids.length) {
          const x0 = Math.min(...kids.map((a) => a.x));
          const y0 = Math.min(...kids.map((a) => a.y));
          const x1 = Math.max(...kids.map((a) => a.x + a.w));
          const y1 = Math.max(...kids.map((a) => a.y + a.h));
          out.push({ id: el.id, label, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        }
        break;
      }
      case 'equation': {
        const fs = el.fontSize ?? 22;
        const w = el.width ?? Math.max(180, el.latex.length * fs * 0.65 + 40);
        const h = el.height ?? Math.max(54, fs * 2.5);
        push(el.x, el.y, w, h, `formula ${el.latex}`);
        break;
      }
      default:
        break;
    }
  }
  return out;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** The same label layout the renderer applies (arrays shrunk/moved to fit…). */
function renderedLayout(scene: WhiteboardVisualScene): Map<string, LabelOverride> | null {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  }
  if (!measureCtx) return null;
  const W = scene.width > 0 ? scene.width : 960;
  const H = scene.height > 0 ? scene.height : 540;
  return computeWhiteboardLabelLayout(measureCtx, scene, W, H);
}

function whiteboardAnchors(scene: WhiteboardVisualScene, edits?: Record<string, TutorEdit>): Anchor[] {
  const out: Anchor[] = [];
  // Positions as DRAWN (after the anti-clipping layout), so "the student's
  // circle encloses cell 5" matches what the student sees.
  const layout = renderedLayout(scene);
  for (const layer of scene.layers) {
    for (const raw of layer.commands) {
      const c = applyTutorEdit(applyLabelLayout(raw, layout), edits?.[raw.id]);
      if (c.op === 'shape') {
        const w = c.w ?? (c.r ? c.r * 2 : 96);
        const h = c.h ?? (c.r ? c.r * 2 : 62);
        out.push({ id: c.id, label: c.text || c.label || c.id, x: c.x - w / 2, y: c.y - h / 2, w, h });
      } else if (c.op === 'array') {
        const cw = c.cellW ?? 52;
        const ch = c.cellH ?? 44;
        c.values.forEach((v, i) =>
          out.push({ id: `${c.id}[${i}]`, label: `cell ${i} "${v}" of ${c.label || c.id}`, x: c.x + i * (cw + 6), y: c.y, w: cw, h: ch }),
        );
      } else if (c.op === 'matrix') {
        const g = matrixGeometry(c);
        c.rows.forEach((row, i) =>
          row.forEach((v, j) =>
            out.push({
              id: `${c.id}[${i},${j}]`,
              label: `${c.name ?? c.label ?? c.id} row ${i + 1} column ${j + 1} = "${v}"`,
              x: g.gridX + j * g.cellW,
              y: g.gridY + i * g.cellH,
              w: g.cellW,
              h: g.cellH,
            }),
          ),
        );
      } else if (c.op === 'equation' || c.op === 'callout') {
        const w = Math.max(80, c.text.length * 8.5);
        out.push({ id: c.id, label: `"${c.text}"`, x: c.x - w / 2, y: c.y - 16, w, h: 32 });
      } else if (c.op === 'vector') {
        out.push({ id: c.id, label: c.text || c.label || c.id, x: Math.min(c.x1, c.x2), y: Math.min(c.y1, c.y2), w: Math.abs(c.x2 - c.x1) || 1, h: Math.abs(c.y2 - c.y1) || 1 });
      }
    }
  }
  return out;
}

/** Tutor elements where they are now (after any moves by the student). */
function sceneAnchors(
  scene: VisualBoardScene | null | undefined,
  edits: Record<string, TutorEdit> | undefined = scene ? studentSketchStore.getTutorEdits(scene.id, false) : undefined,
): Anchor[] {
  if (!scene) return [];
  if (scene.kind === 'chalk_scene') return chalkAnchors(scene.elements, 0, 0, [], edits);
  if (scene.kind === 'whiteboard') return whiteboardAnchors(scene, edits);
  return [];
}

/** Centre of a tutor element (all its anchors, e.g. every cell of an array). */
function elementCentre(anchors: Anchor[], id: string): [number, number] | null {
  const mine = anchors.filter((a) => a.id === id || a.id.startsWith(`${id}[`));
  if (!mine.length) return null;
  const x0 = Math.min(...mine.map((a) => a.x));
  const y0 = Math.min(...mine.map((a) => a.y));
  const x1 = Math.max(...mine.map((a) => a.x + a.w));
  const y1 = Math.max(...mine.map((a) => a.y + a.h));
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

/** How the student and the tutor call a tutor element ("Target model", "\"x = 3\""). */
export function tutorElementName(scene: VisualBoardScene | null | undefined, id: string): string {
  if (!scene) return id;
  if (scene.kind === 'chalk_scene') {
    const find = (els: ChalkElement[]): ChalkElement | null => {
      for (const el of els) {
        if (el.id === id) return el;
        if (el.type === 'group') {
          const hit = find(el.children);
          if (hit) return hit;
        }
      }
      return null;
    };
    const el = find(scene.elements);
    if (!el) return id;
    if (el.label) return `"${el.label}"`;
    if (el.type === 'text') return `text "${el.text}"`;
    if (el.type === 'equation') return `formula ${el.latex}`;
    return `${el.type} ${el.id}`;
  }
  if (scene.kind === 'whiteboard') {
    for (const layer of scene.layers) {
      const c = layer.commands.find((x) => x.id === id);
      if (!c) continue;
      const text = 'text' in c && typeof c.text === 'string' ? c.text : '';
      if (c.label) return `"${c.label}"`;
      if (text) return `"${text}"`;
      return `${c.op === 'shape' ? c.kind : c.op} ${c.id}`;
    }
  }
  return id;
}

/**
 * What the student changed in the TUTOR's drawing (moved / recoloured parts).
 * The coordinates in BoardFacts above are where the tutor drew them; this
 * says where they are now.
 */
export function describeTutorEdits(
  scene: VisualBoardScene | null | undefined,
  edits: Record<string, TutorEdit>,
): string {
  const ids = Object.keys(edits);
  if (!scene || ids.length === 0) return '';
  const before = sceneAnchors(scene, {});
  const after = sceneAnchors(scene, edits);
  const lines = ids.slice(0, 16).map((id) => {
    const e = edits[id];
    const parts: string[] = [];
    if (e.dx || e.dy) {
      const a = elementCentre(before, id);
      const b = elementCentre(after, id);
      parts.push(
        a && b
          ? `moved from around (${r(a[0])},${r(a[1])}) to (${r(b[0])},${r(b[1])})`
          : `moved by (${e.dx > 0 ? '+' : ''}${r(e.dx)},${e.dy > 0 ? '+' : ''}${r(e.dy)})`,
      );
      const near = b ? anchorAt(after.filter((x) => x.id !== id && !x.id.startsWith(`${id}[`)), b[0], b[1]) : null;
      if (near) parts.push(`now next to ${names([near])}`);
    }
    if (e.color) parts.push(`recoloured ${e.color}`);
    const turn = Math.round((((e.rotate ?? 0) % 360) + 360) % 360);
    if (turn) parts.push(`turned ${turn}° clockwise around its centre`);
    return `- ${tutorElementName(scene, id)} [${id}]: ${parts.join(', ')}`;
  });
  return [
    `StudentChangesToYourDrawing (the student rearranged parts of YOUR board — the picture shows them where they are now; ask yourself whether the new arrangement is still correct):`,
    ...lines,
  ].join('\n');
}

const area = (a: Anchor) => a.w * a.h;

/** The tutor element at (or right next to) a point: the smallest one wins. */
function anchorAt(anchors: Anchor[], x: number, y: number): Anchor | null {
  const inside = anchors.filter((a) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h);
  if (inside.length) return inside.reduce((b, a) => (area(a) < area(b) ? a : b));
  let best: Anchor | null = null;
  let bestD = 36;
  for (const a of anchors) {
    const dx = Math.max(a.x - x, 0, x - (a.x + a.w));
    const dy = Math.max(a.y - y, 0, y - (a.y + a.h));
    const d = Math.hypot(dx, dy);
    if (d < bestD) {
      bestD = d;
      best = a;
    }
  }
  return best;
}

/** Tutor elements whose centre lies inside a box (what a student circle/box marks). */
function anchorsInside(anchors: Anchor[], x: number, y: number, w: number, h: number, ellipse: boolean): Anchor[] {
  return anchors.filter((a) => {
    const cx = a.x + a.w / 2;
    const cy = a.y + a.h / 2;
    if (ellipse) {
      const nx = (cx - (x + w / 2)) / (w / 2);
      const ny = (cy - (y + h / 2)) / (h / 2);
      return nx * nx + ny * ny <= 1;
    }
    return cx >= x && cx <= x + w && cy >= y && cy <= y + h;
  });
}

const names = (as: Anchor[]) =>
  as.slice(0, 5).map((a) => (a.label === a.id ? a.id : `${a.label} [${a.id}]`)).join(', ') + (as.length > 5 ? ` +${as.length - 5} more` : '');

/** Short name the tutor and the edit log use for a shape (S1, S2…). */
export function studentShapeName(shapes: StudentShape[], id: string): string {
  const i = shapes.findIndex((s) => s.id === id);
  return i >= 0 ? `S${i + 1}` : 'a shape';
}

const STUDENT_COLOR_NAMES: Record<string, string> = {
  '#FACC15': 'yellow',
  '#F472B6': 'pink',
  '#22D3EE': 'cyan',
  '#4ADE80': 'green',
  '#FB923C': 'orange',
  '#F87171': 'red',
  '#F8FAFC': 'white',
};

export function describeStudentShape(shape: StudentShape, anchors: Anchor[] = []): string {
  const col = STUDENT_COLOR_NAMES[shape.color] ?? shape.color;
  const fill = shape.filled ? ' filled' : '';
  if (shape.kind === 'text') {
    const at = anchorAt(anchors, shape.x ?? 0, shape.y ?? 0);
    const tilt = Math.round((((shape.rotation ?? 0) % 360) + 360) % 360);
    return `${col} text "${shape.text ?? ''}" at (${r(shape.x)},${r(shape.y)})${tilt ? `, tilted ${tilt}°` : ''}${at ? ` — next to ${names([at])}` : ''}`;
  }
  if (shape.x !== undefined && shape.w !== undefined && shape.h !== undefined) {
    const x = shape.x;
    const y = shape.y ?? 0;
    const w = shape.w;
    const h = shape.h;
    const turn = Math.round((((shape.rotation ?? 0) % 360) + 360) % 360);
    const turned = turn && shape.kind !== 'circle' ? `, turned ${turn}° clockwise` : '';
    const geo =
      shape.kind === 'circle'
        ? `circle centre (${r(x + w / 2)},${r(y + h / 2)}) r${r(w / 2)}`
        : shape.kind === 'ellipse'
          ? `ellipse centre (${r(x + w / 2)},${r(y + h / 2)}) ${r(w)}x${r(h)}`
          : `rectangle x${r(x)}..${r(x + w)} y${r(y)}..${r(y + h)}`;
    const inside = anchorsInside(anchors, x, y, w, h, shape.kind !== 'rect');
    return `${col}${fill} ${geo}${turned}${inside.length ? ` — encloses ${names(inside)}` : ''}`;
  }
  const pts = shape.points ?? [];
  if ((shape.kind === 'arrow' || shape.kind === 'line') && pts.length >= 2) {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const from = anchorAt(anchors, a[0], a[1]);
    const to = anchorAt(anchors, b[0], b[1]);
    const rel =
      shape.kind === 'arrow'
        ? `${from ? ` from ${names([from])}` : ''}${to ? ` pointing at ${names([to])}` : ''}`
        : `${from || to ? ` connecting ${from ? names([from]) : 'empty space'} and ${to ? names([to]) : 'empty space'}` : ''}`;
    return `${col} ${shape.kind} (${r(a[0])},${r(a[1])})→(${r(b[0])},${r(b[1])})${rel ? ` —${rel}` : ''}`;
  }
  if (pts.length) {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    const w = Math.max(...xs) - x;
    const h = Math.max(...ys) - y;
    const inside = shape.kind === 'freehand' ? [] : anchorsInside(anchors, x, y, w, h, false);
    const geo =
      shape.kind === 'freehand'
        ? `freehand stroke over x${r(x)}..${r(x + w)} y${r(y)}..${r(y + h)}`
        : `${shape.kind} ${pts.map(([px, py]) => `(${r(px)},${r(py)})`).join(' ')}`;
    const over = shape.kind === 'freehand' ? anchorAt(anchors, x + w / 2, y + h / 2) : null;
    return `${col}${fill} ${geo}${inside.length ? ` — encloses ${names(inside)}` : ''}${over ? ` — over ${names([over])}` : ''}`;
  }
  return `${col} ${shape.kind}`;
}

function studentBox(s: StudentShape): { x: number; y: number; w: number; h: number } {
  if (s.kind === 'text') {
    const fs = s.fontSize ?? 22;
    const w = Math.max(20, (s.text ?? '').length * fs * 0.55);
    return { x: (s.x ?? 0) - w / 2, y: (s.y ?? 0) - fs, w, h: fs * 1.3 };
  }
  if (s.x !== undefined && s.w !== undefined) return { x: s.x, y: s.y ?? 0, w: s.w, h: s.h ?? 0 };
  const pts = s.points ?? [[0, 0]];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Student shapes that touch (within 24 px) grouped into drawn objects. */
export function studentObjects(shapes: StudentShape[]): Array<{ members: number[]; box: { x: number; y: number; w: number; h: number } }> {
  const boxes = shapes.map(studentBox);
  const parent = shapes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const near = (a: (typeof boxes)[number], b: (typeof boxes)[number]) =>
    Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), 0) <= 24 && Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h), 0) <= 24;
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) if (near(boxes[i], boxes[j])) parent[find(i)] = find(j);
  const groups = new Map<number, number[]>();
  shapes.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  return Array.from(groups.values()).map((members) => {
    const bs = members.map((i) => boxes[i]);
    const x = Math.min(...bs.map((b) => b.x));
    const y = Math.min(...bs.map((b) => b.y));
    return { members, box: { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y } };
  });
}

/**
 * What the STUDENT drew on top of the board, related to the tutor's elements
 * ("red circle — encloses cell 3"), plus their recent edits.
 */
export function describeStudentSketch(
  scene: VisualBoardScene | null | undefined,
  shapes: StudentShape[],
  recentEdits: string[] = [],
): string {
  if (shapes.length === 0 && recentEdits.length === 0) return '';
  const anchors = sceneAnchors(scene);
  const lines = shapes.slice(0, 24).map((s, i) => `S${i + 1}: ${describeStudentShape(s, anchors)}`);
  const objects = studentObjects(shapes).filter((o) => o.members.length > 1);
  const text = [
    `StudentDrawing (shapes the STUDENT drew on top of the board — they show what the student thinks; check them against the board, they may be wrong):`,
    ...(lines.length ? lines : ['(no shapes right now)']),
    ...objects.map(
      (o) =>
        `Drawn object: ${o.members.map((i) => `S${i + 1}`).join('+')} touch each other and form ONE drawing over x${r(o.box.x)}..${r(o.box.x + o.box.w)} y${r(o.box.y)}..${r(o.box.y + o.box.h)} (look at the image to see what it is; move these together).`,
    ),
    ...(recentEdits.length ? [`Student's recent edits (oldest first): ${recentEdits.join('; ')}`] : []),
  ].join('\n');
  return text.length > 1800 ? `${text.slice(0, 1800)}…` : text;
}

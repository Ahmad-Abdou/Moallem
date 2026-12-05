/**
 * The student's notebook layer on top of a board.
 *
 * - Pen with shape assist: a rough mouse loop becomes a clean circle, a wobbly
 *   box a rectangle, a line with a hook an arrow (see shapeRecognition.ts).
 * - Select: move, resize, recolor, fill, delete; Ctrl+Z undoes.
 * - Text labels.
 * - "Check my drawing" asks the tutor, which sees this layer in its board image
 *   and as text (every shape, what tutor element it encloses or points at, and
 *   the student's recent edits).
 *
 * Shapes live in the board's own 960x540 coordinates, so they stay on the same
 * tutor elements at any screen size.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { StudentMotionSpec, StudentShape, VisualBoardScene } from '../shared/types';
import { computeFrame, enginePoint, exhaustRunning, StudentScene } from './studentMotion';
import { describeStudentShape, studentShapeName, tutorElementName } from '../sync/boardFacts';
import { Icon } from '../ui/Icon';
import { studentSketchStore } from '../sync/studentSketchStore';
import { bidiTextProps } from './ChalkTheme';
import { lastWhiteboardHitBoxes } from './DrawCommandEngine';
import { findArrowHeadTarget, recognizeStroke } from './shapeRecognition';
import { MOVABLE_WHITEBOARD_OPS, type TutorEdit } from './tutorEdits';

type Pt = [number, number];
type Tool = 'pen' | 'select' | 'text' | 'eraser';

const COLORS: Array<{ hex: string; name: string }> = [
  { hex: '#FACC15', name: 'yellow' },
  { hex: '#F472B6', name: 'pink' },
  { hex: '#22D3EE', name: 'cyan' },
  { hex: '#4ADE80', name: 'green' },
  { hex: '#FB923C', name: 'orange' },
  { hex: '#F87171', name: 'red' },
  { hex: '#F8FAFC', name: 'white' },
];
const colorName = (hex: string) => COLORS.find((c) => c.hex === hex)?.name ?? hex;
const CLOSED_KINDS = new Set(['circle', 'ellipse', 'rect', 'triangle', 'polygon']);

let idCounter = 0;
const newId = () => `s${Date.now().toString(36)}${(idCounter++).toString(36)}`;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function shapeBox(s: StudentShape): Box {
  if (s.kind === 'text') {
    const fs = s.fontSize ?? 22;
    const w = Math.max(20, (s.text ?? '').length * fs * 0.55);
    return { x: (s.x ?? 0) - w / 2, y: (s.y ?? 0) - fs, w, h: fs * 1.3 };
  }
  if (s.x !== undefined && s.w !== undefined) return { x: s.x, y: s.y ?? 0, w: s.w, h: s.h ?? 0 };
  const pts = s.points ?? [];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function translate(s: StudentShape, dx: number, dy: number): StudentShape {
  return {
    ...s,
    ...(s.x !== undefined ? { x: s.x + dx, y: (s.y ?? 0) + dy } : {}),
    ...(s.points ? { points: s.points.map(([x, y]) => [x + dx, y + dy] as Pt) } : {}),
  };
}

/** Shapes made of points turn their points; box shapes and text keep a `rotation`. */
const POINT_KINDS = new Set(['line', 'arrow', 'triangle', 'polygon', 'freehand']);

function rotatePt([x, y]: Pt, [cx, cy]: Pt, deg: number): Pt {
  const a = (deg * Math.PI) / 180;
  return [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
}

const centreOf = (b: Box): Pt => [b.x + b.w / 2, b.y + b.h / 2];
const norm = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

/** The shape turned by `deg` degrees (clockwise) around its own centre. */
function rotateShape(s: StudentShape, deg: number): StudentShape {
  if (POINT_KINDS.has(s.kind) && s.points) {
    const c = centreOf(shapeBox(s));
    return { ...s, points: s.points.map((q) => rotatePt(q, c, deg)) };
  }
  return { ...s, rotation: norm((s.rotation ?? 0) + deg) };
}

/** Snaps an angle to the nearest 15 degrees when it is within 4 degrees of it. */
function snapAngle(deg: number): number {
  const k = Math.round(deg / 15) * 15;
  return Math.abs(deg - k) <= 4 ? k : deg;
}

/** Maps a shape from one bounding box onto another (resize by a corner). */
function refit(s: StudentShape, from: Box, to: Box): StudentShape {
  const sx = to.w / Math.max(1, from.w);
  const sy = to.h / Math.max(1, from.h);
  const map = ([x, y]: Pt): Pt => [to.x + (x - from.x) * sx, to.y + (y - from.y) * sy];
  if (s.kind === 'text') {
    return { ...s, fontSize: Math.max(10, Math.min(72, (s.fontSize ?? 22) * sy)), x: to.x + to.w / 2, y: to.y + to.h * 0.8 };
  }
  if (s.kind === 'circle') {
    const d = Math.max(to.w, to.h);
    return { ...s, x: to.x, y: to.y, w: d, h: d };
  }
  if (s.x !== undefined) return { ...s, x: to.x, y: to.y, w: to.w, h: to.h };
  return { ...s, points: (s.points ?? []).map(map) };
}

function freehandPath(pts: Pt[]): string {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
}

function ShapeView({
  shape,
  selected,
  interactive,
}: {
  shape: StudentShape;
  selected: boolean;
  interactive: boolean;
}) {
  const sw = shape.strokeWidth ?? 3.5;
  const common = {
    stroke: shape.color,
    strokeWidth: sw,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: shape.filled && CLOSED_KINDS.has(shape.kind) ? `${shape.color}55` : 'none',
    style: { filter: selected ? `drop-shadow(0 0 6px ${shape.color})` : undefined },
  };
  // A wide invisible outline makes thin shapes easy to grab.
  const hit = interactive
    ? { stroke: 'transparent', strokeWidth: 16, fill: shape.filled || shape.kind === 'text' ? 'transparent' : 'none', pointerEvents: 'all' as const }
    : null;

  let body: React.ReactNode;
  let hitBody: React.ReactNode = null;
  const pts = shape.points ?? [];
  switch (shape.kind) {
    case 'line':
    case 'arrow': {
      const [a, b] = [pts[0], pts[pts.length - 1]];
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const head = 14 + sw * 1.5;
      const p1: Pt = [b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45)];
      const p2: Pt = [b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45)];
      body = (
        <>
          <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} {...common} fill="none" />
          {shape.kind === 'arrow' && (
            <polygon points={`${b[0]},${b[1]} ${p1[0]},${p1[1]} ${p2[0]},${p2[1]}`} fill={shape.color} stroke={shape.color} strokeWidth={1.5} strokeLinejoin="round" />
          )}
        </>
      );
      if (hit) hitBody = <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} {...hit} />;
      break;
    }
    case 'circle':
    case 'ellipse': {
      const e = { cx: (shape.x ?? 0) + (shape.w ?? 0) / 2, cy: (shape.y ?? 0) + (shape.h ?? 0) / 2, rx: (shape.w ?? 0) / 2, ry: (shape.h ?? 0) / 2 };
      body = <ellipse {...e} {...common} />;
      if (hit) hitBody = <ellipse {...e} {...hit} />;
      break;
    }
    case 'rect': {
      const rr = { x: shape.x, y: shape.y, width: shape.w, height: shape.h, rx: 5 };
      body = <rect {...rr} {...common} />;
      if (hit) hitBody = <rect {...rr} {...hit} />;
      break;
    }
    case 'triangle':
    case 'polygon': {
      const p = pts.map(([x, y]) => `${x},${y}`).join(' ');
      body = <polygon points={p} {...common} />;
      if (hit) hitBody = <polygon points={p} {...hit} />;
      break;
    }
    case 'text': {
      const fs = shape.fontSize ?? 22;
      body = (
        <text
          x={shape.x}
          y={shape.y}
          fill={shape.color}
          fontSize={fs}
          fontWeight={600}
          fontFamily='"Patrick Hand", "Segoe Print", "Comic Sans MS", Tahoma, sans-serif'
          {...bidiTextProps(shape.text ?? '', 'middle')}
          style={common.style}
        >
          {shape.text}
        </text>
      );
      if (hit) {
        const b = shapeBox(shape);
        hitBody = <rect x={b.x} y={b.y} width={b.w} height={b.h} {...hit} />;
      }
      break;
    }
    default: {
      const d = freehandPath(pts);
      body = <path d={d} {...common} fill="none" />;
      if (hit) hitBody = <path d={d} {...hit} fill="none" />;
    }
  }
  return (
    <g
      data-student-shape={shape.id}
      style={{ cursor: interactive ? 'move' : undefined }}
      transform={shape.rotation ? `rotate(${shape.rotation} ${centreOf(shapeBox(shape)).join(' ')})` : undefined}
    >
      {body}
      {hitBody}
    </g>
  );
}

/**
 * The tutor element under a board point, with its box as drawn right now.
 * Chalk boards are SVG, so the real rendered boxes are measured; whiteboards
 * are a canvas, so the hit boxes of the last drawn frame are used. The
 * smallest element containing the point wins (a label over a node box).
 */
function pickTutorElement(
  scene: VisualBoardScene,
  stage: HTMLElement | null,
  overlay: SVGSVGElement | null,
  p: Pt,
  VW: number,
  VH: number,
): { id: string; box: Box } | null {
  const PAD = 8;
  const candidates: Array<{ id: string; box: Box }> = [];
  if (scene.kind === 'chalk_scene') {
    const root = stage?.querySelector('[data-testid="chalk-scene-svg"] [data-chalk-elements]');
    const ov = overlay?.getBoundingClientRect();
    if (!root || !ov || ov.width === 0) return null;
    for (const node of Array.from(root.children)) {
      const id = node.getAttribute('data-chalk-id');
      if (!id) continue;
      const r = node.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      candidates.push({
        id,
        box: {
          x: ((r.left - ov.left) / ov.width) * VW,
          y: ((r.top - ov.top) / ov.height) * VH,
          w: (r.width / ov.width) * VW,
          h: (r.height / ov.height) * VH,
        },
      });
    }
  } else if (scene.kind === 'whiteboard') {
    const movable = new Set(
      scene.layers.flatMap((l) => l.commands).filter((c) => MOVABLE_WHITEBOARD_OPS.has(c.op)).map((c) => c.id),
    );
    for (const hb of lastWhiteboardHitBoxes.get(scene.id) ?? []) {
      if (movable.has(hb.id)) candidates.push({ id: hb.id, box: { x: hb.x, y: hb.y, w: hb.w, h: hb.h } });
    }
  }
  const hits = candidates.filter(
    ({ box: b }) => p[0] >= b.x - PAD && p[0] <= b.x + b.w + PAD && p[1] >= b.y - PAD && p[1] <= b.y + b.h + PAD,
  );
  if (!hits.length) return null;
  // Several hit boxes can share an id (an array's cells): merge them.
  const pick = hits.reduce((a, b) => (b.box.w * b.box.h < a.box.w * a.box.h ? b : a));
  const same = candidates.filter((c) => c.id === pick.id).map((c) => c.box);
  const x0 = Math.min(...same.map((b) => b.x));
  const y0 = Math.min(...same.map((b) => b.y));
  const x1 = Math.max(...same.map((b) => b.x + b.w));
  const y1 = Math.max(...same.map((b) => b.y + b.h));
  return { id: pick.id, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}

const NO_EDIT: TutorEdit = { dx: 0, dy: 0 };

/** Round grip on a stem above a selection: drag it around to turn the thing. */
function RotateHandle({ id, cx, top, unit, color }: { id: string; cx: number; top: number; unit: number; color: string }) {
  const stem = 22 / unit;
  return (
    <g>
      <line x1={cx} y1={top} x2={cx} y2={top - stem} stroke={color} strokeWidth={1.5 / unit} pointerEvents="none" />
      <circle
        data-handle={id}
        cx={cx}
        cy={top - stem}
        r={7 / unit}
        fill="#0F172A"
        stroke={color}
        strokeWidth={2 / unit}
        pointerEvents="all"
        style={{ cursor: 'grab' }}
      >
        <title>Drag to turn (snaps to 15°)</title>
      </circle>
    </g>
  );
}

export interface StudentSketchLayerProps {
  scene: VisualBoardScene;
  stageRef: React.RefObject<HTMLDivElement | null>;
  /** Drawing tools are open (otherwise the layer only shows the shapes). */
  active: boolean;
  onClose: () => void;
  /** 'bar': tools across the top while drawing. 'dock': Stitch focus-mode dock,
   *  always shown on the left; picking a tool turns drawing on. */
  variant?: 'bar' | 'dock';
  onActivate?: () => void;
  /** Start with this tool when the tools open. */
  initialTool?: 'pen' | 'select';
}

type Drag =
  | { mode: 'draw'; pts: Pt[] }
  | { mode: 'move'; id: string; start: Pt; orig: StudentShape; moved: boolean }
  | { mode: 'resize'; id: string; corner: 0 | 1 | 2 | 3; orig: StudentShape; box: Box }
  | { mode: 'endpoint'; id: string; end: 0 | 1; orig: StudentShape }
  /** Dragging one of the TUTOR's elements. */
  | { mode: 'tutorMove'; id: string; start: Pt; orig: TutorEdit; moved: boolean }
  /** Turning a shape (or a tutor element) around its centre with the rotate handle. */
  | { mode: 'rotate'; id: string; orig: StudentShape; centre: Pt; startAngle: number }
  | { mode: 'tutorRotate'; id: string; orig: TutorEdit; centre: Pt; startAngle: number };

/** A selected tutor element: its box when picked, and its offset at that time. */
interface TutorSelection {
  id: string;
  box: Box;
  base: TutorEdit;
}

export const StudentSketchLayer: React.FC<StudentSketchLayerProps> = ({
  scene,
  stageRef,
  active,
  onClose,
  variant = 'bar',
  onActivate,
  initialTool,
}) => {
  const sceneId = scene.id;
  const VW = scene.kind === 'whiteboard' && scene.width > 0 ? scene.width : 960;
  const VH = scene.kind === 'whiteboard' && scene.height > 0 ? scene.height : 540;

  const shapes = useSyncExternalStore(
    (cb) => studentSketchStore.subscribe(cb),
    () => studentSketchStore.get(sceneId),
  );
  // Re-render on tutor-element edits and live drags too.
  useSyncExternalStore(
    (cb) => studentSketchStore.subscribe(cb),
    () => studentSketchStore.getVersion(),
  );
  const planning = studentSketchStore.getPlanning(sceneId);
  const lastMotion = studentSketchStore.getLastMotion(sceneId);
  const [tutorSel, setTutorSel] = useState<TutorSelection | null>(null);
  const [tool, setTool] = useState<Tool>(initialTool ?? 'pen');
  const [assist, setAssist] = useState(true);
  const [color, setColor] = useState(COLORS[0].hex);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<StudentShape | null>(null); // shape being moved/resized
  const [stroke, setStroke] = useState<Pt[] | null>(null);
  const [ghost, setGhost] = useState<{ pts: Pt[]; key: number } | null>(null);
  const [textAt, setTextAt] = useState<Pt | null>(null);
  const [textValue, setTextValue] = useState('');
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<Drag | null>(null);

  // Sit exactly on the tutor's drawing surface (the chalk SVG or the whiteboard
  // canvas), so 960x540 here is 960x540 there.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const findSurface = (): Element =>
      stage.querySelector('[data-testid="chalk-scene-svg"]') ??
      Array.from(stage.querySelectorAll('canvas'))
        .filter((c) => !c.closest('[data-annotation-overlay]'))
        .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ??
      stage;
    const measure = () => {
      const surf = findSurface();
      const sr = stage.getBoundingClientRect();
      const r = surf.getBoundingClientRect();
      setRect((prev) => {
        const next = { left: r.left - sr.left, top: r.top - sr.top, width: r.width, height: r.height };
        return prev && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.top - next.top) < 0.5 &&
          Math.abs(prev.width - next.width) < 0.5 && Math.abs(prev.height - next.height) < 0.5
          ? prev
          : next;
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    const surf = findSurface();
    if (surf !== stage) ro.observe(surf);
    window.addEventListener('resize', measure);
    const t = window.setInterval(measure, 1000); // surface may mount later (streaming)
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.clearInterval(t);
    };
  }, [stageRef, sceneId, scene.kind]);

  useEffect(() => {
    if (!active) {
      setSelectedId(null);
      setTextAt(null);
      return;
    }
    studentSketchStore.sketchingSceneId = sceneId;
    return () => {
      if (studentSketchStore.sketchingSceneId === sceneId) studentSketchStore.sketchingSceneId = null;
      studentSketchStore.strokeActive = false;
    };
  }, [active, sceneId]);

  const commit = useCallback(
    (next: StudentShape[], description: string) => studentSketchStore.set(sceneId, next, description),
    [sceneId],
  );

  const toBoard = (e: React.PointerEvent | PointerEvent): Pt => {
    const svg = svgRef.current;
    if (!svg) return [0, 0];
    const r = svg.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * VW, ((e.clientY - r.top) / r.height) * VH];
  };

  const nameOf = (id: string) => studentShapeName(shapes, id);
  const capture = (pointerId: number) => {
    studentSketchStore.strokeActive = true;
    try {
      svgRef.current?.setPointerCapture(pointerId);
    } catch {
      /* pointer already gone (or synthetic): moves still reach the layer */
    }
  };
  const selected = shapes.find((s) => s.id === selectedId) ?? null;

  // ── Pointer handling ──────────────────────────────────────────────────────
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!active || e.button !== 0) return;
    e.stopPropagation();
    const p = toBoard(e);
    const target = e.target as Element;
    const handle = target.closest('[data-handle]');
    const shapeEl = target.closest('[data-student-shape]');
    const shapeId = shapeEl?.getAttribute('data-student-shape') ?? null;

    const angleTo = (c: Pt) => (Math.atan2(p[1] - c[1], p[0] - c[0]) * 180) / Math.PI;
    if (handle && handle.getAttribute('data-handle') === 'tutor-rot' && tutorSel) {
      const c = centreOf(tutorSelBox() ?? tutorSel.box);
      const orig = studentSketchStore.tutorEdit(sceneId, tutorSel.id) ?? NO_EDIT;
      dragRef.current = { mode: 'tutorRotate', id: tutorSel.id, orig, centre: c, startAngle: angleTo(c) };
      capture(e.pointerId);
      return;
    }
    if (handle && selected) {
      const h = handle.getAttribute('data-handle') ?? '';
      if (h === 'rot') {
        const c = centreOf(shapeBox(selected));
        dragRef.current = { mode: 'rotate', id: selected.id, orig: selected, centre: c, startAngle: angleTo(c) };
        capture(e.pointerId);
        return;
      }
      if (h.startsWith('end')) {
        dragRef.current = { mode: 'endpoint', id: selected.id, end: h === 'end0' ? 0 : 1, orig: selected };
      } else {
        dragRef.current = { mode: 'resize', id: selected.id, corner: Number(h.slice(1)) as 0 | 1 | 2 | 3, orig: selected, box: shapeBox(selected) };
      }
      capture(e.pointerId);
      return;
    }

    if (tool === 'eraser') {
      if (shapeId) {
        const s = shapes.find((x) => x.id === shapeId);
        if (s) commit(shapes.filter((x) => x.id !== shapeId), `deleted ${nameOf(shapeId)} (${s.kind})`);
      }
      return;
    }
    if (tool === 'text') {
      // Keep the browser from moving focus to the page on this press: that
      // would blur (and close) the label box that is about to open.
      e.preventDefault();
      if (textAt && textValue.trim()) commitText();
      setTextAt(p);
      setTextValue('');
      return;
    }
    if (tool === 'select' || (shapeId && tool === 'pen' && e.altKey)) {
      if (shapeId) {
        const s = shapes.find((x) => x.id === shapeId)!;
        setSelectedId(shapeId);
        setTutorSel(null);
        dragRef.current = { mode: 'move', id: shapeId, start: p, orig: s, moved: false };
        capture(e.pointerId);
        return;
      }
      setSelectedId(null);
      // Not one of the student's shapes: one of the tutor's elements?
      const picked = tool === 'select' ? pickTutorElement(scene, stageRef.current, svgRef.current, p, VW, VH) : null;
      if (picked) {
        const orig = studentSketchStore.tutorEdit(sceneId, picked.id) ?? NO_EDIT;
        setTutorSel({ ...picked, base: orig });
        dragRef.current = { mode: 'tutorMove', id: picked.id, start: p, orig, moved: false };
        capture(e.pointerId);
      } else {
        setTutorSel(null);
      }
      return;
    }
    // Pen
    setSelectedId(null);
    dragRef.current = { mode: 'draw', pts: [p] };
    setStroke([p]);
    capture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    let p = toBoard(e);
    if (d.mode === 'draw') {
      const last = d.pts[d.pts.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.5) return;
      d.pts.push(p);
      setStroke(d.pts.slice());
    } else if (d.mode === 'move') {
      const dx = p[0] - d.start[0];
      const dy = p[1] - d.start[1];
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      setDraft(translate(d.orig, dx, dy));
    } else if (d.mode === 'rotate' || d.mode === 'tutorRotate') {
      const ang = (Math.atan2(p[1] - d.centre[1], p[0] - d.centre[0]) * 180) / Math.PI;
      const delta = ang - d.startAngle;
      if (d.mode === 'rotate') {
        const total = snapAngle((d.orig.rotation ?? 0) + delta);
        setDraft(rotateShape(d.orig, POINT_KINDS.has(d.orig.kind) ? snapAngle(delta) : total - (d.orig.rotation ?? 0)));
      } else {
        const total = snapAngle((d.orig.rotate ?? 0) + delta);
        studentSketchStore.previewTutorEdit(sceneId, d.id, { ...d.orig, rotate: total });
      }
    } else if (d.mode === 'resize') {
      // A turned shape resizes in its own (unturned) frame.
      if (d.orig.rotation) p = rotatePt(p, centreOf(d.box), -d.orig.rotation);
      const b = d.box;
      // Opposite corner stays fixed. Corners: 0 TL, 1 TR, 2 BR, 3 BL.
      const fx = d.corner === 0 || d.corner === 3 ? b.x + b.w : b.x;
      const fy = d.corner === 0 || d.corner === 1 ? b.y + b.h : b.y;
      let nx = Math.min(fx, p[0]);
      let ny = Math.min(fy, p[1]);
      let nw = Math.max(8, Math.abs(p[0] - fx));
      let nh = Math.max(8, Math.abs(p[1] - fy));
      if (e.shiftKey || d.orig.kind === 'circle') {
        const k = Math.max(nw / Math.max(1, b.w), nh / Math.max(1, b.h));
        nw = b.w * k;
        nh = b.h * k;
        nx = p[0] < fx ? fx - nw : fx;
        ny = p[1] < fy ? fy - nh : fy;
      }
      if (d.orig.rotation) {
        // The turn is about the box centre, which moves as the box grows: shift
        // the box so the held corner stays where it is on screen.
        const was = rotatePt([fx, fy], centreOf(b), d.orig.rotation);
        const now = rotatePt([fx, fy], centreOf({ x: nx, y: ny, w: nw, h: nh }), d.orig.rotation);
        nx += was[0] - now[0];
        ny += was[1] - now[1];
      }
      setDraft(refit(d.orig, b, { x: nx, y: ny, w: nw, h: nh }));
    } else if (d.mode === 'endpoint') {
      const pts = (d.orig.points ?? []).slice();
      pts[d.end === 0 ? 0 : pts.length - 1] = p;
      setDraft({ ...d.orig, points: pts });
    } else if (d.mode === 'tutorMove') {
      const dx = p[0] - d.start[0];
      const dy = p[1] - d.start[1];
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      if (d.moved) studentSketchStore.previewTutorEdit(sceneId, d.id, { ...d.orig, dx: d.orig.dx + dx, dy: d.orig.dy + dy });
    }
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    studentSketchStore.strokeActive = false;
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* not captured */
    }
    if (!d) return;
    if (d.mode === 'draw') {
      setStroke(null);
      finishStroke(d.pts);
      return;
    }
    if (d.mode === 'tutorRotate') {
      const live = studentSketchStore.tutorEdit(sceneId, d.id);
      if (!live || (live.rotate ?? 0) === (d.orig.rotate ?? 0)) {
        studentSketchStore.previewTutorEdit(sceneId, d.id, null);
        return;
      }
      studentSketchStore.setTutorEdit(sceneId, d.id, live, `turned the tutor's ${tutorElementName(scene, d.id)} to ${norm(live.rotate ?? 0)} degrees`);
      return;
    }
    if (d.mode === 'tutorMove') {
      const live = studentSketchStore.tutorEdit(sceneId, d.id);
      if (!d.moved || !live) {
        studentSketchStore.previewTutorEdit(sceneId, d.id, null);
        return;
      }
      const sel = tutorSel?.id === d.id ? tutorSel : null;
      const where = (ox: number, oy: number) =>
        sel
          ? `(${Math.round(sel.box.x + sel.box.w / 2 + ox - sel.base.dx)},${Math.round(sel.box.y + sel.box.h / 2 + oy - sel.base.dy)})`
          : '';
      studentSketchStore.setTutorEdit(
        sceneId,
        d.id,
        live,
        `moved the tutor's ${tutorElementName(scene, d.id)} from around ${where(d.orig.dx, d.orig.dy)} to ${where(live.dx, live.dy)}`,
      );
      return;
    }
    const next = draft;
    setDraft(null);
    if (!next) return;
    const name = nameOf(d.id);
    const list = shapes.map((s) => (s.id === d.id ? next : s));
    if (d.mode === 'move') {
      if (!d.moved) return;
      const a = shapeBox(d.orig);
      const b = shapeBox(next);
      commit(
        list,
        `moved ${name} (${next.kind}) from centre (${Math.round(a.x + a.w / 2)},${Math.round(a.y + a.h / 2)}) to (${Math.round(b.x + b.w / 2)},${Math.round(b.y + b.h / 2)})`,
      );
    } else if (d.mode === 'resize') {
      const b = shapeBox(next);
      commit(list, `resized ${name} (${next.kind}) to ${Math.round(b.w)}x${Math.round(b.h)}`);
    } else if (d.mode === 'rotate') {
      commit(list, `turned ${name} (${next.kind})${next.rotation !== undefined ? ` to ${next.rotation} degrees` : ''}`);
    } else if (d.mode === 'endpoint') {
      const pts = next.points ?? [];
      const moved = d.end === 0 ? pts[0] : pts[pts.length - 1];
      commit(list, `moved an end of ${name} (${next.kind}) to (${Math.round(moved[0])},${Math.round(moved[1])})`);
    }
  };

  const finishStroke = (pts: Pt[]) => {
    if (pts.length < 2) return;
    // A small "V" at the end of a line turns that line into an arrow.
    if (assist) {
      const lines = shapes
        .map((s, index) => ({ s, index }))
        .filter(({ s }) => s.kind === 'line' && s.points && s.points.length >= 2)
        .map(({ s, index }) => ({ index, a: s.points![0], b: s.points![s.points!.length - 1] }));
      const head = findArrowHeadTarget(pts, lines);
      if (head) {
        const line = shapes[head.index];
        const lp = line.points!;
        const points: Pt[] = head.tipAtEnd ? [lp[0], lp[lp.length - 1]] : [lp[lp.length - 1], lp[0]];
        const arrow: StudentShape = { ...line, kind: 'arrow', points, recognized: true };
        showGhost(pts);
        commit(
          shapes.map((s, i) => (i === head.index ? arrow : s)),
          `turned ${nameOf(line.id)} into an arrow pointing to (${Math.round(points[1][0])},${Math.round(points[1][1])})`,
        );
        return;
      }
    }
    const rec = assist ? recognizeStroke(pts) : pts.length > 1 ? { kind: 'freehand' as const, points: pts, recognized: false } : null;
    if (!rec) return;
    const shape: StudentShape = { id: newId(), color, ...rec };
    if (rec.recognized) showGhost(pts);
    const next = [...shapes, shape];
    commit(
      next,
      `drew S${next.length}: ${describeStudentShape(shape)}${rec.recognized ? ' (cleaned up from their rough stroke)' : ''}`,
    );
  };

  const showGhost = (pts: Pt[]) => {
    const key = Date.now();
    setGhost({ pts, key });
    window.setTimeout(() => setGhost((g) => (g?.key === key ? null : g)), 450);
  };

  const commitText = () => {
    const text = textValue.trim();
    const at = textAt;
    setTextAt(null);
    setTextValue('');
    if (!text || !at) return;
    const shape: StudentShape = { id: newId(), kind: 'text', color, text, x: at[0], y: at[1], fontSize: 22 };
    commit([...shapes, shape], `wrote "${text}" at (${Math.round(at[0])},${Math.round(at[1])})`);
  };

  // ── Toolbar actions ───────────────────────────────────────────────────────
  const recolor = (hex: string) => {
    setColor(hex);
    if (tutorSel) {
      const cur = studentSketchStore.tutorEdit(sceneId, tutorSel.id) ?? NO_EDIT;
      const name = colorName(hex);
      if (cur.color !== name) {
        studentSketchStore.setTutorEdit(
          sceneId,
          tutorSel.id,
          { ...cur, color: name },
          `changed the colour of the tutor's ${tutorElementName(scene, tutorSel.id)} to ${name}`,
        );
      }
      return;
    }
    if (selected && selected.color !== hex) {
      commit(
        shapes.map((s) => (s.id === selected.id ? { ...s, color: hex } : s)),
        `changed ${nameOf(selected.id)} (${selected.kind}) colour to ${colorName(hex)}`,
      );
    }
  };
  const toggleFill = () => {
    if (!selected || !CLOSED_KINDS.has(selected.kind)) return;
    commit(
      shapes.map((s) => (s.id === selected.id ? { ...s, filled: !s.filled } : s)),
      `${selected.filled ? 'un-filled' : 'filled'} ${nameOf(selected.id)} (${selected.kind})`,
    );
  };
  const deleteSelected = useCallback(() => {
    if (!selected) return;
    commit(shapes.filter((s) => s.id !== selected.id), `deleted ${nameOf(selected.id)} (${selected.kind})`);
    setSelectedId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, shapes, commit]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable="true"]');
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        studentSketchStore.undo(sceneId);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === 'Escape') {
        if (selectedId) setSelectedId(null);
        else if (tutorSel) setTutorSel(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, selectedId, tutorSel, sceneId, deleteSelected, onClose]);

  useEffect(() => {
    if (!active || tool !== 'select') setTutorSel(null);
  }, [active, tool]);

  // The tutor's elements the student changed, and the selected one as it is now.
  const tutorEdits = studentSketchStore.getTutorEdits(sceneId, false);
  const tutorEdited = Object.keys(tutorEdits).length > 0;
  const tutorSelNow = tutorSel
    ? (() => {
        const cur = studentSketchStore.tutorEdit(sceneId, tutorSel.id) ?? NO_EDIT;
        return {
          ...tutorSel,
          edited: Boolean(tutorEdits[tutorSel.id]),
          box: { ...tutorSel.box, x: tutorSel.box.x + cur.dx - tutorSel.base.dx, y: tutorSel.box.y + cur.dy - tutorSel.base.dy },
        };
      })()
    : null;
  const tutorSelBox = () => tutorSelNow?.box ?? null;

  /** Toolbar: turn the selection by a fixed step (left = anticlockwise). */
  const turnSelection = (deg: number) => {
    if (selected) {
      const next = rotateShape(selected, deg);
      commit(
        shapes.map((s) => (s.id === selected.id ? next : s)),
        `turned ${nameOf(selected.id)} (${selected.kind}) ${deg > 0 ? 'clockwise' : 'anticlockwise'} by ${Math.abs(deg)} degrees`,
      );
    } else if (tutorSel) {
      const cur = studentSketchStore.tutorEdit(sceneId, tutorSel.id) ?? NO_EDIT;
      const rotate = norm((cur.rotate ?? 0) + deg);
      studentSketchStore.setTutorEdit(sceneId, tutorSel.id, { ...cur, rotate }, `turned the tutor's ${tutorElementName(scene, tutorSel.id)} to ${rotate} degrees`);
    }
  };

  const restoreTutorElement = () => {
    if (!tutorSel) return;
    studentSketchStore.setTutorEdit(sceneId, tutorSel.id, null, `put the tutor's ${tutorElementName(scene, tutorSel.id)} back where the tutor drew it`);
  };

  // ── The tutor playing a live scene on the student's own drawing
  // ("make my rocket fly and explode", "the yellow one zaps the snake").
  const [motion, setMotion] = useState<{ spec: StudentMotionSpec; start: number; base: Map<string, Box> } | null>(null);
  const [motionNow, setMotionNow] = useState(0);
  const exhaustHistory = useRef<Map<string, Array<[number, number, number]>>>(new Map());
  useEffect(
    () =>
      studentSketchStore.onMotion(({ sceneId: target, spec }) => {
        if (target !== sceneId) return;
        const all = studentSketchStore.get(sceneId);
        const base = new Map<string, Box>();
        for (const a of spec.actors) {
          const boxes = all.filter((s) => a.shapeIds.includes(s.id)).map(shapeBox);
          if (!boxes.length) continue;
          const x0 = Math.min(...boxes.map((b) => b.x));
          const y0 = Math.min(...boxes.map((b) => b.y));
          const x1 = Math.max(...boxes.map((b) => b.x + b.w));
          const y1 = Math.max(...boxes.map((b) => b.y + b.h));
          base.set(a.id, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        }
        if (!base.size) return;
        exhaustHistory.current = new Map();
        setSelectedId(null);
        setMotion({ spec: { ...spec, actors: spec.actors.filter((a) => base.has(a.id)) }, start: performance.now(), base });
      }),
    [sceneId],
  );
  useEffect(() => {
    if (!motion) return;
    let raf = 0;
    let last = performance.now();
    const { spec, base } = motion;
    const tick = (now: number) => {
      const elapsed = now - motion.start;
      const dt = now - last;
      last = now;
      // Age the exhaust puffs and add one where each engine is now.
      const exhausting = spec.actors.filter((a) => a.exhaust);
      if (exhausting.length) {
        const frame = computeFrame(spec, base, elapsed);
        for (const a of exhausting) {
          const b = base.get(a.id);
          const pose = frame.poses.get(a.id);
          if (!b || !pose) continue;
          const hist = (exhaustHistory.current.get(a.id) ?? [])
            .map(([x, y, age]) => [x, y, age + dt] as [number, number, number])
            .filter(([, , age]) => age < 1200);
          if ((frame.opacity.get(a.id) ?? 1) > 0.01 && exhaustRunning(spec, a.id, elapsed)) hist.push([...enginePoint(pose, b.x + b.w / 2, b.y + b.h / 2, b.h / 2), 0]);
          exhaustHistory.current.set(a.id, hist);
        }
      }
      if (elapsed >= spec.durationMs) {
        // Keep where things ended when asked ("move it there"), else snap back.
        if (spec.end === 'stay') {
          const frame = computeFrame(spec, base, spec.durationMs);
          const owner = new Map<string, string>();
          for (const a of spec.actors) for (const id of a.shapeIds) owner.set(id, a.id);
          const all = studentSketchStore.get(sceneId);
          const moved = all.map((s) => {
            const aid = owner.get(s.id);
            const b0 = aid ? base.get(aid) : undefined;
            const pose = aid ? frame.poses.get(aid) : undefined;
            if (!b0 || !pose) return s;
            const cxB = b0.x + b0.w / 2;
            const cyB = b0.y + b0.h / 2;
            const b = shapeBox(s);
            const k = pose.scale;
            return refit(s, b, { x: cxB + (b.x - cxB) * k + pose.dx, y: cyB + (b.y - cyB) * k + pose.dy, w: b.w * k, h: b.h * k });
          });
          studentSketchStore.set(sceneId, moved, `the tutor moved the student's drawing (${spec.actors.map((a) => a.name).join(', ')})`);
        }
        setMotion(null);
        return;
      }
      setMotionNow(elapsed);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [motion, sceneId]);

  const shown = useMemo(
    () => (draft ? shapes.map((s) => (s.id === draft.id ? draft : s)) : shapes),
    [shapes, draft],
  );
  const selShown = shown.find((s) => s.id === selectedId) ?? null;

  if (!rect) return null;
  const hasShapes = shapes.length > 0;
  if (!active && !hasShapes && variant !== 'dock') return null;

  const unit = rect.width / VW; // screen px per board unit

  // The rail grows with the selection's buttons: when the labelled rail would
  // not fit the board's height, it shows icons only (labels stay as tooltips).
  const railButtons =
    7 +
    (selected && CLOSED_KINDS.has(selected.kind) ? 1 : 0) +
    (selected ? 1 : 0) +
    (tutorSelNow?.edited ? 1 : 0) +
    (hasShapes ? 1 : 0) +
    (tutorEdited ? 1 : 0) +
    (hasShapes || tutorEdited ? 1 : 0);
  const railFixedPx = 12 + 97 + 3 * 9 + (selected || tutorSelNow ? 40 : 0); // padding, colours, separators, turn pair
  const railCompact = railFixedPx + railButtons * 45 > rect.height - 16;

  /** One button of the drawing rail on the board's left edge: icon, short label. */
  const railBtn = (b: {
    icon: string;
    label: string;
    title: string;
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
    on?: boolean;
    disabled?: boolean;
    tone?: 'check';
  }) => (
    <button
      type="button"
      className={`rail-btn${b.on ? ' is-on' : ''}${b.tone ? ` is-${b.tone}` : ''}`}
      aria-pressed={b.on === undefined ? undefined : b.on}
      aria-label={b.label || b.title}
      title={b.title}
      disabled={b.disabled}
      onClick={b.onClick}
    >
      <Icon name={b.icon} />
      {b.label && <span className="rail-label">{b.label}</span>}
    </button>
  );

  /** Focus-mode dock (Stitch): icon tools down the left, status pill on top. */
  const renderDock = () => {
    const pick = (t: Tool) => {
      setTool(t);
      if (!active) onActivate?.();
    };
    const tools: { id: Tool; icon: string; title: string }[] = [
      { id: 'select', icon: 'arrow_selector_tool', title: 'Select, move, resize and turn any element (yours or the tutor’s)' },
      { id: 'pen', icon: 'edit', title: 'Pen: rough shapes become clean circles, boxes and arrows' },
      { id: 'text', icon: 'title', title: 'Add a text label' },
      { id: 'eraser', icon: 'ink_eraser', title: 'Erase one of your shapes' },
    ];
    const hint = !active
      ? 'Pick a tool to draw, move, or recolor'
      : tool === 'pen'
        ? 'Draw — rough shapes snap to clean ones'
        : tool === 'text'
          ? 'Click where the label goes'
          : tool === 'eraser'
            ? 'Click one of your shapes to erase it'
            : 'Click any element to move, resize, turn, or recolor';
    const hasSel = Boolean(selected || tutorSelNow);
    return (
      <>
        <div
          data-snapshot-skip="true"
          role="toolbar"
          aria-label="Board drawing and editing tools"
          aria-orientation="vertical"
          className="sketch-dock"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: rect.left + 16, top: rect.top + rect.height / 2 }}
        >
          {tools.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`dock-tool${active && tool === t.id ? ' is-on' : ''}`}
              aria-pressed={active && tool === t.id}
              onClick={() => pick(t.id)}
              title={t.title}
              aria-label={t.title}
            >
              <Icon name={t.icon} />
            </button>
          ))}
          <span className="dock-sep" aria-hidden="true" />
          <div className="dock-swatches" role="group" aria-label="Colorize selected or new stroke">
            {COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                aria-label={`Colour ${c.name}`}
                title={c.name}
                className={`dock-swatch${color === c.hex ? ' is-on' : ''}`}
                style={{ background: c.hex }}
                onClick={() => recolor(c.hex)}
              />
            ))}
          </div>
          <span className="dock-sep" aria-hidden="true" />
          <button
            type="button"
            className={`dock-tool is-assist${assist ? ' is-on' : ''}`}
            aria-pressed={assist}
            onClick={() => setAssist((a) => !a)}
            title="AI Shape Assist: cleans up rough drawings into crisp shapes"
            aria-label="AI Shape Assist"
          >
            <Icon name="auto_fix_high" />
          </button>
          <button
            type="button"
            className="dock-tool"
            onClick={() => studentSketchStore.undo(sceneId)}
            disabled={!studentSketchStore.canUndo(sceneId)}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Icon name="undo" />
          </button>
          {active && (
            <button type="button" className="dock-tool" onClick={onClose} title="Stop drawing (your shapes stay)" aria-label="Stop drawing">
              <Icon name="close" />
            </button>
          )}
        </div>

        <div
          data-snapshot-skip="true"
          className="sketch-pill"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: rect.left + 76, top: rect.top + 16, maxWidth: Math.max(240, rect.width - 100) }}
        >
          <Icon name="auto_fix_high" className="ms-sm pill-accent" />
          <span className="pill-strong">AI Shape Assist: {assist ? 'ON' : 'OFF'}</span>
          <span className="pill-muted" aria-hidden="true">·</span>
          {active && hasSel ? (
            <>
              <button type="button" className="pill-btn" onClick={(e) => turnSelection(e.shiftKey ? -90 : -15)} title="Turn left 15° (Shift: 90°)" aria-label="Turn left">
                <Icon name="rotate_left" className="ms-sm" />
              </button>
              <button type="button" className="pill-btn" onClick={(e) => turnSelection(e.shiftKey ? 90 : 15)} title="Turn right 15° (Shift: 90°)" aria-label="Turn right">
                <Icon name="rotate_right" className="ms-sm" />
              </button>
              {selected && CLOSED_KINDS.has(selected.kind) && (
                <button type="button" className={`pill-btn${selected.filled ? ' is-on' : ''}`} onClick={toggleFill}>
                  <Icon name="format_color_fill" className="ms-sm" />
                  Fill
                </button>
              )}
              {selected && (
                <button type="button" className="pill-btn" onClick={deleteSelected}>
                  <Icon name="delete" className="ms-sm" />
                  Delete
                </button>
              )}
              {tutorSelNow?.edited && (
                <button type="button" className="pill-btn" onClick={restoreTutorElement} title="Put this part back where the tutor drew it">
                  <Icon name="restart_alt" className="ms-sm" />
                  Restore
                </button>
              )}
            </>
          ) : (
            <span className="pill-muted">{hint}</span>
          )}
          {active && tutorEdited && !hasSel && (
            <button
              type="button"
              className="pill-btn"
              onClick={() => {
                studentSketchStore.resetTutorEdits(sceneId);
                setTutorSel(null);
              }}
            >
              Reset board
            </button>
          )}
          {active && hasShapes && !hasSel && (
            <button type="button" className="pill-btn" onClick={() => commit([], 'cleared all their shapes')}>
              Clear
            </button>
          )}
          {(hasShapes || tutorEdited) && (
            <button type="button" className="pill-btn is-accent" onClick={() => studentSketchStore.ask(sceneId, '')} title="Ask the tutor whether your drawing is right">
              <Icon name="check" className="ms-sm" />
              Check my drawing
            </button>
          )}
        </div>
      </>
    );
  };

  return (
    <>
      <svg
        ref={svgRef}
        data-snapshot-layer="top"
        data-student-sketch="true"
        viewBox={`0 0 ${VW} ${VH}`}
        preserveAspectRatio="none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{
          position: 'absolute',
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          zIndex: 6,
          pointerEvents: active ? 'auto' : 'none',
          cursor: !active ? undefined : tool === 'pen' ? 'crosshair' : tool === 'text' ? 'text' : tool === 'eraser' ? 'not-allowed' : 'default',
          touchAction: 'none',
          overflow: 'visible',
        }}
      >
        {(() => {
          if (!motion) {
            return shown.map((s) => (
              <ShapeView key={s.id} shape={s} selected={s.id === selectedId} interactive={active && tool !== 'pen'} />
            ));
          }
          const clipId = `student-motion-clip-${sceneId}`;
          return (
            <>
              <defs>
                <clipPath id={clipId}>
                  <rect x={0} y={0} width={VW} height={VH} />
                </clipPath>
              </defs>
              <g clipPath={`url(#${clipId})`}>
                <StudentScene
                  spec={motion.spec}
                  shapes={shown}
                  base={motion.base}
                  t={motionNow}
                  VW={VW}
                  VH={VH}
                  exhaust={exhaustHistory.current}
                  renderShape={(s, key) => <ShapeView key={key} shape={s} selected={false} interactive={false} />}
                />
              </g>
            </>
          );
        })()}

        {ghost && (
          <path
            key={ghost.key}
            d={freehandPath(ghost.pts)}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeDasharray="4 4"
            opacity={0.55}
            style={{ animation: 'student-ghost-fade 450ms ease-out forwards' }}
          />
        )}
        {stroke && stroke.length > 1 && (
          <path d={freehandPath(stroke)} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
        )}

        {active && tutorSelNow && (
          <g data-snapshot-skip="true" pointerEvents="none">
            <rect
              x={tutorSelNow.box.x - 6}
              y={tutorSelNow.box.y - 6}
              width={tutorSelNow.box.w + 12}
              height={tutorSelNow.box.h + 12}
              rx={6 / unit}
              fill="rgba(56, 189, 248, 0.06)"
              stroke="#38BDF8"
              strokeWidth={1.5 / unit}
              strokeDasharray={`${6 / unit} ${4 / unit}`}
            />
            <text
              // Hang the hint inward from whichever side has room.
              x={tutorSelNow.box.x + tutorSelNow.box.w / 2 > VW / 2 ? tutorSelNow.box.x + tutorSelNow.box.w + 6 : tutorSelNow.box.x - 6}
              y={tutorSelNow.box.y > 30 ? tutorSelNow.box.y - 12 : tutorSelNow.box.y + tutorSelNow.box.h + 24}
              textAnchor={tutorSelNow.box.x + tutorSelNow.box.w / 2 > VW / 2 ? 'end' : 'start'}
              fill="#7DD3FC"
              fontSize={12 / unit}
              fontWeight={600}
              fontFamily="Inter, system-ui, sans-serif"
            >
              Tutor's drawing — drag to move, ⟳ to turn, pick a colour
            </text>
            <RotateHandle id="tutor-rot" cx={tutorSelNow.box.x + tutorSelNow.box.w / 2} top={tutorSelNow.box.y - 6} unit={unit} color="#38BDF8" />
          </g>
        )}

        {active && selShown && (() => {
          const b = shapeBox(selShown);
          const hs = 7 / unit;
          if ((selShown.kind === 'line' || selShown.kind === 'arrow') && selShown.points) {
            const pts = selShown.points;
            return (
              <g data-snapshot-skip="true">
                <RotateHandle id="rot" cx={b.x + b.w / 2} top={b.y - 4} unit={unit} color="#FACC15" />
                {[pts[0], pts[pts.length - 1]].map((p, i) => (
                  <circle key={i} data-handle={`end${i}`} cx={p[0]} cy={p[1]} r={hs} fill="#0F172A" stroke="#FACC15" strokeWidth={2 / unit} style={{ cursor: 'grab' }} />
                ))}
              </g>
            );
          }
          const corners: Pt[] = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
          return (
            <g
              data-snapshot-skip="true"
              // A turned box shape keeps its frame turned too, so the handles sit on its real corners.
              transform={selShown.rotation ? `rotate(${selShown.rotation} ${centreOf(b).join(' ')})` : undefined}
            >
              <RotateHandle id="rot" cx={b.x + b.w / 2} top={b.y - 4} unit={unit} color="#FACC15" />
              <rect x={b.x - 4} y={b.y - 4} width={b.w + 8} height={b.h + 8} fill="none" stroke="#FACC15" strokeWidth={1.2 / unit} strokeDasharray={`${5 / unit} ${4 / unit}`} pointerEvents="none" />
              {corners.map(([x, y], i) => (
                <rect key={i} data-handle={`c${i}`} x={x - hs} y={y - hs} width={hs * 2} height={hs * 2} rx={2 / unit} fill="#0F172A" stroke="#FACC15" strokeWidth={2 / unit} style={{ cursor: i % 2 === 0 ? 'nwse-resize' : 'nesw-resize' }} />
              ))}
            </g>
          );
        })()}
      </svg>

      {active && textAt && (
        <input
          data-snapshot-skip="true"
          autoFocus
          dir="auto"
          value={textValue}
          placeholder="Type a label…"
          onChange={(e) => setTextValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitText();
            if (e.key === 'Escape') {
              setTextAt(null);
              setTextValue('');
            }
            e.stopPropagation();
          }}
          onBlur={() => {
            if (textValue.trim()) commitText();
          }}
          style={{
            position: 'absolute',
            left: rect.left + textAt[0] * unit - 80,
            top: rect.top + textAt[1] * unit - 16,
            width: 160,
            zIndex: 8,
            padding: '4px 8px',
            borderRadius: 6,
            border: `1px solid ${color}`,
            background: 'rgba(15, 23, 42, 0.95)',
            color,
            fontSize: 14,
            outline: 'none',
          }}
        />
      )}

      {variant === 'dock' && renderDock()}

      {active && variant === 'bar' && (
        <div
          data-snapshot-skip="true"
          role="toolbar"
          aria-label="Drawing tools"
          aria-orientation="vertical"
          className={`sketch-rail${railCompact ? ' is-compact' : ''}`}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: rect.left + 8, top: rect.top + 8, maxHeight: rect.height - 16 }}
        >
          {railBtn({ icon: 'edit', label: 'Pen', on: tool === 'pen', onClick: () => setTool('pen'), title: 'Draw. Rough shapes are cleaned up into circles, boxes, triangles, lines and arrows' })}
          {railBtn({ icon: 'arrow_selector_tool', label: 'Select', on: tool === 'select', onClick: () => setTool('select'), title: "Select, move and resize your shapes. Click part of the tutor's drawing to move it or change its colour" })}
          {railBtn({ icon: 'title', label: 'Text', on: tool === 'text', onClick: () => setTool('text'), title: 'Add a text label' })}
          {railBtn({ icon: 'ink_eraser', label: 'Erase', on: tool === 'eraser', onClick: () => setTool('eraser'), title: 'Click a shape to erase it' })}
          {railBtn({
            icon: assist ? 'auto_fix_high' : 'gesture',
            label: assist ? 'Assist' : 'Raw pen',
            on: assist,
            onClick: () => setAssist((a) => !a),
            title: assist
              ? 'Shape assist is on: rough strokes become clean shapes. Click for the raw pen'
              : 'Raw pen: strokes stay as drawn. Click to turn shape assist on',
          })}
          <span className="rail-sep" aria-hidden="true" />
          <div className="rail-swatches" role="group" aria-label="Colour">
            {COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                aria-label={`Colour ${c.name}`}
                title={c.name}
                className={`rail-swatch${color === c.hex ? ' is-on' : ''}`}
                style={{ background: c.hex }}
                onClick={() => recolor(c.hex)}
              />
            ))}
          </div>
          {(selected || tutorSelNow) && <span className="rail-sep" aria-hidden="true" />}
          {selected && CLOSED_KINDS.has(selected.kind) &&
            railBtn({ icon: 'format_color_fill', label: 'Fill', on: Boolean(selected.filled), onClick: toggleFill, title: 'Fill the selected shape' })}
          {selected && railBtn({ icon: 'delete', label: 'Delete', onClick: deleteSelected, title: 'Delete the selected shape' })}
          {(selected || tutorSelNow) && (
            <div className="rail-pair">
              {railBtn({ icon: 'rotate_left', label: '', onClick: (e) => turnSelection(e.shiftKey ? -90 : -15), title: 'Turn left 15° (Shift: 90°). Or drag the round handle above it' })}
              {railBtn({ icon: 'rotate_right', label: '', onClick: (e) => turnSelection(e.shiftKey ? 90 : 15), title: 'Turn right 15° (Shift: 90°). Or drag the round handle above it' })}
            </div>
          )}
          {tutorSelNow?.edited &&
            railBtn({ icon: 'settings_backup_restore', label: 'Restore', onClick: restoreTutorElement, title: "Put this part of the tutor's drawing back where the tutor drew it" })}
          <span className="rail-sep" aria-hidden="true" />
          {railBtn({ icon: 'undo', label: 'Undo', onClick: () => studentSketchStore.undo(sceneId), disabled: !studentSketchStore.canUndo(sceneId), title: 'Undo (Ctrl+Z)' })}
          {hasShapes && railBtn({ icon: 'layers_clear', label: 'Clear', onClick: () => commit([], 'cleared all their shapes'), title: 'Remove all your shapes' })}
          {tutorEdited &&
            railBtn({
              icon: 'restart_alt',
              label: 'Reset',
              onClick: () => {
                studentSketchStore.resetTutorEdits(sceneId);
                setTutorSel(null);
              },
              title: "Put every part of the tutor's drawing back where the tutor drew it",
            })}
          {(hasShapes || tutorEdited) &&
            railBtn({ icon: 'task_alt', label: 'Check', tone: 'check', onClick: () => studentSketchStore.ask(sceneId, ''), title: 'Ask the tutor whether your drawing is right' })}
          {railBtn({ icon: 'close', label: 'Close', onClick: onClose, title: 'Close drawing tools (your shapes stay)' })}
        </div>
      )}

      {/* Live scene cues: the wait while the tutor plans it, then "Play again". */}
      {rect && (planning || (lastMotion && !motion)) && (
        <div
          className="scene-cue"
          data-snapshot-skip="true"
          style={{ left: rect.left + rect.width / 2, top: rect.top + rect.height - 14 }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {planning ? (
            <span className="scene-cue-pill is-planning" role="status" title={planning}>
              <Icon name="auto_awesome" className="ms-sm" />
              Bringing your drawing to life…
            </span>
          ) : (
            <button
              type="button"
              className="scene-cue-pill"
              onClick={() => lastMotion && studentSketchStore.playMotion(sceneId, lastMotion)}
              title={lastMotion?.narration ?? 'Play the scene again'}
            >
              <Icon name="replay" className="ms-sm" />
              Play again
            </button>
          )}
        </div>
      )}
    </>
  );
};

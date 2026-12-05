/**
 * Plays a tutor-planned live scene on the student's own drawing. Their shapes
 * are never redrawn or replaced: they are grouped into actors that move
 * (keyframes + a looping idle motion such as slither or flap, children riding
 * on parents), and effects from a fixed set (glow, lightning, explosion,
 * shatter…) are drawn over them. Pure maths + SVG; the sketch layer drives time.
 */
import React from 'react';
import type {
  StudentMotionKeyframe,
  StudentMotionSpec,
  StudentSceneActor,
  StudentSceneEffect,
  StudentShape,
} from '../shared/types';

export interface MotionPose {
  dx: number;
  dy: number;
  rotate: number;
  scale: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const EASE: Record<NonNullable<StudentMotionKeyframe['easing']>, (u: number) => number> = {
  linear: (u) => u,
  easeIn: (u) => u * u * u,
  easeOut: (u) => 1 - (1 - u) ** 3,
  easeInOut: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
};

/** Pose at `t` ms along keyframes (held at the last keyframe after it). */
export function poseAt(spec: { keyframes: StudentMotionKeyframe[] }, t: number): MotionPose {
  const k = spec.keyframes;
  const pose = (f: StudentMotionKeyframe): MotionPose => ({ dx: f.dx, dy: f.dy, rotate: f.rotate ?? 0, scale: f.scale ?? 1 });
  if (!k.length) return { dx: 0, dy: 0, rotate: 0, scale: 1 };
  if (t <= k[0].t) return pose(k[0]);
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i].t) {
      const a = pose(k[i - 1]);
      const b = pose(k[i]);
      const u = EASE[k[i].easing ?? 'easeInOut']((t - k[i - 1].t) / Math.max(1, k[i].t - k[i - 1].t));
      return {
        dx: a.dx + (b.dx - a.dx) * u,
        dy: a.dy + (b.dy - a.dy) * u,
        rotate: a.rotate + (b.rotate - a.rotate) * u,
        scale: a.scale + (b.scale - a.scale) * u,
      };
    }
  }
  return pose(k[k.length - 1]);
}

// ── 2D affine maths (SVG matrix(a b c d e f)) ──────────────────────────────
type Mat = [number, number, number, number, number, number];
const ID: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const matStr = (m: Mat) => `matrix(${m.map((v) => +v.toFixed(4)).join(' ')})`;

/** Deterministic 0..1 noise, so a frame looks the same when redrawn. */
const rnd = (seed: number) => {
  const v = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
};
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const centre = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];

function pivotPoint(b: Box, p: StudentSceneActor['pivot']): [number, number] {
  switch (p) {
    case 'left':
      return [b.x, b.y + b.h / 2];
    case 'right':
      return [b.x + b.w, b.y + b.h / 2];
    case 'top':
      return [b.x + b.w / 2, b.y];
    case 'bottom':
      return [b.x + b.w / 2, b.y + b.h];
    default:
      return centre(b);
  }
}

/** Looping body motion layered on top of the keyframes. */
function idlePose(actor: StudentSceneActor, t: number, b: Box, seed: number): MotionPose {
  const ph = seed * 1.7;
  switch (actor.idle) {
    case 'bob':
      return { dx: 0, dy: Math.sin(t / 320 + ph) * Math.max(4, b.h * 0.06), rotate: 0, scale: 1 };
    case 'shake':
      return { dx: Math.sin(t / 22) * 3, dy: Math.cos(t / 27) * 2, rotate: 0, scale: 1 };
    case 'pulse':
      return { dx: 0, dy: 0, rotate: 0, scale: 1 + 0.06 * Math.sin(t / 260 + ph) };
    case 'flap':
      return { dx: 0, dy: 0, rotate: 24 * Math.sin(t / 110 + ph), scale: 1 };
    case 'spin':
      return { dx: 0, dy: 0, rotate: t * 0.3, scale: 1 };
    case 'sway':
      return { dx: 0, dy: 0, rotate: 7 * Math.sin(t / 520 + ph), scale: 1 };
    case 'wiggle':
      return { dx: 0, dy: Math.sin(t / 90 + ph) * 2, rotate: 6 * Math.sin(t / 140 + ph), scale: 1 };
    default:
      return { dx: 0, dy: 0, rotate: 0, scale: 1 };
  }
}

const win = (e: StudentSceneEffect, t: number) => (t - e.at) / Math.max(1, e.durationMs);
const isOn = (e: StudentSceneEffect, t: number) => t >= e.at && t <= e.at + e.durationMs;
/** Fade in / out over the first and last 250 ms of an effect. */
const envelope = (e: StudentSceneEffect, t: number) =>
  Math.min(clamp01((t - e.at) / 250), clamp01((e.at + e.durationMs - t) / 250));

export interface SceneFrame {
  /** World matrix per actor. */
  mats: Map<string, Mat>;
  /** Where each actor is now (axis-aligned box on the board). */
  boxes: Map<string, Box>;
  /** 0..1 per actor (fade_out, shatter). */
  opacity: Map<string, number>;
  /** Pose of each actor in world terms (for the exhaust). */
  poses: Map<string, MotionPose>;
}

/** Positions of every actor at time t. `base` = each actor's box as drawn. */
export function computeFrame(spec: StudentMotionSpec, base: Map<string, Box>, t: number): SceneFrame {
  const mats = new Map<string, Mat>();
  const byId = new Map(spec.actors.map((a) => [a.id, a]));
  const matOf = (a: StudentSceneActor, depth = 0): Mat => {
    const known = mats.get(a.id);
    if (known) return known;
    const b = base.get(a.id) ?? { x: 0, y: 0, w: 0, h: 0 };
    const idx = spec.actors.indexOf(a);
    const kp = poseAt(a, t);
    const ip = idlePose(a, t, b, idx + 1);
    let jx = 0;
    // Struck / shocked actors jolt.
    for (const e of spec.effects) {
      if (e.actor !== a.id || !isOn(e, t)) continue;
      const u = win(e, t);
      if (e.kind === 'hit') jx += Math.sin(t / 18) * 7 * (1 - u) * (e.size ?? 1);
      if (e.kind === 'electrify') jx += Math.sin(t / 14) * 3 * (e.size ?? 1);
    }
    const [px, py] = pivotPoint(b, a.pivot);
    const rot = ((kp.rotate + ip.rotate) * Math.PI) / 180;
    const sc = kp.scale * ip.scale;
    const cos = Math.cos(rot) * sc;
    const sin = Math.sin(rot) * sc;
    // T(d + p) · R · S · T(-p)
    const own: Mat = [cos, sin, -sin, cos, 0, 0];
    const withPivot = mul([1, 0, 0, 1, kp.dx + ip.dx + jx + px, kp.dy + ip.dy + py], mul(own, [1, 0, 0, 1, -px, -py]));
    const parent = a.parent ? byId.get(a.parent) : undefined;
    const world = parent && depth < 6 ? mul(matOf(parent, depth + 1), withPivot) : withPivot;
    mats.set(a.id, world);
    return world;
  };
  const boxes = new Map<string, Box>();
  const poses = new Map<string, MotionPose>();
  const opacity = new Map<string, number>();
  for (const a of spec.actors) {
    const m = matOf(a);
    const b = base.get(a.id) ?? { x: 0, y: 0, w: 0, h: 0 };
    const pts = [apply(m, b.x, b.y), apply(m, b.x + b.w, b.y), apply(m, b.x, b.y + b.h), apply(m, b.x + b.w, b.y + b.h)];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    boxes.set(a.id, { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    const [cx, cy] = centre(b);
    const [wx, wy] = apply(m, cx, cy);
    poses.set(a.id, { dx: wx - cx, dy: wy - cy, rotate: (Math.atan2(m[1], m[0]) * 180) / Math.PI, scale: Math.hypot(m[0], m[1]) });
    let op = 1;
    for (const e of spec.effects) {
      if (e.actor !== a.id || t < e.at) continue;
      if (e.kind === 'fade_out') op = Math.min(op, 1 - clamp01(win(e, t)));
      if (e.kind === 'shatter' && t > e.at + e.durationMs) op = 0;
    }
    opacity.set(a.id, op);
  }
  // A child disappears with its parent.
  for (const a of spec.actors) {
    let p = a.parent;
    let op = opacity.get(a.id) ?? 1;
    for (let d = 0; p && d < 6; d++) {
      op = Math.min(op, opacity.get(p) ?? 1);
      p = byId.get(p)?.parent;
    }
    opacity.set(a.id, op);
  }
  return { mats, boxes, opacity, poses };
}

/** A travelling wave along the actor's long side (slither / wiggle body). */
function waveShape(s: StudentShape, b: Box, t: number, strength: number): { shape: StudentShape; shift: [number, number] } {
  const horizontal = b.w >= b.h;
  const len = horizontal ? b.w : b.h;
  const amp = Math.min(14, Math.max(4, (horizontal ? b.h : b.w) * 0.18)) * strength;
  const lambda = Math.max(70, len / 2.2);
  const off = (along: number) => amp * Math.sin((2 * Math.PI * along) / lambda - t / 150);
  if (s.points && s.points.length > 1) {
    const pts = s.points.map(([x, y]) => (horizontal ? [x, y + off(x - b.x)] : [x + off(y - b.y), y]) as [number, number]);
    return { shape: { ...s, points: pts }, shift: [0, 0] };
  }
  const sx = (s.x ?? 0) + (s.w ?? 0) / 2;
  const sy = (s.y ?? 0) + (s.h ?? 0) / 2;
  return { shape: s, shift: horizontal ? [0, off(sx - b.x)] : [off(sy - b.y), 0] };
}

// ── Effect drawings ────────────────────────────────────────────────────────
const star4 = (x: number, y: number, r: number) =>
  `M${x},${y - r} L${x + r * 0.28},${y - r * 0.28} L${x + r},${y} L${x + r * 0.28},${y + r * 0.28} L${x},${y + r} L${x - r * 0.28},${y + r * 0.28} L${x - r},${y} L${x - r * 0.28},${y - r * 0.28} Z`;
const star5 = (x: number, y: number, r: number) => {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    d += `${i ? 'L' : 'M'}${(x + rr * Math.cos(a)).toFixed(1)},${(y + rr * Math.sin(a)).toFixed(1)} `;
  }
  return `${d}Z`;
};
const heart = (x: number, y: number, r: number) =>
  `M${x},${y + r * 0.9} C${x - r * 1.6},${y - r * 0.2} ${x - r * 0.6},${y - r * 1.3} ${x},${y - r * 0.4} C${x + r * 0.6},${y - r * 1.3} ${x + r * 1.6},${y - r * 0.2} ${x},${y + r * 0.9} Z`;

/** Jagged bolt between two points, re-rolled every ~55 ms. */
function boltPath(ax: number, ay: number, bx: number, by: number, seed: number): string {
  const n = 9;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const nx = -(by - ay) / len;
  const ny = (bx - ax) / len;
  let d = `M${ax.toFixed(1)},${ay.toFixed(1)}`;
  for (let i = 1; i < n; i++) {
    const u = i / n;
    const j = (rnd(seed + i * 3.1) - 0.5) * len * 0.16;
    d += ` L${(ax + (bx - ax) * u + nx * j).toFixed(1)},${(ay + (by - ay) * u + ny * j).toFixed(1)}`;
  }
  return `${d} L${bx.toFixed(1)},${by.toFixed(1)}`;
}

/** Point on the edge of box `a` facing `b` (so bolts start at the body, not its middle). */
function edgeToward(a: Box, b: Box): [number, number] {
  const [ax, ay] = centre(a);
  const [bx, by] = centre(b);
  const dx = bx - ax;
  const dy = by - ay;
  const k = Math.min(Math.abs(a.w / 2 / (dx || 1e-6)), Math.abs(a.h / 2 / (dy || 1e-6)), 1) * 0.85;
  return [ax + dx * k, ay + dy * k];
}

function EffectView({ e, i, t, frame, VW, VH }: { e: StudentSceneEffect; i: number; t: number; frame: SceneFrame; VW: number; VH: number }) {
  if (!isOn(e, t)) return null;
  const u = clamp01(win(e, t));
  const size = e.size ?? 1;
  const env = envelope(e, t);
  const box: Box =
    (e.actor && frame.boxes.get(e.actor)) || { x: (e.x ?? VW / 2) - 30, y: (e.y ?? VH / 2) - 30, w: 60, h: 60 };
  const [cx, cy] = centre(box);
  const R = Math.max(box.w, box.h) / 2;
  const seed = i * 101;

  switch (e.kind) {
    case 'glow': {
      const col = e.color ?? '#FDE68A';
      const r = (R * 1.25 + 40) * size;
      const pulse = 0.8 + 0.2 * Math.sin(t / 170);
      return (
        <g pointerEvents="none" opacity={env * pulse}>
          <defs>
            <radialGradient id={`ssg-${i}`}>
              <stop offset="0%" stopColor={col} stopOpacity={0.85} />
              <stop offset="45%" stopColor={col} stopOpacity={0.35} />
              <stop offset="100%" stopColor={col} stopOpacity={0} />
            </radialGradient>
          </defs>
          <circle cx={cx} cy={cy} r={r} fill={`url(#ssg-${i})`} />
          {Array.from({ length: 10 }, (_, k) => {
            const a = (k / 10) * Math.PI * 2 + t / 3000;
            const r0 = R + 10;
            const r1 = R + 10 + (14 + 8 * Math.sin(t / 150 + k)) * size;
            return (
              <line key={k} x1={cx + Math.cos(a) * r0} y1={cy + Math.sin(a) * r0} x2={cx + Math.cos(a) * r1} y2={cy + Math.sin(a) * r1} stroke={col} strokeWidth={2.5} strokeLinecap="round" opacity={0.7} />
            );
          })}
        </g>
      );
    }
    case 'fire': {
      const n = Math.max(2, Math.min(6, Math.round(box.w / 28)));
      return (
        <g pointerEvents="none" opacity={env}>
          {Array.from({ length: n }, (_, k) => {
            const x = box.x + ((k + 0.5) / n) * box.w;
            const h = (22 + box.w * 0.14) * size * (0.75 + 0.3 * Math.sin(t / 70 + k * 1.9) + 0.1 * Math.sin(t / 23 + k));
            const w = (box.w / n) * 0.55;
            const y = box.y + box.h * 0.15;
            const flame = (hh: number, ww: number) =>
              `M${x - ww},${y} C${x - ww},${y - hh * 0.5} ${x - ww * 0.2},${y - hh * 0.7} ${x},${y - hh} C${x + ww * 0.2},${y - hh * 0.7} ${x + ww},${y - hh * 0.5} ${x + ww},${y} Z`;
            return (
              <g key={k}>
                <path d={flame(h, w)} fill="#F97316" opacity={0.85} />
                <path d={flame(h * 0.65, w * 0.6)} fill="#FDE047" opacity={0.95} />
              </g>
            );
          })}
        </g>
      );
    }
    case 'smoke':
    case 'hearts': {
      const isHeart = e.kind === 'hearts';
      return (
        <g pointerEvents="none" opacity={env}>
          {Array.from({ length: 6 }, (_, k) => {
            const p = ((t - e.at) / 1500 + k / 6) % 1;
            const x = cx + Math.sin(k * 2.1 + p * 3) * box.w * 0.25;
            const y = box.y - p * 90 * size;
            return isHeart ? (
              <path key={k} d={heart(x, y, (6 + 6 * p) * size)} fill={e.color ?? '#F472B6'} opacity={1 - p} />
            ) : (
              <circle key={k} cx={x} cy={y} r={(7 + 20 * p) * size} fill={e.color ?? '#94A3B8'} opacity={0.5 * (1 - p)} />
            );
          })}
        </g>
      );
    }
    case 'sparkles':
      return (
        <g pointerEvents="none" opacity={env}>
          {Array.from({ length: 9 }, (_, k) => {
            const x = box.x - 15 + rnd(seed + k) * (box.w + 30);
            const y = box.y - 15 + rnd(seed + k + 50) * (box.h + 30);
            const s = Math.abs(Math.sin(t / 210 + k * 1.3)) * 9 * size;
            return <path key={k} d={star4(x, y, s)} fill={e.color ?? '#FDE047'} />;
          })}
        </g>
      );
    case 'stars':
      return (
        <g pointerEvents="none" opacity={env}>
          {Array.from({ length: 3 }, (_, k) => {
            const a = t / 260 + (k * Math.PI * 2) / 3;
            const x = cx + Math.cos(a) * Math.max(24, box.w * 0.35);
            const y = box.y - 14 + Math.sin(a) * 8;
            return <path key={k} d={star5(x, y, 8 * size)} fill="#FDE047" stroke="#F59E0B" strokeWidth={1} />;
          })}
        </g>
      );
    case 'electrify': {
      const col = e.color ?? '#67E8F9';
      const tick = Math.floor(t / 70);
      return (
        <g pointerEvents="none">
          {Array.from({ length: 4 }, (_, k) => {
            const s = seed + tick * 13 + k * 7;
            const ax = box.x + rnd(s) * box.w;
            const ay = box.y + rnd(s + 1) * box.h;
            const bx = box.x + rnd(s + 2) * box.w;
            const by = box.y + rnd(s + 3) * box.h;
            const d = boltPath(ax, ay, bx, by, s);
            return (
              <g key={k}>
                <path d={d} fill="none" stroke={col} strokeWidth={7} opacity={0.3} strokeLinejoin="round" />
                <path d={d} fill="none" stroke="#FFFFFF" strokeWidth={1.6} strokeLinejoin="round" />
              </g>
            );
          })}
        </g>
      );
    }
    case 'hit': {
      if (u > 0.4) return null;
      const k = u / 0.4;
      return (
        <g pointerEvents="none" opacity={1 - k}>
          {Array.from({ length: 8 }, (_, j) => {
            const a = (j / 8) * Math.PI * 2;
            const r0 = R * 0.9 + k * 10;
            const r1 = R * 0.9 + 18 * size + k * 30;
            return <line key={j} x1={cx + Math.cos(a) * r0} y1={cy + Math.sin(a) * r0} x2={cx + Math.cos(a) * r1} y2={cy + Math.sin(a) * r1} stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />;
          })}
        </g>
      );
    }
    case 'lightning':
    case 'beam':
    case 'projectile': {
      const to = e.target ? frame.boxes.get(e.target) : undefined;
      const toBox: Box = to ?? { x: (e.x ?? cx) - 5, y: (e.y ?? cy) - 5, w: 10, h: 10 };
      const [ax, ay] = edgeToward(box, toBox);
      const [bx, by] = e.kind === 'projectile' ? centre(toBox) : edgeToward(toBox, box);
      const col = e.color ?? (e.kind === 'lightning' ? '#FDE047' : e.kind === 'beam' ? '#22D3EE' : '#FB923C');
      if (e.kind === 'lightning') {
        const tick = Math.floor(t / 55);
        const flick = 0.55 + 0.45 * rnd(seed + tick);
        const main = boltPath(ax, ay, bx, by, seed + tick * 17);
        const mx = ax + (bx - ax) * 0.55;
        const my = ay + (by - ay) * 0.55;
        const branch = boltPath(mx, my, mx + (by - ay) * 0.25 + (bx - ax) * 0.2, my - (bx - ax) * 0.25 + (by - ay) * 0.2, seed + tick * 29);
        return (
          <g pointerEvents="none" opacity={flick * env}>
            <path d={main} fill="none" stroke={col} strokeWidth={14 * size} opacity={0.25} strokeLinejoin="round" strokeLinecap="round" />
            <path d={main} fill="none" stroke={col} strokeWidth={5 * size} strokeLinejoin="round" strokeLinecap="round" />
            <path d={main} fill="none" stroke="#FFFFFF" strokeWidth={1.8 * size} strokeLinejoin="round" />
            <path d={branch} fill="none" stroke={col} strokeWidth={2.5 * size} opacity={0.8} strokeLinejoin="round" />
            <circle cx={bx} cy={by} r={(14 + 8 * rnd(seed + tick + 5)) * size} fill="#FFFFFF" opacity={0.55} />
            <circle cx={ax} cy={ay} r={9 * size} fill={col} opacity={0.7} />
          </g>
        );
      }
      if (e.kind === 'beam') {
        const grow = clamp01(u / 0.15);
        const ex = ax + (bx - ax) * grow;
        const ey = ay + (by - ay) * grow;
        const w = (6 + 2 * Math.sin(t / 40)) * size;
        return (
          <g pointerEvents="none" opacity={env}>
            <line x1={ax} y1={ay} x2={ex} y2={ey} stroke={col} strokeWidth={w * 3} opacity={0.25} strokeLinecap="round" />
            <line x1={ax} y1={ay} x2={ex} y2={ey} stroke={col} strokeWidth={w} strokeLinecap="round" />
            <line x1={ax} y1={ay} x2={ex} y2={ey} stroke="#FFFFFF" strokeWidth={w * 0.35} strokeLinecap="round" />
            {grow >= 1 && <circle cx={bx} cy={by} r={(12 + 5 * Math.sin(t / 50)) * size} fill="#FFFFFF" opacity={0.6} />}
          </g>
        );
      }
      const ease = u * u * (3 - 2 * u);
      const px = ax + (bx - ax) * ease;
      const py = ay + (by - ay) * ease;
      return (
        <g pointerEvents="none">
          {Array.from({ length: 6 }, (_, k) => {
            const uu = Math.max(0, ease - (k + 1) * 0.035);
            return <circle key={k} cx={ax + (bx - ax) * uu} cy={ay + (by - ay) * uu} r={(9 - k) * size} fill={col} opacity={0.5 - k * 0.07} />;
          })}
          <circle cx={px} cy={py} r={18 * size} fill={col} opacity={0.35} />
          <circle cx={px} cy={py} r={10 * size} fill={col} />
          <circle cx={px} cy={py} r={4.5 * size} fill="#FFFFFF" />
        </g>
      );
    }
    case 'explosion': {
      const Rx = Math.max(55, R * 1.1) * size;
      const grow = clamp01(u / 0.3);
      const g = 1 - (1 - grow) ** 3;
      const fade = u < 0.3 ? 1 : 1 - (u - 0.3) / 0.7;
      return (
        <g pointerEvents="none">
          <circle cx={cx} cy={cy} r={Rx * 1.9 * u} fill="none" stroke="#FFFFFF" strokeWidth={3} opacity={0.7 * (1 - u)} />
          {Array.from({ length: 7 }, (_, k) => {
            const a = (k / 7) * Math.PI * 2 + rnd(seed + k) * 0.6;
            const d = Rx * (0.4 + 0.9 * u) * (0.7 + 0.5 * rnd(seed + k + 9));
            return <circle key={`s${k}`} cx={cx + Math.cos(a) * d * 0.5} cy={cy + Math.sin(a) * d * 0.5 - u * 30} r={Rx * (0.25 + 0.4 * u)} fill="#64748B" opacity={0.45 * clamp01((u - 0.2) * 3) * (1 - u)} />;
          })}
          <circle cx={cx} cy={cy} r={Rx * g} fill="#DC2626" opacity={0.85 * fade} />
          <circle cx={cx} cy={cy} r={Rx * 0.75 * g} fill="#F97316" opacity={0.9 * fade} />
          <circle cx={cx} cy={cy} r={Rx * 0.5 * g} fill="#FDE047" opacity={fade} />
          <circle cx={cx} cy={cy} r={Rx * 0.25 * g} fill="#FFFFFF" opacity={fade} />
          {Array.from({ length: 12 }, (_, k) => {
            const a = (k / 12) * Math.PI * 2 + rnd(seed + k * 3) * 0.4;
            const d0 = Rx * 0.6 * g;
            const d1 = Rx * (0.8 + 0.9 * (1 - (1 - u) ** 2)) * (0.8 + 0.4 * rnd(seed + k * 5));
            return <line key={`d${k}`} x1={cx + Math.cos(a) * d0} y1={cy + Math.sin(a) * d0} x2={cx + Math.cos(a) * d1} y2={cy + Math.sin(a) * d1} stroke="#FDBA74" strokeWidth={2.5} strokeLinecap="round" opacity={1 - u} />;
          })}
        </g>
      );
    }
    case 'shockwave':
      return <circle cx={cx} cy={cy} r={(R + 20 + 160 * u) * size} fill="none" stroke={e.color ?? '#E0F2FE'} strokeWidth={4 * (1 - u) + 1} opacity={1 - u} pointerEvents="none" />;
    case 'confetti': {
      const cols = ['#F472B6', '#FDE047', '#34D399', '#60A5FA', '#FB923C', '#A78BFA'];
      const spread = e.actor ? Math.max(160, box.w * 2) : VW;
      const left = e.actor ? cx - spread / 2 : 0;
      return (
        <g pointerEvents="none">
          {Array.from({ length: 36 }, (_, k) => {
            const x = left + rnd(seed + k) * spread + Math.sin(t / 300 + k) * 12;
            const y = -20 + ((t - e.at) / 1000) * (120 + 140 * rnd(seed + k + 7)) + rnd(seed + k + 3) * 60 - 60;
            return <rect key={k} x={x} y={(e.actor ? box.y - 80 : 0) + y} width={7} height={11} fill={cols[k % cols.length]} transform={`rotate(${(t / 4 + k * 40) % 360} ${x + 3.5} ${(e.actor ? box.y - 80 : 0) + y + 5.5})`} opacity={1 - Math.max(0, u - 0.7) / 0.3} />;
          })}
        </g>
      );
    }
    case 'flash':
      return <rect x={0} y={0} width={VW} height={VH} fill="#FFFFFF" opacity={0.85 * (1 - u) ** 2} pointerEvents="none" />;
    default:
      return null;
  }
}

/** Engine exhaust behind a moving actor (rocket), with smoke left behind. */
export function Exhaust({
  kind,
  pose,
  cx,
  cy,
  halfH,
  halfW,
  timeMs,
  history,
  running = true,
}: {
  running?: boolean;
  kind: NonNullable<StudentSceneActor['exhaust']>;
  pose: MotionPose;
  cx: number;
  cy: number;
  halfH: number;
  halfW: number;
  timeMs: number;
  /** Engine positions over the last ~1.2 s, oldest first: [x, y, ageMs]. */
  history: Array<[number, number, number]>;
}) {
  const a = (pose.rotate * Math.PI) / 180;
  const down: [number, number] = [-Math.sin(a), Math.cos(a)];
  const ex = cx + pose.dx + down[0] * halfH * pose.scale;
  const ey = cy + pose.dy + down[1] * halfH * pose.scale;
  const flick = 0.75 + 0.25 * Math.sin(timeMs / 38) + 0.1 * Math.sin(timeMs / 13);
  const w = Math.max(10, halfW * 0.55) * pose.scale;
  const len = Math.max(26, halfH * 0.9) * pose.scale * flick;
  const deg = pose.rotate;
  return (
    <g pointerEvents="none">
      {history.map(([x, y, age], i) => {
        const life = age / 1200;
        if (kind === 'sparkle') {
          return <circle key={i} cx={x + Math.sin(i * 7.3) * 14 * life} cy={y + 12 * life} r={2.5 * (1 - life)} fill="#FDE047" opacity={1 - life} />;
        }
        return (
          <circle
            key={i}
            cx={x + Math.sin(i * 1.7) * 10 * life}
            cy={y + 8 * life}
            r={(6 + 22 * life) * pose.scale}
            fill={kind === 'flame' ? '#94A3B8' : '#CBD5E1'}
            opacity={(kind === 'flame' ? 0.28 : 0.4) * (1 - life)}
          />
        );
      })}
      {kind === 'flame' && running && (
        <g transform={`translate(${ex} ${ey}) rotate(${deg})`}>
          <ellipse cx={0} cy={len / 2} rx={w} ry={len / 2} fill="#FB923C" opacity={0.85} />
          <ellipse cx={0} cy={len * 0.38} rx={w * 0.55} ry={len * 0.36} fill="#FDE047" opacity={0.95} />
          <ellipse cx={0} cy={len * 0.25} rx={w * 0.25} ry={len * 0.2} fill="#FFFBEB" />
        </g>
      )}
    </g>
  );
}

/** Where the engine is at a pose (for the smoke history). */
export function enginePoint(pose: MotionPose, cx: number, cy: number, halfH: number): [number, number] {
  const a = (pose.rotate * Math.PI) / 180;
  return [cx + pose.dx - Math.sin(a) * halfH * pose.scale, cy + pose.dy + Math.cos(a) * halfH * pose.scale];
}

/** The engine stops once the actor breaks apart or disappears. */
export function exhaustRunning(spec: StudentMotionSpec, actorId: string, t: number): boolean {
  return !spec.effects.some((e) => (e.kind === 'shatter' || e.kind === 'fade_out') && e.actor === actorId && t >= e.at);
}

/**
 * The whole scene at time t: still shapes, actors (with their own pieces
 * moving, flickering or flying apart), and the effects over them.
 */
export function StudentScene({
  spec,
  shapes,
  base,
  t,
  VW,
  VH,
  renderShape,
  exhaust,
}: {
  spec: StudentMotionSpec;
  /** Every student shape on the board. */
  shapes: StudentShape[];
  /** Each actor's box as drawn. */
  base: Map<string, Box>;
  t: number;
  VW: number;
  VH: number;
  renderShape: (s: StudentShape, key: string) => React.ReactNode;
  /** Exhaust trail per actor id. */
  exhaust: Map<string, Array<[number, number, number]>>;
}) {
  const frame = computeFrame(spec, base, t);
  const inActor = new Map<string, StudentSceneActor>();
  for (const a of spec.actors) for (const id of a.shapeIds) inActor.set(id, a);
  const shapeById = new Map(shapes.map((s) => [s.id, s]));

  // Whole-board shake.
  let sx = 0;
  let sy = 0;
  for (const e of spec.effects) {
    if (e.kind !== 'screen_shake' || !isOn(e, t)) continue;
    const k = (1 - win(e, t)) * 9 * (e.size ?? 1);
    sx += Math.sin(t / 16) * k;
    sy += Math.cos(t / 21) * k * 0.7;
  }

  const behind = spec.effects.map((e, i) => (e.kind === 'glow' ? <EffectView key={`b${i}`} e={e} i={i} t={t} frame={frame} VW={VW} VH={VH} /> : null));
  const above = spec.effects.map((e, i) => (e.kind !== 'glow' ? <EffectView key={`a${i}`} e={e} i={i} t={t} frame={frame} VW={VW} VH={VH} /> : null));

  const actorView = (a: StudentSceneActor) => {
    const op = frame.opacity.get(a.id) ?? 1;
    if (op <= 0.01) return null;
    const b = base.get(a.id) ?? { x: 0, y: 0, w: 0, h: 0 };
    const [acx, acy] = centre(b);
    const shatter = spec.effects.find((e) => e.kind === 'shatter' && e.actor === a.id && isOn(e, t));
    const flick = spec.effects.find((e) => (e.kind === 'hit' || e.kind === 'electrify') && e.actor === a.id && isOn(e, t));
    const wave = a.idle === 'slither' ? 1 : a.idle === 'wiggle' ? 0.35 : 0;
    const mine = a.shapeIds.map((id) => shapeById.get(id)).filter((s): s is StudentShape => Boolean(s));
    const pieces = mine.map((s0, k) => {
      const { shape: s, shift } = wave ? waveShape(s0, b, t, wave) : { shape: s0, shift: [0, 0] as [number, number] };
      let tf = shift[0] || shift[1] ? `translate(${shift[0].toFixed(2)} ${shift[1].toFixed(2)})` : '';
      let pieceOp = 1;
      if (shatter) {
        // Each piece flies away from the middle, spinning, and fades.
        const u = clamp01(win(shatter, t));
        const sb = s.points?.length
          ? (() => {
              const xs = s.points!.map((p) => p[0]);
              const ys = s.points!.map((p) => p[1]);
              return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
            })()
          : { x: s.x ?? 0, y: s.y ?? 0, w: s.w ?? 0, h: s.h ?? 0 };
        const [pcx, pcy] = centre(sb);
        let dx = pcx - acx + (rnd(k + 3) - 0.5) * 20;
        let dy = pcy - acy + (rnd(k + 7) - 0.5) * 20;
        const l = Math.hypot(dx, dy) || 1;
        dx /= l;
        dy /= l;
        const dist = (1 - (1 - u) ** 2) * (90 + 80 * rnd(k + 11)) * (shatter.size ?? 1);
        const spin = (rnd(k + 13) - 0.5) * 540 * u;
        tf += ` translate(${(dx * dist).toFixed(1)} ${(dy * dist + 60 * u * u).toFixed(1)}) rotate(${spin.toFixed(1)} ${pcx} ${pcy})`;
        pieceOp = 1 - u ** 1.5;
      }
      return (
        <g key={s0.id} transform={tf || undefined} opacity={pieceOp}>
          {renderShape(s, s0.id)}
          {flick && Math.sin(t / 28) > 0.1 && renderShape({ ...s, color: flick.kind === 'electrify' ? '#CFFAFE' : '#FFFFFF' }, `${s0.id}-flash`)}
        </g>
      );
    });
    return (
      <g key={a.id} transform={matStr(frame.mats.get(a.id) ?? ID)} opacity={op}>
        {pieces}
      </g>
    );
  };

  return (
    <g transform={sx || sy ? `translate(${sx.toFixed(2)} ${sy.toFixed(2)})` : undefined}>
      {behind}
      {shapes.filter((s) => !inActor.has(s.id)).map((s) => renderShape(s, s.id))}
      {spec.actors.map((a) => {
        if (!a.exhaust) return null;
        const b = base.get(a.id);
        const pose = frame.poses.get(a.id);
        if (!b || !pose || (frame.opacity.get(a.id) ?? 1) <= 0.01) return null;
        const running = exhaustRunning(spec, a.id, t);
        if (!running && !(exhaust.get(a.id)?.length)) return null;
        const [cx, cy] = centre(b);
        return (
          <Exhaust
            running={running} key={`x-${a.id}`} kind={a.exhaust} pose={pose} cx={cx} cy={cy} halfH={b.h / 2} halfW={b.w / 2} timeMs={t} history={exhaust.get(a.id) ?? []} />
        );
      })}
      {spec.actors.map((a) => {
        if (!a.trail) return null;
        const b = base.get(a.id);
        if (!b) return null;
        const [cx, cy] = centre(b);
        const pts = a.keyframes.filter((k) => k.t <= t).map((k) => `${cx + k.dx},${cy + k.dy}`);
        const pose = frame.poses.get(a.id);
        if (pose) pts.push(`${cx + pose.dx},${cy + pose.dy}`);
        return pts.length > 1 ? <polyline key={`tr-${a.id}`} points={pts.join(' ')} fill="none" stroke="#FDE047" strokeWidth={2} strokeDasharray="3 6" opacity={0.6} /> : null;
      })}
      {spec.actors.map(actorView)}
      {above}
    </g>
  );
}

/**
 * Orbits that move the way real orbits do.
 *
 * A `motion` of kind `orbit` with a `targetId` sends that element (a planet, a
 * moon, an electron) around a centre (`centerId`, or `cx`/`cy`, or the ring it
 * is drawn on), following Kepler's laws:
 *  - it stays on its own orbit: the radius is its drawn distance from the centre,
 *    and it starts where it is drawn;
 *  - an `eccentricity` makes the orbit an ellipse with the centre at one focus,
 *    and the body speeds up near the centre and slows down far from it;
 *  - the time for one lap grows with the orbit size (T² ∝ a³), or follows the
 *    real `period` values the board gives (Mercury 88, Earth 365 …), scaled so
 *    the fastest body takes a few seconds per lap;
 *  - everything goes counter-clockwise, as planets seen from above the north pole.
 * A moon can orbit a planet that is itself orbiting (`centerId` of the planet).
 * Text written right next to a body travels with it, and a callout that points
 * at a body keeps pointing at it.
 */
import type { BoardDrawCommand, WhiteboardVisualScene } from '../shared/types';

type MotionCmd = Extract<BoardDrawCommand, { op: 'motion' }>;

export interface OrbitTrack {
  /** Centre of the ellipse (not the focus). */
  cx: number;
  cy: number;
  /** Semi-axes, px. */
  a: number;
  b: number;
  /** Direction of the long axis, radians. */
  rotation: number;
  color?: string;
}

export interface OrbitFrame {
  /** How far each moving element is from where it is drawn. */
  offsets: Map<string, { dx: number; dy: number }>;
  /** Callouts pointing at a moving body: how far their pointer tip moves. */
  pointerOffsets: Map<string, { dx: number; dy: number }>;
  /** Orbit paths the board did not draw itself (ellipses, missing rings). */
  tracks: OrbitTrack[];
}

/** Seconds per lap of the fastest body when the board gives real periods. */
const FASTEST_LAP_SEC = 4;
/** Without periods: a body 120 px from its centre takes 8 s per lap … */
const REF_RADIUS_PX = 120;
const REF_LAP_SEC = 8;
/** … and nothing laps faster than this (still easy to follow). */
const MIN_LAP_SEC = 2.5;

interface Body {
  motion: MotionCmd;
  id: string;
  /** Drawn position (where the orbit starts). */
  x: number;
  y: number;
  /** Fixed centre, or the element it circles. */
  center: { x: number; y: number; id?: string };
  /** Semi-major axis, px. */
  a: number;
  e: number;
  /** Direction from the focus to the closest point, radians. */
  periAngle: number;
  /** Seconds per lap. */
  lapSec: number;
  /** -1 counter-clockwise on screen (y points down), +1 clockwise. */
  turn: 1 | -1;
}

/** The point an element is drawn around. */
export function anchorOf(cmd: BoardDrawCommand): [number, number] | null {
  switch (cmd.op) {
    case 'shape':
    case 'equation':
    case 'callout':
      return [cmd.x, cmd.y];
    case 'arc':
      return [cmd.cx, cmd.cy];
    case 'vector':
      return [cmd.x1, cmd.y1];
    case 'path': {
      if (!cmd.points.length) return null;
      const n = cmd.points.length;
      return [cmd.points.reduce((s, p) => s + p[0], 0) / n, cmd.points.reduce((s, p) => s + p[1], 0) / n];
    }
    default:
      return null;
  }
}

/** Radius of a round body, or half its larger side. */
function sizeOf(cmd: BoardDrawCommand): number {
  if (cmd.op !== 'shape') return 0;
  if (typeof cmd.r === 'number') return cmd.r;
  return Math.max(cmd.w ?? 0, cmd.h ?? 0) / 2;
}

/** Rings drawn on the board: full-circle arcs and circle outlines. */
function ringsOf(cmds: BoardDrawCommand[]): Array<{ id: string; x: number; y: number; r: number }> {
  const out: Array<{ id: string; x: number; y: number; r: number }> = [];
  for (const c of cmds) {
    if (c.op === 'arc' && Math.abs(c.endDeg - c.startDeg) >= 300) out.push({ id: c.id, x: c.cx, y: c.cy, r: c.r });
    else if (c.op === 'shape' && c.kind === 'circle' && typeof c.r === 'number') out.push({ id: c.id, x: c.x, y: c.y, r: c.r });
  }
  return out;
}

/** Solve Kepler's equation M = E − e·sin E for E (Newton's method). */
function eccentricAnomaly(M: number, e: number): number {
  let E = e < 0.8 ? M : Math.PI;
  for (let i = 0; i < 8; i++) {
    const f = E - e * Math.sin(E) - M;
    E -= f / (1 - e * Math.cos(E));
  }
  return E;
}

/**
 * Where every orbiting element is at `timeSec` seconds into the animation.
 * `effective` gives a command as it is drawn now (after layout and the
 * student's own moves), so the orbit starts exactly where the body is seen.
 */
export function computeOrbitFrame(
  scene: WhiteboardVisualScene,
  effective: (cmd: BoardDrawCommand) => BoardDrawCommand,
  timeSec: number,
): OrbitFrame {
  const frame: OrbitFrame = { offsets: new Map(), pointerOffsets: new Map(), tracks: [] };
  const orbitMotions = scene.runCommands.filter(
    (c): c is MotionCmd => c.op === 'motion' && c.kind === 'orbit' && Boolean(c.targetId),
  );
  if (!orbitMotions.length) return frame;

  const drawn = scene.layers.flatMap((l) => l.commands).map(effective);
  const byId = new Map(drawn.map((c) => [c.id, c] as const));
  const rings = ringsOf(drawn);
  const circles = drawn.filter((c) => c.op === 'shape' && sizeOf(c) > 0);

  // 1. Each body's orbit, fixed for the whole animation.
  const bodies: Body[] = [];
  for (const m of orbitMotions) {
    const target = byId.get(m.targetId!);
    const pos = target ? anchorOf(target) : null;
    if (!target || !pos) continue;
    const [x, y] = pos;
    const targetSize = sizeOf(target);

    let center: Body['center'] | null = null;
    const named = m.centerId ? byId.get(m.centerId) : undefined;
    const namedPos = named ? anchorOf(named) : null;
    if (named && namedPos && named.id !== target.id) {
      center = { x: namedPos[0], y: namedPos[1], id: named.id };
    } else if (typeof m.cx === 'number' && typeof m.cy === 'number') {
      // A given point that is really a body's centre (the Sun, a planet) is
      // that body: if it moves, whatever circles it follows.
      const snap = circles.find((c) => {
        const p = anchorOf(c)!;
        return c.id !== target.id && Math.hypot(p[0] - m.cx!, p[1] - m.cy!) <= Math.max(6, sizeOf(c) * 0.6);
      });
      const p = snap ? anchorOf(snap)! : [m.cx, m.cy];
      center = { x: p[0], y: p[1], id: snap?.id };
    } else {
      // The ring the body sits on, else the biggest body next to it.
      const ring = rings
        .filter((r) => r.id !== target.id && r.r > targetSize * 1.5)
        .find((r) => Math.abs(Math.hypot(x - r.x, y - r.y) - r.r) <= Math.max(8, r.r * 0.1));
      if (ring) {
        const host = circles.find((c) => {
          const p = anchorOf(c)!;
          return c.id !== target.id && c.id !== ring.id && Math.hypot(p[0] - ring.x, p[1] - ring.y) <= 6;
        });
        center = { x: ring.x, y: ring.y, id: host?.id };
      } else {
        const host = circles
          .filter((c) => c.id !== target.id && sizeOf(c) > targetSize * 1.3)
          .sort((p, q) => sizeOf(q) - sizeOf(p))[0];
        const p = host ? anchorOf(host) : null;
        if (host && p) center = { x: p[0], y: p[1], id: host.id };
      }
    }
    if (!center) continue;

    const dist = Math.hypot(x - center.x, y - center.y);
    if (dist < 4) continue;
    const e = Math.min(0.9, Math.max(0, m.eccentricity ?? 0));
    // Elliptical: the body is drawn at its closest point, a(1 − e) from the focus.
    const a = e > 0 ? (typeof m.radius === 'number' && m.radius > dist ? m.radius : dist / (1 - e)) : dist;
    bodies.push({
      motion: m,
      id: target.id,
      x,
      y,
      center,
      a,
      e,
      periAngle: Math.atan2(y - center.y, x - center.x),
      lapSec: 0,
      turn: m.clockwise ? 1 : -1,
    });
  }
  if (!bodies.length) return frame;

  // 2. Lap times: the real periods, scaled together, else Kepler's third law.
  const withPeriod = bodies.filter((b) => typeof b.motion.period === 'number' && b.motion.period > 0);
  const fastest = Math.min(...withPeriod.map((b) => b.motion.period!));
  const lapScale = (withPeriod.length > 1 ? FASTEST_LAP_SEC : FASTEST_LAP_SEC * 1.5) / fastest;
  for (const b of bodies) {
    b.lapSec =
      typeof b.motion.period === 'number' && b.motion.period > 0
        ? b.motion.period * lapScale
        : Math.max(MIN_LAP_SEC, REF_LAP_SEC * Math.pow(b.a / REF_RADIUS_PX, 1.5));
  }

  // 3. Positions now. A centre that orbits too is placed first (moons).
  const byBody = new Map(bodies.map((b) => [b.id, b] as const));
  const pos = new Map<string, [number, number]>();
  const placing = new Set<string>();
  const place = (b: Body): [number, number] => {
    const done = pos.get(b.id);
    if (done) return done;
    if (placing.has(b.id)) return [b.x, b.y]; // circular reference: stay put
    placing.add(b.id);
    let fx = b.center.x;
    let fy = b.center.y;
    const host = b.center.id ? byBody.get(b.center.id) : undefined;
    if (host) {
      const [hx, hy] = place(host);
      fx += hx - host.x;
      fy += hy - host.y;
    }
    const M = ((2 * Math.PI * timeSec) / b.lapSec) % (2 * Math.PI);
    let angle: number;
    let r: number;
    if (b.e > 0) {
      const E = eccentricAnomaly(M, b.e);
      const nu = 2 * Math.atan2(Math.sqrt(1 + b.e) * Math.sin(E / 2), Math.sqrt(1 - b.e) * Math.cos(E / 2));
      r = b.a * (1 - b.e * Math.cos(E));
      angle = b.periAngle + b.turn * nu;
    } else {
      r = b.a;
      angle = b.periAngle + b.turn * M;
    }
    const p: [number, number] = [fx + r * Math.cos(angle), fy + r * Math.sin(angle)];
    pos.set(b.id, p);
    placing.delete(b.id);
    return p;
  };
  for (const b of bodies) {
    const [px, py] = place(b);
    frame.offsets.set(b.id, { dx: px - b.x, dy: py - b.y });
  }

  // 4. Orbit paths the board does not show yet (ellipses, or no ring drawn).
  for (const b of bodies) {
    if (b.center.id && byBody.has(b.center.id)) continue; // a moon's path moves with its planet
    const hasRing =
      b.e < 0.02 && rings.some((r) => Math.hypot(r.x - b.center.x, r.y - b.center.y) <= 8 && Math.abs(r.r - b.a) <= 8);
    if (hasRing) continue;
    const c = b.a * b.e; // focus → ellipse centre, away from the closest point
    frame.tracks.push({
      cx: b.center.x - c * Math.cos(b.periAngle),
      cy: b.center.y - c * Math.sin(b.periAngle),
      a: b.a,
      b: b.a * Math.sqrt(1 - b.e * b.e),
      rotation: b.periAngle,
      color: b.motion.color,
    });
  }

  // 5. Names written next to a body go with it; pointers at a body follow it.
  const bodyIds = new Set(bodies.map((b) => b.id));
  const centerIds = new Set(bodies.map((b) => b.center.id).filter(Boolean) as string[]);
  for (const c of drawn) {
    if (bodyIds.has(c.id) || centerIds.has(c.id)) continue;
    if (c.op !== 'callout' && c.op !== 'equation') continue;
    const p = anchorOf(c);
    if (!p) continue;
    let near: Body | null = null;
    let nearD = Infinity;
    for (const b of bodies) {
      const d = Math.hypot(p[0] - b.x, p[1] - b.y);
      if (d < nearD) {
        near = b;
        nearD = d;
      }
    }
    const pointsAt = (b: Body) =>
      c.op === 'callout' &&
      typeof c.targetX === 'number' &&
      typeof c.targetY === 'number' &&
      Math.hypot(c.targetX - b.x, c.targetY - b.y) <= Math.max(20, sizeOf(byId.get(b.id)!) + 12);
    if (near && nearD <= Math.max(55, sizeOf(byId.get(near.id)!) + 40)) {
      const off = frame.offsets.get(near.id)!;
      frame.offsets.set(c.id, off);
      if (pointsAt(near)) frame.pointerOffsets.set(c.id, off);
      continue;
    }
    if (c.op === 'callout') {
      const target = bodies.find(pointsAt);
      if (target) frame.pointerOffsets.set(c.id, frame.offsets.get(target.id)!);
    }
  }
  return frame;
}

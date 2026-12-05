import type {
  BoardDrawCommand,
  DrawColor,
  ParamTweenSpec,
  WhiteboardLayer,
  WhiteboardVisualScene,
} from '../shared/types';

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutBack(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function applyEasing(
  t: number,
  easing: 'easeInOut' | 'spring' | 'linear' = 'easeInOut',
): number {
  const x = Math.max(0, Math.min(1, t));
  if (easing === 'linear') return x;
  if (easing === 'spring') return easeOutBack(x);
  return easeInOutCubic(x);
}

const NAMED_RGB: Record<string, [number, number, number]> = {
  sky: [56, 189, 248],
  amber: [245, 158, 11],
  emerald: [52, 211, 153],
  rose: [251, 113, 133],
  red: [239, 68, 68],
  green: [34, 197, 94],
  blue: [59, 130, 246],
  yellow: [250, 204, 21],
  purple: [168, 85, 247],
  orange: [249, 115, 22],
  cyan: [6, 182, 212],
  pink: [236, 72, 153],
  neon: [232, 121, 249],
  slate: [148, 163, 184],
  white: [248, 250, 252],
};

function parseColorRgb(color: string | undefined): [number, number, number] | null {
  if (!color) return null;
  const trimmed = color.trim().toLowerCase();
  if (NAMED_RGB[trimmed]) return NAMED_RGB[trimmed];

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    } else if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }
  }

  const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  return null;
}

export function interpolateColorToRgba(
  fromColor: string | undefined,
  toColor: string | undefined,
  t: number,
): string | undefined {
  if (t >= 1) return toColor;
  if (t <= 0) return fromColor ?? toColor;
  if (!fromColor || !toColor || fromColor === toColor) return toColor ?? fromColor;
  const rgbA = parseColorRgb(fromColor);
  const rgbB = parseColorRgb(toColor);
  if (!rgbA || !rgbB) return t < 0.5 ? fromColor : toColor;
  const r = Math.round(lerp(rgbA[0], rgbB[0], t));
  const g = Math.round(lerp(rgbA[1], rgbB[1], t));
  const b = Math.round(lerp(rgbA[2], rgbB[2], t));
  return `rgb(${r}, ${g}, ${b})`;
}

interface ParamTween {
  from: number;
  to: number;
  elapsedMs: number;
  durationMs: number;
  easing: 'easeInOut' | 'spring' | 'linear';
}

interface CommandTween {
  from: BoardDrawCommand;
  to: BoardDrawCommand;
  elapsedMs: number;
  durationMs: number;
  easing: 'easeInOut' | 'spring' | 'linear';
}

interface ExitingCommandEntry {
  cmd: BoardDrawCommand;
  elapsedMs: number;
  durationMs: number;
}

interface ChangeRippleEntry {
  elapsedMs: number;
  durationMs: number;
}

function optNum(val: number | undefined, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function interpolateCommand(
  from: BoardDrawCommand,
  to: BoardDrawCommand,
  rawT: number,
  easing: 'easeInOut' | 'spring' | 'linear',
): BoardDrawCommand {
  if (rawT >= 1) return to;
  if (rawT <= 0) return from;
  const t = applyEasing(rawT, easing);

  const fromColor = 'color' in from ? (from.color as string | undefined) : undefined;
  const toColor = 'color' in to ? (to.color as string | undefined) : undefined;
  const color = interpolateColorToRgba(fromColor, toColor, t) as DrawColor | undefined;

  if (from.op === 'shape' && to.op === 'shape' && from.kind === to.kind) {
    return {
      ...to,
      x: lerp(from.x, to.x, t),
      y: lerp(from.y, to.y, t),
      ...(from.w !== undefined || to.w !== undefined
        ? { w: lerp(optNum(from.w, 96), optNum(to.w, 96), t) }
        : {}),
      ...(from.h !== undefined || to.h !== undefined
        ? { h: lerp(optNum(from.h, 62), optNum(to.h, 62), t) }
        : {}),
      ...(from.r !== undefined || to.r !== undefined
        ? { r: lerp(optNum(from.r, 28), optNum(to.r, 28), t) }
        : {}),
      ...(from.angle !== undefined || to.angle !== undefined
        ? { angle: lerp(optNum(from.angle, 0), optNum(to.angle, 0), t) }
        : {}),
      ...(color ? { color } : {}),
    };
  }

  if (from.op === 'axes' && to.op === 'axes') {
    return {
      ...to,
      x: lerp(from.x, to.x, t),
      y: lerp(from.y, to.y, t),
      w: lerp(from.w, to.w, t),
      h: lerp(from.h, to.h, t),
      xMin: lerp(from.xMin, to.xMin, t),
      xMax: lerp(from.xMax, to.xMax, t),
      yMin: lerp(from.yMin, to.yMin, t),
      yMax: lerp(from.yMax, to.yMax, t),
      ...(color ? { color } : {}),
    };
  }

  if (from.op === 'vector' && to.op === 'vector') {
    // Polar arc interpolation around tail (x1, y1) so rotated vectors sweep along a circular arc
    const x1 = lerp(from.x1, to.x1, t);
    const y1 = lerp(from.y1, to.y1, t);
    const lenA = Math.hypot(from.x2 - from.x1, from.y2 - from.y1);
    const lenB = Math.hypot(to.x2 - to.x1, to.y2 - to.y1);
    const len = lerp(lenA, lenB, t);
    const thetaA = Math.atan2(from.y2 - from.y1, from.x2 - from.x1);
    const thetaB = Math.atan2(to.y2 - to.y1, to.x2 - to.x1);
    let delta = thetaB - thetaA;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const theta = thetaA + delta * t;
    return {
      ...to,
      x1,
      y1,
      x2: x1 + len * Math.cos(theta),
      y2: y1 + len * Math.sin(theta),
      ...(from.width !== undefined || to.width !== undefined
        ? { width: lerp(optNum(from.width, 2.8), optNum(to.width, 2.8), t) }
        : {}),
      ...(color ? { color } : {}),
    };
  }

  if (from.op === 'arc' && to.op === 'arc') {
    return {
      ...to,
      cx: lerp(from.cx, to.cx, t),
      cy: lerp(from.cy, to.cy, t),
      r: lerp(from.r, to.r, t),
      startDeg: lerp(from.startDeg, to.startDeg, t),
      endDeg: lerp(from.endDeg, to.endDeg, t),
      ...(color ? { color } : {}),
    };
  }

  if (from.op === 'path' && to.op === 'path') {
    const points =
      from.points.length === to.points.length
        ? to.points.map(
            (pt, idx) =>
              [
                lerp(from.points[idx][0], pt[0], t),
                lerp(from.points[idx][1], pt[1], t),
              ] as [number, number],
          )
        : to.points;
    return {
      ...to,
      points,
      ...(from.width !== undefined || to.width !== undefined
        ? { width: lerp(optNum(from.width, 2.6), optNum(to.width, 2.6), t) }
        : {}),
      ...(color ? { color } : {}),
    };
  }

  if (from.op === 'transform_viz' && to.op === 'transform_viz') {
    const shapePoints =
      from.shapePoints &&
      to.shapePoints &&
      from.shapePoints.length === to.shapePoints.length
        ? to.shapePoints.map(
            (pt, idx) =>
              [
                lerp(from.shapePoints![idx][0], pt[0], t),
                lerp(from.shapePoints![idx][1], pt[1], t),
              ] as [number, number],
          )
        : to.shapePoints;
    const vector: [number, number] | undefined =
      from.vector && to.vector
        ? [lerp(from.vector[0], to.vector[0], t), lerp(from.vector[1], to.vector[1], t)]
        : to.vector;
    return {
      ...to,
      ...(from.angleDeg !== undefined || to.angleDeg !== undefined
        ? { angleDeg: lerp(optNum(from.angleDeg, 90), optNum(to.angleDeg, 90), t) }
        : {}),
      ...(from.scaleVal !== undefined || to.scaleVal !== undefined
        ? { scaleVal: lerp(optNum(from.scaleVal, 1), optNum(to.scaleVal, 1), t) }
        : {}),
      ...(vector ? { vector } : {}),
      ...(shapePoints ? { shapePoints } : {}),
      ...(color ? { color } : {}),
    };
  }

  if (from.op === 'equation' && to.op === 'equation') {
    return {
      ...to,
      x: lerp(from.x, to.x, t),
      y: lerp(from.y, to.y, t),
      ...(color ? { color } : {}),
    };
  }

  if (from.op === 'callout' && to.op === 'callout') {
    return {
      ...to,
      x: lerp(from.x, to.x, t),
      y: lerp(from.y, to.y, t),
      ...(from.targetX !== undefined || to.targetX !== undefined
        ? { targetX: lerp(optNum(from.targetX, to.x), optNum(to.targetX, to.x), t) }
        : {}),
      ...(from.targetY !== undefined || to.targetY !== undefined
        ? { targetY: lerp(optNum(from.targetY, to.y), optNum(to.targetY, to.y), t) }
        : {}),
      ...(color ? { color } : {}),
    };
  }

  if (from.op === 'tangent' && to.op === 'tangent') {
    return {
      ...to,
      atX: lerp(from.atX, to.atX, t),
      ...(from.span !== undefined || to.span !== undefined
        ? { span: lerp(optNum(from.span, 2), optNum(to.span, 2), t) }
        : {}),
      ...(color ? { color } : {}),
    };
  }

  return color ? ({ ...to, color } as BoardDrawCommand) : to;
}

export class SceneTransitionEngine {
  private displayParams: Record<string, number> = {};
  private paramTweens = new Map<string, ParamTween>();
  private cmdTweens = new Map<string, CommandTween>();
  private exitingCommands: ExitingCommandEntry[] = [];
  private changeRipples = new Map<string, ChangeRippleEntry>();

  reset(
    _scene?: WhiteboardVisualScene | null,
    params?: Record<string, number>,
  ): void {
    this.displayParams = params ? { ...params } : {};
    this.paramTweens.clear();
    this.cmdTweens.clear();
    this.exitingCommands = [];
    this.changeRipples.clear();
  }

  setTargetParams(
    nextParams: Record<string, number>,
    opts?: {
      immediate?: boolean;
      tweens?: Record<string, ParamTweenSpec>;
      durationMs?: number;
      easing?: 'easeInOut' | 'spring' | 'linear';
    },
  ): void {
    if (opts?.immediate) {
      this.displayParams = { ...nextParams };
      this.paramTweens.clear();
      return;
    }

    const easing = opts?.easing ?? 'easeInOut';
    const keys = new Set([
      ...Object.keys(nextParams),
      ...(opts?.tweens ? Object.keys(opts.tweens) : []),
    ]);

    for (const key of keys) {
      const explicit = opts?.tweens?.[key];
      const target = explicit ? explicit.to : nextParams[key];
      if (!Number.isFinite(target)) continue;

      const cur = this.displayParams[key];
      const from = explicit?.from ?? (Number.isFinite(cur) ? cur : target);
      if (Math.abs(from - target) < 1e-6) {
        this.displayParams[key] = target;
        this.paramTweens.delete(key);
        continue;
      }

      const isBinaryToggle =
        (from === 0 || from === 1) && (target === 0 || target === 1);
      const durationMs =
        explicit?.durationMs ??
        opts?.durationMs ??
        (isBinaryToggle ? 420 : 950);

      this.displayParams[key] = from;
      this.paramTweens.set(key, {
        from,
        to: target,
        elapsedMs: 0,
        durationMs: Math.max(80, durationMs),
        easing,
      });
    }
  }

  onSceneUpdated(
    prevScene: WhiteboardVisualScene,
    nextScene: WhiteboardVisualScene,
    opts?: {
      durationMs?: number;
      easing?: 'easeInOut' | 'spring' | 'linear';
      changedIds?: string[];
    },
  ): { resetDrawIds: string[] } {
    const durationMs = Math.max(120, opts?.durationMs ?? 950);
    const easing = opts?.easing ?? 'easeInOut';
    const resetDrawIds: string[] = [];

    const prevMap = new Map<string, BoardDrawCommand>();
    for (const layer of prevScene.layers) {
      for (const cmd of layer.commands) {
        prevMap.set(cmd.id, cmd);
      }
    }

    const nextIds = new Set<string>();
    for (const layer of nextScene.layers) {
      for (const cmd of layer.commands) {
        nextIds.add(cmd.id);
        const prev = prevMap.get(cmd.id);
        if (!prev) {
          resetDrawIds.push(cmd.id);
          this.changeRipples.set(cmd.id, { elapsedMs: 0, durationMs: 1200 });
          continue;
        }

        const sameKind =
          prev.op === cmd.op &&
          (prev.op !== 'shape' ||
            (cmd.op === 'shape' && prev.kind === cmd.kind));

        if (!sameKind) {
          resetDrawIds.push(cmd.id);
          this.cmdTweens.delete(cmd.id);
          this.changeRipples.set(cmd.id, { elapsedMs: 0, durationMs: 1200 });
        } else if (JSON.stringify(prev) !== JSON.stringify(cmd)) {
          this.cmdTweens.set(cmd.id, {
            from: prev,
            to: cmd,
            elapsedMs: 0,
            durationMs,
            easing,
          });
          this.changeRipples.set(cmd.id, { elapsedMs: 0, durationMs: 1200 });
        }
      }
    }

    for (const [id, prevCmd] of prevMap.entries()) {
      if (!nextIds.has(id)) {
        this.cmdTweens.delete(id);
        this.exitingCommands.push({
          cmd: prevCmd,
          elapsedMs: 0,
          durationMs: 450,
        });
      }
    }

    for (const id of opts?.changedIds ?? []) {
      this.changeRipples.set(id, { elapsedMs: 0, durationMs: 1200 });
    }

    return { resetDrawIds };
  }

  step(dtMs: number, reducedMotion = false): void {
    const dt = Math.max(0, dtMs);

    for (const [key, tw] of this.paramTweens.entries()) {
      tw.elapsedMs = reducedMotion ? tw.durationMs : tw.elapsedMs + dt;
      const rawT = Math.min(1, tw.elapsedMs / tw.durationMs);
      const eased = applyEasing(rawT, tw.easing);
      this.displayParams[key] = lerp(tw.from, tw.to, eased);
      if (rawT >= 1) {
        this.displayParams[key] = tw.to;
        this.paramTweens.delete(key);
      }
    }

    for (const [id, tw] of this.cmdTweens.entries()) {
      tw.elapsedMs = reducedMotion ? tw.durationMs : tw.elapsedMs + dt;
      if (tw.elapsedMs >= tw.durationMs) {
        this.cmdTweens.delete(id);
      }
    }

    if (reducedMotion) {
      this.exitingCommands = [];
      this.changeRipples.clear();
      return;
    }

    this.exitingCommands = this.exitingCommands.filter((entry) => {
      entry.elapsedMs += dt;
      return entry.elapsedMs < entry.durationMs;
    });

    for (const [id, ripple] of this.changeRipples.entries()) {
      ripple.elapsedMs += dt;
      if (ripple.elapsedMs >= ripple.durationMs) {
        this.changeRipples.delete(id);
      }
    }
  }

  getDisplayParams(): Record<string, number> {
    return this.displayParams;
  }

  getDisplayScene(scene: WhiteboardVisualScene): WhiteboardVisualScene {
    if (this.cmdTweens.size === 0) return scene;
    const layers: WhiteboardLayer[] = scene.layers.map((layer) => ({
      ...layer,
      commands: layer.commands.map((cmd) => {
        const tw = this.cmdTweens.get(cmd.id);
        if (!tw) return cmd;
        const rawT = Math.min(1, tw.elapsedMs / tw.durationMs);
        return interpolateCommand(tw.from, tw.to, rawT, tw.easing);
      }),
    }));
    return { ...scene, layers };
  }

  getExitingCommands(): Array<{ cmd: BoardDrawCommand; alpha: number; scale: number }> {
    return this.exitingCommands.map((entry) => {
      const t = Math.min(1, entry.elapsedMs / entry.durationMs);
      return {
        cmd: entry.cmd,
        alpha: 1 - t,
        scale: lerp(1, 0.8, t),
      };
    });
  }

  getChangeGlowMap(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, ripple] of this.changeRipples.entries()) {
      const t = Math.min(1, ripple.elapsedMs / ripple.durationMs);
      out[id] = 1 - t;
    }
    return out;
  }

  hasActiveTransitions(): boolean {
    return (
      this.paramTweens.size > 0 ||
      this.cmdTweens.size > 0 ||
      this.exitingCommands.length > 0 ||
      this.changeRipples.size > 0
    );
  }
}

export interface EraserWipeState {
  active: boolean;
  progress: number;
  wipeX: number;
  eraserY: number;
  dustOpacity: number;
}

/**
 * Computes a chalkboard eraser wipe sweep between scenes (left-to-right sweep
 * with subtle vertical zig-zag hand motion and trailing chalk dust).
 */
export function computeEraserWipeState(
  elapsedMs: number,
  durationMs = 650,
  viewBoxWidth = 960,
  viewBoxHeight = 540,
): EraserWipeState {
  if (elapsedMs < 0 || durationMs <= 0) {
    return { active: false, progress: 0, wipeX: 0, eraserY: viewBoxHeight * 0.5, dustOpacity: 0 };
  }
  const raw = Math.min(1, elapsedMs / durationMs);
  if (raw >= 1) {
    return {
      active: false,
      progress: 1,
      wipeX: viewBoxWidth,
      eraserY: viewBoxHeight * 0.5,
      dustOpacity: 0,
    };
  }
  const progress = easeInOutCubic(raw);
  const wipeX = lerp(-40, viewBoxWidth + 60, progress);
  const eraserY = viewBoxHeight * 0.5 + Math.sin(progress * Math.PI * 5) * (viewBoxHeight * 0.24);
  const dustOpacity = Math.sin(progress * Math.PI) * 0.55;
  return {
    active: true,
    progress,
    wipeX,
    eraserY,
    dustOpacity,
  };
}

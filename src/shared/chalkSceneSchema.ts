import { z } from 'zod';
import type {
  ChalkCaption,
  ChalkElement,
  ChalkStep,
  ChalkSymbolDef,
  ChalkVisualScene,
} from './types';

export const CHALK_VIEWBOX_WIDTH = 960;
export const CHALK_VIEWBOX_HEIGHT = 540;
export const CHALK_MAX_ELEMENTS = 300;
export const CHALK_MAX_PARTICLES = 150;
export const CHALK_MAX_GROUP_DEPTH = 6;

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function clampViewBoxX(x: number): number {
  return clampNumber(x, 0, CHALK_VIEWBOX_WIDTH);
}

export function clampViewBoxY(y: number): number {
  return clampNumber(y, 0, CHALK_VIEWBOX_HEIGHT);
}

const ChalkEasingSchema = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring']);

const ChalkKeyframeSchema = z.object({
  t: z.number().finite().min(0),
  value: z.number().finite(),
  easing: ChalkEasingSchema.optional(),
});

const ChalkKeyframesSchema = z
  .object({
    x: z.array(ChalkKeyframeSchema).optional(),
    y: z.array(ChalkKeyframeSchema).optional(),
    rotate: z.array(ChalkKeyframeSchema).optional(),
    scale: z.array(ChalkKeyframeSchema).optional(),
    scaleX: z.array(ChalkKeyframeSchema).optional(),
    scaleY: z.array(ChalkKeyframeSchema).optional(),
    opacity: z.array(ChalkKeyframeSchema).optional(),
    fillOpacity: z.array(ChalkKeyframeSchema).optional(),
    strokeWidth: z.array(ChalkKeyframeSchema).optional(),
    r: z.array(ChalkKeyframeSchema).optional(),
    rx: z.array(ChalkKeyframeSchema).optional(),
    ry: z.array(ChalkKeyframeSchema).optional(),
    width: z.array(ChalkKeyframeSchema).optional(),
    height: z.array(ChalkKeyframeSchema).optional(),
    x1: z.array(ChalkKeyframeSchema).optional(),
    y1: z.array(ChalkKeyframeSchema).optional(),
    x2: z.array(ChalkKeyframeSchema).optional(),
    y2: z.array(ChalkKeyframeSchema).optional(),
  })
  .strict();

const ChalkMotionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('follow_path'),
    pathId: z.string().min(1).optional(),
    d: z.string().min(1).optional(),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive(),
    easing: ChalkEasingSchema.optional(),
    autoRotate: z.boolean().optional(),
    rotateOffsetDeg: z.number().finite().optional(),
    scaleTo: z.number().finite().min(0.05).max(10).optional(),
    trail: z.boolean().optional(),
    trailColor: z.string().optional(),
    trailDash: z.string().optional(),
    loop: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('rotate'),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive(),
    fromDeg: z.number().finite().optional(),
    toDeg: z.number().finite(),
    easing: ChalkEasingSchema.optional(),
    loop: z.boolean().optional(),
    pivotX: z.number().finite().optional(),
    pivotY: z.number().finite().optional(),
  }),
  z.object({
    type: z.literal('orbit'),
    cx: z.number().finite(),
    cy: z.number().finite(),
    rx: z.number().finite().positive(),
    ry: z.number().finite().positive().optional(),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive(),
    startAngleDeg: z.number().finite().optional(),
    revolutions: z.number().finite().optional(),
    easing: ChalkEasingSchema.optional(),
    loop: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('oscillate'),
    axis: z.enum(['x', 'y', 'rotate', 'scale']),
    amplitude: z.number().finite(),
    frequency: z.number().finite().positive(),
    phase: z.number().finite().optional(),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive().optional(),
  }),
  z.object({
    type: z.literal('pulse'),
    minScale: z.number().finite().min(0.1).max(5).optional(),
    maxScale: z.number().finite().min(0.1).max(5).optional(),
    frequency: z.number().finite().positive().optional(),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive().optional(),
  }),
]);

const ChalkEffectSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('shake'),
    amplitude: z.number().finite().min(0).max(40).optional(),
    frequency: z.number().finite().positive().optional(),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive(),
  }),
  z.object({
    type: z.literal('flicker'),
    minOpacity: z.number().finite().min(0).max(1).optional(),
    maxOpacity: z.number().finite().min(0).max(1).optional(),
    frequency: z.number().finite().positive().optional(),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive().optional(),
  }),
  z.object({
    type: z.literal('pop'),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive().optional(),
    overshoot: z.number().finite().min(0).max(2).optional(),
  }),
  z.object({
    type: z.literal('fade'),
    from: z.number().finite().min(0).max(1),
    to: z.number().finite().min(0).max(1),
    start: z.number().finite().min(0),
    duration: z.number().finite().positive(),
    easing: ChalkEasingSchema.optional(),
  }),
]);

const baseFields = {
  id: z.string().min(1),
  label: z.string().optional(),
  start: z.number().finite().min(0).default(0),
  duration: z.number().finite().min(0).default(700),
  easing: ChalkEasingSchema.optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  rotate: z.number().finite().optional(),
  scale: z.number().finite().min(0.05).max(12).optional(),
  opacity: z.number().finite().min(0).max(1).optional(),
  stroke: z.string().optional(),
  strokeWidth: z.number().finite().min(0).max(24).optional(),
  strokeDasharray: z.string().optional(),
  fill: z.string().optional(),
  fillOpacity: z.number().finite().min(0).max(1).optional(),
  sparkle: z.boolean().optional(),
  draggable: z.boolean().optional(),
  keyframes: ChalkKeyframesSchema.optional(),
  motions: z.array(ChalkMotionSchema).optional(),
  effects: z.array(ChalkEffectSchema).optional(),
};

export const ChalkElementSchema: z.ZodType<ChalkElement> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({
      ...baseFields,
      type: z.literal('line'),
      x1: z.number().finite(),
      y1: z.number().finite(),
      x2: z.number().finite(),
      y2: z.number().finite(),
    }),
    z.object({
      ...baseFields,
      type: z.literal('path'),
      d: z.string().min(1),
      closed: z.boolean().optional(),
    }),
    z.object({
      ...baseFields,
      type: z.literal('rect'),
      x: z.number().finite(),
      y: z.number().finite(),
      width: z.number().finite().min(0),
      height: z.number().finite().min(0),
      rx: z.number().finite().min(0).optional(),
    }),
    z.object({
      ...baseFields,
      type: z.literal('circle'),
      cx: z.number().finite(),
      cy: z.number().finite(),
      r: z.number().finite().min(0),
    }),
    z.object({
      ...baseFields,
      type: z.literal('ellipse'),
      cx: z.number().finite(),
      cy: z.number().finite(),
      rx: z.number().finite().min(0),
      ry: z.number().finite().min(0),
    }),
    z.object({
      ...baseFields,
      type: z.literal('polygon'),
      points: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(2),
    }),
    z.object({
      ...baseFields,
      type: z.literal('arrow'),
      x1: z.number().finite(),
      y1: z.number().finite(),
      x2: z.number().finite(),
      y2: z.number().finite(),
      headSize: z.number().finite().min(2).max(40).optional(),
      cx: z.number().finite().optional(),
      cy: z.number().finite().optional(),
    }),
    z.object({
      ...baseFields,
      type: z.literal('text'),
      x: z.number().finite(),
      y: z.number().finite(),
      text: z.string(),
      fontSize: z.number().finite().min(8).max(96).optional(),
      anchor: z.enum(['start', 'middle', 'end']).optional(),
      fontWeight: z.union([z.number(), z.string()]).optional(),
    }),
    z.object({
      ...baseFields,
      type: z.literal('equation'),
      x: z.number().finite(),
      y: z.number().finite(),
      latex: z.string().min(1),
      fontSize: z.number().finite().min(10).max(72).optional(),
      width: z.number().finite().positive().optional(),
      height: z.number().finite().positive().optional(),
    }),
    z.object({
      ...baseFields,
      type: z.literal('group'),
      x: z.number().finite().optional(),
      y: z.number().finite().optional(),
      rotate: z.number().finite().optional(),
      scale: z.number().finite().min(0.05).max(12).optional(),
      children: z.array(ChalkElementSchema),
    }),
    z.object({
      ...baseFields,
      type: z.literal('emitter'),
      x: z.number().finite(),
      y: z.number().finite(),
      preset: z.enum(['sparkle', 'smoke', 'flame']),
      rate: z.number().finite().min(0.5).max(120).optional(),
      maxParticles: z.number().int().min(1).max(CHALK_MAX_PARTICLES).optional(),
      spreadDeg: z.number().finite().min(0).max(360).optional(),
      angleDeg: z.number().finite().optional(),
      speed: z.number().finite().min(0).max(800).optional(),
      gravity: z.number().finite().min(-800).max(800).optional(),
      size: z.number().finite().min(1).max(60).optional(),
      color: z.string().optional(),
      colorEnd: z.string().optional(),
      lifetimeMs: z.number().finite().min(80).max(10000).optional(),
      seed: z.number().int().optional(),
    }),
    z.object({
      ...baseFields,
      type: z.literal('use'),
      symbolId: z.string().min(1),
      x: z.number().finite(),
      y: z.number().finite(),
      width: z.number().finite().positive().optional(),
      height: z.number().finite().positive().optional(),
      rotate: z.number().finite().optional(),
      scale: z.number().finite().min(0.05).max(12).optional(),
      glowIntensity: z.number().finite().min(0).max(2).optional(),
    }),
  ]),
);

export const ChalkSymbolDefSchema: z.ZodType<ChalkSymbolDef> = z.object({
  id: z.string().min(1),
  viewBox: z.string().optional(),
  width: z.number().finite().positive().optional(),
  height: z.number().finite().positive().optional(),
  elements: z.array(ChalkElementSchema).min(1),
});

export const ChalkCaptionSchema: z.ZodType<ChalkCaption> = z.object({
  id: z.string().optional(),
  start: z.number().finite().min(0),
  duration: z.number().finite().positive().optional(),
  end: z.number().finite().positive().optional(),
  text: z.string().min(1),
  color: z.string().optional(),
});

const ChalkThemePieceSchema = z.object({
  color: z.string().min(1),
  x: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive().optional(),
});

const ChalkThemeOverrideSchema = z
  .object({
    boardColor: z.string().optional(),
    boardColorCenter: z.string().optional(),
    frameColor: z.string().optional(),
    frameHighlight: z.string().optional(),
    frameShadow: z.string().optional(),
    trayColor: z.string().optional(),
    chalkPieces: z.array(ChalkThemePieceSchema).optional(),
    palette: z.record(z.string(), z.string()).optional(),
  })
  .optional();

export const ChalkSceneSpecSchema = z.object({
  title: z.string().min(1).optional(),
  subtitle: z.string().optional(),
  durationMs: z.number().finite().min(200).max(180000).optional(),
  theme: ChalkThemeOverrideSchema,
  symbols: z.array(ChalkSymbolDefSchema).optional(),
  defineSymbol: z.array(ChalkSymbolDefSchema).optional(),
  elements: z.array(ChalkElementSchema).min(1),
  captions: z.array(ChalkCaptionSchema).optional(),
  steps: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        caption: z.string().optional(),
        startMs: z.number().finite().min(0).optional(),
        syncKeywords: z.array(z.string()).optional(),
      }),
    )
    .optional(),
});

export type ChalkSceneValidationResult =
  | {
      ok: true;
      scene: ChalkVisualScene;
      elementCount: number;
      particleBudgetUsed: number;
    }
  | {
      ok: false;
      errorSummary: string;
      issues: string[];
    };

function clampPathDToViewBox(d: string): string {
  // Keep path syntax intact; only clamp large numeric coordinates when absolute M/L commands overshoot absurdly.
  // Detailed per-vertex clamping on arbitrary SVG strings can corrupt arc flags (A rx ry rot large sweep x y),
  // so we sanitize non-finite tokens while preserving valid SVG path geometry.
  return d.replace(/NaN|Infinity|-Infinity/gi, '0');
}

function clampElementCoordinates(
  el: ChalkElement,
  isTopLevel: boolean,
  depth = 0,
): ChalkElement {
  const clampKeyframes = (kf?: ChalkElement['keyframes']): ChalkElement['keyframes'] => {
    if (!kf || !isTopLevel) return kf;
    const next = { ...kf };
    const clampArr = (arr: { t: number; value: number }[] | undefined, fn: (v: number) => number) =>
      arr?.map((k) => ({ ...k, value: fn(k.value) }));
    if (next.x) next.x = clampArr(next.x, clampViewBoxX);
    if (next.y) next.y = clampArr(next.y, clampViewBoxY);
    if (next.x1) next.x1 = clampArr(next.x1, clampViewBoxX);
    if (next.y1) next.y1 = clampArr(next.y1, clampViewBoxY);
    if (next.x2) next.x2 = clampArr(next.x2, clampViewBoxX);
    if (next.y2) next.y2 = clampArr(next.y2, clampViewBoxY);
    return next;
  };

  const basePatched = {
    ...el,
    start: clampNumber(el.start ?? 0, 0, 180000),
    duration: clampNumber(el.duration ?? 700, 0, 180000),
    ...(el.x !== undefined && isTopLevel ? { x: clampViewBoxX(el.x) } : {}),
    ...(el.y !== undefined && isTopLevel ? { y: clampViewBoxY(el.y) } : {}),
    ...(el.keyframes ? { keyframes: clampKeyframes(el.keyframes) } : {}),
  };

  switch (basePatched.type) {
    case 'line':
      return isTopLevel
        ? {
            ...basePatched,
            x1: clampViewBoxX(basePatched.x1),
            y1: clampViewBoxY(basePatched.y1),
            x2: clampViewBoxX(basePatched.x2),
            y2: clampViewBoxY(basePatched.y2),
          }
        : basePatched;
    case 'arrow':
      return isTopLevel
        ? {
            ...basePatched,
            x1: clampViewBoxX(basePatched.x1),
            y1: clampViewBoxY(basePatched.y1),
            x2: clampViewBoxX(basePatched.x2),
            y2: clampViewBoxY(basePatched.y2),
            ...(basePatched.cx !== undefined ? { cx: clampViewBoxX(basePatched.cx) } : {}),
            ...(basePatched.cy !== undefined ? { cy: clampViewBoxY(basePatched.cy) } : {}),
          }
        : basePatched;
    case 'rect': {
      const w = clampNumber(basePatched.width, 0, CHALK_VIEWBOX_WIDTH);
      const h = clampNumber(basePatched.height, 0, CHALK_VIEWBOX_HEIGHT);
      return isTopLevel
        ? {
            ...basePatched,
            x: clampViewBoxX(basePatched.x),
            y: clampViewBoxY(basePatched.y),
            width: w,
            height: h,
          }
        : basePatched;
    }
    case 'circle':
      return isTopLevel
        ? {
            ...basePatched,
            cx: clampViewBoxX(basePatched.cx),
            cy: clampViewBoxY(basePatched.cy),
            r: clampNumber(basePatched.r, 0, CHALK_VIEWBOX_HEIGHT / 2),
          }
        : basePatched;
    case 'ellipse':
      return isTopLevel
        ? {
            ...basePatched,
            cx: clampViewBoxX(basePatched.cx),
            cy: clampViewBoxY(basePatched.cy),
            rx: clampNumber(basePatched.rx, 0, CHALK_VIEWBOX_WIDTH / 2),
            ry: clampNumber(basePatched.ry, 0, CHALK_VIEWBOX_HEIGHT / 2),
          }
        : basePatched;
    case 'polygon':
      return isTopLevel
        ? {
            ...basePatched,
            points: basePatched.points.map(([px, py]) => [
              clampViewBoxX(px),
              clampViewBoxY(py),
            ]),
          }
        : basePatched;
    case 'path':
      return {
        ...basePatched,
        d: clampPathDToViewBox(basePatched.d),
      };
    case 'text':
      return isTopLevel
        ? {
            ...basePatched,
            x: clampViewBoxX(basePatched.x),
            y: clampViewBoxY(basePatched.y),
          }
        : basePatched;
    case 'equation':
      return isTopLevel
        ? {
            ...basePatched,
            x: clampViewBoxX(basePatched.x),
            y: clampViewBoxY(basePatched.y),
          }
        : basePatched;
    case 'emitter':
      return isTopLevel
        ? {
            ...basePatched,
            x: clampViewBoxX(basePatched.x),
            y: clampViewBoxY(basePatched.y),
          }
        : basePatched;
    case 'use':
      return isTopLevel
        ? {
            ...basePatched,
            x: clampViewBoxX(basePatched.x),
            y: clampViewBoxY(basePatched.y),
          }
        : basePatched;
    case 'group':
      return {
        ...basePatched,
        ...(basePatched.x !== undefined && isTopLevel ? { x: clampViewBoxX(basePatched.x) } : {}),
        ...(basePatched.y !== undefined && isTopLevel ? { y: clampViewBoxY(basePatched.y) } : {}),
        children:
          depth < CHALK_MAX_GROUP_DEPTH
            ? basePatched.children.map((child) => clampElementCoordinates(child, false, depth + 1))
            : [],
      };
  }
}

function enforceCaps(elements: ChalkElement[]): {
  elements: ChalkElement[];
  elementCount: number;
  particleBudgetUsed: number;
} {
  let remainingElements = CHALK_MAX_ELEMENTS;
  let totalEmitterParticles = 0;

  const collectParticleDemand = (list: ChalkElement[]) => {
    for (const el of list) {
      if (el.type === 'emitter') {
        totalEmitterParticles += el.maxParticles ?? 36;
      } else if (el.type === 'group') {
        collectParticleDemand(el.children);
      }
    }
  };
  collectParticleDemand(elements);

  const scaleFactor =
    totalEmitterParticles > CHALK_MAX_PARTICLES
      ? CHALK_MAX_PARTICLES / totalEmitterParticles
      : 1;

  let actualParticleBudget = 0;
  let actualElements = 0;

  const trimRecursive = (list: ChalkElement[]): ChalkElement[] => {
    const out: ChalkElement[] = [];
    for (const el of list) {
      if (remainingElements <= 0) break;
      remainingElements -= 1;
      actualElements += 1;

      if (el.type === 'group') {
        out.push({
          ...el,
          children: trimRecursive(el.children),
        });
      } else if (el.type === 'emitter') {
        const requested = el.maxParticles ?? 36;
        const allowed = Math.max(
          1,
          Math.min(
            CHALK_MAX_PARTICLES - actualParticleBudget,
            Math.floor(requested * scaleFactor),
          ),
        );
        if (actualParticleBudget < CHALK_MAX_PARTICLES) {
          actualParticleBudget += allowed;
          out.push({
            ...el,
            maxParticles: allowed,
          });
        } else {
          out.push({
            ...el,
            maxParticles: 1,
          });
        }
      } else {
        out.push(el);
      }
    }
    return out;
  };

  const trimmed = trimRecursive(elements);
  return {
    elements: trimmed,
    elementCount: actualElements,
    particleBudgetUsed: Math.min(CHALK_MAX_PARTICLES, actualParticleBudget),
  };
}

function computeNaturalDurationMs(elements: ChalkElement[], captions: ChalkCaption[]): number {
  let maxEnd = 3000;
  const walk = (list: ChalkElement[]) => {
    for (const el of list) {
      maxEnd = Math.max(maxEnd, el.start + el.duration);
      for (const motion of el.motions ?? []) {
        maxEnd = Math.max(maxEnd, motion.start + (motion.duration ?? 2000));
      }
      for (const eff of el.effects ?? []) {
        maxEnd = Math.max(maxEnd, eff.start + (eff.duration ?? 1000));
      }
      if (el.keyframes) {
        for (const frames of Object.values(el.keyframes)) {
          for (const frame of frames ?? []) {
            maxEnd = Math.max(maxEnd, frame.t);
          }
        }
      }
      if (el.type === 'group') walk(el.children);
    }
  };
  walk(elements);

  for (const cap of captions) {
    const capEnd =
      cap.end ?? (cap.duration !== undefined ? cap.start + cap.duration : cap.start + 2400);
    maxEnd = Math.max(maxEnd, capEnd);
  }
  return clampNumber(Math.ceil(maxEnd + 400), 1000, 180000);
}

/**
 * Fixes the model's most common near-misses in place before strict validation, so
 * one stray field doesn't throw away the whole scene and force a slow regeneration:
 * a motion listed under `effects` (e.g. `{"type":"pulse"}`) moves to `motions` and
 * vice versa; entries that fit neither list are dropped.
 */
function repairChalkMotionLists(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const fixElement = (el: unknown) => {
    if (!el || typeof el !== 'object') return;
    const obj = el as Record<string, unknown>;
    const effectsIn = Array.isArray(obj.effects) ? obj.effects : [];
    const motionsIn = Array.isArray(obj.motions) ? obj.motions : [];
    if (effectsIn.length > 0 || motionsIn.length > 0) {
      const effects: unknown[] = [];
      const motions: unknown[] = [];
      for (const entry of [...effectsIn, ...motionsIn]) {
        if (ChalkEffectSchema.safeParse(entry).success) effects.push(entry);
        else if (ChalkMotionSchema.safeParse(entry).success) motions.push(entry);
      }
      if (effects.length > 0) obj.effects = effects;
      else delete obj.effects;
      if (motions.length > 0) obj.motions = motions;
      else delete obj.motions;
    }
    if (Array.isArray(obj.children)) obj.children.forEach(fixElement);
  };
  const scene = raw as Record<string, unknown>;
  if (Array.isArray(scene.elements)) scene.elements.forEach(fixElement);
  for (const key of ['symbols', 'defineSymbol'] as const) {
    const list = scene[key];
    if (!Array.isArray(list)) continue;
    for (const sym of list) {
      const els = (sym as { elements?: unknown } | null)?.elements;
      if (Array.isArray(els)) els.forEach(fixElement);
    }
  }
  return raw;
}

export function validateAndSanitizeChalkScene(
  raw: unknown,
  meta: {
    id: string;
    topic: string;
    title?: string;
    subtitle?: string;
    source: 'live' | 'chat';
    createdAt?: number;
  },
): ChalkSceneValidationResult {
  const parsed = ChalkSceneSpecSchema.safeParse(repairChalkMotionLists(raw));
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 12).map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
      return `${path}: ${issue.message}`;
    });
    return {
      ok: false,
      issues,
      errorSummary: `Invalid chalk_scene JSON (${issues.length} issue${issues.length === 1 ? '' : 's'}): ${issues.join(' | ')}`,
    };
  }

  const data = parsed.data;
  const clampedTopLevel = data.elements.map((el) => clampElementCoordinates(el, true, 0));
  const capped = enforceCaps(clampedTopLevel);

  const symbols: ChalkSymbolDef[] = [
    ...(data.symbols ?? []),
    ...(data.defineSymbol ?? []),
  ].map((sym) => ({
    ...sym,
    elements: sym.elements.map((el) => clampElementCoordinates(el, false, 0)),
  }));

  const captions: ChalkCaption[] = (data.captions ?? []).map((cap, idx) => ({
    ...cap,
    id: cap.id || `cap-${idx + 1}`,
  }));

  const naturalDuration = computeNaturalDurationMs(capped.elements, captions);
  const durationMs =
    data.durationMs !== undefined
      ? Math.max(data.durationMs, naturalDuration)
      : naturalDuration;

  const rawSteps: ChalkStep[] =
    data.steps && data.steps.length > 0
      ? data.steps
      : captions.length > 0
        ? captions.map((cap, idx) => ({
            id: cap.id || `step-${idx + 1}`,
            label: cap.text.length > 26 ? `${cap.text.slice(0, 25)}…` : cap.text,
            caption: cap.text,
            startMs: cap.start,
          }))
        : [{ id: 'scene', label: 'Chalk Scene', startMs: 0 }];
  const steps = assignChalkStepStarts(rawSteps, captions, durationMs);

  const scene: ChalkVisualScene = {
    id: meta.id,
    kind: 'chalk_scene',
    title: data.title || meta.title || meta.topic,
    subtitle: data.subtitle ?? meta.subtitle,
    topic: meta.topic,
    createdAt: meta.createdAt ?? Date.now(),
    source: meta.source,
    width: CHALK_VIEWBOX_WIDTH,
    height: CHALK_VIEWBOX_HEIGHT,
    durationMs,
    ...(data.theme ? { theme: data.theme } : {}),
    ...(symbols.length > 0 ? { symbols } : {}),
    elements: capped.elements,
    captions,
    steps,
    isBuilding: false,
    buildProgress: 100,
  };

  return {
    ok: true,
    scene,
    elementCount: capped.elementCount,
    particleBudgetUsed: capped.particleBudgetUsed,
  };
}

const PLACEHOLDER_ELEMENT = {
  id: '__stream_placeholder__',
  type: 'line',
  x1: 0,
  y1: 0,
  x2: 1,
  y2: 1,
  start: 0,
  duration: 1,
};

/**
 * Builds a scene from a header (title, steps, captions…) and the elements that
 * pass the schema, dropping malformed ones instead of rejecting the whole scene.
 *
 * With `partial`, the scene is still streaming: it may have no elements yet, is
 * marked `isBuilding`, and `streamedUntilMs` tells the player how far the timeline
 * may run before reaching elements that have not arrived.
 */
export function buildTolerantChalkScene(
  header: Record<string, unknown>,
  rawElements: unknown[],
  meta: { id: string; topic: string; source: 'live' | 'chat'; createdAt?: number },
  options: { partial?: boolean } = {},
): ChalkVisualScene | null {
  repairChalkMotionLists({ elements: rawElements });
  const valid = rawElements.filter((el) => ChalkElementSchema.safeParse(el).success);
  if (valid.length === 0 && !options.partial) return null;
  const result = validateAndSanitizeChalkScene(
    { ...header, elements: valid.length > 0 ? valid : [PLACEHOLDER_ELEMENT] },
    meta,
  );
  if (!result.ok) return null;
  const scene: ChalkVisualScene =
    valid.length > 0 ? result.scene : { ...result.scene, elements: [] };
  if (!options.partial) return scene;
  const streamedUntilMs = scene.elements.reduce(
    (max, el) => Math.max(max, (el.start ?? 0) + (el.duration ?? 0)),
    0,
  );
  return { ...scene, isBuilding: true, buildProgress: undefined, streamedUntilMs };
}

/**
 * Gives every step a `startMs` on the scene timeline.
 * 1. Keep an explicit `startMs`.
 * 2. Otherwise use the start of the caption with the same id.
 * 3. Otherwise spread the remaining steps evenly between their known neighbours.
 * The result is sorted by time, starts at 0, and never goes backwards.
 */
export function assignChalkStepStarts(
  steps: ChalkStep[],
  captions: ChalkCaption[],
  durationMs: number,
): ChalkStep[] {
  if (steps.length === 0) return steps;
  const captionStart = new Map<string, number>();
  for (const cap of captions) {
    if (cap.id) captionStart.set(cap.id, cap.start);
  }

  const known: (number | undefined)[] = steps.map((step) => {
    if (typeof step.startMs === 'number' && Number.isFinite(step.startMs)) {
      return clampNumber(step.startMs, 0, durationMs);
    }
    const fromCaption = captionStart.get(step.id);
    return fromCaption !== undefined ? clampNumber(fromCaption, 0, durationMs) : undefined;
  });
  known[0] = 0;

  // Fill gaps by linear interpolation between known anchors (end anchor = 90% of duration).
  for (let i = 1; i < known.length; i++) {
    if (known[i] !== undefined) continue;
    let j = i;
    while (j < known.length && known[j] === undefined) j++;
    const left = known[i - 1] ?? 0;
    const right = j < known.length ? (known[j] as number) : durationMs * 0.9;
    const gapCount = j - i + 1;
    for (let k = i; k < j; k++) {
      known[k] = left + ((right - left) * (k - i + 1)) / gapCount;
    }
  }

  let prev = 0;
  return steps.map((step, idx) => {
    const start = Math.max(prev, Math.round(known[idx] ?? prev));
    prev = start;
    return { ...step, startMs: start };
  });
}

/** Time window [startMs, endMs) of each chalk step, in step order. */
export function computeChalkStepWindows(
  scene: Pick<ChalkVisualScene, 'steps' | 'captions' | 'durationMs'>,
): { id: string; startMs: number; endMs: number }[] {
  const steps = assignChalkStepStarts(scene.steps, scene.captions, scene.durationMs);
  return steps.map((step, idx) => ({
    id: step.id,
    startMs: step.startMs ?? 0,
    endMs: idx + 1 < steps.length ? (steps[idx + 1].startMs ?? scene.durationMs) : scene.durationMs,
  }));
}

export function buildFallbackChalkScene(
  topic: string,
  sceneId: string,
  source: 'live' | 'chat' = 'chat',
): ChalkVisualScene {
  return {
    id: sceneId,
    kind: 'chalk_scene',
    title: topic || 'Chalkboard Explanation',
    subtitle: 'Step-by-step chalkboard diagram',
    topic,
    createdAt: Date.now(),
    source,
    width: CHALK_VIEWBOX_WIDTH,
    height: CHALK_VIEWBOX_HEIGHT,
    durationMs: 4200,
    elements: [
      {
        id: 'fallback-title',
        label: 'Topic Title',
        type: 'text',
        start: 100,
        duration: 900,
        x: 480,
        y: 120,
        text: topic || 'Chalkboard Lesson',
        fontSize: 34,
        anchor: 'middle',
        fill: 'yellow',
      },
      {
        id: 'fallback-box',
        label: 'Concept Frame',
        type: 'rect',
        start: 800,
        duration: 1000,
        x: 240,
        y: 185,
        width: 480,
        height: 150,
        rx: 12,
        stroke: 'sky',
        strokeWidth: 3,
        fill: 'sky',
        fillOpacity: 0.12,
        sparkle: true,
      },
      {
        id: 'fallback-note',
        label: 'Concept Summary',
        type: 'text',
        start: 1700,
        duration: 1000,
        x: 480,
        y: 268,
        text: 'Step-by-step visual ready',
        fontSize: 24,
        anchor: 'middle',
        fill: 'white',
      },
    ],
    captions: [
      {
        id: 'cap-1',
        start: 150,
        duration: 3600,
        text: `Exploring ${topic || 'this concept'} step by step on the chalkboard.`,
      },
    ],
    steps: [{ id: 'cap-1', label: topic || 'Chalkboard Lesson', startMs: 0 }],
    isBuilding: false,
    buildProgress: 100,
  };
}

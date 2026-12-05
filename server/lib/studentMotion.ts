/**
 * Plans a short live scene on the STUDENT's own drawing ("make my rocket fly
 * and explode", "the yellow one zaps the snake with lightning").
 *
 * The tutor only says what should happen; this turns it into a scene script:
 * actors (groups of the student's exact shapes) that move, and effects from a
 * fixed set drawn over them. The drawing itself never changes; it comes alive.
 * Everything is checked and clamped here, so the board always gets a playable
 * scene.
 */
import {
  STUDENT_SCENE_EFFECTS,
  VISUAL_MODEL,
  type StudentActorIdle,
  type StudentActorPivot,
  type StudentMotionKeyframe,
  type StudentMotionRequest,
  type StudentMotionSpec,
  type StudentSceneActor,
  type StudentSceneEffect,
  type StudentSceneEffectKind,
  type StudentShape,
} from '../../src/shared/types';
import { createGenAIClient, extractInteractionText, parseJsonSafe } from './genai';

const SYSTEM = [
  "You direct a short, fun, LIVE animated scene made from the STUDENT's own drawing on a 960x540 board (x right, y DOWN; visible area x 0..960, y 0..540). The drawing stays exactly as the student drew it: you bring it to life by moving its parts and adding effects on top. Never invent new objects.",
  '',
  'STEP 1 — ACTORS. Group the student shapes (S1, S2…) into the things the request is about, using what they said, colour, position and overlap. A character drawn as a body, eyes, mouth and wings is ONE actor. Only split off a part that must move on its own (a flapping wing, an arm, a door): make it its own actor with "parent" = the body actor and "pivot" = the edge where it joins the body ("left","right","top","bottom"). Shapes in no actor stay still.',
  '',
  'STEP 2 — TIMELINE. Total 4000–10000 ms. Hold still ~600 ms first, build up, reach the main moment, then a short settle. Every effect starts exactly when it happens in the story, and the reaction starts at the same time as the hit (the bolt lands at 2400 → the target\'s "electrify" starts at 2400).',
  '',
  'Return ONE JSON object only:',
  '{"actors":[{"id":"A1","name":"snake","shapeIds":["S5"],"keyframes":[{"t":0,"dx":0,"dy":0,"rotate":0,"scale":1},{"t":3000,"dx":80,"dy":0,"easing":"easeInOut"}],"idle":"slither","pivot":"center","parent":null,"exhaust":null,"trail":false}],',
  ' "effects":[{"kind":"lightning","at":2000,"durationMs":900,"actor":"A2","target":"A1","color":"#FDE047","size":1}],',
  ' "durationMs":6000,"end":"return","narration":"one plain sentence about what the scene shows, in the student language"}',
  '',
  'Keyframes: dx,dy = offset of the actor from where it was drawn (board units; for a child actor, relative to its parent), rotate in degrees clockwise, scale 1 = as drawn. First keyframe t 0 with dx 0, dy 0. Up is NEGATIVE dy (from y=500 to the top edge is dy ≈ -560). A still actor needs only the t 0 keyframe.',
  'idle (loops the whole scene): "none" | "bob" (floats up and down) | "slither" (a wave travels along its body — snakes, worms, eels, ropes) | "wiggle" (playful wobble) | "shake" (trembling) | "pulse" (breathing / beating) | "flap" (swings back and forth around its pivot — wings, tails, arms) | "spin" | "sway" (gentle rocking — trees, flags).',
  'exhaust: "flame" | "smoke" | "sparkle" | null — engine exhaust from the actor\'s base while it moves (rockets, jets). trail: dotted path behind it.',
  '',
  'Effects ("actor" = id of the actor it is on or comes from; "target" = the actor it goes to; or x,y for a board point):',
  '- on an actor: "glow" (light around it, like a lit bulb — give "color"), "fire" (the thing ITSELF is burning: flames on top of it — never for an engine; a rocket’s engine flame is its exhaust), "smoke" (smoke rising from something burning or damaged — not engine smoke), "sparkles", "electrify" (arcs crackle over it and it flickers — when it gets shocked), "hit" (flashes and jolts — when struck), "shatter" (ITS OWN PIECES fly apart and vanish — when it explodes, breaks, is destroyed; pair it with an "explosion" at the same moment), "fade_out" (disappears), "stars" (dizzy stars above it — knocked out), "hearts" (love / happy).',
  '- between two actors: "lightning" (a jagged bolt), "beam" (straight laser / energy beam), "projectile" (a glowing ball flies from actor to target over durationMs — fireball, water, energy).',
  '- at an actor or x,y: "explosion" (fireball + smoke + ring; ~900–1400 ms), "shockwave" (expanding ring), "confetti" (celebration).',
  '- whole board: "flash" (bright white flash, ~300 ms), "screen_shake" (everything shakes, 300–800 ms).',
  'durationMs of an effect: how long it lasts (glow / fire / smoke can last until the end of the scene). size 0.5–2.',
  '',
  'Examples of good scenes:',
  '- "make my rocket fly and explode": rocket actor: shake 800 ms with exhaust "flame", lift off accelerating upward (easeIn) to about y=120, then at that moment "shatter" on the rocket + "explosion" at the rocket + "flash" + "screen_shake"; end "return".',
  '- "the yellow one strikes the snake with electricity": snake actor idle "slither" moving slowly; yellow creature idle "bob" with "glow" color #FDE047 charging up from 1200 ms, then "lightning" from yellow to snake at 2400 for 1000 ms, the snake gets "electrify" at 2400 for 1400 ms and "hit", then "stars" above the snake; maybe "smoke" from the snake after.',
  '- "turn on my lamp": "glow" on the bulb actor with a warm colour from 600 ms to the end, "sparkles" briefly.',
  'Make it lively and readable for a child: one clear main moment, effects big enough to see. Keep the main moment (an explosion, a hit) well inside the board, around x 120..840 and y 150..460 — the top strip of the board is covered by a toolbar, so a rocket should explode at about y 180, not at the top edge. Nothing goes off-screen unless the story says it flies away.',
  "end \"stay\" only when the student asks to move something somewhere and leave it there; otherwise \"return\".",
].join('\n');

function shapeLine(s: StudentShape, i: number): string {
  const r = (n: number | undefined) => Math.round(n ?? 0);
  if (s.kind === 'text') return `S${i + 1} text "${s.text ?? ''}" at (${r(s.x)},${r(s.y)}) colour ${s.color}`;
  if (s.x !== undefined && s.w !== undefined) {
    return `S${i + 1} ${s.kind}${s.filled ? ' (filled)' : ''} box x${r(s.x)}..${r(s.x + s.w)} y${r(s.y)}..${r((s.y ?? 0) + (s.h ?? 0))} colour ${s.color}`;
  }
  const pts = s.points ?? [];
  if (pts.length === 0) return `S${i + 1} ${s.kind} colour ${s.color}`;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const step = Math.max(1, Math.floor(pts.length / 6));
  const sample = pts.filter((_, k) => k % step === 0).slice(0, 7).map((p) => `(${r(p[0])},${r(p[1])})`).join(' ');
  return `S${i + 1} ${s.kind} over x${r(Math.min(...xs))}..${r(Math.max(...xs))} y${r(Math.min(...ys))}..${r(Math.max(...ys))} colour ${s.color}; path ${sample}`;
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const IDLES: readonly StudentActorIdle[] = ['none', 'bob', 'slither', 'wiggle', 'shake', 'pulse', 'flap', 'spin', 'sway'];
const PIVOTS: readonly StudentActorPivot[] = ['center', 'left', 'right', 'top', 'bottom'];
const EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut'] as const;
const COLOUR = /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i;

function sanitizeFrames(raw: unknown, durationMs: number): StudentMotionKeyframe[] {
  const frames: StudentMotionKeyframe[] = (Array.isArray(raw) ? raw : [])
    .filter((k): k is Record<string, unknown> => Boolean(k) && typeof k === 'object')
    .map((k) => ({
      t: clamp(num(k.t, 0), 0, durationMs),
      dx: clamp(num(k.dx, 0), -1500, 1500),
      dy: clamp(num(k.dy, 0), -1500, 1500),
      rotate: clamp(num(k.rotate, 0), -3600, 3600),
      scale: clamp(num(k.scale, 1), 0.05, 6),
      easing: EASINGS.find((e) => e === k.easing) ?? 'easeInOut',
    }))
    .sort((a, b) => a.t - b.t);
  if (frames.length === 0 || frames[0].t > 0) frames.unshift({ t: 0, dx: 0, dy: 0, rotate: 0, scale: 1, easing: 'linear' });
  return frames.slice(0, 24);
}

/** A playable scene from whatever the model returned (S1 → real shape id). */
export function sanitizeMotion(raw: unknown, shapes: StudentShape[]): StudentMotionSpec | null {
  if (!raw || typeof raw !== 'object' || shapes.length === 0) return null;
  const o = raw as Record<string, unknown>;
  const byName = (v: unknown): string | null => {
    if (typeof v !== 'string') return null;
    const m = /^S(\d+)$/i.exec(v.trim());
    if (m) return shapes[Number(m[1]) - 1]?.id ?? null;
    return shapes.some((s) => s.id === v) ? v : null;
  };
  const durationMs = clamp(num(o.durationMs, 6000), 1500, 15000);

  // Old single-object answers ({shapeIds, keyframes, exhaust}) still play.
  const rawActors: unknown[] = Array.isArray(o.actors)
    ? o.actors
    : Array.isArray(o.shapeIds)
      ? [{ id: 'A1', name: 'drawing', shapeIds: o.shapeIds, keyframes: o.keyframes, exhaust: o.exhaust, trail: o.trail }]
      : [];
  const used = new Set<string>();
  const actors: StudentSceneActor[] = [];
  for (const ra of rawActors.slice(0, 8)) {
    if (!ra || typeof ra !== 'object') continue;
    const a = ra as Record<string, unknown>;
    const id = typeof a.id === 'string' && a.id.trim() ? a.id.trim().slice(0, 12) : `A${actors.length + 1}`;
    if (actors.some((x) => x.id === id)) continue;
    // A shape belongs to one actor only (the first that claims it).
    const shapeIds = (Array.isArray(a.shapeIds) ? a.shapeIds : []).map(byName).filter((x): x is string => Boolean(x) && !used.has(x as string));
    if (shapeIds.length === 0) continue;
    shapeIds.forEach((x) => used.add(x));
    actors.push({
      id,
      name: typeof a.name === 'string' ? a.name.slice(0, 40) : id,
      shapeIds,
      parent: typeof a.parent === 'string' ? a.parent : undefined,
      pivot: PIVOTS.find((p) => p === a.pivot) ?? 'center',
      keyframes: sanitizeFrames(a.keyframes, durationMs),
      idle: IDLES.find((x) => x === a.idle) ?? 'none',
      exhaust: a.exhaust === 'flame' || a.exhaust === 'smoke' || a.exhaust === 'sparkle' ? a.exhaust : null,
      trail: a.trail === true,
    });
  }
  if (actors.length === 0) {
    actors.push({ id: 'A1', name: 'drawing', shapeIds: shapes.map((s) => s.id), keyframes: sanitizeFrames([], durationMs), idle: 'none', pivot: 'center' });
  }
  // Parents must exist and must not loop.
  const ids = new Set(actors.map((a) => a.id));
  for (const a of actors) {
    if (a.parent && (!ids.has(a.parent) || a.parent === a.id)) a.parent = undefined;
  }
  for (const a of actors) {
    const seen = new Set<string>([a.id]);
    let p = a.parent;
    while (p) {
      if (seen.has(p)) {
        a.parent = undefined;
        break;
      }
      seen.add(p);
      p = actors.find((x) => x.id === p)?.parent;
    }
  }

  const actorRef = (v: unknown): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const t = v.trim();
    return actors.find((a) => a.id === t || a.name.toLowerCase() === t.toLowerCase())?.id;
  };
  const effects: StudentSceneEffect[] = [];
  for (const re of (Array.isArray(o.effects) ? o.effects : []).slice(0, 24)) {
    if (!re || typeof re !== 'object') continue;
    const e = re as Record<string, unknown>;
    const kind = STUDENT_SCENE_EFFECTS.find((k) => k === e.kind) as StudentSceneEffectKind | undefined;
    if (!kind) continue;
    const at = clamp(num(e.at, 0), 0, durationMs);
    const eff: StudentSceneEffect = {
      kind,
      at,
      durationMs: clamp(num(e.durationMs, 900), 150, durationMs),
      actor: actorRef(e.actor),
      target: actorRef(e.target),
      x: typeof e.x === 'number' ? clamp(e.x, -200, 1160) : undefined,
      y: typeof e.y === 'number' ? clamp(e.y, -200, 740) : undefined,
      color: typeof e.color === 'string' && COLOUR.test(e.color.trim()) ? e.color.trim() : undefined,
      size: clamp(num(e.size, 1), 0.4, 2.5),
    };
    const needsTarget = kind === 'lightning' || kind === 'beam' || kind === 'projectile';
    if (needsTarget && (!eff.actor || !eff.target) && eff.x === undefined) continue;
    const needsActor = ['glow', 'fire', 'smoke', 'sparkles', 'electrify', 'hit', 'shatter', 'fade_out', 'stars', 'hearts'].includes(kind);
    if (needsActor && !eff.actor) {
      if (actors.length === 1) eff.actor = actors[0].id;
      else continue;
    }
    // An engine already has its exhaust: flames / smoke on top would look like it is burning.
    if ((kind === 'fire' || kind === 'smoke') && actors.find((a) => a.id === eff.actor)?.exhaust) continue;
    effects.push(eff);
  }
  const lastEffect = Math.max(0, ...effects.map((e) => e.at + e.durationMs));
  const lastFrame = Math.max(0, ...actors.map((a) => a.keyframes[a.keyframes.length - 1].t));
  return {
    actors,
    effects: effects.sort((a, b) => a.at - b.at),
    durationMs: clamp(Math.max(durationMs, lastEffect + 200, lastFrame), 1500, 15000),
    end: o.end === 'stay' ? 'stay' : 'return',
    narration: typeof o.narration === 'string' ? o.narration.slice(0, 300) : undefined,
  };
}

export async function planStudentMotion(req: StudentMotionRequest, signal: AbortSignal): Promise<StudentMotionSpec | null> {
  const client = createGenAIClient();
  const input = [
    `Request: ${req.instruction}`,
    req.languageHint ? `Student language: ${req.languageHint}` : '',
    `Student shapes:\n${req.shapes.slice(0, 40).map(shapeLine).join('\n')}`,
    req.boardFacts ? `Board (for context; the tutor's own elements do not move):\n${req.boardFacts.slice(0, 2500)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const interaction = await client.interactions.create(
    {
      model: VISUAL_MODEL,
      input,
      system_instruction: SYSTEM,
      generation_config: { thinking_level: 'low' },
      response_format: { type: 'text', mime_type: 'application/json' },
    },
    { signal },
  );
  return sanitizeMotion(parseJsonSafe<unknown>(extractInteractionText(interaction)), req.shapes);
}

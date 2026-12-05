import katex from 'katex';
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CHALK_MAX_PARTICLES,
  CHALK_VIEWBOX_HEIGHT,
  CHALK_VIEWBOX_WIDTH,
  computeChalkStepWindows,
} from '../shared/chalkSceneSchema';
import type { ChalkElement, ChalkVisualScene, SpotlightState } from '../shared/types';
import {
  buildArrowPathD,
  buildPolygonPointsStr,
  ChalkSceneEngine,
  type ChalkDomBinding,
} from './ChalkSceneEngine';
import { bidiTextProps, getSymbolById, mergeChalkTheme, resolveChalkColor } from './ChalkTheme';
import { computeEraserWipeState } from './SceneTransitionEngine';
import type { BoardClickTarget } from './WhiteboardCanvas';
import { BOARD_HOLD_STEP_ID } from '../shared/visualMode';
import { studentSketchStore } from '../sync/studentSketchStore';

/** The element in the colour the student gave it (strokes, text, formulas). */
function recolorChalk(el: ChalkElement, color: string): ChalkElement {
  const fillToo = el.type === 'text' || el.type === 'equation' || Boolean(el.fill && el.fill !== 'none');
  return { ...el, stroke: color, ...(fillToo ? { fill: color } : {}) } as ChalkElement;
}

export interface ChalkSceneRendererProps {
  scene: ChalkVisualScene;
  paused: boolean;
  /**
   * The step the tutor has reached. While `isVoiceSynced`, the timeline plays this
   * step and then waits at the next step's start until the tutor's words get there.
   * Without sync, changing it jumps the timeline to that step.
   */
  currentStepId?: string;
  isVoiceSynced?: boolean;
  spotlight?: SpotlightState;
  onElementClick?: (target: BoardClickTarget) => void;
  onFocus?: () => void;
  onTogglePause?: () => void;
}

const PARTICLE_INDICES = Array.from({ length: CHALK_MAX_PARTICLES }, (_, i) => i);

function estimateTextWidth(text: string, fontSize: number): number {
  return Math.max(80, Math.min(880, text.length * fontSize * 0.62 + 32));
}

function collectFollowPathTrails(
  elements: ChalkElement[],
  out: Array<{ id: string; color: string; dash: string }> = [],
): Array<{ id: string; color: string; dash: string }> {
  for (const el of elements) {
    for (const m of el.motions ?? []) {
      if (m.type === 'follow_path' && m.trail) {
        out.push({
          id: el.id,
          color: m.trailColor || '#FDBA74',
          dash: m.trailDash || '8 6',
        });
      }
    }
    if (el.type === 'group') {
      collectFollowPathTrails(el.children, out);
    }
  }
  return out;
}

function findElementMetaById(
  elements: ChalkElement[],
  targetId: string,
): { id: string; label: string; draggable: boolean } | null {
  for (const el of elements) {
    if (el.id === targetId) {
      const label =
        el.label ||
        (el.type === 'text' ? el.text : el.type === 'equation' ? el.latex : el.id);
      return { id: el.id, label, draggable: Boolean(el.draggable) };
    }
    if (el.type === 'group') {
      const child = findElementMetaById(el.children, targetId);
      if (child) {
        // Prefer draggable ancestor group if child isn't independently draggable
        if (el.draggable && !child.draggable) {
          return { id: el.id, label: el.label || el.id, draggable: true };
        }
        return child;
      }
    }
  }
  return null;
}

export const ChalkSceneRenderer: React.FC<ChalkSceneRendererProps> = ({
  scene,
  paused,
  currentStepId,
  isVoiceSynced = false,
  spotlight = null,
  onElementClick,
  onFocus,
  onTogglePause,
}) => {
  const uid = useId().replace(/[:]/g, '_');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const scrubberRef = useRef<HTMLInputElement | null>(null);
  const timeLabelRef = useRef<HTMLSpanElement | null>(null);
  const particlePoolRef = useRef<Array<SVGPathElement | null>>([]);
  const captionTextRef = useRef<SVGTextElement | null>(null);
  const captionClipRectRef = useRef<SVGRectElement | null>(null);
  const captionBandRef = useRef<SVGRectElement | null>(null);

  const wipeCurtainRef = useRef<SVGRectElement | null>(null);
  const wipeEraserGroupRef = useRef<SVGGElement | null>(null);

  const engineRef = useRef<ChalkSceneEngine>(new ChalkSceneEngine());
  const timeRef = useRef<number>(0);
  const localPausedRef = useRef<boolean>(false);
  const manualSeekHoldRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const lastRafNowRef = useRef<number | null>(null);
  const wipeStartNowRef = useRef<number | null>(null);
  /** Timeline position the player may not pass yet (end of the step the tutor is on). */
  const gateEndRef = useRef<number>(Number.POSITIVE_INFINITY);
  const prevStepIdRef = useRef<string | undefined>(undefined);
  /** While the scene is still streaming: how far its elements have arrived. */
  const streamGateRef = useRef<number>(Number.POSITIVE_INFINITY);

  const [localPaused, setLocalPaused] = useState(false);
  const [ended, setEnded] = useState(false);

  const rootNodesRef = useRef<Map<string, SVGGElement>>(new Map());
  const strokeNodesRef = useRef<Map<string, SVGElement>>(new Map());
  const clipRectNodesRef = useRef<Map<string, SVGRectElement>>(new Map());
  const trailNodesRef = useRef<Map<string, SVGPathElement>>(new Map());
  const trailMaskNodesRef = useRef<Map<string, SVGPathElement>>(new Map());

  const dragRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    origOffsetX: number;
    origOffsetY: number;
    moved: boolean;
  } | null>(null);

  const theme = useMemo(() => mergeChalkTheme(scene.theme), [scene.theme]);
  const trailSpecs = useMemo(() => collectFollowPathTrails(scene.elements), [scene.elements]);
  const durationSec = (scene.durationMs / 1000).toFixed(1);
  const effectivePaused = paused || localPaused;

  const updateScrubberUi = useCallback(
    (tMs: number) => {
      if (scrubberRef.current) {
        scrubberRef.current.value = String(Math.round(tMs));
      }
      if (timeLabelRef.current) {
        timeLabelRef.current.textContent = `${(tMs / 1000).toFixed(1)}s / ${durationSec}s`;
      }
    },
    [durationSec],
  );

  const registerAllBindings = useCallback(() => {
    const engine = engineRef.current;
    engine.clearBindings();

    const walk = (list: ChalkElement[]) => {
      for (const el of list) {
        const rootNode = rootNodesRef.current.get(el.id) ?? null;
        const strokeNode = strokeNodesRef.current.get(el.id) ?? null;
        const geometryNode =
          strokeNode && typeof (strokeNode as unknown as SVGGeometryElement).getTotalLength === 'function'
            ? (strokeNode as unknown as SVGGeometryElement)
            : null;
        const clipRectNode = clipRectNodesRef.current.get(el.id) ?? null;
        const trailNode = trailNodesRef.current.get(el.id) ?? null;
        const trailMaskPathNode = trailMaskNodesRef.current.get(el.id) ?? null;

        engine.registerBinding(el.id, {
          el,
          rootNode,
          strokeNode,
          geometryNode,
          clipRectNode,
          trailNode,
          trailMaskPathNode,
        });

        if (el.type === 'group') {
          walk(el.children);
        }
      }
    };

    walk(scene.elements);
    engine.registerParticlePool(
      particlePoolRef.current.filter((n): n is SVGPathElement => n !== null),
    );
    engine.registerCaptionNodes(
      captionTextRef.current,
      captionClipRectRef.current,
      captionBandRef.current,
    );
  }, [scene]);

  useLayoutEffect(() => {
    const engine = engineRef.current;
    const prevId = engine.getScene()?.id;
    engine.setScene(scene);
    streamGateRef.current = scene.isBuilding
      ? scene.streamedUntilMs ?? 0
      : Number.POSITIVE_INFINITY;
    registerAllBindings();

    if (prevId !== scene.id) {
      timeRef.current = 0;
      manualSeekHoldRef.current = false;
      setLocalPaused(false);
      localPausedRef.current = false;
      setEnded(false);
      wipeStartNowRef.current = performance.now();
    }

    engine.render(timeRef.current);
    updateScrubberUi(timeRef.current);
  }, [scene, registerAllBindings, updateScrubberUi]);

  // Elements the student moved (Draw → Select): the engine's drag offsets put
  // them there on every frame, also while one is being dragged right now.
  useEffect(() => {
    const engine = engineRef.current;
    const applied = new Set<string>();
    const apply = () => {
      const edits = studentSketchStore.getTutorEdits(scene.id);
      for (const id of applied) if (!edits[id]) engine.setDragOffset(id, 0, 0);
      applied.clear();
      for (const [id, e] of Object.entries(edits)) {
        engine.setDragOffset(id, e.dx, e.dy);
        applied.add(id);
      }
      engine.render(timeRef.current);
    };
    apply();
    const unsub = studentSketchStore.subscribe(apply);
    return () => {
      unsub();
      for (const id of applied) engine.setDragOffset(id, 0, 0);
    };
  }, [scene.id]);

  // …and the colours they gave them.
  const tutorColorKey = useSyncExternalStore(
    (cb) => studentSketchStore.subscribe(cb),
    () => studentSketchStore.tutorColorKey(scene.id),
  );
  const tutorColors = useMemo<Record<string, string>>(
    () => (tutorColorKey ? JSON.parse(tutorColorKey) : {}),
    [tutorColorKey],
  );

  const stopLoop = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    lastRafNowRef.current = null;
  }, []);

  const stepFrame = useCallback(
    (now: number) => {
      rafIdRef.current = null;
      if (typeof document !== 'undefined' && document.hidden) {
        lastRafNowRef.current = null;
        return;
      }

      const prevNow = lastRafNowRef.current ?? now;
      const dt = Math.min(80, Math.max(0, now - prevNow));
      lastRafNowRef.current = now;

      // Advance the scene timeline, but never past the step gate while voice/text synced
      let nextT = timeRef.current;
      if (!effectivePaused) {
        nextT = Math.min(scene.durationMs, nextT + dt);
      }
      // Never run past elements that have not streamed in yet (they would pop in
      // already drawn), nor past the step the tutor is on.
      const gateEnd = Math.min(
        manualSeekHoldRef.current ? Number.POSITIVE_INFINITY : gateEndRef.current,
        streamGateRef.current,
      );
      const gated = gateEnd < scene.durationMs;
      const holdAt = Math.max(0, gateEnd - 1);
      if (gated && nextT > holdAt) {
        nextT = holdAt;
      }

      timeRef.current = nextT;
      engineRef.current.render(nextT);
      updateScrubberUi(nextT);

      // Eraser wipe overlay animation when transitioning into a new scene
      let wipeActive = false;
      if (wipeStartNowRef.current !== null) {
        const wipe = computeEraserWipeState(now - wipeStartNowRef.current, 620);
        if (wipe.active) {
          wipeActive = true;
          if (wipeCurtainRef.current) {
            wipeCurtainRef.current.setAttribute(
              'x',
              String(Math.max(0, wipe.wipeX)),
            );
            wipeCurtainRef.current.setAttribute(
              'width',
              String(Math.max(0, CHALK_VIEWBOX_WIDTH - wipe.wipeX)),
            );
            wipeCurtainRef.current.setAttribute(
              'opacity',
              wipe.dustOpacity.toFixed(3),
            );
          }
          if (wipeEraserGroupRef.current) {
            wipeEraserGroupRef.current.setAttribute(
              'transform',
              `translate(${wipe.wipeX.toFixed(1)}, ${wipe.eraserY.toFixed(1)})`,
            );
            wipeEraserGroupRef.current.setAttribute('opacity', '1');
          }
        } else {
          wipeStartNowRef.current = null;
          if (wipeCurtainRef.current) wipeCurtainRef.current.setAttribute('opacity', '0');
          if (wipeEraserGroupRef.current) wipeEraserGroupRef.current.setAttribute('opacity', '0');
        }
      }

      const reachedEnd = nextT >= scene.durationMs;
      const waitingAtGate = gated && nextT >= holdAt;
      if ((reachedEnd || waitingAtGate) && !wipeActive) {
        if (reachedEnd) setEnded(true);
        lastRafNowRef.current = null;
        return;
      }

      if (!effectivePaused || wipeActive) {
        rafIdRef.current = requestAnimationFrame(stepFrame);
      } else {
        lastRafNowRef.current = null;
      }
    },
    [effectivePaused, scene.durationMs, updateScrubberUi],
  );

  const ensureLoopRunning = useCallback(() => {
    if (rafIdRef.current !== null) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    lastRafNowRef.current = performance.now();
    rafIdRef.current = requestAnimationFrame(stepFrame);
  }, [stepFrame]);

  useEffect(() => {
    if (effectivePaused) {
      stopLoop();
      engineRef.current.render(timeRef.current);
      updateScrubberUi(timeRef.current);
    } else if (timeRef.current < scene.durationMs || wipeStartNowRef.current !== null) {
      setEnded(false);
      ensureLoopRunning();
    }

    const onVis = () => {
      if (document.hidden) {
        stopLoop();
      } else if (!effectivePaused && timeRef.current < scene.durationMs) {
        ensureLoopRunning();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      stopLoop();
    };
  }, [effectivePaused, ensureLoopRunning, scene.durationMs, stopLoop, updateScrubberUi]);

  // A streamed update moved the gate forward: resume drawing the new elements.
  useEffect(() => {
    if (!effectivePaused && timeRef.current < scene.durationMs) ensureLoopRunning();
  }, [scene, effectivePaused, ensureLoopRunning]);

  const seek = useCallback(
    (targetMs: number) => {
      const clamped = Math.max(0, Math.min(scene.durationMs, targetMs));
      timeRef.current = clamped;
      manualSeekHoldRef.current = true;
      setEnded(clamped >= scene.durationMs);
      engineRef.current.render(clamped);
      updateScrubberUi(clamped);
    },
    [scene.durationMs, updateScrubberUi],
  );

  const stepWindows = useMemo(
    () => computeChalkStepWindows(scene),
    [scene],
  );

  // Follow the step the tutor (or the student) selected.
  useEffect(() => {
    const prevStepId = prevStepIdRef.current;
    prevStepIdRef.current = currentStepId;
    const win = currentStepId ? stepWindows.find((w) => w.id === currentStepId) : undefined;

    // Held for a voice walkthrough: blank board at t = 0 until the tutor starts beat 1.
    if (currentStepId === BOARD_HOLD_STEP_ID) {
      gateEndRef.current = 1; // the frame loop holds at gateEnd - 1 = t 0
      manualSeekHoldRef.current = false;
      timeRef.current = 0;
      engineRef.current.render(0);
      updateScrubberUi(0);
      return;
    }

    if (!isVoiceSynced || !win) {
      gateEndRef.current = Number.POSITIVE_INFINITY;
      // A manual step click (not the first render) jumps to that beat and plays from there.
      if (win && prevStepId !== undefined && prevStepId !== currentStepId) {
        timeRef.current = win.startMs;
        manualSeekHoldRef.current = false;
        setEnded(false);
        engineRef.current.render(win.startMs);
        updateScrubberUi(win.startMs);
      }
      if (!effectivePaused && timeRef.current < scene.durationMs) ensureLoopRunning();
      return;
    }

    gateEndRef.current = win.endMs;
    manualSeekHoldRef.current = false;
    // Far behind (e.g. several beats revealed at once) or past this beat: jump to its start.
    if (timeRef.current < win.startMs - 1500 || timeRef.current >= win.endMs) {
      timeRef.current = win.startMs;
      engineRef.current.render(win.startMs);
      updateScrubberUi(win.startMs);
    }
    setEnded(false);
    if (!effectivePaused) ensureLoopRunning();
  }, [
    currentStepId,
    isVoiceSynced,
    stepWindows,
    effectivePaused,
    ensureLoopRunning,
    scene.durationMs,
    updateScrubberUi,
  ]);

  const replay = useCallback(() => {
    timeRef.current = 0;
    manualSeekHoldRef.current = false;
    setLocalPaused(false);
    localPausedRef.current = false;
    setEnded(false);
    if (paused && onTogglePause) {
      onTogglePause();
    }
    wipeStartNowRef.current = performance.now();
    engineRef.current.render(0);
    updateScrubberUi(0);
    ensureLoopRunning();
  }, [ensureLoopRunning, onTogglePause, paused, updateScrubberUi]);

  const togglePlayPause = useCallback(() => {
    if (ended || timeRef.current >= scene.durationMs) {
      replay();
      return;
    }
    if (paused && onTogglePause) {
      onTogglePause();
      return;
    }
    const next = !localPausedRef.current;
    localPausedRef.current = next;
    setLocalPaused(next);
    if (!next) {
      manualSeekHoldRef.current = false;
      ensureLoopRunning();
    }
  }, [ended, ensureLoopRunning, onTogglePause, paused, replay, scene.durationMs]);

  const toViewBoxCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { vx: 0, vy: 0, xNorm: 0.5, yNorm: 0.5 };
    const rect = svg.getBoundingClientRect();
    const xNorm = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0.5;
    const yNorm = rect.height > 0 ? Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)) : 0.5;
    return {
      vx: xNorm * CHALK_VIEWBOX_WIDTH,
      vy: yNorm * CHALK_VIEWBOX_HEIGHT,
      xNorm,
      yNorm,
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    onFocus?.();
    const targetNode = (e.target as Element | null)?.closest?.('[data-chalk-id]');
    const clickedId = targetNode?.getAttribute('data-chalk-id');
    if (!clickedId) return;

    const meta = findElementMetaById(scene.elements, clickedId);
    if (!meta) return;

    const existingOffset = engineRef.current.getDragOffset(meta.id);
    dragRef.current = {
      id: meta.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origOffsetX: existingOffset.x,
      origOffsetY: existingOffset.y,
      moved: false,
    };

    if (meta.draggable) {
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const meta = findElementMetaById(scene.elements, drag.id);
    if (!meta?.draggable) return;

    const dist = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
    if (dist > 4) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const scaleX = rect.width > 0 ? CHALK_VIEWBOX_WIDTH / rect.width : 1;
    const scaleY = rect.height > 0 ? CHALK_VIEWBOX_HEIGHT / rect.height : 1;
    const dx = drag.origOffsetX + (e.clientX - drag.startClientX) * scaleX;
    const dy = drag.origOffsetY + (e.clientY - drag.startClientY) * scaleY;

    engineRef.current.setDragOffset(drag.id, dx, dy);
    engineRef.current.render(timeRef.current);
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (drag.moved) return;

    const meta = findElementMetaById(scene.elements, drag.id);
    if (!meta || !onElementClick) return;
    const { xNorm, yNorm } = toViewBoxCoords(e.clientX, e.clientY);
    onElementClick({
      sceneId: scene.id,
      elementId: meta.id,
      elementLabel: meta.label,
      xNorm,
      yNorm,
    });
  };

  const renderElementNode = (rawEl: ChalkElement, inheritedColor?: string): React.ReactNode => {
    const studentColor = tutorColors[rawEl.id] ?? inheritedColor;
    const el = studentColor ? recolorChalk(rawEl, studentColor) : rawEl;
    const stroke = el.stroke
      ? resolveChalkColor(el.stroke, theme)
      : el.type === 'text' || el.type === 'equation'
        ? 'none'
        : theme.palette.white;
    const fill = el.fill
      ? resolveChalkColor(el.fill, theme)
      : el.type === 'text'
        ? theme.palette.white
        : 'none';
    const strokeWidth = el.strokeWidth ?? 2.6;
    const isInteractive = Boolean(el.draggable || onElementClick);

    const bindRoot = (node: SVGGElement | null) => {
      if (node) rootNodesRef.current.set(el.id, node);
      else rootNodesRef.current.delete(el.id);
    };
    const bindStroke = (node: SVGElement | null) => {
      if (node) strokeNodesRef.current.set(el.id, node);
      else strokeNodesRef.current.delete(el.id);
    };

    const isSpotlighted = spotlight?.elementId === el.id;

    let inner: React.ReactNode = null;
    switch (el.type) {
      case 'line':
        inner = (
          <line
            ref={bindStroke}
            x1={el.x1}
            y1={el.y1}
            x2={el.x2}
            y2={el.y2}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={el.strokeDasharray}
            strokeLinecap="round"
          />
        );
        break;
      case 'path':
        inner = (
          <path
            ref={bindStroke}
            d={el.d}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={el.strokeDasharray}
            fill={el.closed ? fill : 'none'}
            fillOpacity={el.closed ? el.fillOpacity ?? 0.2 : 0}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
        break;
      case 'rect':
        inner = (
          <rect
            ref={bindStroke}
            x={el.x}
            y={el.y}
            width={el.width}
            height={el.height}
            rx={el.rx ?? 4}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={el.strokeDasharray}
            fill={fill}
            fillOpacity={0}
          />
        );
        break;
      case 'circle':
        inner = (
          <circle
            ref={bindStroke}
            cx={el.cx}
            cy={el.cy}
            r={el.r}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={el.strokeDasharray}
            fill={fill}
            fillOpacity={0}
          />
        );
        break;
      case 'ellipse':
        inner = (
          <ellipse
            ref={bindStroke}
            cx={el.cx}
            cy={el.cy}
            rx={el.rx}
            ry={el.ry}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={el.strokeDasharray}
            fill={fill}
            fillOpacity={0}
          />
        );
        break;
      case 'polygon':
        inner = (
          <polygon
            ref={bindStroke}
            points={buildPolygonPointsStr(el.points)}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={el.strokeDasharray}
            fill={fill}
            fillOpacity={0}
            strokeLinejoin="round"
          />
        );
        break;
      case 'arrow':
        inner = (
          <path
            ref={bindStroke}
            d={buildArrowPathD(el)}
            stroke={stroke}
            strokeWidth={strokeWidth}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
        break;
      case 'text': {
        const fontSize = el.fontSize ?? 24;
        const estW = estimateTextWidth(el.text, fontSize);
        const startX =
          el.anchor === 'middle'
            ? el.x - estW / 2
            : el.anchor === 'end'
              ? el.x - estW
              : el.x - 6;
        return (
          <g
            key={el.id}
            ref={bindRoot}
            data-chalk-id={el.id}
            data-draggable={el.draggable ? 'true' : undefined}
            style={{ cursor: el.draggable ? 'grab' : isInteractive ? 'pointer' : 'default' }}
          >
            <g clipPath={`url(#clip-${uid}-${el.id})`}>
              <text
                x={el.x}
                y={el.y}
                {...bidiTextProps(el.text, el.anchor ?? 'start')}
                fontSize={fontSize}
                fontWeight={el.fontWeight ?? 600}
                fill={fill}
                style={{ fontFamily: 'var(--font-chalk)' }}
              >
                {el.text}
              </text>
            </g>
            {isSpotlighted && (
              <rect
                x={startX}
                y={el.y - fontSize}
                width={estW}
                height={fontSize * 1.4}
                rx={8}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={2.4}
                strokeDasharray="6 4"
              />
            )}
          </g>
        );
      }
      case 'equation': {
        const fontSize = el.fontSize ?? 22;
        const w = el.width ?? Math.max(180, el.latex.length * (fontSize * 0.65) + 40);
        const h = el.height ?? Math.max(54, fontSize * 2.5);
        const html = katex.renderToString(el.latex, {
          throwOnError: false,
          displayMode: false,
        });
        return (
          <g
            key={el.id}
            ref={bindRoot}
            data-chalk-id={el.id}
            data-draggable={el.draggable ? 'true' : undefined}
            style={{ cursor: el.draggable ? 'grab' : isInteractive ? 'pointer' : 'default' }}
          >
            <g clipPath={`url(#clip-${uid}-${el.id})`}>
              <foreignObject x={el.x} y={el.y} width={w} height={h}>
                <div
                  style={{
                    color: resolveChalkColor(el.fill ?? el.stroke, theme, theme.palette.yellow),
                    fontSize: `${fontSize}px`,
                    lineHeight: 1.25,
                    display: 'inline-block',
                    padding: '4px 6px',
                  }}
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              </foreignObject>
            </g>
            {isSpotlighted && (
              <rect
                x={el.x - 4}
                y={el.y - 4}
                width={w + 8}
                height={h + 8}
                rx={8}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={2.4}
                strokeDasharray="6 4"
              />
            )}
          </g>
        );
      }
      case 'group':
        return (
          <g
            key={el.id}
            ref={bindRoot}
            data-chalk-id={el.id}
            data-draggable={el.draggable ? 'true' : undefined}
            style={{ cursor: el.draggable ? 'grab' : isInteractive ? 'pointer' : 'default' }}
          >
            {el.children.map((child) => renderElementNode(child, studentColor))}
            {isSpotlighted && (
              <circle
                cx={0}
                cy={0}
                r={52}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={2.5}
                strokeDasharray="6 4"
              />
            )}
          </g>
        );
      case 'use': {
        const sym = getSymbolById(el.symbolId, scene.symbols);
        if (!sym) return null;
        return (
          <g
            key={el.id}
            ref={bindRoot}
            data-chalk-id={el.id}
            data-draggable={el.draggable ? 'true' : undefined}
            style={{ cursor: el.draggable ? 'grab' : isInteractive ? 'pointer' : 'default' }}
          >
            {sym.elements.map((child, idx) =>
              renderSymbolPrimitive(studentColor ? recolorChalk(child, studentColor) : child, `${el.id}-${idx}`),
            )}
            {isSpotlighted && (
              <circle
                cx={0}
                cy={0}
                r={46}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={2.5}
                strokeDasharray="6 4"
              />
            )}
          </g>
        );
      }
      case 'emitter':
        return (
          <g
            key={el.id}
            ref={bindRoot}
            data-chalk-id={el.id}
          />
        );
    }

    return (
      <g
        key={el.id}
        ref={bindRoot}
        data-chalk-id={el.id}
        data-draggable={el.draggable ? 'true' : undefined}
        style={{ cursor: el.draggable ? 'grab' : isInteractive ? 'pointer' : 'default' }}
      >
        {inner}
        {isSpotlighted && (
          <circle
            cx={'cx' in el ? el.cx : 'x' in el && el.x !== undefined ? el.x + 20 : 480}
            cy={'cy' in el ? el.cy : 'y' in el && el.y !== undefined ? el.y + 20 : 270}
            r={38}
            fill="none"
            stroke="#F59E0B"
            strokeWidth={2.5}
            strokeDasharray="6 4"
          />
        )}
      </g>
    );
  };

  const renderSymbolPrimitive = (el: ChalkElement, key: string): React.ReactNode => {
    const stroke = el.stroke
      ? resolveChalkColor(el.stroke, theme)
      : theme.palette.white;
    const fill = el.fill ? resolveChalkColor(el.fill, theme) : 'none';
    const sw = el.strokeWidth ?? 2.4;
    const fOp = el.fillOpacity ?? (el.fill ? 0.2 : 0);

    switch (el.type) {
      case 'rect':
        return (
          <rect
            key={key}
            x={el.x}
            y={el.y}
            width={el.width}
            height={el.height}
            rx={el.rx ?? 3}
            stroke={stroke}
            strokeWidth={sw}
            fill={fill}
            fillOpacity={fOp}
          />
        );
      case 'circle':
        return (
          <circle
            key={key}
            cx={el.cx}
            cy={el.cy}
            r={el.r}
            stroke={stroke}
            strokeWidth={sw}
            strokeDasharray={el.strokeDasharray}
            fill={fill}
            fillOpacity={fOp}
          />
        );
      case 'ellipse':
        return (
          <ellipse
            key={key}
            cx={el.cx}
            cy={el.cy}
            rx={el.rx}
            ry={el.ry}
            stroke={stroke}
            strokeWidth={sw}
            fill={fill}
            fillOpacity={fOp}
          />
        );
      case 'line':
        return (
          <line
            key={key}
            x1={el.x1}
            y1={el.y1}
            x2={el.x2}
            y2={el.y2}
            stroke={stroke}
            strokeWidth={sw}
            strokeDasharray={el.strokeDasharray}
            strokeLinecap="round"
          />
        );
      case 'path':
        return (
          <path
            key={key}
            d={el.d}
            stroke={stroke}
            strokeWidth={sw}
            fill={el.closed ? fill : 'none'}
            fillOpacity={el.closed ? fOp : 0}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'polygon':
        return (
          <polygon
            key={key}
            points={buildPolygonPointsStr(el.points)}
            stroke={stroke}
            strokeWidth={sw}
            fill={fill}
            fillOpacity={fOp}
            strokeLinejoin="round"
          />
        );
      case 'text':
        return (
          <text
            key={key}
            x={el.x}
            y={el.y}
            {...bidiTextProps(el.text, el.anchor ?? 'middle')}
            fontSize={el.fontSize ?? 20}
            fill={el.fill ? resolveChalkColor(el.fill, theme) : theme.palette.white}
            style={{ fontFamily: 'var(--font-chalk)' }}
          >
            {el.text}
          </text>
        );
      default:
        return null;
    }
  };

  const clipElements = useMemo(() => {
    const out: ChalkElement[] = [];
    const collect = (list: ChalkElement[]) => {
      for (const el of list) {
        if (el.type === 'text' || el.type === 'equation') out.push(el);
        if (el.type === 'group') collect(el.children);
      }
    };
    collect(scene.elements);
    return out;
  }, [scene.elements]);

  return (
    <div className="chalk-scene-wrap chalk-board-surface" data-testid="chalk-scene-renderer">
      <svg
        ref={svgRef}
        data-testid="chalk-scene-svg"
        viewBox={`0 0 ${CHALK_VIEWBOX_WIDTH} ${CHALK_VIEWBOX_HEIGHT}`}
        width="100%"
        style={{ display: 'block', userSelect: 'none', touchAction: 'none' }}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
        onPointerCancel={handleSvgPointerUp}
      >
        <defs>
          <radialGradient id={`boardBg-${uid}`} cx="50%" cy="46%" r="65%">
            <stop offset="0%" stopColor={theme.boardColorCenter} />
            <stop offset="100%" stopColor={theme.boardColor} />
          </radialGradient>

          <pattern
            id={`chalkGrain-${uid}`}
            width="120"
            height="120"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="22" cy="30" r="0.9" fill="#FFFFFF" opacity="0.04" />
            <circle cx="88" cy="18" r="1.1" fill="#FFFFFF" opacity="0.035" />
            <circle cx="52" cy="84" r="0.8" fill="#FFFFFF" opacity="0.045" />
            <circle cx="104" cy="96" r="1.2" fill="#FFFFFF" opacity="0.03" />
          </pattern>

          {/* Soft chalk bloom: a faint halo around strokes so lines read like chalk
              on slate instead of flat vector lines. Kept light for 60 fps playback. */}
          <filter
            id={`chalkGlow-${uid}`}
            x="-5%"
            y="-5%"
            width="110%"
            height="110%"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur in="SourceGraphic" stdDeviation="2.2" result="halo" />
            <feComponentTransfer in="halo" result="haloSoft">
              <feFuncA type="linear" slope="0.45" />
            </feComponentTransfer>
            <feMerge>
              <feMergeNode in="haloSoft" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          {clipElements.map((el) => {
            if (el.type === 'text') {
              const fs = el.fontSize ?? 24;
              const estW = estimateTextWidth(el.text, fs);
              const startX =
                el.anchor === 'middle'
                  ? el.x - estW / 2
                  : el.anchor === 'end'
                    ? el.x - estW
                    : el.x - 8;
              return (
                <clipPath key={`cp-${el.id}`} id={`clip-${uid}-${el.id}`}>
                  <rect
                    ref={(node) => {
                      if (node) clipRectNodesRef.current.set(el.id, node);
                      else clipRectNodesRef.current.delete(el.id);
                    }}
                    x={startX}
                    y={el.y - fs * 1.15}
                    width={0}
                    height={fs * 1.65}
                    data-target-width={estW}
                  />
                </clipPath>
              );
            }
            if (el.type === 'equation') {
              const fs = el.fontSize ?? 22;
              const estW = el.width ?? Math.max(180, el.latex.length * (fs * 0.65) + 40);
              const h = el.height ?? Math.max(54, fs * 2.5);
              return (
                <clipPath key={`cp-${el.id}`} id={`clip-${uid}-${el.id}`}>
                  <rect
                    ref={(node) => {
                      if (node) clipRectNodesRef.current.set(el.id, node);
                      else clipRectNodesRef.current.delete(el.id);
                    }}
                    x={el.x}
                    y={el.y}
                    width={0}
                    height={h + 12}
                    data-target-width={estW}
                  />
                </clipPath>
              );
            }
            return null;
          })}

          <clipPath id={`captionClip-${uid}`}>
            <rect ref={captionClipRectRef} x={40} y={456} width={0} height={46} />
          </clipPath>

          {trailSpecs.map((tr) => (
            <mask
              key={`tm-${tr.id}`}
              id={`trailMask-${uid}-${tr.id}`}
              maskUnits="userSpaceOnUse"
              x={0}
              y={0}
              width={CHALK_VIEWBOX_WIDTH}
              height={CHALK_VIEWBOX_HEIGHT}
            >
              <path
                ref={(node) => {
                  if (node) trailMaskNodesRef.current.set(tr.id, node);
                  else trailMaskNodesRef.current.delete(tr.id);
                }}
                d="M 0 0"
                stroke="#FFFFFF"
                strokeWidth={14}
                fill="none"
                strokeLinecap="round"
              />
            </mask>
          ))}
        </defs>

        {/* Outer Wood Frame + Green-Slate Chalkboard Surface */}
        <rect
          x={0}
          y={0}
          width={CHALK_VIEWBOX_WIDTH}
          height={CHALK_VIEWBOX_HEIGHT}
          rx={10}
          fill={theme.frameColor}
        />
        <rect
          x={4}
          y={4}
          width={CHALK_VIEWBOX_WIDTH - 8}
          height={CHALK_VIEWBOX_HEIGHT - 8}
          rx={8}
          fill="none"
          stroke={theme.frameHighlight}
          strokeWidth={2}
        />
        <rect
          x={14}
          y={14}
          width={CHALK_VIEWBOX_WIDTH - 28}
          height={CHALK_VIEWBOX_HEIGHT - 36}
          rx={4}
          fill={`url(#boardBg-${uid})`}
          stroke={theme.frameShadow}
          strokeWidth={2.5}
        />
        <rect
          x={14}
          y={14}
          width={CHALK_VIEWBOX_WIDTH - 28}
          height={CHALK_VIEWBOX_HEIGHT - 36}
          rx={4}
          fill={`url(#chalkGrain-${uid})`}
          pointerEvents="none"
        />

        {/* Follow-path dashed trails (underneath main objects) */}
        <g data-chalk-trails="true" pointerEvents="none">
          {trailSpecs.map((tr) => (
            <path
              key={`trail-${tr.id}`}
              ref={(node) => {
                if (node) trailNodesRef.current.set(tr.id, node);
                else trailNodesRef.current.delete(tr.id);
              }}
              d="M 0 0"
              fill="none"
              stroke={resolveChalkColor(tr.color, theme)}
              strokeWidth={3.2}
              strokeDasharray={tr.dash}
              strokeLinecap="round"
              mask={`url(#trailMask-${uid}-${tr.id})`}
              opacity={0}
            />
          ))}
        </g>

        {/* Main Scene Elements */}
        <g data-chalk-elements="true" filter={`url(#chalkGlow-${uid})`}>
          {scene.elements.map((el) => renderElementNode(el))}
        </g>

        {/* Fixed Pre-Allocated Particle Pool (max 150 nodes, zero create/delete per frame) */}
        <g data-chalk-particle-pool="true" pointerEvents="none">
          {PARTICLE_INDICES.map((i) => (
            <path
              key={i}
              ref={(node) => {
                particlePoolRef.current[i] = node;
              }}
              d="M 0 0"
              opacity={0}
            />
          ))}
        </g>

        {/* Bottom Teacher Caption Line */}
        <g data-chalk-caption="true" pointerEvents="none">
          <rect
            ref={captionBandRef}
            x={30}
            y={462}
            width={900}
            height={36}
            rx={6}
            fill="rgba(0, 0, 0, 0.24)"
            opacity={0}
            style={{ transition: 'opacity 320ms ease' }}
          />
          <g clipPath={`url(#captionClip-${uid})`}>
            <text
              ref={captionTextRef}
              x={480}
              y={487}
              textAnchor="middle"
              fontSize={22}
              fontWeight={600}
              fill={theme.palette.chalk}
              opacity={0}
              style={{ fontFamily: 'var(--font-chalk)' }}
            />
          </g>
        </g>

        {/* Chalk Tray & Chalk Pieces */}
        <g data-chalk-tray="true" pointerEvents="none">
          <rect
            x={26}
            y={516}
            width={CHALK_VIEWBOX_WIDTH - 52}
            height={14}
            rx={3}
            fill={theme.trayColor}
            stroke={theme.frameShadow}
            strokeWidth={1.5}
          />
          {theme.chalkPieces.map((piece, idx) => (
            <rect
              key={idx}
              x={piece.x}
              y={511}
              width={piece.width}
              height={piece.height ?? 7}
              rx={2.5}
              fill={piece.color}
            />
          ))}
          {/* Felt Eraser Resting on Tray */}
          <g transform="translate(866, 502)">
            <rect x={0} y={0} width={52} height={10} rx={2} fill="#8D5E3A" />
            <rect x={2} y={10} width={48} height={6} rx={1} fill="#334155" />
          </g>
        </g>

        {/* Eraser Wipe Scene Transition Overlay */}
        <g data-chalk-eraser-wipe="true" pointerEvents="none">
          <rect
            ref={wipeCurtainRef}
            x={14}
            y={14}
            width={0}
            height={CHALK_VIEWBOX_HEIGHT - 36}
            fill="#E2E8F0"
            opacity={0}
          />
          <g ref={wipeEraserGroupRef} opacity={0}>
            <rect x={-18} y={-44} width={36} height={88} rx={5} fill="#6D4529" stroke="#3E2514" strokeWidth={2} />
            <rect x={-14} y={-38} width={10} height={76} rx={2} fill="#334155" />
          </g>
        </g>
      </svg>

      {/* Single-Timeline Scrubber & Controls */}
      <div className="chalk-scrubber-bar" data-testid="chalk-scrubber-bar">
        <button
          type="button"
          className="chalk-ctrl-btn"
          data-testid="chalk-play-pause"
          onClick={togglePlayPause}
          title={effectivePaused ? 'Play timeline' : ended ? 'Replay timeline' : 'Pause timeline'}
        >
          {ended ? '↺ Replay' : effectivePaused ? '▶ Play' : '⏸ Pause'}
        </button>

        <button
          type="button"
          className="chalk-ctrl-btn"
          data-testid="chalk-replay"
          onClick={replay}
          title="Replay chalk scene from t = 0"
        >
          ↺
        </button>

        <input
          ref={scrubberRef}
          type="range"
          className="chalk-scrubber-range"
          data-testid="chalk-scrubber"
          aria-label="Chalkboard timeline scrubber"
          min={0}
          max={Math.max(100, scene.durationMs)}
          defaultValue={0}
          step={25}
          onInput={(e) => {
            const val = Number((e.target as HTMLInputElement).value);
            seek(val);
          }}
          onChange={(e) => {
            const val = Number((e.target as HTMLInputElement).value);
            seek(val);
          }}
        />

        <span ref={timeLabelRef} className="chalk-time-readout" data-testid="chalk-time-readout">
          0.0s / {durationSec}s
        </span>

        {isVoiceSynced && (
          <span className="chalk-voice-sync-tag" title="Each beat plays when the tutor reaches it">
            🎙 Voice Sync
          </span>
        )}
      </div>
    </div>
  );
};

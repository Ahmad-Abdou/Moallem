import React, { useEffect, useRef, useState } from 'react';
import type {
  SceneEditTransition,
  SpotlightState,
  StudentPointEvent,
  WhiteboardLayer,
  WhiteboardVisualScene,
} from '../shared/types';
import {
  renderWhiteboardFrame,
  type DrawHitBox,
} from './DrawCommandEngine';
import { SceneTransitionEngine } from './SceneTransitionEngine';
import { BOARD_HOLD_STEP_ID } from '../shared/visualMode';

export interface BoardClickTarget {
  sceneId: string;
  elementId: string;
  elementLabel: string;
  xNorm: number;
  yNorm: number;
}

export interface WhiteboardCanvasProps {
  scene: WhiteboardVisualScene;
  currentStepId: string;
  params: Record<string, number>;
  spotlight: SpotlightState;
  paused: boolean;
  isVoiceSynced?: boolean;
  playbackSpeed?: number;
  selectedPoint?: { xNorm: number; yNorm: number } | null;
  editTransition?: SceneEditTransition | null;
  replayKey?: number;
  onParamChange: (key: string, value: number) => void;
  onStudentPoint: (ev: StudentPointEvent) => void;
  onElementClick?: (target: BoardClickTarget) => void;
  onCaptionChange?: (caption: string | null) => void;
}

function resolveScrubLimitLayer(
  stepId: string,
  layers: WhiteboardLayer[],
  isVoiceSynced: boolean,
): number | null {
  if (stepId === 'run' || stepId === 'step-run') {
    return null;
  }
  // Held for a voice walkthrough: draw nothing until the tutor reaches step 1.
  if (stepId === BOARD_HOLD_STEP_ID) {
    return -1;
  }
  if (stepId) {
    const idx = layers.findIndex((l) => l.id === stepId);
    if (idx >= 0) return idx;
  }
  if (isVoiceSynced && layers.length > 0) {
    return 0;
  }
  return null;
}

export const WhiteboardCanvas: React.FC<WhiteboardCanvasProps> = ({
  scene,
  currentStepId,
  params,
  spotlight,
  paused,
  isVoiceSynced = false,
  playbackSpeed = 1,
  selectedPoint = null,
  editTransition = null,
  replayKey = 0,
  onParamChange,
  onStudentPoint,
  onElementClick,
  onCaptionChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitBoxesRef = useRef<DrawHitBox[]>([]);
  const hoveredHitRef = useRef<DrawHitBox | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    dragParam: NonNullable<DrawHitBox['dragParam']>;
  } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    id: string;
    label: string;
    isDrag: boolean;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const logicalW = scene.width > 0 ? scene.width : 960;
  const logicalH = scene.height > 0 ? scene.height : 540;

  // Mutable animation clock & layer progress ref to keep 60fps loop zero-allocation
  const animRef = useRef({
    layerProgress: [] as number[],
    cmdProgress: {} as Record<string, number>,
    runTimeSec: 0,
    uiTimeSec: 0,
    lastFrameMs: 0,
    lastReplayKey: replayKey,
    lastSceneId: scene.id,
    lastStepId: currentStepId,
    lastLayerCount: scene.layers.length,
    lastVoiceSynced: isVoiceSynced,
    scrubLimitLayer: resolveScrubLimitLayer(currentStepId, scene.layers, isVoiceSynced),
    wasBuilding: Boolean(scene.isBuilding),
    spotlightAnim: null as {
      x: number;
      y: number;
      w: number;
      h: number;
      opacity: number;
      activeId: string;
      label?: string;
      note?: string;
      style?: 'ring' | 'arrow' | 'box' | 'pulse';
      color?: string;
    } | null,
  });

  const transitionRef = useRef<SceneTransitionEngine>(new SceneTransitionEngine());
  const prevSceneRef = useRef<WhiteboardVisualScene>(scene);
  const lastTransitionNonceRef = useRef<number>(0);
  const pendingTransitionRef = useRef<SceneEditTransition | null>(null);

  // Reset on scene change or replay
  if (
    animRef.current.lastSceneId !== scene.id ||
    animRef.current.lastReplayKey !== replayKey
  ) {
    animRef.current.layerProgress = scene.layers.map(() => 0);
    animRef.current.cmdProgress = {};
    animRef.current.runTimeSec = 0;
    animRef.current.uiTimeSec = 0;
    animRef.current.lastFrameMs = 0;
    animRef.current.spotlightAnim = null;
    animRef.current.lastSceneId = scene.id;
    animRef.current.lastReplayKey = replayKey;
    animRef.current.lastStepId = currentStepId;
    animRef.current.lastLayerCount = scene.layers.length;
    animRef.current.lastVoiceSynced = isVoiceSynced;
    animRef.current.scrubLimitLayer = resolveScrubLimitLayer(
      currentStepId,
      scene.layers,
      isVoiceSynced,
    );
    animRef.current.wasBuilding = Boolean(scene.isBuilding);
    transitionRef.current.reset(scene, params);
    prevSceneRef.current = scene;
    lastTransitionNonceRef.current = editTransition?.nonce ?? 0;
    pendingTransitionRef.current = null;
  }

  let freshTweens: SceneEditTransition['paramTweens'] | undefined;
  let freshDuration: number | undefined;
  let freshEasing: SceneEditTransition['easing'] | undefined;

  if (editTransition && editTransition.nonce !== lastTransitionNonceRef.current) {
    lastTransitionNonceRef.current = editTransition.nonce;
    pendingTransitionRef.current = editTransition;
    freshTweens = editTransition.paramTweens;
    freshDuration = editTransition.durationMs;
    freshEasing = editTransition.easing;
  }

  if (prevSceneRef.current !== scene) {
    if (!scene.isBuilding && prevSceneRef.current.id === scene.id) {
      const activeT = pendingTransitionRef.current;
      pendingTransitionRef.current = null;
      const { resetDrawIds } = transitionRef.current.onSceneUpdated(
        prevSceneRef.current,
        scene,
        {
          durationMs: activeT?.durationMs,
          easing: activeT?.easing,
          changedIds: activeT?.changedIds,
        },
      );
      for (const id of resetDrawIds) {
        animRef.current.cmdProgress[id] = 0;
      }
    }
    prevSceneRef.current = scene;
  }

  transitionRef.current.setTargetParams(params, {
    immediate: Boolean(dragStateRef.current),
    tweens: freshTweens,
    durationMs: freshDuration,
    easing: freshEasing,
  });

  // Handle explicit step scrubbing, streaming layer additions, or voice-synced layer gating
  if (
    animRef.current.lastStepId !== currentStepId ||
    animRef.current.lastLayerCount !== scene.layers.length ||
    animRef.current.lastVoiceSynced !== isVoiceSynced
  ) {
    const prevLimit = animRef.current.scrubLimitLayer;
    const nextLimit = resolveScrubLimitLayer(currentStepId, scene.layers, isVoiceSynced);
    const stepChanged = animRef.current.lastStepId !== currentStepId;

    animRef.current.lastStepId = currentStepId;
    animRef.current.lastLayerCount = scene.layers.length;
    animRef.current.lastVoiceSynced = isVoiceSynced;
    animRef.current.scrubLimitLayer = nextLimit;

    if (stepChanged && nextLimit !== null) {
      if (prevLimit !== null && nextLimit > prevLimit) {
        // Stepping forward: keep already-drawn layers complete, draw newly revealed layer live
        for (let i = nextLimit; i < scene.layers.length; i++) {
          animRef.current.layerProgress[i] = 0;
          for (const c of scene.layers[i]?.commands ?? []) {
            animRef.current.cmdProgress[c.id] = 0;
          }
        }
      } else if (prevLimit === null || nextLimit < prevLimit) {
        // Jumping/scrubbing backward: snap 0..nextLimit-1 to 1, animate nextLimit from 0, hide >nextLimit
        animRef.current.layerProgress = scene.layers.map((_, i) =>
          i < nextLimit ? 1 : 0,
        );
        for (let i = 0; i < scene.layers.length; i++) {
          for (const c of scene.layers[i]?.commands ?? []) {
            animRef.current.cmdProgress[c.id] = i < nextLimit ? 1 : 0;
          }
        }
      }
    }
  }

  // Ensure layerProgress array matches scene.layers.length (handles additions and removals cleanly)
  while (animRef.current.layerProgress.length < scene.layers.length) {
    animRef.current.layerProgress.push(0);
  }
  if (animRef.current.layerProgress.length > scene.layers.length) {
    animRef.current.layerProgress.length = scene.layers.length;
  }

  const latestPropsRef = useRef({
    scene,
    params,
    spotlight,
    paused,
    isVoiceSynced,
    playbackSpeed,
    selectedPoint,
    logicalW,
    logicalH,
    onCaptionChange,
  });
  latestPropsRef.current = {
    scene,
    params,
    spotlight,
    paused,
    isVoiceSynced,
    playbackSpeed,
    selectedPoint,
    logicalW,
    logicalH,
    onCaptionChange,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastCaption = '';

    const tick = (now: number) => {
      const {
        scene: curScene,
        params: curParams,
        spotlight: curSpotlight,
        paused: curPaused,
        isVoiceSynced: curVoiceSynced,
        playbackSpeed: curPlaybackSpeed,
        selectedPoint: curSelectedPoint,
        logicalW: lw,
        logicalH: lh,
      } = latestPropsRef.current;

      const anim = animRef.current;
      const dtMs = anim.lastFrameMs > 0 ? Math.min(64, now - anim.lastFrameMs) : 16;
      anim.lastFrameMs = now;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(lw * dpr);
      const targetH = Math.round(lh * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      if (!reducedMotion) {
        anim.uiTimeSec += dtMs / 1000;
      }

      const maxLayerIdx =
        anim.scrubLimitLayer !== null
          ? Math.min(anim.scrubLimitLayer, curScene.layers.length - 1)
          : curScene.layers.length - 1;

      // Advance per-command sequential construction
      let visibleCommandCount = 0;
      let allShownLayersDone = curScene.layers.length > 0;
      for (let li = 0; li <= maxLayerIdx; li++) {
        const layer = curScene.layers[li];
        const cmds = layer?.commands ?? [];
        visibleCommandCount += cmds.length;
        const prevLayerCmds = li > 0 ? curScene.layers[li - 1]?.commands ?? [] : [];
        const prevLayerLastCmd = prevLayerCmds[prevLayerCmds.length - 1];
        const prevLayerReady =
          li === 0
            ? true
            : prevLayerLastCmd
              ? (anim.cmdProgress[prevLayerLastCmd.id] ?? 0) >= 0.96
              : true;

        let layerDone = cmds.length > 0;
        let minP = cmds.length > 0 ? 1 : 0;
        const layerBudget = Math.max(
          2200,
          Math.min(5200, (layer?.drawDurationMs ?? (curVoiceSynced ? 3000 : 2000)) * 1.25),
        );
        const autoCmdDur = layerBudget / Math.max(1, 1 + (cmds.length - 1) * 0.96);

        for (let ci = 0; ci < cmds.length; ci++) {
          const cmd = cmds[ci];
          const prevCmdReady =
            ci === 0
              ? prevLayerReady
              : (anim.cmdProgress[cmds[ci - 1].id] ?? 0) >= 0.96;
          let cp = anim.cmdProgress[cmd.id] ?? 0;

          if (!curPaused && prevCmdReady && cp < 1) {
            if (reducedMotion) {
              cp = 1;
            } else {
              const dur = Math.max(
                curVoiceSynced ? 900 : 550,
                Math.min(curVoiceSynced ? 3800 : 3200, cmd.drawMs ?? autoCmdDur),
              );
              cp = Math.min(1, cp + dtMs / dur);
            }
            anim.cmdProgress[cmd.id] = cp;
          }

          if (cp < 1) {
            layerDone = false;
            allShownLayersDone = false;
          }
          if (cp < minP) minP = cp;
        }

        if (cmds.length === 0) {
          allShownLayersDone = false;
        } else {
          anim.layerProgress[li] = layerDone ? 1 : Math.max(0.01, minP);
        }
      }
      if (visibleCommandCount === 0) {
        allShownLayersDone = false;
      }

      const isRunning =
        allShownLayersDone &&
        !curScene.isBuilding &&
        anim.scrubLimitLayer === null;

      if (isRunning && !curPaused && !reducedMotion) {
        anim.runTimeSec += (dtMs / 1000) * Math.max(0.25, Math.min(2, curPlaybackSpeed ?? 1));
      }

      const renderProgress = curScene.layers.map((_, i) =>
        i <= maxLayerIdx ? (anim.layerProgress[i] ?? 0) : 0,
      );

      const matchedHit = curSpotlight
        ? hitBoxesRef.current.find((b) => b.id === curSpotlight.elementId) ?? null
        : null;

      if (matchedHit && curSpotlight) {
        if (!anim.spotlightAnim || anim.spotlightAnim.opacity < 0.05) {
          anim.spotlightAnim = {
            x: matchedHit.x,
            y: matchedHit.y,
            w: matchedHit.w,
            h: matchedHit.h,
            opacity: Math.min(1, (anim.spotlightAnim?.opacity ?? 0) + dtMs / 220),
            activeId: matchedHit.id,
            label: matchedHit.label,
            note: curSpotlight.note,
            style: curSpotlight.style,
            color: curSpotlight.color,
          };
        } else {
          const alpha = reducedMotion ? 1 : 1 - Math.exp(-dtMs / 160);
          anim.spotlightAnim.x += (matchedHit.x - anim.spotlightAnim.x) * alpha;
          anim.spotlightAnim.y += (matchedHit.y - anim.spotlightAnim.y) * alpha;
          anim.spotlightAnim.w += (matchedHit.w - anim.spotlightAnim.w) * alpha;
          anim.spotlightAnim.h += (matchedHit.h - anim.spotlightAnim.h) * alpha;
          anim.spotlightAnim.opacity = Math.min(1, anim.spotlightAnim.opacity + dtMs / 220);
          anim.spotlightAnim.activeId = matchedHit.id;
          anim.spotlightAnim.label = matchedHit.label;
          anim.spotlightAnim.note = curSpotlight.note;
          anim.spotlightAnim.style = curSpotlight.style;
          anim.spotlightAnim.color = curSpotlight.color;
        }
      } else if (anim.spotlightAnim) {
        anim.spotlightAnim.opacity = Math.max(0, anim.spotlightAnim.opacity - dtMs / 260);
        if (anim.spotlightAnim.opacity <= 0.01) {
          anim.spotlightAnim = null;
        }
      }

      transitionRef.current.step(dtMs, reducedMotion);
      const displayScene = transitionRef.current.getDisplayScene(curScene);
      const displayParams = transitionRef.current.getDisplayParams();

      ctx.save();
      ctx.scale(dpr, dpr);
      const result = renderWhiteboardFrame(ctx, lw, lh, {
        scene: displayScene,
        params: displayParams,
        layerProgress: renderProgress,
        commandProgress: anim.cmdProgress,
        isRunning,
        timeSec: anim.runTimeSec,
        uiTimeSec: anim.uiTimeSec,
        hoveredHitId: hoveredHitRef.current?.id ?? null,
        selectedPoint: curSelectedPoint
          ? { x: curSelectedPoint.xNorm * lw, y: curSelectedPoint.yNorm * lh }
          : null,
        spotlightRect: anim.spotlightAnim,
        exitingCommands: transitionRef.current.getExitingCommands(),
        changeGlowById: transitionRef.current.getChangeGlowMap(),
      });
      ctx.restore();

      hitBoxesRef.current = result.hitBoxes;

      const nextCaption = result.activeCaption || '';
      if (nextCaption !== lastCaption) {
        lastCaption = nextCaption;
        latestPropsRef.current.onCaptionChange?.(nextCaption || null);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      if (lastCaption) {
        latestPropsRef.current.onCaptionChange?.(null);
      }
    };
  }, [scene.id]);

  const toLogicalPoint = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * logicalW;
    const y = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * logicalH;
    const xNorm = Number(
      Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width))).toFixed(3),
    );
    const yNorm = Number(
      Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height))).toFixed(3),
    );
    return { x, y, xNorm, yNorm };
  };

  const findHit = (x: number, y: number): DrawHitBox | null => {
    const boxes = hitBoxesRef.current;
    let best: DrawHitBox | null = null;
    let bestArea = Infinity;
    for (const b of boxes) {
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        const area = b.w * b.h;
        if (area <= bestArea) {
          best = b;
          bestArea = area;
        }
      }
    }
    return best;
  };

  const handlePointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = toLogicalPoint(ev);
    const hit = findHit(x, y);
    if (hit?.dragParam) {
      try {
        ev.currentTarget.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore if capture unavailable
      }
      dragStateRef.current = {
        pointerId: ev.pointerId,
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        moved: false,
        dragParam: hit.dragParam,
      };
      setIsDragging(true);
    }
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = toLogicalPoint(ev);
    const drag = dragStateRef.current;

    if (drag && drag.pointerId === ev.pointerId) {
      const dist = Math.hypot(ev.clientX - drag.startClientX, ev.clientY - drag.startClientY);
      if (dist > 5) drag.moved = true;

      if (drag.dragParam.kind === 'angle') {
        const curRad = Math.atan2(y - drag.dragParam.originY, x - drag.dragParam.originX);
        const baseRad = drag.dragParam.baseAngleRad ?? 0;
        let deg = ((baseRad - curRad) * 180) / Math.PI;
        deg = ((deg % 360) + 360) % 360;

        const paramDef = scene.params?.find((p) => p.key === drag.dragParam.key);
        const step = paramDef?.step ?? 1;
        const min = paramDef?.min ?? 0;
        const max = paramDef?.max ?? 360;
        const snapped = Math.round(deg / step) * step;
        const clamped = Math.max(min, Math.min(max, Number(snapped.toFixed(4))));
        onParamChange(drag.dragParam.key, clamped);
      }
      return;
    }

    const hit = findHit(x, y);
    hoveredHitRef.current = hit;
    if (hit) {
      setHoverInfo({
        id: hit.id,
        label: hit.label,
        isDrag: Boolean(hit.dragParam),
      });
    } else {
      setHoverInfo(null);
    }
  };

  const handlePointerUp = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (drag && drag.pointerId === ev.pointerId) {
      try {
        ev.currentTarget.releasePointerCapture(ev.pointerId);
      } catch {
        // Ignore
      }
      const wasMoved = drag.moved;
      dragStateRef.current = null;
      setIsDragging(false);
      if (wasMoved) return;
    }

    const { x, y, xNorm, yNorm } = toLogicalPoint(ev);
    const hit = findHit(x, y);

    if (hit?.kind === 'switch' && hit.gateParam) {
      const curVal = params[hit.gateParam] ?? 1;
      const nextVal = curVal > 0.5 ? 0 : 1;
      onParamChange(hit.gateParam, nextVal);
      onStudentPoint({
        sceneId: scene.id,
        elementId: hit.id,
        elementLabel: hit.label,
        note: `Toggled switch "${hit.label}" ${nextVal > 0.5 ? 'CLOSED (ON)' : 'OPEN (OFF)'}`,
        xNorm,
        yNorm,
      });
      return;
    }

    const target: BoardClickTarget = {
      sceneId: scene.id,
      elementId: hit?.id ?? 'board',
      elementLabel: hit?.label ?? scene.title,
      xNorm,
      yNorm,
    };

    if (onElementClick) {
      onElementClick(target);
    } else {
      onStudentPoint({
        sceneId: target.sceneId,
        elementId: target.elementId,
        elementLabel: target.elementLabel,
        xNorm: target.xNorm,
        yNorm: target.yNorm,
      });
    }
  };

  const handlePointerLeave = () => {
    if (!dragStateRef.current) {
      hoveredHitRef.current = null;
      setHoverInfo(null);
    }
  };

  const canvasCursor = isDragging
    ? 'grabbing'
    : hoverInfo?.isDrag
      ? 'grab'
      : hoverInfo
        ? 'pointer'
        : 'crosshair';

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        aspectRatio: `${logicalW} / ${logicalH}`,
        background: '#0F172A',
        overflow: 'hidden',
      }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          cursor: canvasCursor,
          touchAction: 'none',
        }}
      />

      {hoverInfo && !isDragging && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            right: 12,
            bottom: 10,
            padding: '4px 10px',
            borderRadius: 999,
            background: 'rgba(11, 17, 32, 0.86)',
            border: '1px solid rgba(56, 189, 248, 0.35)',
            color: '#BAE6FD',
            fontSize: 11,
            fontWeight: 500,
            pointerEvents: 'none',
          }}
        >
          {hoverInfo.isDrag
            ? 'Drag to rotate · Click to ask'
            : `Click to ask about ${hoverInfo.label}`}
        </div>
      )}
    </div>
  );
};

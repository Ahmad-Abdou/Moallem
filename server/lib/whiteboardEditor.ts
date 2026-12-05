import type {
  BoardDrawCommand,
  BoardEditOp,
  BoardParam,
  ParamTweenSpec,
  WhiteboardLayer,
  WhiteboardVisualScene,
} from '../../src/shared/types';
import {
  coerceDrawColor,
  createWhiteboardIdContext,
  filterBoundWhiteboardParams,
  normalizeDrawCommand,
  WHITEBOARD_HEIGHT,
  WHITEBOARD_WIDTH,
  type WhiteboardIdContext,
} from './whiteboardNormalizer';

const SUB_ELEMENT_ALIASES: Record<string, string> = {
  'rot-origin': 'rot-base',
  'rot-shape-a': 'rot-base',
  'rot-shape-a-prime': 'rot-demo',
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function buildSeededIdContext(scene: WhiteboardVisualScene): WhiteboardIdContext {
  const ctx = createWhiteboardIdContext(scene.width || WHITEBOARD_WIDTH, scene.height || WHITEBOARD_HEIGHT);
  for (const layer of scene.layers) {
    ctx.allocLayerId(layer.id);
    for (const cmd of layer.commands) {
      ctx.allocCommandId(cmd.id);
      if (cmd.op === 'axes') {
        ctx.knownAxesIds.add(cmd.id);
        ctx.lastAxesId = cmd.id;
      } else if (cmd.op === 'path') {
        ctx.knownPathIds.add(cmd.id);
        ctx.lastPathId = cmd.id;
      }
    }
  }
  for (const cmd of scene.runCommands) {
    ctx.allocCommandId(cmd.id);
  }
  return ctx;
}

function matchesCommand(cmd: BoardDrawCommand, targetId: string): boolean {
  if (cmd.id === targetId) return true;
  const lower = targetId.trim().toLowerCase();
  if (!lower) return false;
  if (cmd.id.toLowerCase() === lower) return true;
  if (cmd.label && cmd.label.trim().toLowerCase() === lower) return true;
  if ('text' in cmd && typeof cmd.text === 'string' && cmd.text.trim().toLowerCase() === lower) {
    return true;
  }
  if (
    'panelTitle' in cmd &&
    typeof cmd.panelTitle === 'string' &&
    cmd.panelTitle.trim().toLowerCase() === lower
  ) {
    return true;
  }
  return false;
}

function resolveTargetId(rawTargetId: string, commands: BoardDrawCommand[]): string {
  const trimmed = rawTargetId.trim();
  if (commands.some((c) => c.id === trimmed)) return trimmed;
  const alias = SUB_ELEMENT_ALIASES[trimmed.toLowerCase()];
  if (alias && commands.some((c) => c.id === alias)) return alias;
  const matched = commands.find((c) => matchesCommand(c, trimmed));
  return matched ? matched.id : trimmed;
}

function applyScaleFactor(cmd: BoardDrawCommand, rawFactor: number): BoardDrawCommand {
  const factor = clamp(rawFactor, 0.4, 2.5);
  const next = { ...cmd } as Record<string, unknown>;

  if (cmd.op === 'axes') {
    const cx = cmd.x + cmd.w / 2;
    const cy = cmd.y + cmd.h / 2;
    const newW = clamp(cmd.w * factor, 120, WHITEBOARD_WIDTH - 48);
    const newH = clamp(cmd.h * factor, 100, WHITEBOARD_HEIGHT - 48);
    next.w = newW;
    next.h = newH;
    next.x = clamp(cx - newW / 2, 24, WHITEBOARD_WIDTH - newW - 24);
    next.y = clamp(cy - newH / 2, 24, WHITEBOARD_HEIGHT - newH - 24);
  } else if (cmd.op === 'shape') {
    if (typeof cmd.w === 'number') {
      next.w = clamp(cmd.w * factor, 16, WHITEBOARD_WIDTH - 48);
    }
    if (typeof cmd.h === 'number') {
      next.h = clamp(cmd.h * factor, 16, WHITEBOARD_HEIGHT - 48);
    }
    if (typeof cmd.r === 'number') {
      next.r = clamp(cmd.r * factor, 6, 220);
    }
    next.x = clamp(cmd.x, 24, WHITEBOARD_WIDTH - 24);
    next.y = clamp(cmd.y, 24, WHITEBOARD_HEIGHT - 24);
  } else if (cmd.op === 'arc') {
    next.r = clamp(cmd.r * factor, 8, 240);
  } else if (cmd.op === 'matrix') {
    next.cellW = clamp((cmd.cellW ?? 46) * factor, 26, 120);
    next.cellH = clamp((cmd.cellH ?? 38) * factor, 24, 100);
  } else if (cmd.op === 'array') {
    next.cellW = clamp((cmd.cellW ?? 64) * factor, 24, 140);
    next.cellH = clamp((cmd.cellH ?? 52) * factor, 24, 120);
  } else if (cmd.op === 'transform_viz') {
    if (Array.isArray(cmd.shapePoints)) {
      next.shapePoints = cmd.shapePoints.map(([px, py]) => [px * factor, py * factor]);
    }
    if (Array.isArray(cmd.vector)) {
      next.vector = [cmd.vector[0] * factor, cmd.vector[1] * factor];
    }
  }

  return next as BoardDrawCommand;
}

function applyRotateDeg(cmd: BoardDrawCommand, rotateDeg: number): BoardDrawCommand {
  if (!Number.isFinite(rotateDeg) || rotateDeg === 0) return cmd;
  const rad = (-rotateDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const next = { ...cmd } as Record<string, unknown>;

  if (cmd.op === 'transform_viz') {
    next.angleDeg = (cmd.angleDeg ?? 0) + rotateDeg;
  } else if (cmd.op === 'shape') {
    next.angle = (cmd.angle ?? 0) + rad;
  } else if (cmd.op === 'vector') {
    const dx = cmd.x2 - cmd.x1;
    const dy = cmd.y2 - cmd.y1;
    next.x2 = clamp(cmd.x1 + dx * cos - dy * sin, 24, WHITEBOARD_WIDTH - 24);
    next.y2 = clamp(cmd.y1 + dx * sin + dy * cos, 24, WHITEBOARD_HEIGHT - 24);
  } else if (cmd.op === 'path' && cmd.points.length > 0) {
    let cx = 0;
    let cy = 0;
    for (const [px, py] of cmd.points) {
      cx += px;
      cy += py;
    }
    cx /= cmd.points.length;
    cy /= cmd.points.length;
    next.points = cmd.points.map(([px, py]): [number, number] => {
      const dx = px - cx;
      const dy = py - cy;
      return [
        clamp(cx + dx * cos - dy * sin, 24, WHITEBOARD_WIDTH - 24),
        clamp(cy + dx * sin + dy * cos, 24, WHITEBOARD_HEIGHT - 24),
      ];
    });
  } else if (cmd.op === 'arc') {
    next.startDeg = cmd.startDeg + rotateDeg;
    next.endDeg = cmd.endDeg + rotateDeg;
  }

  return next as BoardDrawCommand;
}

function patchCommand(
  cmd: BoardDrawCommand,
  patch: Record<string, unknown>,
  scaleFactor?: number,
  rotateDeg?: number,
): BoardDrawCommand {
  const merged: Record<string, unknown> = { ...cmd, ...patch, id: cmd.id, op: cmd.op };
  if ('color' in patch) {
    merged.color = coerceDrawColor(patch.color, cmd.color ?? 'sky');
  }
  if (cmd.op === 'shape') {
    if (typeof patch.angleDeg === 'number' && Number.isFinite(patch.angleDeg)) {
      merged.angle = (-patch.angleDeg * Math.PI) / 180;
    } else if (
      typeof patch.angle === 'number' &&
      Number.isFinite(patch.angle) &&
      Math.abs(patch.angle) > 2 * Math.PI
    ) {
      merged.angle = (-patch.angle * Math.PI) / 180;
    }
  }
  if (typeof merged.x === 'number') merged.x = clamp(merged.x, 24, WHITEBOARD_WIDTH - 24);
  if (typeof merged.y === 'number') merged.y = clamp(merged.y, 24, WHITEBOARD_HEIGHT - 24);
  if (typeof merged.cx === 'number') merged.cx = clamp(merged.cx, 24, WHITEBOARD_WIDTH - 24);
  if (typeof merged.cy === 'number') merged.cy = clamp(merged.cy, 24, WHITEBOARD_HEIGHT - 24);
  if (typeof merged.w === 'number') merged.w = clamp(merged.w, 16, WHITEBOARD_WIDTH - 48);
  if (typeof merged.h === 'number') merged.h = clamp(merged.h, 16, WHITEBOARD_HEIGHT - 48);
  if (typeof merged.r === 'number') merged.r = clamp(merged.r, 6, 240);

  let updated = merged as BoardDrawCommand;
  if (typeof scaleFactor === 'number' && Number.isFinite(scaleFactor) && scaleFactor !== 1) {
    updated = applyScaleFactor(updated, scaleFactor);
  }
  if (typeof rotateDeg === 'number' && Number.isFinite(rotateDeg) && rotateDeg !== 0) {
    updated = applyRotateDeg(updated, rotateDeg);
  }
  return updated;
}

export function applyWhiteboardEditOps(
  scene: WhiteboardVisualScene,
  currentParams: Record<string, number>,
  ops: BoardEditOp[],
): {
  scene: WhiteboardVisualScene;
  params: Record<string, number>;
  changedIds: string[];
  focusElementId?: string;
  summary: string;
  causalEffects: string[];
  paramTweens: Record<string, ParamTweenSpec>;
} {
  const preCmdById = new Map<string, BoardDrawCommand>();
  let hadBatteryBefore = false;
  for (const l of scene.layers) {
    for (const c of l.commands) {
      preCmdById.set(c.id, c);
      if (c.op === 'shape' && c.kind === 'battery') hadBatteryBefore = true;
    }
  }
  for (const rc of scene.runCommands) {
    preCmdById.set(rc.id, rc);
  }

  let nextScene: WhiteboardVisualScene = {
    ...scene,
    layers: scene.layers.map((l) => ({ ...l, commands: [...l.commands] })),
    steps: scene.steps.map((s) => ({ ...s })),
    runCommands: [...scene.runCommands],
    ...(scene.params ? { params: scene.params.map((p) => ({ ...p })) } : {}),
  };
  const nextParams: Record<string, number> = { ...currentParams };
  const changedIds: string[] = [];
  const paramTweens: Record<string, ParamTweenSpec> = {};
  const explicitlyPatchedIds = new Set<string>();
  const markChanged = (id: string) => {
    if (id && !changedIds.includes(id)) changedIds.push(id);
  };

  const ctx = buildSeededIdContext(nextScene);

  for (const op of ops) {
    if (!op || typeof op !== 'object') continue;

    switch (op.op) {
      case 'update_cmd': {
        const allLayerCmds = nextScene.layers.flatMap((l) => l.commands);
        const resolvedId = resolveTargetId(op.targetId, allLayerCmds);
        for (const layer of nextScene.layers) {
          const idx = layer.commands.findIndex((c) => c.id === resolvedId);
          if (idx !== -1) {
            const updated = patchCommand(
              layer.commands[idx],
              op.patch ?? {},
              op.scaleFactor,
              op.rotateDeg,
            );
            layer.commands[idx] = updated;
            markChanged(resolvedId);
            explicitlyPatchedIds.add(resolvedId);

            if (
              updated.op === 'transform_viz' &&
              updated.angleParam &&
              typeof op.rotateDeg === 'number' &&
              Number.isFinite(op.rotateDeg)
            ) {
              const pKey = updated.angleParam;
              const prevVal = nextParams[pKey] ?? 0;
              const declared = nextScene.params?.find((p) => p.key === pKey);
              const rawNext = typeof updated.angleDeg === 'number' ? updated.angleDeg : prevVal + op.rotateDeg;
              const clampedVal = declared ? clamp(rawNext, declared.min, declared.max) : rawNext;
              nextParams[pKey] = clampedVal;
              if (declared) declared.value = clampedVal;
              paramTweens[pKey] = { from: prevVal, to: clampedVal, durationMs: 950 };
              markChanged(pKey);
            }
          }
        }
        break;
      }

      case 'remove_cmd': {
        const allCmds = [...nextScene.layers.flatMap((l) => l.commands), ...nextScene.runCommands];
        const resolvedId = resolveTargetId(op.targetId, allCmds);
        for (const layer of nextScene.layers) {
          const before = layer.commands.length;
          layer.commands = layer.commands.filter((c) => {
            if (c.id === resolvedId) return false;
            if ((c.op === 'annotate' || c.op === 'motion') && c.targetId === resolvedId) {
              return false;
            }
            return true;
          });
          if (layer.commands.length !== before) markChanged(resolvedId);
        }
        nextScene.runCommands = nextScene.runCommands.filter((c) => {
          if (c.id === resolvedId) return false;
          if ((c.op === 'annotate' || c.op === 'motion') && c.targetId === resolvedId) {
            return false;
          }
          return true;
        });
        break;
      }

      case 'replace_cmd': {
        const allLayerCmds = nextScene.layers.flatMap((l) => l.commands);
        const resolvedId = resolveTargetId(op.targetId, allLayerCmds);
        for (const layer of nextScene.layers) {
          const idx = layer.commands.findIndex((c) => c.id === resolvedId);
          if (idx === -1) continue;
          const oldCmd = layer.commands[idx];
          const oldRec = oldCmd as Record<string, unknown>;
          const candidate: Record<string, unknown> = { ...op.command };
          for (const inheritKey of [
            'x',
            'y',
            'w',
            'h',
            'r',
            'angle',
            'axesId',
            'gateParam',
            'intensityParam',
          ]) {
            if (candidate[inheritKey] === undefined && oldRec[inheritKey] !== undefined) {
              candidate[inheritKey] = oldRec[inheritKey];
            }
          }
          const normalized = normalizeDrawCommand(candidate, ctx);
          if (!normalized) break;
          layer.commands[idx] = normalized;
          markChanged(normalized.id);
          explicitlyPatchedIds.add(normalized.id);

          // Retarget any motion/annotate targetId referencing the old ID
          for (const l of nextScene.layers) {
            l.commands = l.commands.map((c) =>
              (c.op === 'motion' || c.op === 'annotate') && c.targetId === resolvedId
                ? { ...c, targetId: normalized.id }
                : c,
            );
          }
          nextScene.runCommands = nextScene.runCommands.map((rc) =>
            (rc.op === 'motion' || rc.op === 'annotate') && rc.targetId === resolvedId
              ? { ...rc, targetId: normalized.id }
              : rc,
          );
          break;
        }
        break;
      }

      case 'add_cmd': {
        const normalized = normalizeDrawCommand(op.command, ctx);
        if (!normalized) break;
        let targetLayer: WhiteboardLayer | undefined;
        if (op.layerId) {
          targetLayer = nextScene.layers.find((l) => l.id === op.layerId);
        }
        if (!targetLayer && op.layerLabel && op.layerId && !nextScene.layers.some((l) => l.id === op.layerId)) {
          const newLayerId = ctx.allocLayerId(op.layerId, `layer-${nextScene.layers.length + 1}`);
          targetLayer = {
            id: newLayerId,
            label: op.layerLabel,
            speakCue: `Added ${op.layerLabel}.`,
            drawDurationMs: 900,
            commands: [],
          };
          nextScene.layers.push(targetLayer);
          const runIdx = nextScene.steps.findIndex((s) => s.id === 'run');
          const stepEntry = { id: newLayerId, label: op.layerLabel, caption: targetLayer.speakCue };
          if (runIdx !== -1) {
            nextScene.steps.splice(runIdx, 0, stepEntry);
          } else {
            nextScene.steps.push(stepEntry);
          }
        }
        if (!targetLayer) {
          targetLayer = nextScene.layers[nextScene.layers.length - 1];
        }
        if (targetLayer) {
          targetLayer.commands.push(normalized);
          markChanged(normalized.id);
        }
        break;
      }

      case 'update_run': {
        const resolvedId = resolveTargetId(op.targetId, nextScene.runCommands);
        nextScene.runCommands = nextScene.runCommands.map((rc) => {
          if (rc.id !== resolvedId) return rc;
          markChanged(resolvedId);
          return patchCommand(rc, op.patch ?? {});
        });
        break;
      }

      case 'remove_run': {
        const resolvedId = resolveTargetId(op.targetId, nextScene.runCommands);
        const before = nextScene.runCommands.length;
        nextScene.runCommands = nextScene.runCommands.filter((rc) => rc.id !== resolvedId);
        if (nextScene.runCommands.length !== before) markChanged(resolvedId);
        break;
      }

      case 'add_run': {
        const normalized = normalizeDrawCommand(op.command, ctx);
        if (normalized) {
          nextScene.runCommands.push(normalized);
          markChanged(normalized.id);
        }
        break;
      }

      case 'set_run_commands': {
        const nextRun: BoardDrawCommand[] = [];
        for (const rawCmd of op.commands ?? []) {
          const normalized = normalizeDrawCommand(rawCmd, ctx);
          if (normalized) {
            nextRun.push(normalized);
            markChanged(normalized.id);
          }
        }
        nextScene.runCommands = nextRun;
        break;
      }

      case 'set_param': {
        const declared = nextScene.params?.find((p) => p.key === op.key);
        const prevVal = nextParams[op.key] ?? declared?.value ?? 0;
        const val =
          declared && typeof op.value === 'number' && Number.isFinite(op.value)
            ? clamp(op.value, declared.min, declared.max)
            : op.value;
        if (typeof val === 'number' && Number.isFinite(val)) {
          nextParams[op.key] = val;
          if (declared) declared.value = val;
          paramTweens[op.key] = {
            from: typeof op.fromValue === 'number' && Number.isFinite(op.fromValue) ? op.fromValue : prevVal,
            to: val,
            durationMs:
              typeof op.durationMs === 'number' && Number.isFinite(op.durationMs)
                ? clamp(op.durationMs, 150, 4000)
                : 950,
          };
          markChanged(op.key);
        }
        break;
      }

      case 'add_param': {
        if (!op.param || !op.param.key) break;
        const param: BoardParam = {
          key: op.param.key,
          label: op.param.label || op.param.key,
          min: Number.isFinite(op.param.min) ? op.param.min : 0,
          max: Number.isFinite(op.param.max) ? op.param.max : 1,
          step: Number.isFinite(op.param.step) && op.param.step > 0 ? op.param.step : 0.1,
          value: Number.isFinite(op.param.value) ? op.param.value : 0,
          ...(op.param.unit ? { unit: op.param.unit } : {}),
        };
        const existingIdx = nextScene.params?.findIndex((p) => p.key === param.key) ?? -1;
        if (!nextScene.params) nextScene.params = [];
        if (existingIdx !== -1) {
          nextScene.params[existingIdx] = param;
        } else {
          nextScene.params.push(param);
        }
        nextParams[param.key] = param.value;
        markChanged(param.key);
        break;
      }

      case 'update_meta': {
        if (typeof op.title === 'string' && op.title.trim()) {
          nextScene.title = op.title.trim();
        }
        if (typeof op.subtitle === 'string' && op.subtitle.trim()) {
          nextScene.subtitle = op.subtitle.trim();
        }
        break;
      }
    }
  }

  const causalEffects = propagateSceneDependencies(
    nextScene,
    nextParams,
    paramTweens,
    preCmdById,
    explicitlyPatchedIds,
    hadBatteryBefore,
    markChanged,
  );

  nextScene = filterBoundWhiteboardParams(nextScene);

  return {
    scene: nextScene,
    params: nextParams,
    changedIds,
    focusElementId: changedIds[0],
    summary: changedIds.length > 0 ? `Updated ${changedIds.join(', ')}` : 'Visual updated',
    causalEffects,
    paramTweens,
  };
}

function propagateSceneDependencies(
  scene: WhiteboardVisualScene,
  params: Record<string, number>,
  paramTweens: Record<string, ParamTweenSpec>,
  preCmdById: Map<string, BoardDrawCommand>,
  explicitlyPatchedIds: Set<string>,
  hadBatteryBefore: boolean,
  markChanged: (id: string) => void,
): string[] {
  const causalEffects: string[] = [];

  // 1. Sibling transform_viz sync (rotate_only sharing axesId)
  for (const layer of scene.layers) {
    for (const cmd of layer.commands) {
      if (cmd.op !== 'transform_viz' || cmd.order !== 'rotate_only' || !cmd.shapePoints) continue;
      const prev = preCmdById.get(cmd.id);
      if (!prev || prev.op !== 'transform_viz') continue;
      if (JSON.stringify(prev.shapePoints) === JSON.stringify(cmd.shapePoints)) continue;

      let syncedCount = 0;
      for (const sibLayer of scene.layers) {
        for (let i = 0; i < sibLayer.commands.length; i++) {
          const sib = sibLayer.commands[i];
          if (
            sib.op === 'transform_viz' &&
            sib.order === 'rotate_only' &&
            sib.axesId === cmd.axesId &&
            sib.id !== cmd.id &&
            !explicitlyPatchedIds.has(sib.id)
          ) {
            sibLayer.commands[i] = {
              ...sib,
              shapePoints: cmd.shapePoints.map(([px, py]): [number, number] => [px, py]),
            };
            markChanged(sib.id);
            syncedCount++;
          }
        }
      }
      if (syncedCount > 0) {
        causalEffects.push(`Synced shape geometry across ${syncedCount} sibling rotation view(s)`);
      }
    }
  }

  // 2. Curve -> Tangent & Roller sync
  for (const layer of scene.layers) {
    for (const cmd of layer.commands) {
      if (cmd.op !== 'curve' || !cmd.expr) continue;
      const prev = preCmdById.get(cmd.id);
      if (!prev || prev.op !== 'curve' || prev.expr === cmd.expr) continue;

      let syncedCount = 0;
      for (const l of scene.layers) {
        for (let i = 0; i < l.commands.length; i++) {
          const dep = l.commands[i];
          if (dep.op === 'tangent' && dep.axesId === cmd.axesId && !explicitlyPatchedIds.has(dep.id)) {
            l.commands[i] = { ...dep, curveExpr: cmd.expr };
            markChanged(dep.id);
            syncedCount++;
          }
        }
      }
      for (let i = 0; i < scene.runCommands.length; i++) {
        const rc = scene.runCommands[i];
        if (
          rc.op === 'motion' &&
          rc.kind === 'roll_on_curve' &&
          rc.axesId === cmd.axesId &&
          !explicitlyPatchedIds.has(rc.id)
        ) {
          scene.runCommands[i] = { ...rc, curveExpr: cmd.expr };
          markChanged(rc.id);
          syncedCount++;
        }
      }
      if (syncedCount > 0) {
        causalEffects.push(`Updated tangent & motion curve to ${cmd.expr}`);
      }
    }
  }

  // 3. Power-source removal safety net
  const hasBatteryNow = scene.layers.some((l) =>
    l.commands.some((c) => c.op === 'shape' && c.kind === 'battery'),
  );
  if (hadBatteryBefore && !hasBatteryNow) {
    const beforeRunLen = scene.runCommands.length;
    scene.runCommands = scene.runCommands.filter((rc) => {
      if (rc.op === 'flow') {
        markChanged(rc.id);
        return false;
      }
      if (rc.op === 'motion' && rc.kind === 'pulse_glow') {
        markChanged(rc.id);
        return false;
      }
      return true;
    });
    const voltageParam = scene.params?.find((p) => p.key === 'voltage');
    if (voltageParam) {
      const prevV = params.voltage ?? voltageParam.value;
      params.voltage = 0;
      voltageParam.value = 0;
      paramTweens.voltage = { from: prevV, to: 0, durationMs: 600 };
      markChanged('voltage');
    }
    if (scene.runCommands.length !== beforeRunLen || voltageParam) {
      causalEffects.push('Circuit unpowered — electron flow and glow stopped');
    }
  }

  // 4. Moved shape -> Attached callout tracking
  for (const layer of scene.layers) {
    for (const cmd of layer.commands) {
      if (cmd.op !== 'shape') continue;
      const prev = preCmdById.get(cmd.id);
      if (!prev || prev.op !== 'shape') continue;
      const dx = cmd.x - prev.x;
      const dy = cmd.y - prev.y;
      if (Math.hypot(dx, dy) <= 1) continue;

      for (const cLayer of scene.layers) {
        for (let i = 0; i < cLayer.commands.length; i++) {
          const c = cLayer.commands[i];
          if (
            c.op === 'callout' &&
            !explicitlyPatchedIds.has(c.id) &&
            typeof c.targetX === 'number' &&
            typeof c.targetY === 'number' &&
            Math.hypot(c.targetX - prev.x, c.targetY - prev.y) <= 60
          ) {
            cLayer.commands[i] = {
              ...c,
              x: clamp(c.x + dx, 24, WHITEBOARD_WIDTH - 24),
              y: clamp(c.y + dy, 24, WHITEBOARD_HEIGHT - 24),
              targetX: clamp(c.targetX + dx, 24, WHITEBOARD_WIDTH - 24),
              targetY: clamp(c.targetY + dy, 24, WHITEBOARD_HEIGHT - 24),
            };
            markChanged(c.id);
          }
        }
      }
    }
  }

  return causalEffects;
}

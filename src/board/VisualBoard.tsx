import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BoardDrawCommand,
  BoardManifest,
  BoardParam,
  SceneEditTransition,
  SpotlightState,
  StudentPointEvent,
  VisualBoardScene,
  BoardAttention,
  BoardAttentionItem,
  BoardPrep,
} from '../shared/types';
import { AnnotationOverlay } from './AnnotationOverlay';
import { captureBoardSnapshot } from './captureSnapshot';
import { ChalkSceneRenderer } from './ChalkSceneRenderer';
import { LaserPointer } from './LaserPointer';
import { LiveSketchCanvas } from './LiveSketchCanvas';
import { SandboxCanvas } from './SandboxCanvas';
import { StructuredRenderer } from './StructuredRenderer';
import { StudentSketchLayer } from './StudentSketchLayer';
import { studentSketchStore } from '../sync/studentSketchStore';
import { WhiteboardCanvas, type BoardClickTarget } from './WhiteboardCanvas';
import { AttentionMarks } from './AttentionMarks';
import { BoardPrepOverlay } from './BoardPrepOverlay';
import { Icon } from '../ui/Icon';
import { isScratchBoardId, makeScratchBoard } from '../shared/scratchBoard';

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Returns only parameters that are actually bound to at least one drawing
 * command on whiteboard scenes (preventing dead/decorative sliders).
 */
export function getBoundSceneParams(scene: VisualBoardScene): BoardParam[] {
  const declared = scene.params ?? [];
  if (declared.length === 0) return [];
  if (scene.kind !== 'whiteboard') return declared;

  const commands: BoardDrawCommand[] = [
    ...scene.layers.flatMap((layer) => layer.commands),
    ...scene.runCommands,
  ];

  const explicitKeys = new Set<string>();
  const exprs: string[] = [];

  for (const cmd of commands) {
    if ('angleParam' in cmd && cmd.angleParam) explicitKeys.add(cmd.angleParam);
    if ('scaleParam' in cmd && cmd.scaleParam) explicitKeys.add(cmd.scaleParam);
    if ('paramKey' in cmd && cmd.paramKey) explicitKeys.add(cmd.paramKey);
    if ('speedParam' in cmd && cmd.speedParam) explicitKeys.add(cmd.speedParam);
    if ('gateParam' in cmd && cmd.gateParam) explicitKeys.add(cmd.gateParam);
    if ('intensityParam' in cmd && cmd.intensityParam) explicitKeys.add(cmd.intensityParam);

    if (cmd.op === 'curve' && cmd.expr) {
      exprs.push(cmd.expr);
    } else if (cmd.op === 'tangent' && cmd.curveExpr) {
      exprs.push(cmd.curveExpr);
    } else if (cmd.op === 'motion' && cmd.curveExpr) {
      exprs.push(cmd.curveExpr);
    }
  }

  return declared.filter((param) => {
    if (!param.key) return false;
    if (explicitKeys.has(param.key)) return true;
    if (exprs.length === 0) return false;
    const re = new RegExp(`\\b${escapeRegExp(param.key)}\\b`);
    return exprs.some((expr) => re.test(expr));
  });
}

export interface VisualBoardProps {
  scenes: VisualBoardScene[];
  activeSceneId: string | null;
  stepBySceneId: Record<string, string>;
  paramsBySceneId: Record<string, Record<string, number>>;
  spotlight: SpotlightState;
  spotlightSceneId: string | null;
  pausedBySceneId: Record<string, boolean>;
  voiceSyncedSceneId?: string | null;
  editTransitionBySceneId?: Record<string, SceneEditTransition>;
  loadingMessage?: string;
  loadingProgress?: number;
  loadingSketchParts?: string[];
  scrollToSceneId?: { id: string; nonce: number } | null;
  onFocusScene: (sceneId: string) => void;
  onSelectStep: (sceneId: string, stepId: string) => void;
  onParamChange: (sceneId: string, key: string, value: number) => void;
  onTogglePauseScene: (sceneId: string) => void;
  onStudentPoint: (ev: StudentPointEvent) => void;
  onRegisterSnapshotCapture?: (fn: () => Promise<string | null>) => void;
  onSimulationManifest?: (sceneId: string, manifest: Partial<BoardManifest>) => void;
  onQuickTopic?: (topic: string) => void;
  onAnimateBoard?: (sceneId: string) => void;
  onExplainScene?: (sceneId: string) => void;
  /** The board shown full-screen (focus mode), if any. */
  focusSceneId?: string | null;
  onFocusModeChange?: (sceneId: string | null) => void;
  /** Id of the blank starter board shown before any real board exists. */
  scratchSceneId?: string;
  onInterrupt?: () => void;
  uiTheme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  focusVoicePill?: React.ReactNode;
  /** Parts of a board the student selected or circled for their next question. */
  boardAttention?: BoardAttention | null;
  onMarkAttention?: (ev: StudentPointEvent, kind: 'select' | 'circle') => void;
  onClearAttention?: (itemId?: string) => void;
  /** Send a typed question (the focus-mode prompt bar). */
  onSendText?: (text: string) => void;
  /** A board being made right now (shown on that board). */
  boardPrep?: BoardPrep | null;
}

interface SceneCardProps {
  /** This board is being made (planning, drawing, checking). */
  prep?: BoardPrep | null;
  scene: VisualBoardScene;
  index: number;
  isFocused: boolean;
  isInactive: boolean;
  currentStepId: string;
  params: Record<string, number>;
  spotlight: SpotlightState;
  userPaused: boolean;
  effectivePaused: boolean;
  isVoiceSynced?: boolean;
  editTransition?: SceneEditTransition | null;
  isAnnotating: boolean;
  loadingProgress?: number;
  registerCardRef: (el: HTMLDivElement | null) => void;
  registerStageRef: (el: HTMLDivElement | null) => void;
  onFocus: () => void;
  onSelectStep: (stepId: string) => void;
  onParamChange: (key: string, value: number) => void;
  onTogglePause: () => void;
  onToggleAnnotate: () => void;
  onCancelAnnotate: () => void;
  onStudentPoint: (ev: StudentPointEvent) => void;
  onSimulationManifest?: (manifest: Partial<BoardManifest>) => void;
  onAnimateBoard?: () => void;
  onExplainBoard?: () => void;
  isFocusMode?: boolean;
  onToggleFocusMode?: () => void;
  /** The blank starter board (not yet a real board). */
  isScratch?: boolean;
  onInterrupt?: () => void;
  uiTheme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  /** Voice pill shown at the bottom right in focus mode. */
  focusVoicePill?: React.ReactNode;
  /** Marked parts of this board. */
  attention?: BoardAttentionItem[];
  onMarkAttention?: (ev: StudentPointEvent, kind: 'select' | 'circle') => void;
  onClearAttention?: (itemId?: string) => void;
  onSendText?: (text: string) => void;
}

/** Chips for the marked parts, each with a remove button. */
export const AttentionChips: React.FC<{
  items: BoardAttentionItem[];
  onRemove?: (itemId?: string) => void;
  className?: string;
}> = ({ items, onRemove, className }) =>
  items.length === 0 ? null : (
    <div className={`attention-chips${className ? ` ${className}` : ''}`} role="list" aria-label="Marked on the board">
      {items.map((it, i) => (
        <span key={it.id} className="attention-chip" role="listitem" title={it.label}>
          <span className="n">{i + 1}</span>
          <Icon name={it.kind === 'circle' ? 'gesture' : 'arrow_selector_tool'} className="ms-sm" />
          <span className="t">{it.label}</span>
          {onRemove && (
            <button type="button" onClick={() => onRemove(it.id)} aria-label={`Unmark ${it.label}`}>
              <Icon name="close" className="ms-sm" />
            </button>
          )}
        </span>
      ))}
      {onRemove && items.length > 1 && (
        <button type="button" className="attention-clear" onClick={() => onRemove()}>
          Clear
        </button>
      )}
    </div>
  );

/** Focus mode: a place to type a question (marked parts go with it). */
const FocusPrompt: React.FC<{
  items: BoardAttentionItem[];
  onRemove?: (itemId?: string) => void;
  onSend: (text: string) => void;
}> = ({ items, onRemove, onSend }) => {
  const [text, setText] = useState('');
  return (
    <form
      className="focus-prompt"
      onMouseDown={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        const t = text.trim();
        if (!t) return;
        onSend(t);
        setText('');
      }}
    >
      <AttentionChips items={items} onRemove={onRemove} />
      <div className="focus-prompt-row">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={items.length ? 'Ask about the marked parts…' : 'Ask the tutor, or talk…'}
          aria-label="Ask the tutor"
          dir="auto"
        />
        <button type="submit" className="focus-icon-btn is-send" disabled={!text.trim()} aria-label="Send">
          <Icon name="arrow_upward" />
        </button>
      </div>
    </form>
  );
};

const SceneCard: React.FC<SceneCardProps> = ({
  scene,
  prep = null,
  index,
  isFocused,
  isInactive,
  currentStepId,
  params,
  spotlight,
  userPaused,
  effectivePaused,
  isVoiceSynced = false,
  editTransition = null,
  isAnnotating,
  loadingProgress,
  registerCardRef,
  registerStageRef,
  onFocus,
  onSelectStep,
  onParamChange,
  onTogglePause,
  onToggleAnnotate,
  onCancelAnnotate,
  onStudentPoint,
  onSimulationManifest,
  onAnimateBoard,
  onExplainBoard,
  isFocusMode = false,
  onToggleFocusMode,
  isScratch = false,
  onInterrupt,
  uiTheme = 'dark',
  onToggleTheme,
  focusVoicePill,
  attention = [],
  onMarkAttention,
  onClearAttention,
  onSendText,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [replayKey, setReplayKey] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [whiteboardCaption, setWhiteboardCaption] = useState<string | null>(null);
  const [isSketching, setIsSketching] = useState(isScratch);
  const [activeCausalNote, setActiveCausalNote] = useState<{
    summary: string;
    effects: string[];
  } | null>(null);

  useEffect(() => {
    setWhiteboardCaption(null);
    setPlaybackSpeed(1);
    setActiveCausalNote(null);
  }, [scene.id]);

  useEffect(() => {
    if (!editTransition?.nonce) return;
    const summary = editTransition.summary?.trim() ?? '';
    const effects = (editTransition.causalEffects ?? []).filter((e) =>
      Boolean(e && e.trim()),
    );
    if (!summary && effects.length === 0) return;

    setActiveCausalNote({
      summary: summary || 'Visual updated',
      effects,
    });

    const timer = window.setTimeout(() => {
      setActiveCausalNote(null);
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [editTransition?.nonce]);

  const isBuilding = scene.kind === 'whiteboard' && Boolean(scene.isBuilding);
  // A voice board is blank until the tutor explains it; any board is blank
  // before its first part arrives: say what is happening instead.
  const showPrep = Boolean(
    prep && (prep.held || (scene.kind === 'whiteboard' && scene.layers.length === 0)),
  );
  const isUpdatingVisual =
    scene.kind === 'whiteboard' && scene.buildStatus === 'Updating visual…';
  const activeStepId = currentStepId || (scene.steps[0]?.id ?? '');
  const boundParams = useMemo(() => getBoundSceneParams(scene), [scene]);
  const showFooter = !isScratch && (boundParams.length > 0 || scene.kind === 'whiteboard');

  const setStageRefs = (el: HTMLDivElement | null) => {
    stageRef.current = el;
    registerStageRef(el);
  };

  // Clicking a part of the tutor's drawing marks it (clicking again unmarks it).
  const markSelect = (target: BoardClickTarget) => {
    onFocus();
    onMarkAttention?.(
      {
        sceneId: scene.id,
        elementId: target.elementId,
        elementLabel: target.elementLabel,
        xNorm: target.xNorm,
        yNorm: target.yNorm,
      },
      'select',
    );
  };

  const activeStepIdx = Math.max(0, scene.steps.findIndex((s) => s.id === activeStepId));
  const totalSteps = Math.max(1, scene.steps.length);

  const stageContent = (
    <>
        {scene.kind === 'whiteboard' ? (
          <WhiteboardCanvas
            scene={scene}
            currentStepId={activeStepId}
            params={params}
            spotlight={spotlight}
            paused={effectivePaused}
            isVoiceSynced={isVoiceSynced}
            playbackSpeed={playbackSpeed}
            selectedPoint={null}
            editTransition={editTransition}
            replayKey={replayKey}
            onParamChange={onParamChange}
            onStudentPoint={onStudentPoint}
            onElementClick={markSelect}
            onCaptionChange={setWhiteboardCaption}
          />
        ) : scene.kind === 'chalk_scene' ? (
          <ChalkSceneRenderer
            scene={scene}
            paused={effectivePaused}
            currentStepId={activeStepId}
            isVoiceSynced={isVoiceSynced}
            spotlight={spotlight}
            onFocus={onFocus}
            onTogglePause={onTogglePause}
            onElementClick={markSelect}
          />
        ) : scene.kind === 'simulation' ? (
          <SandboxCanvas
            scene={scene}
            currentStepId={activeStepId}
            params={params}
            spotlight={spotlight}
            paused={effectivePaused}
            onStudentPoint={onStudentPoint}
            onSimulationManifest={onSimulationManifest}
            onParamChange={onParamChange}
            onSelectStep={onSelectStep}
          />
        ) : (
          <StructuredRenderer
            scene={scene}
            currentStepId={activeStepId}
            params={params}
            boardContainerRef={stageRef}
            onStudentPoint={onStudentPoint}
          />
        )}

        {scene.kind !== 'whiteboard' && scene.kind !== 'chalk_scene' && spotlight && (
          <LaserPointer
            spotlight={spotlight}
            containerRef={stageRef}
            activeKey={`${scene.id}:${activeStepId}`}
          />
        )}

        <AttentionMarks scene={scene} items={attention} stageRef={stageRef} />

        {showPrep && prep && <BoardPrepOverlay prep={prep} />}

        <StudentSketchLayer
          scene={scene}
          stageRef={stageRef}
          active={isSketching && !isAnnotating}
          onClose={() => setIsSketching(false)}
          variant={isFocusMode ? 'dock' : 'bar'}
          onActivate={() => {
            onFocus();
            setIsSketching(true);
            if (isAnnotating) onCancelAnnotate();
          }}
        />

        <AnnotationOverlay
          active={isAnnotating}
          sceneId={scene.id}
          boardContainerRef={stageRef}
          onCompleteAnnotation={(ev) => onMarkAttention?.(ev, 'circle')}
          onCancel={onCancelAnnotate}
        />
    </>
  );

  // Leave focus mode with Escape (unless a popover/tool claims it first).
  useEffect(() => {
    if (!isFocusMode || !onToggleFocusMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
      if (isAnnotating || isSketching) return;
      onToggleFocusMode();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFocusMode, onToggleFocusMode, isAnnotating, isSketching]);

  const statusBadge = isScratch ? (
    <span className="sc-status tone-busy">
      <Icon name="edit" className="ms-sm" />
      Ready to draw
    </span>
  ) : showPrep && prep ? (
    <span role="status" className="sc-status tone-busy">
      <Icon name={prep.stage === 'checking' || prep.stage === 'fixing' ? 'fact_check' : 'draw'} className="ms-sm" />
      {prep.stage === 'planning'
        ? 'Planning…'
        : prep.stage === 'drawing'
          ? `Drawing${prep.parts ? ` · part ${prep.parts}` : '…'}`
          : prep.stage === 'ready'
            ? 'Starting…'
            : 'Checking…'}
    </span>
  ) : isBuilding ? (
    <span role="status" className="sc-status tone-busy">
      <Icon name="draw" className="ms-sm" />
      Sketching live…
    </span>
  ) : isUpdatingVisual ? (
    <span role="status" className="sc-status tone-busy updating-visual-pill">
      <Icon name="auto_awesome" className="ms-sm" />
      Updating visual…
    </span>
  ) : isInactive && !isFocusMode ? (
    <span role="status" className="sc-status">
      Paused · Click to focus
    </span>
  ) : effectivePaused ? (
    <span role="status" className="sc-status tone-warn">
      <Icon name="pause" className="ms-sm" />
      Paused
    </span>
  ) : isVoiceSynced ? (
    <span role="status" className="sc-status tone-live">
      <span className="dot" aria-hidden="true" />
      {activeStepId !== 'run' ? `Explaining · Step ${activeStepIdx + 1}/${totalSteps}` : 'Explaining'}
    </span>
  ) : (
    <span className="sc-status tone-live">
      <span className="dot" aria-hidden="true" />
      Active · Animated
    </span>
  );

  const spotlightText = spotlight
    ? spotlight.note || (spotlight as { label?: string }).label || spotlight.elementId
    : null;

  const extraBadges = (
    <>
      {spotlightText && (
        <span role="status" className="sc-status tone-pointer pointer-status-pill" title={`Tutor pointing to: ${spotlightText}`}>
          <Icon name="ads_click" className="ms-sm" />
          {spotlightText}
        </span>
      )}
      {activeCausalNote && !isBuilding && !isUpdatingVisual && (
        <span
          role="status"
          data-testid="causal-edit-pill"
          className="sc-status tone-busy causal-edit-pill"
          title={activeCausalNote.effects.join('\n') || activeCausalNote.summary}
        >
          <Icon name="auto_awesome" className="ms-sm" />
          {activeCausalNote.summary}
          {activeCausalNote.effects.length > 0 ? ` · ${activeCausalNote.effects.slice(0, 2).join(' · ')}` : ''}
        </span>
      )}
    </>
  );

  const stepsNav =
    scene.steps.length > 0 ? (
      <nav className="sc-steps" aria-label={`Steps for ${scene.title}`}>
        {scene.steps.map((step, sIdx) => {
          const selected = step.id === activeStepId;
          const isQueued = Boolean(isVoiceSynced) && sIdx > activeStepIdx;
          const isDone = activeStepId !== 'run' && sIdx < activeStepIdx;
          return (
            <button
              key={step.id}
              type="button"
              className={`sc-step${selected ? ' is-selected' : ''}${isQueued ? ' is-queued' : ''}${isDone ? ' is-done' : ''}`}
              onClick={() => onSelectStep(step.id)}
              aria-current={selected ? 'step' : undefined}
              title={isQueued ? 'Queued — draws automatically as the tutor reaches this part (click to jump ahead)' : undefined}
            >
              {isDone && <Icon name="check_circle" className="ms-sm" />}
              <span>
                {sIdx + 1}. {step.label}
              </span>
            </button>
          );
        })}
      </nav>
    ) : null;

  const actions = (
    <div className="sc-actions">
      {scene.kind === 'whiteboard' && !isScratch && (
        <button
          type="button"
          className="sc-btn is-icon"
          onClick={() => {
            setReplayKey((k) => k + 1);
            onSelectStep('run');
          }}
          title="Replay the drawing from the start"
          aria-label="Replay"
        >
          <Icon name="replay" />
        </button>
      )}

      {(scene.kind === 'whiteboard' || scene.kind === 'simulation') && !isScratch && (
        <button
          type="button"
          className={`sc-btn is-icon${userPaused ? ' is-accent' : ''}`}
          onClick={onTogglePause}
          title={userPaused ? 'Resume animation' : 'Pause animation'}
          aria-label={userPaused ? 'Resume' : 'Pause'}
        >
          <Icon name={userPaused ? 'play_arrow' : 'pause'} />
        </button>
      )}

      {scene.kind === 'whiteboard' && !isScratch && (
        <button
          type="button"
          className={`sc-btn is-mono${playbackSpeed === 0.5 ? ' is-primary' : ''}`}
          onClick={() => setPlaybackSpeed((s) => (s === 1 ? 0.5 : 1))}
          title="Toggle calm / slower animation speed"
        >
          {playbackSpeed === 0.5 ? '0.5×' : '1×'}
        </button>
      )}

      {!isBuilding && !isScratch && onExplainBoard && (
        <button type="button" className="sc-btn is-accent" onClick={onExplainBoard} title="Have the tutor explain this drawing aloud">
          <Icon name="volume_up" className="ms-sm" />
          <span>Explain</span>
        </button>
      )}

      {scene.kind === 'structured' && onAnimateBoard && (
        <button type="button" className="sc-btn is-primary" onClick={onAnimateBoard}>
          <Icon name="play_arrow" className="ms-sm" />
          <span>Animate</span>
        </button>
      )}

      <button
        type="button"
        className={`sc-btn${isSketching ? ' is-draw-on' : ''}`}
        onClick={() => {
          onFocus();
          setIsSketching((v) => !v);
          if (isAnnotating) onCancelAnnotate();
        }}
        aria-pressed={isSketching}
        title="Draw on the board: rough shapes become clean circles, boxes and arrows. Move, resize, turn and recolour them, then ask the tutor."
      >
        <Icon name="edit" className="ms-sm" />
        <span>{isSketching ? 'Drawing' : 'Draw'}</span>
      </button>

      <button
        type="button"
        className={`sc-btn ${isAnnotating ? 'is-ask-on' : 'is-primary'}`}
        onClick={onToggleAnnotate}
        aria-pressed={isAnnotating}
      >
        <Icon name="gesture" className="ms-sm" />
        <span>{isAnnotating ? 'Circling… (done)' : 'Circle'}</span>
      </button>

      {onToggleFocusMode && (
        <button
          type="button"
          className={`sc-btn is-icon${isFocusMode ? ' is-on' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onFocus();
            onToggleFocusMode();
          }}
          title={isFocusMode ? 'Exit focus mode (Esc)' : 'Focus mode: full-screen board'}
          aria-label={isFocusMode ? 'Exit focus mode' : 'Open focus mode'}
        >
          <Icon name={isFocusMode ? 'close_fullscreen' : 'open_in_full'} />
        </button>
      )}
    </div>
  );

  const paramControls = boundParams.map((param) => {
    const rawVal = params[param.key];
    const val = Number.isFinite(rawVal) ? rawVal : param.value;
    const isBinaryToggle = param.min === 0 && param.max === 1 && param.step === 1;

    if (isBinaryToggle) {
      const isOn = val > 0.5;
      return (
        <button
          key={param.key}
          type="button"
          className={`sc-toggle${isOn ? ' is-on' : ''}`}
          onClick={() => onParamChange(param.key, isOn ? 0 : 1)}
        >
          <span className="dot" aria-hidden="true" />
          <span>
            {param.label}: {isOn ? 'ON' : 'OFF'}
          </span>
        </button>
      );
    }

    const formatted = Number.isInteger(param.step) ? String(Math.round(val)) : val.toFixed(2).replace(/\.?0+$/, '');

    return (
      <label key={param.key} className={isFocusMode ? 'focus-param' : 'sc-param'}>
        <span style={{ whiteSpace: 'nowrap' }}>{param.label}</span>
        <input
          type="range"
          min={param.min}
          max={param.max}
          step={param.step}
          value={val}
          onChange={(ev) => {
            const next = Number(ev.target.value);
            if (Number.isFinite(next)) onParamChange(param.key, next);
          }}
        />
        <span className="sc-param-value">
          {formatted}
          {param.unit ? ` ${param.unit}` : ''}
        </span>
      </label>
    );
  });

  const caption = scene.kind === 'whiteboard' ? whiteboardCaption : null;
  // The board keeps its shape and is sized to fit the space it has (no scrolling to see it all).
  const boardAspect =
    scene.kind === 'whiteboard' && scene.width > 0 && scene.height > 0 ? scene.width / scene.height : 16 / 9;

  return (
    <article
      ref={registerCardRef}
      data-board-scene-id={scene.id}
      className={[
        'scene-card',
        isInactive && !isFocusMode ? 'scene-card-inactive' : '',
        isFocused ? 'is-focused' : '',
        isFocusMode ? 'is-focus' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onMouseDown={onFocus}
      onClick={() => {
        if (isInactive) onFocus();
      }}
      role={isFocusMode ? 'dialog' : undefined}
      aria-label={isFocusMode ? `Focus mode: ${scene.title}` : undefined}
    >
      {/* Header: card title row, or the floating top bar in focus mode */}
      {isFocusMode ? (
        <div className="focus-topbar">
          <div className="focus-pill">
            <button
              type="button"
              className="focus-back"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFocusMode?.();
              }}
              title="Back to the split view (Esc)"
            >
              <Icon name="arrow_back" className="ms-sm" />
              <span>Split View</span>
            </button>
            <span className="focus-slash" aria-hidden="true">/</span>
            <span className="focus-num">{index + 1}</span>
            <h1 className="focus-title">{scene.title}</h1>
            {scene.steps.length > 0 && activeStepId !== 'run' && !isBuilding ? (
              <span className="focus-step-pill">
                Step {activeStepIdx + 1}/{totalSteps}
                {scene.steps[activeStepIdx]?.label ? ` · ${scene.steps[activeStepIdx].label}` : ''}
              </span>
            ) : (
              statusBadge
            )}
            {extraBadges}
          </div>
          <div className="focus-pill" onMouseDown={(e) => e.stopPropagation()}>
            {paramControls}
            {paramControls.length > 0 && <span className="focus-slash" aria-hidden="true">|</span>}
            {onToggleTheme && (
              <button
                type="button"
                className="focus-icon-btn"
                onClick={onToggleTheme}
                aria-label={uiTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                <Icon name={uiTheme === 'dark' ? 'light_mode' : 'dark_mode'} />
              </button>
            )}
          </div>
        </div>
      ) : (
        <header className="sc-head">
          <div className="sc-ident">
            <span className="sc-num">{index + 1}</span>
            <div className="sc-titles">
              <h2 className="sc-title">{scene.title}</h2>
              {scene.subtitle && <p className="sc-sub">{scene.subtitle}</p>}
            </div>
          </div>
          <div className="sc-badges">
            {statusBadge}
            {extraBadges}
          </div>
        </header>
      )}

      {!isFocusMode && (
        <div className="sc-controls">
          {stepsNav ?? <span />}
          {actions}
        </div>
      )}

      {/* Drawing Stage (same tree position in both layouts, so it never remounts) */}
      <div
        className={isFocusMode ? 'focus-stage-wrap' : 'sc-stage-wrap'}
        style={{ '--board-ar': boardAspect } as React.CSSProperties}
      >
        <div ref={setStageRefs} className="sc-stage">
          {stageContent}
        </div>
      </div>

      {!isFocusMode && caption && (
        <div className="sc-caption" role="status" aria-live="polite" dir="auto">
          {caption}
        </div>
      )}

      {!isFocusMode && showFooter && (
        <footer className="sc-footer">
          <div className="sc-params">{paramControls}</div>
          <span className="sc-hint">Click parts or circle an area to mark them, then ask by typing or talking</span>
        </footer>
      )}


      {isFocusMode && (
        <div className="focus-bottom">
          {caption && (
            <p className="focus-subtitle" role="status" aria-live="polite" dir="auto">
              <strong>Tutor:</strong> {caption}
            </p>
          )}
          <div className="focus-bottom-row">
            {onSendText ? (
              <FocusPrompt items={attention} onRemove={onClearAttention} onSend={onSendText} />
            ) : (
              <AttentionChips items={attention} onRemove={onClearAttention} />
            )}
            <div className="focus-toolbar" onMouseDown={(e) => e.stopPropagation()}>
              {scene.steps.length > 0 && (
                <div className="focus-steps" role="tablist" aria-label={`Steps for ${scene.title}`}>
                  {scene.steps.map((step, sIdx) => {
                    const selected = step.id === activeStepId;
                    return (
                      <button
                        key={step.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        className={`focus-step${selected ? ' is-selected' : ''}`}
                        onClick={() => onSelectStep(step.id)}
                        title={`${sIdx + 1}. ${step.label}`}
                      >
                        {selected ? `${sIdx + 1}. ${step.label}` : sIdx + 1}
                      </button>
                    );
                  })}
                </div>
              )}
              {scene.kind === 'whiteboard' && !isScratch && (
                <button
                  type="button"
                  className="focus-icon-btn"
                  onClick={() => {
                    setReplayKey((k) => k + 1);
                    onSelectStep('run');
                  }}
                  aria-label="Replay"
                  title="Replay the drawing"
                >
                  <Icon name="replay" />
                </button>
              )}
              {!isScratch && (
                <button
                  type="button"
                  className="focus-icon-btn"
                  onClick={onTogglePause}
                  aria-label={userPaused ? 'Resume' : 'Pause'}
                  title={userPaused ? 'Resume animation' : 'Pause animation'}
                >
                  <Icon name={userPaused ? 'play_arrow' : 'pause'} />
                </button>
              )}
              {scene.kind === 'whiteboard' && !isScratch && (
                <button
                  type="button"
                  className="focus-icon-btn is-text mono"
                  onClick={() => setPlaybackSpeed((s) => (s === 1 ? 0.5 : 1))}
                  title="Toggle calm / slower animation speed"
                >
                  {playbackSpeed === 0.5 ? '0.5×' : '1×'}
                </button>
              )}
              {!isBuilding && !isScratch && onExplainBoard && (
                <button type="button" className="focus-icon-btn" onClick={onExplainBoard} aria-label="Explain aloud" title="Have the tutor explain this drawing aloud">
                  <Icon name="volume_up" />
                </button>
              )}
              <button
                type="button"
                className={`focus-chip ${isAnnotating ? 'is-ask-on' : 'is-primary'}`}
                onClick={onToggleAnnotate}
                aria-pressed={isAnnotating}
              >
                <Icon name="gesture" />
                <span>{isAnnotating ? 'Circling… (done)' : 'Circle'}</span>
              </button>
              {onInterrupt && (
                <button type="button" className="focus-chip" onClick={onInterrupt} title="Wait — I didn’t get that">
                  <Icon name="pan_tool" className="icon-warn" />
                  <span>Wait (Space)</span>
                </button>
              )}
            </div>
            <div className="focus-voice-slot">{focusVoicePill}</div>
          </div>
        </div>
      )}
    </article>
  );
};

export const VisualBoard: React.FC<VisualBoardProps> = ({
  scenes,
  activeSceneId,
  stepBySceneId,
  paramsBySceneId,
  spotlight,
  spotlightSceneId,
  pausedBySceneId,
  voiceSyncedSceneId = null,
  editTransitionBySceneId,
  loadingMessage,
  loadingProgress,
  loadingSketchParts,
  scrollToSceneId,
  onFocusScene,
  onSelectStep,
  onParamChange,
  onTogglePauseScene,
  onStudentPoint,
  onRegisterSnapshotCapture,
  onSimulationManifest,
  onAnimateBoard,
  onExplainScene,
  focusSceneId = null,
  onFocusModeChange,
  scratchSceneId,
  onInterrupt,
  uiTheme,
  onToggleTheme,
  focusVoicePill,
  boardAttention = null,
  onMarkAttention,
  onClearAttention,
  onSendText,
  boardPrep = null,
}) => {
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const stageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const sketchRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef(scenes.length);

  const [annotateSceneId, setAnnotateSceneId] = useState<string | null>(null);

  const latestActiveRef = useRef({ activeSceneId, scenes });
  latestActiveRef.current = { activeSceneId, scenes };

  // Register board snapshot capture callback targeting active scene stage
  useEffect(() => {
    if (!onRegisterSnapshotCapture) return;
    onRegisterSnapshotCapture(async () => {
      const { activeSceneId: curId, scenes: list } = latestActiveRef.current;
      const targetId = curId || list[list.length - 1]?.id;
      const stageEl =
        (targetId ? stageRefs.current.get(targetId) : undefined) ??
        scrollWrapRef.current;
      return captureBoardSnapshot(stageEl ?? null);
    });
  }, [onRegisterSnapshotCapture]);

  // Smoothly scroll to newly added drawing
  useEffect(() => {
    if (scenes.length > prevCountRef.current) {
      const newest = scenes[scenes.length - 1];
      if (newest && !studentSketchStore.strokeActive) {
        const el = cardRefs.current.get(newest.id);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
    prevCountRef.current = scenes.length;
  }, [scenes.length, scenes]);

  // Smoothly scroll when jump-to-scene is triggered
  useEffect(() => {
    if (!scrollToSceneId?.id) return;
    // The student is drawing on this board: it is already in view, and moving
    // the page under their pen would break the stroke.
    if (studentSketchStore.shouldHoldScroll(scrollToSceneId.id)) return;
    const el = cardRefs.current.get(scrollToSceneId.id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [scrollToSceneId?.id, scrollToSceneId?.nonce]);

  const hasBuildingWhiteboard = scenes.some(
    (s) => s.kind === 'whiteboard' && Boolean(s.isBuilding),
  );
  const showSketchLoader = Boolean(loadingMessage) && scenes.length === 0;

  useEffect(() => {
    if (showSketchLoader) {
      sketchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [showSketchLoader]);

  // Before the tutor draws anything, a blank board is ready to draw on.
  const scratchScene = useMemo(
    () => (scratchSceneId ? makeScratchBoard(scratchSceneId) : null),
    [scratchSceneId],
  );
  const showScratch = scenes.length === 0 && !showSketchLoader && Boolean(scratchScene);
  const list: VisualBoardScene[] = showScratch && scratchScene ? [scratchScene] : scenes;
  const isEmpty = list.length === 0 && !showSketchLoader;
  const effectiveActiveId =
    voiceSyncedSceneId ?? activeSceneId ?? list[list.length - 1]?.id ?? null;

  return (
    <div ref={scrollWrapRef} className={isEmpty ? 'board-scroll is-empty' : 'board-scroll'}>
      {isEmpty ? (
        <div className="board-empty">
          <div className="board-empty-mark">
            <Icon name="draw" className="ms-lg" />
          </div>
          <h2>Shared Visual Board</h2>
        </div>
      ) : (
        <>
          {list.map((scene, index) => {
            const isFocused = scene.id === effectiveActiveId;
            const isInactive = list.length > 1 && !isFocused;
            const isScratch = isScratchBoardId(scene.id);
            const userPaused = Boolean(pausedBySceneId[scene.id]);
            const effectivePaused = userPaused || isInactive;
            const sceneSpotlight =
              spotlight && (spotlightSceneId === scene.id || (!spotlightSceneId && isFocused))
                ? spotlight
                : null;

            return (
              <SceneCard
                key={scene.id}
                scene={scene}
                prep={boardPrep?.sceneId === scene.id ? boardPrep : null}
                index={index}
                isFocused={isFocused}
                isInactive={isInactive}
                currentStepId={stepBySceneId[scene.id] ?? ''}
                params={paramsBySceneId[scene.id] ?? {}}
                spotlight={sceneSpotlight}
                userPaused={userPaused}
                effectivePaused={effectivePaused}
                isVoiceSynced={voiceSyncedSceneId === scene.id}
                editTransition={editTransitionBySceneId?.[scene.id] ?? null}
                isAnnotating={annotateSceneId === scene.id}
                loadingProgress={isFocused ? loadingProgress : undefined}
                registerCardRef={(el) => {
                  if (el) cardRefs.current.set(scene.id, el);
                  else cardRefs.current.delete(scene.id);
                }}
                registerStageRef={(el) => {
                  if (el) stageRefs.current.set(scene.id, el);
                  else stageRefs.current.delete(scene.id);
                }}
                onFocus={() => onFocusScene(scene.id)}
                onSelectStep={(stepId) => onSelectStep(scene.id, stepId)}
                onParamChange={(key, val) => onParamChange(scene.id, key, val)}
                onTogglePause={() => onTogglePauseScene(scene.id)}
                onToggleAnnotate={() =>
                  setAnnotateSceneId((prev) => (prev === scene.id ? null : scene.id))
                }
                onCancelAnnotate={() => setAnnotateSceneId(null)}
                onStudentPoint={onStudentPoint}
                attention={boardAttention?.sceneId === scene.id ? boardAttention.items : []}
                onMarkAttention={onMarkAttention}
                onClearAttention={onClearAttention}
                onSendText={onSendText}
                onSimulationManifest={(manifest) =>
                  onSimulationManifest?.(scene.id, manifest)
                }
                onAnimateBoard={
                  onAnimateBoard ? () => onAnimateBoard(scene.id) : undefined
                }
                onExplainBoard={
                  onExplainScene ? () => onExplainScene(scene.id) : undefined
                }
                isScratch={isScratch}
                onInterrupt={onInterrupt}
                uiTheme={uiTheme}
                onToggleTheme={onToggleTheme}
                focusVoicePill={focusVoicePill}
                isFocusMode={focusSceneId === scene.id}
                onToggleFocusMode={
                  onFocusModeChange
                    ? () => onFocusModeChange(focusSceneId === scene.id ? null : scene.id)
                    : undefined
                }
              />
            );
          })}

          {showSketchLoader && (
            <div ref={sketchRef} className="board-loader-card">
              <LiveSketchCanvas
                message={loadingMessage}
                progress={loadingProgress}
                parts={loadingSketchParts}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
};

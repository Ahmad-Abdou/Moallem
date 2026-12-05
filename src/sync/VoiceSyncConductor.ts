/**
 * VoiceSyncConductor paces progressive board step reveals in lockstep
 * with real-time AudioPlayer playback + full utterance transcripts in voice mode
 * (and streamed deltas in text mode), using bilingual (English + Arabic) keyword
 * cue lookup, audio-progress fallback milestones, companion board handoff, and
 * smooth finish cascades.
 *
 * It works on a small `SyncScene` view so every board kind (whiteboard layers,
 * structured steps, simulation steps, chalk timeline beats) is paced the same way.
 */
import type { LivePlaybackTimeline } from '../live/LiveSession';
import { computeChalkStepWindows } from '../shared/chalkSceneSchema';
import type {
  ChalkElement,
  VisualBoardScene,
  VisualElement,
  WhiteboardLayer,
  WhiteboardVisualScene,
} from '../shared/types';

/** One revealable step, independent of how the board draws it. */
export interface SyncLayer {
  id: string;
  label: string;
  speakCue: string;
  syncKeywords?: string[];
  /** Extra on-screen words for this step (element labels, text) used as cue matches. */
  cueTexts: string[];
  /** False while a streamed whiteboard layer has no commands yet. */
  ready: boolean;
}

export interface SyncScene {
  id: string;
  title: string;
  isBuilding: boolean;
  layers: SyncLayer[];
  /** Whiteboard-only final "▶ Full Animation" step. */
  hasRun: boolean;
  /**
   * Chalk scenes are one continuous timeline: once the tutor has stopped talking it
   * is better to let it play through at its own pace than to jump beat to beat.
   */
  isTimeline?: boolean;
  runSpeakCue?: string;
  runSyncKeywords?: string[];
}

function structuredElementTexts(el: VisualElement): string[] {
  const out: string[] = [];
  if (el.label) out.push(el.label);
  switch (el.type) {
    case 'equation':
      if (el.caption) out.push(el.caption);
      break;
    case 'diagram':
      for (const n of el.nodes) out.push(n.label, n.sublabel ?? '');
      for (const e of el.edges) if (e.label) out.push(e.label);
      break;
    case 'plot':
      out.push(el.xLabel, el.yLabel);
      for (const c of el.curves) out.push(c.label);
      for (const m of el.markers ?? []) out.push(m.label);
      break;
    case 'code':
      if (el.annotation) out.push(el.annotation);
      break;
    case 'bars':
      for (const item of el.items) out.push(item.label, item.note ?? '');
      break;
    case 'cards':
      for (const item of el.items) out.push(item.title);
      break;
    case 'image':
      if (el.caption) out.push(el.caption);
      break;
  }
  return out.filter(Boolean);
}

function chalkElementTexts(el: ChalkElement, out: string[] = []): string[] {
  if (el.label) out.push(el.label);
  if (el.type === 'text') out.push(el.text);
  if (el.type === 'group') {
    for (const child of el.children) chalkElementTexts(child, out);
  }
  return out;
}

/** Builds the pacing view of any board scene. */
export function toSyncScene(scene: VisualBoardScene): SyncScene {
  switch (scene.kind) {
    case 'whiteboard':
      return {
        id: scene.id,
        title: scene.title,
        isBuilding: Boolean(scene.isBuilding),
        layers: scene.layers.map(asSyncLayer),
        hasRun: scene.steps.some((s) => s.id === 'run'),
        runSpeakCue: scene.runSpeakCue,
        runSyncKeywords: scene.runSyncKeywords,
      };
    case 'structured':
      return {
        id: scene.id,
        title: scene.title,
        isBuilding: false,
        layers: scene.steps.map((step) => ({
          id: step.id,
          label: step.label,
          speakCue: step.caption ?? '',
          syncKeywords: step.syncKeywords,
          cueTexts: step.elements.flatMap(structuredElementTexts),
          ready: true,
        })),
        hasRun: false,
      };
    case 'simulation':
      return {
        id: scene.id,
        title: scene.title,
        isBuilding: false,
        layers: scene.steps.map((step) => ({
          id: step.id,
          label: step.label,
          speakCue: step.caption ?? '',
          syncKeywords: step.syncKeywords,
          cueTexts: [],
          ready: true,
        })),
        hasRun: false,
      };
    case 'chalk_scene': {
      const windows = computeChalkStepWindows(scene);
      return {
        id: scene.id,
        title: scene.title,
        isBuilding: Boolean(scene.isBuilding),
        layers: scene.steps.map((step, idx) => {
          const win = windows[idx];
          const inWindow = win
            ? scene.elements.filter((el) => el.start >= win.startMs && el.start < win.endMs)
            : [];
          return {
            id: step.id,
            label: step.label,
            speakCue: step.caption ?? '',
            syncKeywords: step.syncKeywords,
            cueTexts: inWindow.flatMap((el) => chalkElementTexts(el)),
            ready: true,
          };
        }),
        hasRun: false,
        isTimeline: true,
      };
    }
  }
}

type SyncLayerLike = SyncLayer | WhiteboardLayer;

function asSyncLayer(layer: SyncLayerLike): SyncLayer {
  if ('cueTexts' in layer) return layer;
  return {
    id: layer.id,
    label: layer.label,
    speakCue: layer.speakCue,
    syncKeywords: layer.syncKeywords,
    cueTexts: layer.commands.flatMap((cmd) => {
      const texts: string[] = [];
      if (cmd.label) texts.push(cmd.label);
      if ('text' in cmd && typeof cmd.text === 'string' && cmd.text.trim()) texts.push(cmd.text);
      return texts;
    }),
    ready: layer.commands.length > 0,
  };
}

export type RevealReason = 'init' | 'keyword' | 'milestone' | 'explicit' | 'finish';

/**
 * Once every layer of a whiteboard is on screen, how long to let it sit before its
 * "▶ Full Animation" plays (unless the tutor names the animation sooner). Keeps the
 * animation inside the narration instead of after it.
 */
const RUN_DWELL_MS = 3200;
/** Never start the animation sooner than this after the last layer was drawn. */
const RUN_MIN_GAP_MS = 1400;
/** How long a board's animation plays before the view moves on to the companion board. */
const RUN_SHOWCASE_MS = 6000;
/** Same, for text-paced (non-voice) boards. */
const RUN_SHOWCASE_TEXT_MS = 3500;

export interface VoiceSyncConductorCallbacks {
  onRevealStep: (sceneId: string, stepId: string, reason: RevealReason) => void;
  onSyncStateChange: (syncedSceneId: string | null) => void;
  onActivateCompanion?: (scene: WhiteboardVisualScene, reason: RevealReason) => void;
  getAudioTimeline?: () => LivePlaybackTimeline;
}

const STOPWORDS = new Set([
  // English
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where',
  'while', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'as',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'can', 'could', 'should', 'may',
  'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'we', 'you',
  'he', 'she', 'what', 'which', 'who', 'how', 'why', 'so', 'now', 'here',
  'there', 'up', 'down', 'out', 'into', 'over', 'about', 'just', 'like',
  // Arabic
  'في', 'من', 'على', 'الي', 'عن', 'مع', 'بين', 'حتي', 'منذ', 'عند',
  'و', 'او', 'ثم', 'لكن', 'بل', 'ان', 'اذا', 'لو', 'ما', 'لا', 'لم', 'لن',
  'هذا', 'هذه', 'ذلك', 'تلك', 'هنا', 'هناك', 'هو', 'هي', 'هم', 'نحن', 'انت',
  'الذي', 'التي', 'الذين', 'كان', 'كانت', 'يكون', 'تكون', 'قد', 'كل', 'بعض',
]);

export function normalizeSyncText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSyncText(text: string): string[] {
  const norm = normalizeSyncText(text);
  if (!norm) return [];
  const out: string[] = [];
  for (const raw of norm.split(' ')) {
    if (raw.length < 2) continue;
    const stripped = raw.startsWith('ال') && raw.length > 3 ? raw.slice(2) : raw;
    if (stripped.length < 2) continue;
    if (STOPWORDS.has(raw) || STOPWORDS.has(stripped)) continue;
    out.push(stripped);
  }
  return out;
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && /^[a-z0-9]+$/.test(a) && /^[a-z0-9]+$/.test(b)) {
    const stemA = a.slice(0, 4);
    const stemB = b.slice(0, 4);
    return a.startsWith(stemB) || b.startsWith(stemA);
  }
  return false;
}

function countTokenMatches(windowTokens: string[], targetTokens: string[]): number {
  if (windowTokens.length === 0 || targetTokens.length === 0) return 0;
  let hits = 0;
  const matchedTargets = new Set<string>();
  for (const t of targetTokens) {
    if (matchedTargets.has(t)) continue;
    for (const w of windowTokens) {
      if (tokensMatch(w, t)) {
        matchedTargets.add(t);
        hits++;
        break;
      }
    }
  }
  return hits;
}

function collectLayerTargetTokens(
  rawLayer: SyncLayerLike,
  excludeTokens?: Set<string>,
): string[] {
  const layer = asSyncLayer(rawLayer);
  const parts: string[] = [];
  if (layer.syncKeywords?.length) parts.push(...layer.syncKeywords);
  if (layer.label) parts.push(layer.label);
  if (layer.speakCue) parts.push(layer.speakCue);
  parts.push(...layer.cueTexts);
  const all = tokenizeSyncText(parts.join(' '));
  if (!excludeTokens || excludeTokens.size === 0) return all;
  const filtered = all.filter((t) => !excludeTokens.has(t));
  return filtered.length > 0 ? filtered : all;
}

export function matchLayerKeywords(
  recentWindowText: string,
  layer: SyncLayerLike,
  excludeTokens?: Set<string>,
): number {
  const windowTokens = tokenizeSyncText(recentWindowText);
  if (windowTokens.length === 0) return 0;
  const targetTokens = collectLayerTargetTokens(layer, excludeTokens);
  return countTokenMatches(windowTokens, targetTokens);
}

/**
 * Finds the first character index >= `searchFromChar` in `fullTranscript` where
 * any meaningful token matches `layer`'s keywords/labels/speakCue.
 */
export function findLayerCueCharIndex(
  fullTranscript: string,
  searchFromChar: number,
  layer: SyncLayerLike,
  excludeTokens?: Set<string>,
): number | null {
  if (!fullTranscript) return null;
  const targetTokens = collectLayerTargetTokens(layer, excludeTokens);
  if (targetTokens.length === 0) return null;

  const startOffset = Math.max(0, Math.min(searchFromChar, fullTranscript.length));
  const slice = fullTranscript.slice(startOffset);
  if (!slice) return null;

  const wordRe = /[\p{L}\p{N}]+/gu;
  let match: RegExpExecArray | null;
  while ((match = wordRe.exec(slice)) !== null) {
    const tokens = tokenizeSyncText(match[0]);
    if (tokens.length === 0) continue;
    for (const w of tokens) {
      for (const t of targetTokens) {
        if (tokensMatch(w, t)) {
          return startOffset + match.index;
        }
      }
    }
  }
  return null;
}

export class VoiceSyncConductor {
  private trackedSceneId: string | null = null;
  private mode: 'voice' | 'text' = 'voice';
  private scene: SyncScene | null = null;
  private queuedCompanion: WhiteboardVisualScene | null = null;
  private queuedCompanionSync: SyncScene | null = null;
  private companionActivated = false;
  private completedStepsBeforeCurrent = 0;
  private totalStoryboardSteps = 0;

  private revealedIdx = -1;
  private lastRevealAt = 0;
  private attachRatio = 0;
  private attachPlayedSec = 0;
  private lastRevealRatio = 0;
  private lastRevealCharIdx = 0;
  private lastStreamedText = '';
  private turnFinishedPending = false;
  private audioEverPlayed = false;
  private cascadeTimer?: ReturnType<typeof setTimeout>;
  private syncTickTimer?: ReturnType<typeof setInterval>;
  private textPaceTimer?: ReturnType<typeof setInterval>;
  private runUnlocked = false;
  /** True once the current board's run animation has been revealed. */
  private currentRunStarted = false;
  private runStartedAt = 0;

  constructor(private cb: VoiceSyncConductorCallbacks) {}

  attachScene(
    sceneId: string,
    mode: 'voice' | 'text',
    nowMs = Date.now(),
    options?: { alreadyFinished?: boolean; initialText?: string },
  ) {
    this.clearTimers();
    this.trackedSceneId = sceneId;
    this.mode = mode;
    this.scene = null;
    this.queuedCompanion = null;
    this.queuedCompanionSync = null;
    this.companionActivated = false;
    this.completedStepsBeforeCurrent = 0;
    this.totalStoryboardSteps = 0;
    this.revealedIdx = -1;
    this.lastRevealAt = nowMs;
    this.attachRatio = 0;
    this.attachPlayedSec = 0;
    this.lastRevealRatio = 0;
    this.lastRevealCharIdx = 0;
    this.lastStreamedText = options?.initialText ?? '';
    this.turnFinishedPending = Boolean(options?.alreadyFinished);
    this.audioEverPlayed = false;
    this.runUnlocked = false;
    this.currentRunStarted = false;
    this.runStartedAt = 0;
    if (mode === 'voice') {
      this.syncTickTimer = setInterval(() => this.tickAudioSync(), 200);
    } else {
      this.textPaceTimer = setInterval(() => this.tickTextSync(), 600);
    }
    this.cb.onSyncStateChange(sceneId);
  }

  queueCompanionScene(companion: WhiteboardVisualScene) {
    if (!this.trackedSceneId || this.companionActivated || companion.layers.length === 0) return;
    this.queuedCompanion = companion;
    this.queuedCompanionSync = toSyncScene(companion);
    const baseLayers = this.scene?.layers.length ?? 0;
    this.totalStoryboardSteps =
      this.completedStepsBeforeCurrent + baseLayers + companion.layers.length;
  }

  onAudioTurnStarted(nowMs = Date.now()) {
    if (!this.trackedSceneId || this.mode !== 'voice') return;
    this.turnFinishedPending = false;
    if (this.cascadeTimer !== undefined && this.revealedIdx <= 0) {
      clearTimeout(this.cascadeTimer);
      this.cascadeTimer = undefined;
    }
    if (!this.syncTickTimer) {
      this.syncTickTimer = setInterval(() => this.tickAudioSync(), 200);
    }
    if (this.revealedIdx <= 0) {
      this.attachPlayedSec = 0;
      this.attachRatio = 0;
      this.lastRevealAt = nowMs;
      this.lastRevealRatio = 0;
      this.lastRevealCharIdx = 0;
    }
  }

  isTracking(sceneId: string): boolean {
    return this.trackedSceneId === sceneId;
  }

  private getSharedTopicTokens(): Set<string> | undefined {
    if (!this.scene) return undefined;
    const first = this.scene.layers[0];
    const seedText = [this.scene.title, first?.label ?? '', first?.speakCue ?? ''].join(' ');
    const tokens = tokenizeSyncText(seedText);
    return tokens.length > 0 ? new Set(tokens) : undefined;
  }

  private activateCompanionBoard(reason: RevealReason, nowMs: number, tl?: LivePlaybackTimeline): boolean {
    if (!this.queuedCompanion || !this.queuedCompanionSync || this.companionActivated || !this.scene) {
      return false;
    }
    const prevScene = this.scene;
    const companion = this.queuedCompanion;
    if (prevScene.hasRun && !this.currentRunStarted) {
      this.cb.onRevealStep(prevScene.id, 'run', reason);
    }

    this.companionActivated = true;
    this.completedStepsBeforeCurrent += prevScene.layers.length;
    this.trackedSceneId = companion.id;
    this.scene = this.queuedCompanionSync;
    this.revealedIdx = 0;
    this.runUnlocked = false;
    this.currentRunStarted = false;
    this.runStartedAt = 0;
    this.lastRevealAt = nowMs;
    if (tl) {
      this.lastRevealRatio = tl.ratio;
      this.lastRevealCharIdx = Math.max(this.lastRevealCharIdx, tl.heardCharIdx);
    }

    this.cb.onActivateCompanion?.(companion, reason);
    this.cb.onSyncStateChange(companion.id);
    if (companion.layers[0]) {
      this.cb.onRevealStep(companion.id, companion.layers[0].id, reason);
    }
    return true;
  }

  updateSceneData(boardScene: VisualBoardScene, nowMs = Date.now()) {
    if (this.trackedSceneId !== boardScene.id) return;
    const scene = toSyncScene(boardScene);
    this.scene = scene;
    const compLen =
      this.queuedCompanion && !this.companionActivated ? this.queuedCompanion.layers.length : 0;
    this.totalStoryboardSteps =
      this.completedStepsBeforeCurrent + scene.layers.length + compLen;

    if (this.revealedIdx === -1 && scene.layers.length > 0) {
      const tl = this.mode === 'voice' ? this.cb.getAudioTimeline?.() : undefined;
      this.attachRatio = tl?.playing ? Math.min(0.35, tl.ratio) : 0;
      this.attachPlayedSec = tl?.playing ? tl.playedSec : 0;
      this.lastRevealRatio = tl?.playing ? tl.ratio : 0;
      this.lastRevealCharIdx = tl?.playing ? tl.heardCharIdx : 0;
      this.revealedIdx = 0;
      this.lastRevealAt = nowMs;
      this.cb.onRevealStep(scene.id, scene.layers[0].id, 'init');
    }

    if (this.mode === 'voice') {
      this.tickAudioSync(undefined, nowMs);
    } else {
      this.tickTextSync(nowMs);
    }

    if (this.turnFinishedPending && !scene.isBuilding) {
      this.startFinishCascade();
    }
  }

  /**
   * Real-time audio-playback-clock evaluation for Voice mode.
   * Accepts optional timeline and clock overrides for deterministic unit tests.
   */
  tickAudioSync(overrideTimeline?: LivePlaybackTimeline, nowMs = Date.now()) {
    if (
      !this.trackedSceneId ||
      !this.scene ||
      this.runUnlocked ||
      this.mode !== 'voice' ||
      this.revealedIdx < 0
    ) {
      return;
    }

    const scene = this.scene;
    const tl = overrideTimeline ?? this.cb.getAudioTimeline?.();
    if (!tl) return;

    if (tl.playing || tl.playedSec > 0 || tl.totalSec > 0) {
      this.audioEverPlayed = true;
    }

    if (!tl.playing && !tl.isGenerating) {
      if (this.turnFinishedPending && !scene.isBuilding) {
        this.startFinishCascade();
      }
      return;
    }

    const elapsedMs = nowMs - this.lastRevealAt;
    const minGapMs = tl.isGenerating ? 2400 : 1650;
    if (elapsedMs < minGapMs) return;

    const totalLayers = scene.layers.length;
    if (totalLayers === 0) return;

    const totalSteps = Math.max(
      totalLayers,
      this.totalStoryboardSteps || totalLayers,
    );
    const excludeTokens = this.getSharedTopicTokens();

    // Case A: More layers remain in current scene
    if (this.revealedIdx + 1 < totalLayers) {
      const nextIdx = this.revealedIdx + 1;
      const nextLayer = scene.layers[nextIdx];
      const globalNextIdx = this.completedStepsBeforeCurrent + nextIdx;
      const fallbackRatio =
        this.attachRatio + ((0.86 - this.attachRatio) * globalNextIdx) / totalSteps;
      const minStepGapRatio = Math.max(
        0.11,
        (0.86 - this.attachRatio) / (totalSteps * 1.45),
      );

      let reason: RevealReason | null = null;
      if (tl.isGenerating) {
        // Exact heard position from the transcript-to-audio clock map.
        const effectiveHeardChar = tl.heardCharIdx;
        const minKeywordSec = globalNextIdx * Math.max(3.2, 14 / totalSteps);
        const fallbackSec = globalNextIdx * Math.max(4.5, 22 / totalSteps);
        if (
          tl.fullTranscript.length > 0 &&
          tl.playedSec - this.attachPlayedSec >= minKeywordSec
        ) {
          const matchChar = findLayerCueCharIndex(
            tl.fullTranscript,
            this.lastRevealCharIdx,
            nextLayer,
            excludeTokens,
          );
          if (matchChar !== null && matchChar <= effectiveHeardChar + 12) {
            reason = 'keyword';
          }
        }
        if (!reason && tl.playing && tl.playedSec - this.attachPlayedSec >= fallbackSec) {
          reason = 'milestone';
        }
      } else {
        const minStepRatio = Math.min(fallbackRatio, this.lastRevealRatio + minStepGapRatio);
        if (tl.fullTranscript.length > 0) {
          const matchChar = findLayerCueCharIndex(
            tl.fullTranscript,
            this.lastRevealCharIdx,
            nextLayer,
            excludeTokens,
          );
          if (matchChar !== null) {
            const leadRatio =
              Math.max(0, matchChar - 16) / Math.max(1, tl.fullTranscript.length);
            const keywordRatio = Math.max(minStepRatio, Math.min(fallbackRatio, leadRatio));
            if (tl.ratio >= keywordRatio) {
              reason = 'keyword';
            }
          }
        }
        if (!reason && tl.ratio >= fallbackRatio) {
          reason = 'milestone';
        }
      }

      if (reason) {
        this.revealedIdx = nextIdx;
        this.lastRevealAt = nowMs;
        this.lastRevealRatio = tl.ratio;
        const effectiveHeard = tl.heardCharIdx;
        this.lastRevealCharIdx = Math.max(this.lastRevealCharIdx, effectiveHeard);
        this.cb.onRevealStep(scene.id, nextLayer.id, reason);
      }
      return;
    }

    // Case B0: Every layer of this board is on screen — play its animation now, while the
    // tutor is still talking about it, before any companion board takes over the view.
    if (scene.hasRun && !this.currentRunStarted) {
      const runReason = this.getRunCueReason(scene, tl, elapsedMs, excludeTokens);
      if (runReason) this.startRun(scene, runReason, nowMs, tl);
      return;
    }

    // Case B1: All layers of Board 1 revealed (and its animation has had time to play)
    // and a queued Companion Board 2 is waiting
    if (
      !scene.isBuilding &&
      this.queuedCompanion &&
      !this.companionActivated &&
      this.revealedIdx + 1 === totalLayers
    ) {
      if (this.currentRunStarted && nowMs - this.runStartedAt < RUN_SHOWCASE_MS) return;
      const globalCompIdx = this.completedStepsBeforeCurrent + totalLayers;
      const companionFallbackRatio =
        this.attachRatio + ((0.86 - this.attachRatio) * globalCompIdx) / totalSteps;
      const compFirstLayer = this.queuedCompanion.layers[0];
      let compReason: RevealReason | null = null;

      if (tl.isGenerating) {
        const minCompKeywordSec = globalCompIdx * Math.max(3.4, 15 / totalSteps);
        const compFallbackSec = globalCompIdx * Math.max(4.5, 22 / totalSteps);
        if (
          compFirstLayer &&
          tl.fullTranscript.length > 0 &&
          tl.playedSec - this.attachPlayedSec >= minCompKeywordSec
        ) {
          const effectiveHeardChar = tl.heardCharIdx;
          const matchChar = findLayerCueCharIndex(
            tl.fullTranscript,
            this.lastRevealCharIdx,
            compFirstLayer,
            excludeTokens,
          );
          if (matchChar !== null && matchChar <= effectiveHeardChar + 12) {
            compReason = 'keyword';
          }
        }
        if (!compReason && tl.playing && tl.playedSec - this.attachPlayedSec >= compFallbackSec) {
          compReason = 'milestone';
        }
      } else {
        const minStepGapRatio = Math.max(
          0.11,
          (0.86 - this.attachRatio) / (totalSteps * 1.45),
        );
        const minCompRatio = Math.min(
          companionFallbackRatio,
          this.lastRevealRatio + minStepGapRatio,
        );
        if (compFirstLayer && tl.fullTranscript.length > 0) {
          const matchChar = findLayerCueCharIndex(
            tl.fullTranscript,
            this.lastRevealCharIdx,
            compFirstLayer,
            excludeTokens,
          );
          if (matchChar !== null) {
            const leadRatio =
              Math.max(0, matchChar - 16) / Math.max(1, tl.fullTranscript.length);
            const keywordRatio = Math.max(
              minCompRatio,
              Math.min(companionFallbackRatio, leadRatio),
            );
            if (tl.ratio >= keywordRatio) {
              compReason = 'keyword';
            }
          }
        }
        if (!compReason && tl.ratio >= companionFallbackRatio) {
          compReason = 'milestone';
        }
      }

      if (compReason) {
        this.activateCompanionBoard(compReason, nowMs, tl);
      }
      return;
    }
  }

  /** Character index the student has actually heard so far (exact, from LiveSession). */
  private heardCharIndex(tl: LivePlaybackTimeline): number {
    return tl.heardCharIdx;
  }

  /**
   * Decides whether the fully drawn board should start its run animation now.
   * Unlike layer reveals this does NOT wait for the audio stream to finish
   * generating: Gemini Live streams roughly in real time, so "generation done"
   * only happens a few seconds before the tutor stops talking.
   */
  private getRunCueReason(
    scene: SyncScene,
    tl: LivePlaybackTimeline,
    elapsedMs: number,
    excludeTokens?: Set<string>,
  ): RevealReason | null {
    if (elapsedMs < RUN_MIN_GAP_MS) return null;

    // 1) The tutor is talking about the motion right now.
    if (tl.fullTranscript.length > 0) {
      const heard = this.heardCharIndex(tl);
      const recentSlice = tl.fullTranscript.slice(
        Math.max(0, heard - 120),
        Math.min(tl.fullTranscript.length, heard + 40),
      );
      const runTokensAll = tokenizeSyncText(
        [...(scene.runSyncKeywords ?? []), scene.runSpeakCue ?? ''].join(' '),
      );
      const runTokens =
        excludeTokens && excludeTokens.size > 0
          ? runTokensAll.filter((t) => !excludeTokens.has(t))
          : runTokensAll;
      if (
        runTokens.length > 0 &&
        countTokenMatches(tokenizeSyncText(recentSlice), runTokens) >= 1
      ) {
        return 'keyword';
      }
    }

    // 2) The finished board has been on screen long enough — animate it while
    //    the tutor is still explaining instead of leaving it static.
    if (tl.playing && elapsedMs >= RUN_DWELL_MS) return 'milestone';

    // 3) The turn is wrapping up.
    if (!tl.isGenerating) {
      const remainingSec = Math.max(0, tl.totalSec - tl.playedSec);
      if (tl.ratio >= 0.84 || (tl.totalSec > 4 && remainingSec <= 2.4)) return 'milestone';
    }
    return null;
  }

  private startRun(
    scene: SyncScene,
    reason: RevealReason,
    nowMs: number,
    tl?: LivePlaybackTimeline,
  ) {
    this.currentRunStarted = true;
    this.runStartedAt = nowMs;
    this.lastRevealAt = nowMs;
    if (tl) {
      this.lastRevealRatio = tl.ratio;
      this.lastRevealCharIdx = Math.max(this.lastRevealCharIdx, this.heardCharIndex(tl));
    }
    this.cb.onRevealStep(scene.id, 'run', reason);
    // Keep pacing only if a companion board still has to come in after this one.
    if (!this.queuedCompanion || this.companionActivated) {
      this.revealedIdx = scene.layers.length;
      this.runUnlocked = true;
      this.detach();
    }
  }

  onStreamText(accumulatedText: string, _meta: { isActive: boolean }) {
    this.lastStreamedText = accumulatedText;
    if (!this.trackedSceneId || !this.scene || this.runUnlocked) return;

    if (this.mode === 'voice') {
      this.tickAudioSync();
      return;
    }
    this.tickTextSync();
  }

  tickTextSync(nowMs = Date.now()) {
    if (
      !this.trackedSceneId ||
      !this.scene ||
      this.runUnlocked ||
      this.mode !== 'text' ||
      this.revealedIdx < 0
    ) {
      return;
    }

    const scene = this.scene;
    const elapsedMs = nowMs - this.lastRevealAt;

    if (this.revealedIdx + 1 < scene.layers.length) {
      const nextLayer = scene.layers[this.revealedIdx + 1];
      if (!nextLayer || !nextLayer.ready) return;

      const recent = this.lastStreamedText.slice(-240);
      const excludeTokens = this.getSharedTopicTokens();
      const hasKeyword =
        recent.length > 0 && matchLayerKeywords(recent, nextLayer, excludeTokens) >= 1;
      let reason: RevealReason | null = null;
      if (hasKeyword && elapsedMs >= 1600) {
        reason = 'keyword';
      } else if (elapsedMs >= 2400) {
        reason = 'milestone';
      }

      if (reason) {
        this.revealedIdx += 1;
        this.lastRevealAt = nowMs;
        this.cb.onRevealStep(scene.id, nextLayer.id, reason);
      }
      return;
    }

    // Play this board's animation first, then hand over to the companion board.
    if (scene.hasRun && !this.currentRunStarted) {
      if (elapsedMs >= 1800) this.startRun(scene, 'milestone', nowMs);
      return;
    }

    if (
      !scene.isBuilding &&
      this.queuedCompanion &&
      !this.companionActivated &&
      elapsedMs >= 1800 &&
      (!this.currentRunStarted || nowMs - this.runStartedAt >= RUN_SHOWCASE_TEXT_MS)
    ) {
      this.activateCompanionBoard('milestone', nowMs);
    }
  }

  onExplicitStep(sceneId: string, stepId: string) {
    if (this.trackedSceneId !== sceneId || !this.scene) return;
    if (stepId === 'run') {
      this.currentRunStarted = true;
      this.runUnlocked = true;
      this.revealedIdx = this.scene.layers.length;
      this.detach();
      return;
    }
    const idx = this.scene.layers.findIndex((l) => l.id === stepId);
    if (idx >= 0) {
      const tl = this.mode === 'voice' ? this.cb.getAudioTimeline?.() : undefined;
      this.revealedIdx = idx;
      this.lastRevealAt = Date.now();
      if (tl?.playing) {
        this.lastRevealRatio = tl.ratio;
        this.lastRevealCharIdx = Math.max(this.lastRevealCharIdx, tl.heardCharIdx);
      }
    }
  }

  onTurnFinished(sourceMode?: 'voice' | 'text') {
    if (!this.trackedSceneId) return;
    if (sourceMode && sourceMode !== this.mode) return;
    if (this.mode === 'voice') {
      const tl = this.cb.getAudioTimeline?.();
      const hasStartedAudio =
        this.audioEverPlayed ||
        Boolean(tl && (tl.playedSec > 0 || tl.totalSec > 0 || tl.fullTranscript.length > 0));
      if (!hasStartedAudio) return;
    }
    this.turnFinishedPending = true;
    if (this.scene && !this.scene.isBuilding) {
      this.startFinishCascade();
    }
  }

  unlockScene(sceneId?: string) {
    if (sceneId && this.trackedSceneId !== sceneId) return;
    this.detach();
  }

  destroy() {
    this.detach();
  }

  private startFinishCascade() {
    if (this.cascadeTimer !== undefined || !this.scene || !this.trackedSceneId) return;
    if (this.syncTickTimer !== undefined) {
      clearInterval(this.syncTickTimer);
      this.syncTickTimer = undefined;
    }

    const stepNext = () => {
      this.cascadeTimer = undefined;
      if (!this.scene || !this.trackedSceneId) return;

      // Tutor is done: release the chalk timeline so it plays its remaining beats
      // naturally (ungated) instead of skipping ahead every 750 ms.
      if (this.scene.isTimeline && !this.queuedCompanion) {
        this.detach();
        return;
      }

      if (this.revealedIdx + 1 < this.scene.layers.length) {
        this.revealedIdx += 1;
        const layer = this.scene.layers[this.revealedIdx];
        this.cb.onRevealStep(this.scene.id, layer.id, 'finish');
        this.cascadeTimer = setTimeout(stepNext, 750);
        return;
      }

      const companionPending = Boolean(this.queuedCompanion && !this.companionActivated);

      // Animate this board before moving on, so its run is not played off-screen.
      if (this.scene.hasRun && !this.currentRunStarted) {
        this.currentRunStarted = true;
        this.runStartedAt = Date.now();
        this.cb.onRevealStep(this.scene.id, 'run', 'finish');
        if (companionPending) {
          this.cascadeTimer = setTimeout(stepNext, RUN_SHOWCASE_TEXT_MS);
          return;
        }
      }

      if (companionPending) {
        this.activateCompanionBoard('finish', Date.now());
        this.cascadeTimer = setTimeout(stepNext, 750);
        return;
      }

      this.runUnlocked = true;
      this.revealedIdx = this.scene.layers.length;
      this.detach();
    };

    this.cascadeTimer = setTimeout(stepNext, 750);
  }

  private clearTimers() {
    if (this.cascadeTimer !== undefined) {
      clearTimeout(this.cascadeTimer);
      this.cascadeTimer = undefined;
    }
    if (this.syncTickTimer !== undefined) {
      clearInterval(this.syncTickTimer);
      this.syncTickTimer = undefined;
    }
    if (this.textPaceTimer !== undefined) {
      clearInterval(this.textPaceTimer);
      this.textPaceTimer = undefined;
    }
  }

  private detach() {
    this.clearTimers();
    if (this.trackedSceneId === null) return;
    this.trackedSceneId = null;
    this.scene = null;
    this.queuedCompanion = null;
    this.queuedCompanionSync = null;
    this.companionActivated = false;
    this.completedStepsBeforeCurrent = 0;
    this.totalStoryboardSteps = 0;
    this.turnFinishedPending = false;
    this.audioEverPlayed = false;
    this.cb.onSyncStateChange(null);
  }
}

/**
 * Closed-loop Shared Blackboard + Multi-Model Sync Orchestrator.
 *
 * Bridges:
 *  - Live Voice (`gemini-4-live` via `LiveSession`)
 *  - Text Chat (`gemini-4-neon` / `gemini-4-hydrogen` / `gemini-4-argon` via `/api/chat`)
 *  - Visual Director (`gemini-4-hydrogen` via `/api/visual` — live NDJSON whiteboard, structured, simulation)
 *  - Deep Reasoner (`gemini-4-neon` via `/api/reason`)
 *  - Infinite Vertically Scrollable Whiteboard (`scenes[]`, per-scene maps, `BoardManifest`, `SpotlightState`)
 */
import { isScratchBoardId, makeScratchBoard } from '../shared/scratchBoard';
import { FunctionResponseScheduling, type Content } from '@google/genai';
import { useSyncExternalStore } from 'react';
import {
  confirmVoiceLanguageFromTeacher,
  detectExplicitLanguageSwitch,
  detectInitialLanguage,
  isValidConversationLanguage,
  resolveLanguagePolicy,
} from '../live/languageLock';
import { LiveSession, type SessionStatus } from '../live/LiveSession';
import {
  CHAT_MODELS,
  LIVE_MODEL,
  LIVE_VOICES,
  MIC_SENSITIVITIES,
  extractBoardManifest,
  type BoardDrawCommand,
  type BoardManifest,
  type ChalkVisualScene,
  type ChatAttachment,
  type ChatMessage,
  type ChatModelId,
  type ChatRequest,
  type ChatStreamEvent,
  type ConversationLanguageId,
  type DrawColor,
  type ImageResponse,
  type LiveVoiceId,
  type LockedLanguage,
  type MicSensitivity,
  type ModelActivityState,
  type PreferredVisualMode,
  type ReasonResponse,
  type SceneEditTransition,
  type SpotlightState,
  type StudentPointEvent,
  type SyncEventLogItem,
  type VisualBoardScene,
  type VisualEditRequest,
  type VisualEditResponse,
  type VisualRequest,
  type VisualStreamEvent,
  type VisualVerifyRequest,
  type VisualVerifyResponse,
  type StudentMotionResponse,
  type StudentMotionSpec,
  type WhiteboardLayer,
  type WhiteboardVisualScene,
  type BoardAttention,
  type BoardPrep,
  type BoardAttentionItem,
  type ExampleCard,
  type ExampleExtractRequest,
  type ExampleExtractResponse,
  type SpokenTextRequest,
  type SpokenTextResponse,
  type SavedSession,
  type SavedSessionSummary,
  exampleCardMarkdown,
} from '../shared/types';
import { TranscriptWatcher } from './transcriptWatcher';
import { VoiceSyncConductor } from './VoiceSyncConductor';
import { BoardWalkthrough, type WalkthroughStep } from './BoardWalkthrough';
import { describeBoardForTutor } from './boardFacts';
import { hasSpokenNumbers, spokenNumbersToDigits } from '../shared/spokenNumbers';
import { studentSketchStore } from './studentSketchStore';
import { lastWhiteboardHitBoxes } from '../board/DrawCommandEngine';
import { describeElementBoxes, findLayoutIssues, renderBoardForReview } from '../board/boardReview';
import {
  BOARD_HOLD_STEP_ID,
  ACTIVE_VISUAL_MODE,
  chooseVisualMode,
  type ConcreteVisualMode,
} from '../shared/visualMode';

/**
 * Board tools whose visual effect must land when the tutor SAYS the words that go
 * with them. The model emits the call while generating, seconds before that audio
 * plays, so these wait for playback to catch up.
 */
/**
 * Moves changed top-level chalk elements (without their own keyframes/motions) to
 * the end of the timeline, staggered, so an edit is drawn in front of the student.
 */
function redrawChangedChalkElements(
  scene: ChalkVisualScene,
  before: VisualBoardScene,
  changedIds: string[],
): ChalkVisualScene {
  if (changedIds.length === 0) return scene;
  const changed = new Set(changedIds);
  const baseEnd = before.kind === 'chalk_scene' ? before.durationMs : scene.durationMs;
  let cursor = baseEnd + 150;
  let end = baseEnd;
  const elements = scene.elements.map((el) => {
    if (!changed.has(el.id) || el.keyframes || (el.motions && el.motions.length > 0)) return el;
    const duration = Math.min(Math.max(el.duration ?? 500, 300), 900);
    const moved = { ...el, start: cursor, duration, effects: undefined };
    cursor += 140;
    end = Math.max(end, moved.start + duration);
    return moved;
  });
  return end > baseEnd ? { ...scene, elements, durationMs: end + 400 } : scene;
}

/** A streamed chalk board is ready to narrate once its steps are known. */
function isChalkFirstStepReady(scene: ChalkVisualScene): boolean {
  // Steps are known and drawing has begun: the rest of part 1 streams in (~0.4 s
  // per element) while the tutor's first sentence is still being spoken.
  return scene.steps.length > 0 && scene.elements.length > 0;
}

/**
 * Follow-ups are usually about the drawing on screen: answer about IT, and own a
 * wrong drawing (fix it) instead of inventing reasons why it is right.
 */
const BOARD_GROUNDING_RULE =
  'BOARD-GROUNDED ANSWER: the student is most likely asking about the drawing on screen. Look at the latest board image and the BoardFacts, and answer about THIS drawing specifically (name its exact parts: "the middle row", "the cell at the centre"). ' +
  'If the student asks you to move, animate or experiment with something THEY drew (StudentDrawing), call animate_student_drawing so THEIR shapes move; never draw a substitute. Do exactly what they asked, on the object they named. ' +
  'If the student says something on the board looks wrong, CHECK it against the facts (e.g. is that cell centre inside the triangle?). If the drawing is wrong, say so plainly ("you are right, the drawing is wrong here"), call edit_visual_board with a precise fix, and explain using the corrected drawing. Never invent reasons to defend a wrong drawing.';
const SHORT_QUESTION_PACING =
  'Answer the question directly and precisely in 3–6 natural sentences, tied to the drawing, with one tiny concrete example if it helps; then ask ONE short question to check understanding.';

/** Spoken characters before a board tool call that count as an introduction. */
const INTRO_SPOKEN_MIN_CHARS = 60;
/** While a voice board is being made, the first spoken bridge comes after this much quiet … */
const PREP_FIRST_BRIDGE_MS = 3500;
/** … the next ones after this much more quiet, at most PREP_BRIDGE_ASKS.length in all. */
const PREP_NEXT_BRIDGE_MS = 4500;
/**
 * What the tutor adds each time it goes quiet while the board is still being
 * made: more context, never the explanation (that comes with the drawing).
 */
const PREP_BRIDGE_ASKS: Array<(topic: string) => string> = [
  (topic) =>
    `Add ONE more useful piece of context in 2 natural sentences: another real-life place where "${topic}" shows up, or why people needed it in the first place.`,
  // Not "what the drawing will show": the tutor cannot see the board yet and
  // would guess wrong.
  (topic) =>
    `In 1–2 sentences, link "${topic}" to something the student already knows or uses every day.`,
  () => 'Say ONE short sentence that the drawing is almost ready.',
];
/** A pause in the tutor's voice this long (the student quiet meanwhile) is logged. */
const SILENT_GAP_LOG_MS = 3000;

const SPEECH_SYNCED_TOOLS = new Set([
  'spotlight_element',
  'set_board_step',
  'set_simulation_param',
  'add_to_current_board',
  'focus_board',
  'edit_visual_board',
  'animate_student_drawing',
]);

/** Tools that draw or change something on a board. */
const BOARD_CHANGING_TOOLS = new Set([
  'create_visual_board',
  'animate_visual',
  'add_to_current_board',
  'edit_visual_board',
  'set_simulation_param',
  'animate_student_drawing',
  'show_example',
]);

const EXAMPLE_CUE_RE =
  /(\b(for example|for instance|e\.g\.|suppose|let'?s say|say we have|imagine we have|take the|if we pick|if we choose|plug in)\b|مثلا|مثلاً|مثال|نفترض|لنفترض|افترض|على سبيل المثال|خلينا نقول|لو أخذنا|لو اخترنا|إذا اخترنا|إذا أخذنا|تخيل)/i;
const SPOKEN_MATH_RE =
  /(\d|squared|cubed|times|plus|minus|divided|equals|تربيع|تكعيب|يساوي|تساوي|ضرب|زائد|ناقص|إكس|واي)/i;

/** Plain text for places that do not render LaTeX (board titles). */
function plainMath(s: string): string {
  return s
    .replace(/\\cdot|\\times/g, '·')
    .replace(/\^\{?2\}?/g, '²')
    .replace(/\^\{?3\}?/g, '³')
    .replace(/\\(left|right)/g, '')
    .replace(/[$\\{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cheap check before asking the model: does this spoken turn hold a concrete example? */
function looksLikeSpokenExample(text: string): boolean {
  if (text.length < 60) return false;
  return EXAMPLE_CUE_RE.test(text) && SPOKEN_MATH_RE.test(text);
}

export interface OrchestratorSnapshot {
  scenes: VisualBoardScene[];
  activeScene: VisualBoardScene | null;
  activeSceneId: string | null;
  currentStepId: string;
  params: Record<string, number>;
  spotlight: SpotlightState;
  paused: boolean;
  stepBySceneId: Record<string, string>;
  paramsBySceneId: Record<string, Record<string, number>>;
  pausedBySceneId: Record<string, boolean>;
  spotlightSceneId: string | null;
  scrollToSceneId: { id: string; nonce: number } | null;
  voiceSyncedSceneId: string | null;
  editTransitionBySceneId: Record<string, SceneEditTransition>;
  loadingVisualMessage?: string;
  loadingVisualProgress?: number;
  loadingSketchParts: string[];
  messages: ChatMessage[];
  activity: ModelActivityState;
  syncLog: SyncEventLogItem[];
  liveStatus: SessionStatus;
  liveError?: string;
  micMuted: boolean;
  teacherSpeaking: boolean;
  studentSpeaking: boolean;
  liveTeacherTranscript: string;
  liveStudentTranscript: string;
  selectedVoice: LiveVoiceId;
  selectedChatModel: ChatModelId;
  micSensitivity: MicSensitivity;
  languagePreference: ConversationLanguageId;
  lockedLanguage: LockedLanguage | null;
  autoVisualInChat: boolean;
  voiceReplyInChat: boolean;
  preferredVisualMode: PreferredVisualMode;
  uiTheme: 'dark' | 'light';
  sendVisualSnapshots: boolean;
  /** Parts of a board the student selected or circled for their next question. */
  boardAttention: BoardAttention | null;
  /** A board being made right now (shown on it while the tutor waits). */
  boardPrep: BoardPrep | null;
  /** The session being worked on (saved on the server as it changes). */
  sessionId: string;
  /** Its topic: the first board's title, else the first question. */
  sessionTitle: string;
  /** Saved sessions, newest first. */
  savedSessions: SavedSessionSummary[];
}

const STORAGE_KEYS = {
  voice: 'tutor_selected_voice',
  chatModel: 'tutor_selected_chat_model',
  micSensitivity: 'tutor_mic_sensitivity',
  autoVisual: 'tutor_auto_visual',
  voiceReply: 'tutor_voice_reply',
  visualMode: 'tutor_visual_mode',
  uiTheme: 'tutor_ui_theme',
  snapshots: 'tutor_send_snapshots',
  language: 'tutor_conversation_language',
  /** Last language a session was locked to (Auto mode's starting hint). */
  lastLanguage: 'tutor_last_language',
  /** The session open last, reopened on the next visit. */
  currentSession: 'tutor_current_session',
} as const;

/** Snapshot fields that belong to a saved session: a change to one schedules a save. */
const SESSION_FIELDS = ['messages', 'scenes', 'activeSceneId', 'stepBySceneId', 'paramsBySceneId'] as const;
const NEW_SESSION_TITLE = 'New session';
/** Save this long after the last change, but never later than the max wait. */
const SESSION_SAVE_DEBOUNCE_MS = 1200;
const SESSION_SAVE_MAX_WAIT_MS = 8000;

/** Shortens to about `max` characters at a word boundary. */
function shortTitle(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, '')}…`;
}

const VALID_VOICES = new Set<string>(LIVE_VOICES.map((v) => v.id));
const VALID_CHAT_MODELS = new Set<string>(CHAT_MODELS);
const VALID_MIC_SENSITIVITIES = new Set<string>(MIC_SENSITIVITIES);
const VALID_DRAW_COLORS = new Set<DrawColor>(['sky', 'amber', 'emerald', 'rose', 'slate', 'white']);
const MIN_SPOTLIGHT_DWELL_MS = 3500;

let idCounter = 0;
function makeId(prefix: string): string {
  idCounter += 1;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore storage quota / private mode */
  }
}

const VALID_VISUAL_MODES = new Set<PreferredVisualMode>([
  'auto',
  'whiteboard',
  'chalk_scene',
  'structured',
  'simulation',
]);

function coercePreferredVisualMode(value: unknown): PreferredVisualMode {
  void value; // one board mode for now, whatever was saved
  return ACTIVE_VISUAL_MODE;
}

function coerceDrawColor(value: unknown, fallback: DrawColor = 'amber'): DrawColor {
  if (typeof value === 'string' && VALID_DRAW_COLORS.has(value as DrawColor)) {
    return value as DrawColor;
  }
  return fallback;
}

function finiteOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function detectLanguageHint(text: string): string | null {
  return detectExplicitLanguageSwitch(text) ?? detectInitialLanguage(text);
}

/** A graph on the board: maps its own units (e.g. pixel grid 0..8) to board coordinates. */
interface AxesFrame {
  id: string;
  toX: (v: number) => number;
  toY: (v: number) => number;
  /** Board units per one graph unit. */
  unitW: number;
  unitH: number;
}

function axesFramesOf(scene: WhiteboardVisualScene): Map<string, AxesFrame> {
  const out = new Map<string, AxesFrame>();
  for (const layer of scene.layers) {
    for (const c of layer.commands) {
      if (c.op !== 'axes') continue;
      const xMin = Number.isFinite(c.xMin) ? c.xMin : -5;
      const xMax = Number.isFinite(c.xMax) && c.xMax > xMin ? c.xMax : xMin + 10;
      const yMin = Number.isFinite(c.yMin) ? c.yMin : -2;
      const yMax = Number.isFinite(c.yMax) && c.yMax > yMin ? c.yMax : yMin + 10;
      out.set(c.id, {
        id: c.id,
        toX: (v) => c.x + ((v - xMin) / (xMax - xMin)) * c.w,
        toY: (v) => c.y + c.h - ((v - yMin) / (yMax - yMin)) * c.h,
        unitW: c.w / (xMax - xMin),
        unitH: c.h / (yMax - yMin),
      });
    }
  }
  return out;
}

/**
 * One added command, or several for `pixels` (one solid square per cell).
 * Shapes and pixels may be given in a graph's own units with `axesId`.
 */
function normalizeAddedCommand(
  raw: unknown,
  idx: number,
  axes: Map<string, AxesFrame> = new Map(),
): BoardDrawCommand | BoardDrawCommand[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const op = typeof obj.op === 'string' ? obj.op : 'callout';
  const id =
    typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : makeId(`cmd-${idx}`);
  const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined;
  const color = coerceDrawColor(obj.color, 'amber');
  const frame =
    typeof obj.axesId === 'string' && obj.axesId.trim()
      ? axes.get(obj.axesId.trim()) ?? (axes.size === 1 ? [...axes.values()][0] : undefined)
      : undefined;

  switch (op) {
    case 'pixels': {
      // Solid squares on a grid: cells are [x, y] of each pixel's lower-left
      // corner in the graph's units (pixel (3,2) covers 3..4 × 2..3).
      const f = frame ?? (axes.size === 1 ? [...axes.values()][0] : undefined);
      const size = Math.max(0.05, finiteOr(obj.cellSize, 1));
      const cells = Array.isArray(obj.cells)
        ? obj.cells
            .filter((c): c is [unknown, unknown] => Array.isArray(c) && c.length >= 2)
            .map(([cx, cy]): [number, number] => [finiteOr(cx, NaN), finiteOr(cy, NaN)])
            .filter(([cx, cy]) => Number.isFinite(cx) && Number.isFinite(cy))
            .slice(0, 80)
        : [];
      if (!cells.length) return null;
      const name = label ?? 'pixel';
      return cells.map(([gx, gy], k): BoardDrawCommand => ({
        op: 'shape',
        id: `${id}-${k}`,
        label: `${name} (${gx},${gy})`,
        kind: 'rect',
        x: f ? f.toX(gx + size / 2) : gx,
        y: f ? f.toY(gy + size / 2) : gy,
        w: f ? Math.max(4, size * f.unitW - 2) : 24,
        h: f ? Math.max(4, size * f.unitH - 2) : 24,
        filled: true,
        color,
        drawMs: 120,
      }));
    }
    case 'annotate': {
      const targetId = typeof obj.targetId === 'string' ? obj.targetId.trim() : '';
      if (!targetId) return null;
      const style =
        obj.style === 'circle' || obj.style === 'underline' || obj.style === 'box'
          ? obj.style
          : 'circle';
      return {
        op: 'annotate',
        id,
        label,
        targetId,
        style,
        note: typeof obj.note === 'string' ? obj.note.trim() : undefined,
        color,
      };
    }
    case 'callout':
      return {
        op: 'callout',
        id,
        label,
        x: finiteOr(obj.x, 480),
        y: finiteOr(obj.y, 120),
        text: typeof obj.text === 'string' && obj.text.trim() ? obj.text.trim() : label || 'Note',
        targetX: obj.targetX !== undefined ? finiteOr(obj.targetX, 480) : undefined,
        targetY: obj.targetY !== undefined ? finiteOr(obj.targetY, 220) : undefined,
        color,
      };
    case 'vector':
      return {
        op: 'vector',
        id,
        label,
        x1: finiteOr(obj.x1, 300),
        y1: finiteOr(obj.y1, 270),
        x2: finiteOr(obj.x2, 460),
        y2: finiteOr(obj.y2, 270),
        text: typeof obj.text === 'string' ? obj.text : undefined,
        color,
      };
    case 'tangent':
      return {
        op: 'tangent',
        id,
        label,
        axesId: typeof obj.axesId === 'string' && obj.axesId.trim() ? obj.axesId.trim() : 'axes-1',
        curveExpr: typeof obj.curveExpr === 'string' && obj.curveExpr.trim() ? obj.curveExpr.trim() : 'x^2',
        atX: finiteOr(obj.atX, 1),
        color,
      };
    case 'curve': {
      const pts = Array.isArray(obj.points)
        ? obj.points
            .filter((p): p is [unknown, unknown] => Array.isArray(p) && p.length >= 2)
            .map(([px, py]): [number, number] => [finiteOr(px, 0), finiteOr(py, 0)])
        : undefined;
      return {
        op: 'curve',
        id,
        label,
        axesId: typeof obj.axesId === 'string' && obj.axesId.trim() ? obj.axesId.trim() : 'axes-1',
        expr: typeof obj.expr === 'string' ? obj.expr : undefined,
        points: pts,
        color,
      };
    }
    case 'path': {
      const pts = Array.isArray(obj.points)
        ? obj.points
            .filter((p): p is [unknown, unknown] => Array.isArray(p) && p.length >= 2)
            .map(([px, py]): [number, number] => [finiteOr(px, 0), finiteOr(py, 0)])
        : [];
      if (pts.length < 2) return null;
      return {
        op: 'path',
        id,
        label,
        points: pts,
        arrowEnd: Boolean(obj.arrowEnd ?? true),
        color,
      };
    }
    case 'equation':
      return {
        op: 'equation',
        id,
        label,
        x: finiteOr(obj.x, 480),
        y: finiteOr(obj.y, 90),
        text: typeof obj.text === 'string' && obj.text.trim() ? obj.text.trim() : 'y = f(x)',
        color,
      };
    case 'shape': {
      const validKinds = new Set([
        'circle', 'ellipse', 'rect', 'pill', 'battery', 'bulb', 'switch',
        'resistor', 'capacitor', 'lens', 'gear', 'wave', 'tank', 'piston',
      ]);
      const kind =
        typeof obj.kind === 'string' && validKinds.has(obj.kind)
          ? (obj.kind as Extract<BoardDrawCommand, { op: 'shape' }>['kind'])
          : 'pill';
      const text = typeof obj.text === 'string' && obj.text.trim() ? obj.text.trim() : undefined;
      const subtext =
        typeof obj.subtext === 'string' && obj.subtext.trim() ? obj.subtext.trim() : undefined;
      const filled = obj.filled === true;
      const sized = obj.w !== undefined || obj.h !== undefined || obj.r !== undefined;
      // An empty card with no text and no size is noise; a sized or filled
      // shape (a pixel, a marker, a region) is a real drawing.
      if (
        (kind === 'rect' || kind === 'pill' || kind === 'circle' || kind === 'ellipse') &&
        !text &&
        !subtext &&
        !filled &&
        !sized
      ) {
        return null;
      }
      // With axesId, x/y is the centre and w/h/r the size in the graph's own units.
      const x = finiteOr(obj.x, 480);
      const y = finiteOr(obj.y, 270);
      return {
        op: 'shape',
        id,
        label,
        kind,
        x: frame ? frame.toX(x) : x,
        y: frame ? frame.toY(y) : y,
        w: frame && obj.w !== undefined ? finiteOr(obj.w, 1) * frame.unitW : finiteOr(obj.w, 120),
        h: frame && obj.h !== undefined ? finiteOr(obj.h, 1) * frame.unitH : finiteOr(obj.h, 48),
        r: frame && obj.r !== undefined ? finiteOr(obj.r, 0.5) * frame.unitW : finiteOr(obj.r, 24),
        text,
        subtext,
        filled: filled || undefined,
        color,
      };
    }
    default:
      return null;
  }
}

export class SyncOrchestrator {
  private snapshot: OrchestratorSnapshot;
  private listeners = new Set<() => void>();
  private liveSession: LiveSession;
  private transcriptWatcher: TranscriptWatcher;
  private voiceSyncConductor: VoiceSyncConductor;
  /** Drives the tutor through a new voice board one step per turn. */
  private walkthrough: BoardWalkthrough;
  /** Voice boards kept blank (or at step 1) until the walkthrough reveals each step. */
  private heldSceneIds = new Set<string>();
  /** Companion boards that arrived with a held board, walked through after it. */
  private heldCompanionBySceneId = new Map<string, WhiteboardVisualScene>();

  private captureSnapshotFn?: () => Promise<string | null>;
  private snapshotTimer?: ReturnType<typeof setTimeout>;
  private paramSyncTimer?: ReturnType<typeof setTimeout>;
  private silentToolWatchdog?: ReturnType<typeof setTimeout>;
  private lastInstantSnapshotAt = 0;
  /**
   * Which channels (voice tutor / chat reasoner) edited each board since the
   * student last typed or spoke. Both channels receive the same message, so both
   * may ask for the same edit; only the first one runs.
   */
  private boardEditsSinceInput = new Map<string, 'voice' | 'chat'>();
  /** The student's drawing was already animated for the current student input (voice + chat both react). */
  private studentMotionSinceInput: 'voice' | 'chat' | null = null;
  /** Fact-check corrections not yet mentioned to the tutor, by scene id. */
  private boardCorrectionNotes = new Map<string, string>();
  /** Boards already sent for a background fact-check. */
  private verifiedSceneIds = new Set<string>();
  private pendingBoardSnapshot = false;
  private pendingSilentBoardSync: string | null = null;
  private visualProgressTimer?: ReturnType<typeof setInterval>;
  private chatAbort?: AbortController;
  private visualAbort?: AbortController;

  private previousInteractionId?: string;
  private interactionModel?: ChatModelId;
  private pendingVoiceSceneId?: string;
  private lastVoiceAssistantMsgId?: string;
  /** When the current tutor voice turn started (for "did it show this turn?"). */
  private teacherTurnStartedAt = 0;
  /** Last time the tutor drew/changed something on a board, or showed an example. */
  private lastBoardToolAt = 0;
  private lastExampleShownAt = 0;
  private exampleAbort?: AbortController;
  /** Board reviews in flight, by scene id (the walkthrough can wait for one). */
  private boardReviews = new Map<string, Promise<void>>();
  /** Layout problems measured on each new board before its review (overlaps, cut-off parts). */
  private measuredLayoutIssues = new Map<string, number>();
  /** Sync Trace entries waiting to be written to the server log. */
  private traceOut: Pick<SyncEventLogItem, 'timestamp' | 'lane' | 'label' | 'detail'>[] = [];
  private traceTimer?: ReturnType<typeof setTimeout>;
  /** Tells this page's lines apart in the server log. */
  private readonly tracePage = makeId('page');
  /** Keeps the tutor talking while a voice board is being made. */
  private prepBridgeTimer?: ReturnType<typeof setInterval>;
  /** When the tutor's audio last finished playing (0 once it speaks again). */
  private tutorAudioEndedAt = 0;
  private lastStudentSpeechAt = 0;
  private studentLanguageHint: string | null = null;
  private pendingVoiceLanguageCandidate: LockedLanguage | null = null;
  private hasStudentSpokenInSession = false;
  private scrollNonce = 0;
  private editTransitionNonce = 0;
  private activeChatStreamText = '';
  private activeChatStreamDone = false;
  private lastSpotlightAt = 0;
  private spotlightDwellTimer?: ReturnType<typeof setTimeout>;
  private spotlightClearTimer?: ReturnType<typeof setTimeout>;
  private pendingSpotlight: {
    sceneId: string;
    spotlight: NonNullable<SpotlightState>;
    ttlMs?: number;
  } | null = null;

  constructor() {
    const savedVoice = readStorage(STORAGE_KEYS.voice);
    const selectedVoice: LiveVoiceId =
      savedVoice && VALID_VOICES.has(savedVoice) ? (savedVoice as LiveVoiceId) : 'Charon';

    const savedModel = readStorage(STORAGE_KEYS.chatModel);
    const selectedChatModel: ChatModelId =
      savedModel && VALID_CHAT_MODELS.has(savedModel) ? (savedModel as ChatModelId) : 'gemini-4-neon';

    const savedSensitivity = readStorage(STORAGE_KEYS.micSensitivity);
    const micSensitivity: MicSensitivity =
      savedSensitivity && VALID_MIC_SENSITIVITIES.has(savedSensitivity)
        ? (savedSensitivity as MicSensitivity)
        : 'high';

    const savedAutoVisual = readStorage(STORAGE_KEYS.autoVisual);
    const autoVisualInChat = savedAutoVisual === null ? true : savedAutoVisual === 'true';

    const savedVoiceReply = readStorage(STORAGE_KEYS.voiceReply);
    const voiceReplyInChat = savedVoiceReply === null ? true : savedVoiceReply === 'true';

    const savedMode = readStorage(STORAGE_KEYS.visualMode);
    const preferredVisualMode: PreferredVisualMode = coercePreferredVisualMode(savedMode);

    const savedUiTheme = readStorage(STORAGE_KEYS.uiTheme);
    const uiTheme: 'dark' | 'light' = savedUiTheme === 'light' ? 'light' : 'dark';
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = uiTheme;
    }

    const savedSnapshots = readStorage(STORAGE_KEYS.snapshots);
    const sendVisualSnapshots = savedSnapshots === null ? true : savedSnapshots === 'true';

    const savedLang = readStorage(STORAGE_KEYS.language);
    const languagePreference: ConversationLanguageId =
      savedLang && isValidConversationLanguage(savedLang) ? savedLang : 'auto';
    const lockedLanguage: LockedLanguage | null =
      languagePreference === 'auto' ? null : languagePreference;
    this.studentLanguageHint = lockedLanguage;

    this.snapshot = {
      scenes: [],
      boardAttention: null,
      boardPrep: null,
      activeScene: null,
      activeSceneId: null,
      currentStepId: '',
      params: {},
      spotlight: null,
      paused: false,
      stepBySceneId: {},
      paramsBySceneId: {},
      pausedBySceneId: {},
      spotlightSceneId: null,
      scrollToSceneId: null,
      voiceSyncedSceneId: null,
      editTransitionBySceneId: {},
      loadingVisualMessage: undefined,
      loadingVisualProgress: undefined,
      loadingSketchParts: [],
      messages: [],
      activity: {
        voice: 'idle',
        visual: 'idle',
        reasoner: 'idle',
        image: 'idle',
      },
      syncLog: [],
      liveStatus: 'idle',
      liveError: undefined,
      micMuted: false,
      teacherSpeaking: false,
      studentSpeaking: false,
      liveTeacherTranscript: '',
      liveStudentTranscript: '',
      selectedVoice,
      selectedChatModel,
      micSensitivity,
      languagePreference,
      lockedLanguage,
      autoVisualInChat,
      voiceReplyInChat,
      preferredVisualMode,
      uiTheme,
      sendVisualSnapshots,
      sessionId: makeId('session'),
      sessionTitle: NEW_SESSION_TITLE,
      savedSessions: [],
    };

    this.voiceSyncConductor = new VoiceSyncConductor({
      onRevealStep: (sceneId, stepId, reason) => {
        this.applyStepSelection(sceneId, stepId, false);
        this.pushLog('board', `Voice-synced step (${reason})`, stepId);
        if (stepId !== 'run' && reason !== 'finish') {
          const scene = this.snapshot.scenes.find((s) => s.id === sceneId);
          if (scene && scene.kind === 'whiteboard') {
            const layer = scene.layers.find((l) => l.id === stepId);
            if (layer && layer.commands.length > 0) {
              const preferredIds = [
                'rot-shape-a',
                'rot-orbit',
                'rot-shape-a-prime',
                'proof-scale-step1',
                'proof-scale-step2',
                'proof-rotate-scale',
              ];
              const preferredCmd = layer.commands.find((c) => preferredIds.includes(c.id));
              const nonAxesCmd = layer.commands.find((c) => c.op !== 'axes');
              const targetCmd = preferredCmd ?? nonAxesCmd ?? layer.commands[0];
              if (targetCmd) {
                this.setBoardSpotlight(
                  sceneId,
                  {
                    elementId: targetCmd.id,
                    note: layer.label,
                    style: 'ring',
                    color: 'amber',
                    timestamp: Date.now(),
                  },
                  { immediate: true, ttlMs: 5500 },
                );
              }
            }
          }
        }
      },
      onSyncStateChange: (syncedSceneId) => {
        this.patch({ voiceSyncedSceneId: syncedSceneId });
      },
      onActivateCompanion: (companion, reason) => {
        const initParams: Record<string, number> = {};
        for (const p of companion.params ?? []) {
          initParams[p.key] = p.value;
        }
        const mergedParams = {
          ...initParams,
          ...(this.snapshot.paramsBySceneId[companion.id] ?? {}),
        };
        const firstStep = companion.layers[0]?.id ?? companion.steps[0]?.id ?? '';
        const hasComp = this.snapshot.scenes.some((s) => s.id === companion.id);
        const nextScenes = hasComp
          ? this.snapshot.scenes.map((s) => (s.id === companion.id ? companion : s))
          : [...this.snapshot.scenes, companion];
        this.patch({
          scenes: nextScenes,
          activeScene: companion,
          activeSceneId: companion.id,
          currentStepId: firstStep,
          params: mergedParams,
          paused: false,
          stepBySceneId: {
            ...this.snapshot.stepBySceneId,
            [companion.id]: firstStep,
          },
          paramsBySceneId: {
            ...this.snapshot.paramsBySceneId,
            [companion.id]: mergedParams,
          },
          pausedBySceneId: {
            ...this.snapshot.pausedBySceneId,
            [companion.id]: false,
          },
          spotlight: null,
          spotlightSceneId: null,
          scrollToSceneId: { id: companion.id, nonce: ++this.scrollNonce },
        });
        this.pushLog('board', `Companion activated (${reason})`, companion.title);
      },
      getAudioTimeline: () => this.liveSession.getPlaybackTimeline(),
    });

    this.walkthrough = new BoardWalkthrough({
      sendTutorPrompt: (text) => this.liveSession.sendUserText(text),
      buildPrompt: (step, index, total) => this.buildWalkthroughPrompt(step, index, total),
      revealStep: (step) => this.revealWalkthroughStep(step),
      // Not generating, not about to answer a prompt (the context it was asked
      // for while the board was drawn), and the student is quiet. The intro's
      // audio may still be playing: part 1 then queues right behind it.
      isTutorIdle: () =>
        this.snapshot.liveStatus === 'connected' &&
        !this.snapshot.studentSpeaking &&
        (!this.liveSession.isTurnActive() || this.liveSession.isTurnStalled()) &&
        !this.liveSession.isAwaitingResponse(),
      isAudioPlaying: () => this.liveSession.isAudioPlaying(),
      onStarted: (sceneIds) => {
        this.voiceSyncConductor.unlockScene();
        // Chalk scenes only advance beat-by-beat while voice-synced.
        this.patch({ voiceSyncedSceneId: sceneIds[0] ?? null });
      },
      onFinished: (sceneIds, reason) => {
        this.releaseHeldScenes(sceneIds, reason);
        // Follow-up questions are usually about this drawing: give the tutor the
        // exact facts of what is on it (sent once the tutor stops speaking).
        this.sendSilentBoardSync(
          'The board walkthrough is over. The student\'s next questions are most likely about this drawing: answer about it specifically, using the board facts and the latest board image.',
        );
      },
      log: (label, detail) => this.pushLog('board', label, detail),
    });

    this.transcriptWatcher = new TranscriptWatcher({
      // A board still being generated counts as "existing": otherwise a slow board
      // (chalk scenes take a while) gets cancelled and restarted from scratch.
      hasExistingScenes: () => this.snapshot.scenes.length > 0 || this.isVisualRequestInFlight(),
      onNeedVisual: async ({ topic, prompt }) => {
        if (
          this.snapshot.liveStatus !== 'connected' ||
          this.snapshot.scenes.length > 0 ||
          this.isVisualRequestInFlight()
        ) {
          return;
        }
        this.pushLog('visual', 'Auto-visual from speech', topic);
        const mode = chooseVisualMode(this.snapshot.preferredVisualMode, undefined, topic, prompt);
        const scene = await this.requestVisual(topic, prompt, mode, 'live');
        if (scene && this.snapshot.liveStatus === 'connected') {
          this.sendSilentBoardSync(
            'A visual board was generated for what you are explaining. Reference these exact IDs when pointing or advancing steps.',
          );
        }
      },
    });

    this.liveSession = new LiveSession({
      onStatusChange: (status, error) => {
        const voiceActivity = this.resolveVoiceActivity(
          status,
          this.snapshot.teacherSpeaking,
          this.snapshot.micMuted,
        );
        this.patch({
          liveStatus: status,
          liveError: error,
          activity: {
            ...this.snapshot.activity,
            voice: voiceActivity,
            lastError: error ?? (status === 'connected' ? undefined : this.snapshot.activity.lastError),
          },
        });
        if (status === 'idle' || status === 'error') {
          this.transcriptWatcher.reset();
        }
      },
      onSpeakingChange: (who, speaking) => {
        if (who === 'teacher') {
          if (speaking) {
            this.clearSilentToolWatchdog();
          }
          const nextVoice = this.resolveVoiceActivity(
            this.snapshot.liveStatus,
            speaking,
            this.snapshot.micMuted,
          );
          const activeId = this.snapshot.activeSceneId;
          if (speaking && activeId && this.snapshot.pausedBySceneId[activeId]) {
            this.patch({
              teacherSpeaking: speaking,
              paused: false,
              pausedBySceneId: { ...this.snapshot.pausedBySceneId, [activeId]: false },
              activity: { ...this.snapshot.activity, voice: nextVoice },
            });
          } else {
            this.patch({
              teacherSpeaking: speaking,
              activity: { ...this.snapshot.activity, voice: nextVoice },
            });
          }
        } else {
          this.patch({ studentSpeaking: speaking });
          if (speaking) this.lastStudentSpeechAt = Date.now();
          // The student is probably asking about the board: show the tutor the
          // board as it is right now, before it answers.
          if (speaking) {
            this.boardEditsSinceInput.clear();
    this.studentMotionSinceInput = null;
            void this.sendBoardSnapshotNow('student speaking');
          }
        }
      },
      onMuteChange: (muted) => {
        const nextVoice = this.resolveVoiceActivity(
          this.snapshot.liveStatus,
          this.snapshot.teacherSpeaking,
          muted,
        );
        this.patch({
          micMuted: muted,
          activity: { ...this.snapshot.activity, voice: nextVoice },
        });
      },
      onStudentTranscript: (partial) => {
        if (partial.length >= 6) {
          this.applyStudentLanguagePolicy(partial, 'voice_partial');
        }
        this.patch({ liveStudentTranscript: partial });
      },
      onStudentTurnFinalized: (text) => {
        this.queueTrace({ timestamp: Date.now(), lane: 'voice', label: 'Student said', detail: text });
        this.hasStudentSpokenInSession = true;
        this.walkthrough.cancel('student spoke');
        this.applyStudentLanguagePolicy(text, 'voice_final');
        const msg: ChatMessage = {
          id: makeId('msg'),
          role: 'user',
          source: 'voice',
          text,
          createdAt: Date.now(),
          marks: this.attentionLabels(),
        };
        this.patch({
          liveStudentTranscript: '',
          messages: [...this.snapshot.messages, msg],
          boardAttention: null,
        });
      },
      onTeacherTurnStart: () => {
        this.teacherTurnStartedAt = Date.now();
        this.clearSilentToolWatchdog();
        this.transcriptWatcher.onTeacherSpeechStart();
        this.voiceSyncConductor.onAudioTurnStarted();
        this.walkthrough.onTutorTurnStart();
        this.patch({
          liveTeacherTranscript: '',
          activity: { ...this.snapshot.activity, activeCue: undefined },
        });
      },
      onTeacherTranscript: (delta, accumulated) => {
        this.clearSilentToolWatchdog();
        this.transcriptWatcher.onTeacherTranscript(delta);
        this.voiceSyncConductor.onStreamText(accumulated, { isActive: true });
        this.patch({ liveTeacherTranscript: accumulated.slice(-320) });
      },
      onTeacherTurnEnd: () => {
        this.transcriptWatcher.onTeacherTurnEnd();
        // Generation done (audio may still be playing): queue the next part now.
        this.walkthrough.onTutorTurnEnd();
        if (this.pendingBoardSnapshot) {
          this.pendingBoardSnapshot = false;
          this.scheduleBoardSnapshot();
        }
        if (!this.snapshot.teacherSpeaking && !this.liveSession.isTurnActive()) {
          this.flushPendingSilentBoardSync();
        }
      },
      onTeacherAudioScheduled: (startDelayMs) => {
        this.noteTutorVoiceResumed(startDelayMs);
        this.walkthrough.onTutorAudioScheduled(startDelayMs);
      },
      onTeacherAudioEnd: () => {
        this.tutorAudioEndedAt = Date.now();
        this.voiceSyncConductor.onTurnFinished('voice');
        this.walkthrough.onTutorAudioEnd();
        this.flushPendingSilentBoardSync();
      },
      onTeacherTurnFinalized: (text) => {
        this.queueTrace({ timestamp: Date.now(), lane: 'voice', label: 'Tutor said', detail: text });
        if (
          this.snapshot.languagePreference === 'auto' &&
          !this.snapshot.lockedLanguage &&
          this.hasStudentSpokenInSession
        ) {
          const confirmed = confirmVoiceLanguageFromTeacher({
            teacherText: text,
            studentCandidate: this.pendingVoiceLanguageCandidate,
            currentLocked: this.snapshot.lockedLanguage,
            preference: this.snapshot.languagePreference,
            hasStudentSpoken: this.hasStudentSpokenInSession,
          });
          if (confirmed) {
            this.pendingVoiceLanguageCandidate = null;
            this.studentLanguageHint = confirmed;
            this.patch({ lockedLanguage: confirmed });
            this.pushLog('voice', 'Language locked (voice confirmed)', confirmed);
            writeStorage(STORAGE_KEYS.lastLanguage, confirmed);
            this.liveSession.setLockedLanguage(confirmed, this.buildLiveSeedTurns(), {
              resyncSocket: true,
            });
          }
        }
        const visualSceneId = this.pendingVoiceSceneId;
        this.pendingVoiceSceneId = undefined;
        const msgId = makeId('msg');
        this.lastVoiceAssistantMsgId = msgId;
        // Shown with digits at once; polished (points, math) a moment later.
        const shown = spokenNumbersToDigits(text);
        const msg: ChatMessage = {
          id: msgId,
          role: 'assistant',
          source: 'voice',
          model: LIVE_MODEL,
          text: shown,
          createdAt: Date.now(),
          visualSceneId,
        };
        this.patch({
          liveTeacherTranscript: '',
          messages: [...this.snapshot.messages, msg],
        });
        void this.polishSpokenText(msgId, text, shown);
        void this.captureSpokenExample(text);
      },
      onInterrupted: (source) => {
        this.clearSilentToolWatchdog();
        this.walkthrough.cancel('interrupted');
        const activeId = this.snapshot.activeSceneId;
        this.patch({
          paused: true,
          pausedBySceneId: activeId
            ? { ...this.snapshot.pausedBySceneId, [activeId]: true }
            : this.snapshot.pausedBySceneId,
          teacherSpeaking: false,
        });
        this.pushLog(
          'voice',
          'Barge-in freeze',
          source === 'client_vad' ? 'Client VAD <1ms flush' : 'Server interrupted',
        );
      },
      onToolCall: async (name, args) => {
        if (this.walkthrough.isActive() && SPEECH_SYNCED_TOOLS.has(name)) {
          // Reply AT ONCE and apply the board change later, when its words are
          // heard. The model often calls the tool before speaking and waits for
          // the reply: holding the reply until speech starts deadlocks the turn.
          const turnSpoke = this.liveSession.currentTurnHasAudio();
          void this.handleLiveToolCall(name, args).catch((err) =>
            this.pushLog('voice', `Tool failed: ${name}`, String(err)),
          );
          return {
            response: {
              ok: true,
              status: 'will_appear_as_you_say_it',
              instruction: turnSpoke
                ? 'Shown on the board as the student hears that sentence. Keep explaining.'
                : 'It appears on the board as you say it. Now explain this part aloud.',
            },
            // Not spoken yet in this turn: the reply must let the tutor talk.
            // Already speaking: no extra turn on top of the next walkthrough part.
            scheduling: turnSpoke
              ? FunctionResponseScheduling.SILENT
              : FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        return this.handleLiveToolCall(name, args);
      },
      onLog: (label, detail) => this.pushLog('voice', label, detail),
    });

    this.initStudentSketch();
  }

  // ── The student's own drawing ───────────────────────────────────────────────
  private sketchSyncTimer?: ReturnType<typeof setTimeout>;
  private sketchUnsubs: Array<() => void> = [];

  /**
   * The student draws, moves and recolours shapes on the board. Each edit is
   * logged, and a quiet context update (shapes + what they enclose/point at +
   * recent edits) reaches the tutor shortly after the student stops editing, so
   * a follow-up question is answered about the drawing as it is now.
   */
  private initStudentSketch() {
    this.sketchUnsubs.push(
      studentSketchStore.onEdit((e) => {
        this.adoptScratchBoard(e.sceneId);
        this.pushLog('board', 'Student drawing', e.description.slice(0, 120));
        if (this.sketchSyncTimer !== undefined) clearTimeout(this.sketchSyncTimer);
        this.sketchSyncTimer = setTimeout(() => {
          this.sketchSyncTimer = undefined;
          if (e.sceneId !== this.snapshot.activeSceneId) return;
          this.sendSilentBoardSync(
            'The student changed the board: their own drawing and/or parts of yours they moved or recoloured (StudentDrawing / StudentChangesToYourDrawing below). Their next question is probably about it.',
          );
        }, 1500);
      }),
      studentSketchStore.onAsk((a) => void this.checkStudentDrawing(a.sceneId, a.question)),
    );
  }

  /**
   * The student drew on (or asked about) the blank starter board: make it a
   * real board so the tutor sees it, the drawing, and the question.
   */
  adoptScratchBoard(sceneId: string): void {
    if (!isScratchBoardId(sceneId)) return;
    if (this.snapshot.scenes.some((s) => s.id === sceneId)) return;
    this.activateScene(makeScratchBoard(sceneId), true, false, false);
    this.pushLog('board', 'Student started their own board');
  }

  /** "Check my drawing": the tutor compares the student's shapes with the board. */
  async checkStudentDrawing(sceneId: string, question: string): Promise<void> {
    this.adoptScratchBoard(sceneId);
    if (sceneId !== this.snapshot.activeSceneId) this.focusScene(sceneId);
    const scene = this.snapshot.scenes.find((s) => s.id === sceneId) ?? this.snapshot.activeScene;
    const facts = describeBoardForTutor(scene);
    const asked = question.trim() || 'Is my drawing right?';
    this.pushLog('board', 'Student asked to check their drawing', asked);
    this.walkthrough.cancel('student checked drawing');
    this.boardEditsSinceInput.clear();
    this.studentMotionSinceInput = null;

    const instruction =
      `[Student drew on the board to show what they understood and asks: "${asked}"]. ${this.getLanguageGuardNote()} ` +
      "Look at the board image and the StudentDrawing facts (the student's shapes S1, S2… and what each encloses or points at), plus StudentChangesToYourDrawing (parts of YOUR board the student moved or recoloured, and where they are now). " +
      'Compare every student shape and every rearranged part with the board and the concept. Say clearly and kindly what is RIGHT and what is WRONG, and why, naming things in plain words ("your yellow circle", "your arrow", "you moved the target box next to D3") — never say "S1" or an element id. ' +
      'Call spotlight_element on the tutor element a shape refers to while you talk about it. If something is wrong, explain the correct version with a tiny example. Do not redraw the tutor board unless asked. End with one short question.' +
      (facts ? `\n${facts}` : '');

    const userMsg: ChatMessage = {
      id: makeId('msg'),
      role: 'user',
      source: 'text',
      text: `✓ ${asked}`,
      createdAt: Date.now(),
    };
    this.patch({ messages: [...this.snapshot.messages, userMsg] });

    if (this.snapshot.liveStatus === 'connected') {
      if (this.snapshot.teacherSpeaking) {
        this.liveSession.flushPlayback();
        this.patch({ teacherSpeaking: false });
      }
      this.lastInstantSnapshotAt = 0; // always send a fresh image for this one
      await this.sendBoardSnapshotNow('student checks drawing');
      this.liveSession.sendUserText(instruction);
      return;
    }
    // Not in a live session: answer in chat with the board image attached.
    await this.handleStudentPoint({
      sceneId,
      elementId: 'student-drawing',
      elementLabel: 'My drawing',
      note: `${asked}\n${instruction}`,
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): OrchestratorSnapshot => this.snapshot;

  private patch(partial: Partial<OrchestratorSnapshot>) {
    this.snapshot = { ...this.snapshot, ...partial };
    if (this.sessionsStarted && !this.sessionRestoring && SESSION_FIELDS.some((k) => k in partial)) {
      this.scheduleSessionSave();
    }
    for (const listener of this.listeners) {
      listener();
    }
  }

  private resolveVoiceActivity(
    status: SessionStatus,
    teacherSpeaking: boolean,
    micMuted: boolean,
  ): ModelActivityState['voice'] {
    if (status !== 'connected') return status;
    if (teacherSpeaking) return 'speaking';
    return micMuted ? 'muted' : 'listening';
  }

  private pushLog(lane: SyncEventLogItem['lane'], label: string, detail?: string) {
    const item: SyncEventLogItem = {
      id: makeId('log'),
      timestamp: Date.now(),
      lane,
      label,
      detail,
    };
    const nextLog = [...this.snapshot.syncLog.slice(-79), item];
    this.patch({ syncLog: nextLog });
    this.queueTrace(item);
  }

  /**
   * Mirrors the Sync Trace to the server (logs/sync-trace.log), so a lesson's
   * timings can be read after it — batched, best effort.
   */
  private queueTrace(item: Pick<SyncEventLogItem, 'timestamp' | 'lane' | 'label' | 'detail'>) {
    this.traceOut.push(item);
    if (this.traceTimer === undefined) this.traceTimer = setTimeout(() => this.flushTrace(), 1500);
  }

  private flushTrace() {
    this.traceTimer = undefined;
    const entries = this.traceOut.splice(0);
    if (!entries.length || typeof fetch === 'undefined') return;
    void fetch('/api/trace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: this.tracePage, entries }),
      keepalive: true,
    }).catch(() => undefined);
  }

  private getAllBoardsSummary() {
    return this.snapshot.scenes.map((scene) => {
      const stepId = this.snapshot.stepBySceneId[scene.id] ?? scene.steps[0]?.id ?? '';
      const params = this.snapshot.paramsBySceneId[scene.id] ?? {};
      const manifest = extractBoardManifest(scene, stepId, params);
      return {
        sceneId: scene.id,
        title: scene.title,
        isActive: scene.id === this.snapshot.activeSceneId,
        elements: manifest.elements.slice(0, 8).map((e) => ({ id: e.id, label: e.label })),
        params: Object.keys(manifest.params),
      };
    });
  }

  private clearSpotlightTimers() {
    if (this.spotlightDwellTimer !== undefined) {
      clearTimeout(this.spotlightDwellTimer);
      this.spotlightDwellTimer = undefined;
    }
    if (this.spotlightClearTimer !== undefined) {
      clearTimeout(this.spotlightClearTimer);
      this.spotlightClearTimer = undefined;
    }
    this.pendingSpotlight = null;
  }

  clearSpotlight(): void {
    this.clearSpotlightTimers();
    this.patch({
      spotlight: null,
      spotlightSceneId: null,
    });
  }

  setBoardSpotlight(
    sceneId: string,
    spotlight: NonNullable<SpotlightState>,
    options?: { immediate?: boolean; ttlMs?: number },
  ): boolean {
    const requestedId = spotlight.elementId?.trim();
    if (!requestedId) return false;

    const findInScene = (scene: VisualBoardScene) => {
      const stepId = this.snapshot.stepBySceneId[scene.id] ?? scene.steps[0]?.id ?? '';
      const params = this.snapshot.paramsBySceneId[scene.id] ?? {};
      const manifest = extractBoardManifest(scene, stepId, params);
      const exact = manifest.elements.find((e) => e.id === requestedId);
      if (exact) return exact;
      const lower = requestedId.toLowerCase();
      return manifest.elements.find(
        (e) => e.id.toLowerCase() === lower || e.label.toLowerCase() === lower,
      );
    };

    let resolvedScene =
      this.snapshot.scenes.find((s) => s.id === sceneId) ?? this.snapshot.activeScene;
    let resolvedEl = resolvedScene ? findInScene(resolvedScene) : undefined;

    if (!resolvedEl) {
      for (const s of this.snapshot.scenes) {
        const match = findInScene(s);
        if (match) {
          resolvedScene = s;
          resolvedEl = match;
          break;
        }
      }
    }

    if (!resolvedScene || !resolvedEl) {
      return false;
    }

    const nextSpot: NonNullable<SpotlightState> = {
      ...spotlight,
      elementId: resolvedEl.id,
      note: spotlight.note || resolvedEl.label,
      timestamp: Date.now(),
    };

    const elapsed = Date.now() - this.lastSpotlightAt;
    if (
      !options?.immediate &&
      this.snapshot.spotlight &&
      this.snapshot.spotlight.elementId !== resolvedEl.id &&
      elapsed < MIN_SPOTLIGHT_DWELL_MS
    ) {
      this.pendingSpotlight = {
        sceneId: resolvedScene.id,
        spotlight: nextSpot,
        ttlMs: options?.ttlMs,
      };
      if (this.spotlightDwellTimer === undefined) {
        this.spotlightDwellTimer = setTimeout(() => {
          this.spotlightDwellTimer = undefined;
          const pending = this.pendingSpotlight;
          this.pendingSpotlight = null;
          if (pending) {
            this.commitSpotlight(pending.sceneId, pending.spotlight, pending.ttlMs);
          }
        }, Math.max(50, MIN_SPOTLIGHT_DWELL_MS - elapsed));
      }
      return true;
    }

    this.commitSpotlight(resolvedScene.id, nextSpot, options?.ttlMs);
    return true;
  }

  private commitSpotlight(
    sceneId: string,
    spotlight: NonNullable<SpotlightState>,
    ttlMs?: number,
  ) {
    if (this.spotlightDwellTimer !== undefined) {
      clearTimeout(this.spotlightDwellTimer);
      this.spotlightDwellTimer = undefined;
    }
    this.pendingSpotlight = null;

    if (sceneId !== this.snapshot.activeSceneId) {
      this.focusScene(sceneId);
      this.patch({
        scrollToSceneId: { id: sceneId, nonce: ++this.scrollNonce },
      });
    }

    this.patch({
      spotlight,
      spotlightSceneId: sceneId,
    });
    this.lastSpotlightAt = Date.now();

    if (this.spotlightClearTimer !== undefined) {
      clearTimeout(this.spotlightClearTimer);
    }
    this.spotlightClearTimer = setTimeout(() => {
      this.spotlightClearTimer = undefined;
      this.patch({
        spotlight: null,
        spotlightSceneId: null,
      });
    }, ttlMs ?? 12000);
  }

  private getCurrentManifest(sceneId?: string): BoardManifest | null {
    const targetId = sceneId ?? this.snapshot.activeSceneId;
    const scene = targetId
      ? this.snapshot.scenes.find((s) => s.id === targetId) ?? this.snapshot.activeScene
      : this.snapshot.activeScene;
    if (!scene) return null;
    const stepId = this.snapshot.stepBySceneId[scene.id] ?? scene.steps[0]?.id ?? '';
    const params = this.snapshot.paramsBySceneId[scene.id] ?? {};
    return extractBoardManifest(scene, stepId, params);
  }

  // ---------------------------------------------------------------------------
  // Live Voice Controls & Chat <-> Live Continuity
  // ---------------------------------------------------------------------------

  async startLive(): Promise<void> {
    if (this.snapshot.liveStatus === 'connecting' || this.snapshot.liveStatus === 'connected') {
      return;
    }

    this.liveSession.primeAudio();
    this.transcriptWatcher.reset();
    this.pendingVoiceSceneId = undefined;
    this.lastVoiceAssistantMsgId = undefined;

    const initialContextTurns = this.buildLiveSeedTurns();
    const hasPriorContext = this.snapshot.messages.length > 0 || this.snapshot.activeScene !== null;
    const kickoffPrompt = hasPriorContext
      ? 'We just switched into live voice mode. Pick up seamlessly from our conversation and current board without repeating everything—say hi briefly like a human tutor and check what I want to explore next.'
      : 'Hey! Let us start our live tutoring session. Greet me warmly in one natural sentence like a human tutor and ask what topic or question I want to work on.';

    this.pushLog('voice', 'Starting Live Voice', this.snapshot.selectedVoice);
    this.setVoiceReplyInChat(true);
    const langGuardPrefix = this.snapshot.lockedLanguage
      ? `${this.getLanguageGuardNote()} `
      : '';
    await this.liveSession.connect({
      voiceName: this.snapshot.selectedVoice,
      micSensitivity: this.snapshot.micSensitivity,
      lockedLanguage: this.snapshot.lockedLanguage,
      languageHint: this.snapshot.lockedLanguage ? null : this.readLastLanguage(),
      initialContextTurns,
      kickoffPrompt: `${langGuardPrefix}${kickoffPrompt}`,
      enableMic: true,
    });
  }

  private async ensureLiveConnectedForText(initialContextTurns: Content[]): Promise<boolean> {
    if (this.snapshot.liveStatus === 'connected') return true;
    this.transcriptWatcher.reset();
    this.pendingVoiceSceneId = undefined;
    this.lastVoiceAssistantMsgId = undefined;
    this.pushLog('voice', 'Starting Live Voice (speaker + text)', this.snapshot.selectedVoice);
    return this.liveSession.connect({
      voiceName: this.snapshot.selectedVoice,
      micSensitivity: this.snapshot.micSensitivity,
      lockedLanguage: this.snapshot.lockedLanguage,
      languageHint: this.snapshot.lockedLanguage ? null : this.readLastLanguage(),
      initialContextTurns,
      enableMic: false,
    });
  }

  stopLive(): void {
    this.clearSnapshotTimer();
    this.clearParamSyncTimer();
    this.clearSilentToolWatchdog();
    this.pendingBoardSnapshot = false;
    this.pendingSilentBoardSync = null;
    this.transcriptWatcher.reset();
    this.voiceSyncConductor.unlockScene();
    this.walkthrough.cancel('live ended');
    this.stopPrepBridge();
    this.liveSession.disconnect();
    this.patch({
      liveTeacherTranscript: '',
      liveStudentTranscript: '',
      teacherSpeaking: false,
      studentSpeaking: false,
    });
    this.pushLog('voice', 'Live Voice ended');
  }

  toggleMute(): void {
    const muted = this.liveSession.toggleMute();
    this.pushLog('voice', muted ? 'Microphone muted' : 'Microphone unmuted');
  }

  triggerInterrupt(customQuestion?: string): void {
    this.walkthrough.cancel('student pressed wait');
    this.liveSession.flushPlayback();
    const activeId = this.snapshot.activeSceneId;
    this.patch({
      paused: true,
      pausedBySceneId: activeId
        ? { ...this.snapshot.pausedBySceneId, [activeId]: true }
        : this.snapshot.pausedBySceneId,
      teacherSpeaking: false,
    });
    this.pushLog('voice', 'Student interrupt', customQuestion || 'Freeze & re-explain');

    if (this.snapshot.liveStatus === 'connected') {
      const manifest = this.getCurrentManifest();
      const boardSummary = manifest
        ? `Current board: "${manifest.title}" (step "${manifest.currentStepId}"). Visible element IDs: ${manifest.elements
            .slice(0, 14)
            .map((e) => `${e.id} (${e.label})`)
            .join(', ')}.`
        : 'No visual board is currently displayed.';

      const prompt = customQuestion
        ? `[Student interrupted]: "${customQuestion}". ${boardSummary} Pause right away, answer in short plain everyday words with a super clear concrete example (tiny easy numbers), and update or annotate the current board if helpful.`
        : `[Student pressed "Wait — I didn't get that!"]. ${boardSummary} Stop your old explanation immediately, drop the old analogy, switch to a brand-new super simple everyday example with tiny easy numbers, and walk through the exact part on screen slowly in plain words.`;

      this.liveSession.sendUserText(prompt);
    } else if (customQuestion?.trim()) {
      void this.sendTextMessage(customQuestion.trim());
    }
  }

  getAudioLevels(): [number, number] {
    return this.liveSession.getAudioLevels();
  }

  private buildLiveSeedTurns(): Content[] {
    const turns: Content[] = [];
    const recent = this.snapshot.messages.slice(-12);

    for (const m of recent) {
      const text = m.text.trim();
      if (!text) continue;
      const role = m.role === 'user' ? 'user' : 'model';
      const prev = turns[turns.length - 1];
      if (prev && prev.role === role && prev.parts) {
        prev.parts.push({ text });
      } else {
        turns.push({ role, parts: [{ text }] });
      }
    }

    const manifest = this.getCurrentManifest();
    if (manifest) {
      const boardNote = `[Session Context — Current Visual Board]: ${JSON.stringify(manifest)}`;
      const prev = turns[turns.length - 1];
      if (prev && prev.role === 'user' && prev.parts) {
        prev.parts.push({ text: boardNote });
      } else {
        turns.push({ role: 'user', parts: [{ text: boardNote }] });
      }
    }

    return turns;
  }

  private applyStudentLanguagePolicy(
    text: string,
    source: 'voice_partial' | 'voice_final' | 'text',
  ) {
    const res = resolveLanguagePolicy({
      text,
      currentLocked: this.snapshot.lockedLanguage,
      preference: this.snapshot.languagePreference,
      source,
      previousCandidate: this.pendingVoiceLanguageCandidate,
      prior: this.readLastLanguage(),
    });

    if (res.kind === 'candidate') {
      this.pendingVoiceLanguageCandidate = res.candidateLanguage;
      return;
    }

    if (res.kind === 'initial_lock' || res.kind === 'explicit_switch') {
      this.pendingVoiceLanguageCandidate = null;
      this.studentLanguageHint = res.nextLockedLanguage;
      if (res.kind === 'explicit_switch') {
        this.previousInteractionId = undefined;
      }
      const shouldUpdatePref =
        res.kind === 'explicit_switch' && this.snapshot.languagePreference !== 'auto';
      if (shouldUpdatePref) {
        writeStorage(STORAGE_KEYS.language, res.nextLockedLanguage);
      }
      this.patch({
        lockedLanguage: res.nextLockedLanguage,
        ...(shouldUpdatePref ? { languagePreference: res.nextLockedLanguage } : {}),
      });
      this.pushLog(
        'voice',
        res.kind === 'explicit_switch' ? 'Language switched' : 'Language locked',
        res.nextLockedLanguage,
      );
      writeStorage(STORAGE_KEYS.lastLanguage, res.nextLockedLanguage);
      this.liveSession.setLockedLanguage(res.nextLockedLanguage, this.buildLiveSeedTurns(), {
        resyncSocket: true,
        deferMs: 1400,
      });
    } else if (res.kind === 'asr_mismatch_guarded') {
      this.pushLog('voice', 'ASR mismatch guarded', `Kept ${res.nextLockedLanguage}`);
      this.sendSilentLiveText(
        `[System language guard]: The student is speaking ${res.nextLockedLanguage} (session locked to ${res.nextLockedLanguage}). The speech-to-text transcript may be phonetically misheard. Interpret what they meant in ${res.nextLockedLanguage} and respond strictly in ${res.nextLockedLanguage} (or briefly ask to repeat in ${res.nextLockedLanguage}).`,
      );
    }
  }

  setConversationLanguage(pref: ConversationLanguageId): void {
    writeStorage(STORAGE_KEYS.language, pref);
    const nextLocked: LockedLanguage | null = pref === 'auto' ? null : pref;
    this.studentLanguageHint = nextLocked;
    this.pendingVoiceLanguageCandidate = null;
    this.hasStudentSpokenInSession = false;
    this.previousInteractionId = undefined;
    this.patch({
      languagePreference: pref,
      lockedLanguage: nextLocked,
    });
    this.pushLog('voice', 'Language lock', pref === 'auto' ? 'Auto (Lock on 1st)' : pref);
    this.liveSession.setLockedLanguage(nextLocked, this.buildLiveSeedTurns(), {
      resyncSocket: true,
      deferMs: 400,
    });
  }

  unlockAutoLanguage(): void {
    this.studentLanguageHint = null;
    this.pendingVoiceLanguageCandidate = null;
    this.previousInteractionId = undefined;
    this.patch({
      languagePreference: 'auto',
      lockedLanguage: null,
    });
    this.pushLog('voice', 'Language lock', 'Unlocked (Auto re-detect)');
    this.liveSession.setLockedLanguage(null, this.buildLiveSeedTurns(), {
      resyncSocket: true,
      deferMs: 400,
    });
  }

  /** The language this browser's student used last (Auto mode hint). */
  private readLastLanguage(): LockedLanguage | null {
    if (this.snapshot.languagePreference !== 'auto') return null;
    const v = readStorage(STORAGE_KEYS.lastLanguage);
    return v && v !== 'auto' && isValidConversationLanguage(v) ? (v as LockedLanguage) : null;
  }

  private getLanguageGuardNote(): string {
    const lang = this.snapshot.lockedLanguage ?? this.studentLanguageHint;
    if (lang) {
      return `CRITICAL SESSION LANGUAGE LOCK: Speak 100% in natural everyday ${lang}. NEVER switch to another language unless the student explicitly commands you to switch.`;
    }
    return 'Speak 100% in the exact same language the student is using.';
  }

  private clearSilentToolWatchdog() {
    if (this.silentToolWatchdog !== undefined) {
      clearTimeout(this.silentToolWatchdog);
      this.silentToolWatchdog = undefined;
    }
  }

  private armSilentToolWatchdog(toolName: string) {
    this.clearSilentToolWatchdog();
    // The walkthrough already prompts every part; an extra nudge would collide.
    if (this.walkthrough.isActive()) return;
    const armedAt = Date.now();
    this.silentToolWatchdog = setTimeout(() => {
      this.silentToolWatchdog = undefined;
      if (
        this.snapshot.liveStatus === 'connected' &&
        !this.snapshot.teacherSpeaking &&
        !this.snapshot.studentSpeaking &&
        !this.liveSession.isTurnActive() &&
        this.liveSession.getLastTeacherOutputAt() < armedAt
      ) {
        this.liveSession.sendUserText(
          `[Board updated via ${toolName}. You have not spoken yet—start explaining what is now shown on the board ALOUD right now in a complete, continuous walkthrough. ${this.getLanguageGuardNote()}]`,
        );
        this.pushLog('voice', 'Watchdog resumed speech', toolName);
      }
    }, 1600);
  }

  private sendSilentBoardSync(note: string) {
    if (this.snapshot.liveStatus !== 'connected') return;
    if (
      this.snapshot.teacherSpeaking ||
      this.snapshot.studentSpeaking ||
      this.liveSession.isTurnActive() ||
      // A context message while the next walkthrough part is being generated
      // would interrupt it: wait until the walkthrough is over.
      this.walkthrough.isActive()
    ) {
      // Defer context injection until the tutor finishes speaking so we never interrupt mid-sentence
      this.pendingSilentBoardSync = note;
      return;
    }
    const manifest = this.getCurrentManifest();
    if (!manifest) return;
    this.pendingSilentBoardSync = null;
    const facts = describeBoardForTutor(this.snapshot.activeScene);
    this.liveSession.sendContextUpdate(
      [
        {
          role: 'user',
          parts: [
            {
              text: `[System board sync — do not acknowledge aloud. ${this.getLanguageGuardNote()}]: ${note}\nBoardManifest: ${JSON.stringify(manifest)}${facts ? `\n${facts}` : ''}`,
            },
          ],
        },
      ],
      false,
    );
  }

  private flushPendingSilentBoardSync() {
    if (!this.pendingSilentBoardSync || this.snapshot.liveStatus !== 'connected') return;
    if (
      this.snapshot.teacherSpeaking ||
      this.snapshot.studentSpeaking ||
      this.liveSession.isTurnActive() ||
      this.walkthrough.isActive()
    ) {
      return;
    }
    const note = this.pendingSilentBoardSync;
    this.pendingSilentBoardSync = null;
    this.sendSilentBoardSync(note);
  }

  private sendSilentLiveText(text: string) {
    if (this.snapshot.liveStatus !== 'connected') return;
    this.liveSession.sendContextUpdate([{ role: 'user', parts: [{ text }] }], false);
  }

  // ---------------------------------------------------------------------------
  // Worked examples: always written properly in the chat AND drawn
  // ---------------------------------------------------------------------------

  /**
   * Puts an example in the chat as an example card and draws it: onto the board
   * it belongs to, or as a new board. Returns where it was drawn.
   */
  private presentExample(
    card: ExampleCard,
    opts: { board: 'current' | 'new' | 'none'; sceneId?: string },
  ): 'none' | 'current_board' | 'new_board' {
    this.lastExampleShownAt = Date.now();
    const cardMsgId = makeId('msg');
    const cardMsg: ChatMessage = {
      id: cardMsgId,
      role: 'assistant',
      source: 'voice',
      model: LIVE_MODEL,
      text: exampleCardMarkdown(card),
      createdAt: Date.now(),
    };
    this.patch({ messages: [...this.snapshot.messages, cardMsg] });
    this.pushLog('board', 'Example shown', card.title);
    if (opts.board === 'none') return 'none';

    const target = opts.sceneId
      ? this.snapshot.scenes.find((sc) => sc.id === opts.sceneId)
      : this.snapshot.activeScene;
    const editable = target && (target.kind === 'whiteboard' || target.kind === 'chalk_scene');
    const plainSteps = card.body.replace(/```[\s\S]*?```/g, '(code)').slice(0, 900);
    // Board titles are not LaTeX-rendered: "$y = x^2$" → "y = x²".
    const boardTitle = plainMath(card.title) || 'Example';

    if (opts.board === 'current' && editable) {
      const instruction =
        `Add this worked example onto the board as a new, clearly labelled part titled "${boardTitle}". ` +
        `Keep everything already drawn; put it in free space next to what it explains, with its exact numbers visible. ` +
        `Draw: ${card.draw}\n` +
        `The full worked steps are already written in the chat, so do NOT copy the step list onto the board: show the drawing with its numbers plus at most ONE short result label (e.g. "slope = 2"). ` +
        `For reference, the steps: ${plainSteps}`;
      void this.editVisualBoard(instruction, target.id).then((scene) => {
        if (scene) this.linkMessageToScene(cardMsgId, scene.id);
      });
      return 'current_board';
    }

    const prompt = `Worked example: ${card.draw}\nShow these exact numbers and steps, labelled:\n${plainSteps}`;
    const mode = chooseVisualMode(this.snapshot.preferredVisualMode, undefined, boardTitle, prompt);
    void this.requestVisual(boardTitle, prompt, mode, 'live', cardMsgId).then((scene) => {
      if (scene && this.snapshot.liveStatus === 'connected') {
        this.sendSilentBoardSync(
          `The example "${card.title}" is now drawn on its own board. Reference these exact IDs when pointing at it.`,
        );
      }
    });
    return 'new_board';
  }

  private linkMessageToScene(messageId: string, sceneId: string) {
    if (!this.snapshot.messages.some((m) => m.id === messageId)) return;
    this.updateMessage(messageId, { visualSceneId: sceneId });
  }

  /**
   * The transcript spells numbers out ("the points four and zero"). Rewrites
   * the finished voice message for reading: digits, points as $(4, 0)$, spoken
   * math as LaTeX. The rest of the words are kept; the server refuses a
   * rewrite that changed them.
   */
  private async polishSpokenText(msgId: string, spoken: string, shown: string) {
    if (!hasSpokenNumbers(spoken)) return;
    const body: SpokenTextRequest = {
      text: spoken,
      language: this.snapshot.lockedLanguage ?? this.studentLanguageHint ?? undefined,
    };
    try {
      const res = await fetch('/api/visual/spoken-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      });
      const data = (await res.json().catch(() => ({}))) as SpokenTextResponse;
      if (!data.text) return;
      // Only if the message is still the one shown (nothing else changed it).
      const current = this.snapshot.messages.find((m) => m.id === msgId);
      if (!current || current.text !== shown) return;
      this.updateMessage(msgId, { text: data.text });
    } catch {
      // The digits from the rule-based pass stay.
    }
  }

  /**
   * Safety net: the tutor gave an example aloud without show_example. Write it
   * up as an example card and, unless the board already changed in that turn,
   * draw it too. Spoken math ("x squared") becomes LaTeX here.
   */
  private async captureSpokenExample(spoken: string) {
    const text = spoken.trim();
    if (!looksLikeSpokenExample(text)) return;
    // The walkthrough draws each part's own example as it is spoken.
    if (this.walkthrough.isActive()) return;
    const turnStart = this.teacherTurnStartedAt - 3000;
    if (this.lastExampleShownAt >= turnStart) return;
    const boardAlreadyChanged = this.lastBoardToolAt >= turnStart;

    this.exampleAbort?.abort();
    const abort = new AbortController();
    this.exampleAbort = abort;
    const active = this.snapshot.activeScene;
    const body: ExampleExtractRequest = {
      spoken: text,
      language: this.snapshot.lockedLanguage ?? this.studentLanguageHint ?? undefined,
      activeBoardTitle: active?.title,
      boardFacts: active ? describeBoardForTutor(active) || undefined : undefined,
    };
    try {
      const res = await fetch('/api/visual/example', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: abort.signal,
      });
      const data = (await res.json().catch(() => ({}))) as ExampleExtractResponse;
      if (abort.signal.aborted || !data.example) return;
      // The tutor may have shown it itself meanwhile.
      if (this.lastExampleShownAt >= turnStart) return;
      const card = data.example;
      const where = this.presentExample(card, {
        board: boardAlreadyChanged ? 'none' : card.onCurrentBoard && active ? 'current' : 'new',
      });
      if (where !== 'none') {
        this.sendSilentBoardSync(
          `[The example you just gave ("${card.title}") is now written in the chat and drawn on the board. Next time call show_example yourself when you give an example.]`,
        );
      }
    } catch (err) {
      if (!abort.signal.aborted) this.pushLog('board', 'Example capture failed', String(err));
    } finally {
      if (this.exampleAbort === abort) this.exampleAbort = undefined;
    }
  }

  // ---------------------------------------------------------------------------
  // Live Tool Execution (Non-blocking)
  // ---------------------------------------------------------------------------

  private async handleLiveToolCall(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ response: Record<string, unknown>; scheduling: FunctionResponseScheduling }> {
    this.pushLog('voice', `Tool: ${name}`, JSON.stringify(args).slice(0, 110));
    const langGuard = this.getLanguageGuardNote();
    if (BOARD_CHANGING_TOOLS.has(name)) this.lastBoardToolAt = Date.now();

    if (name === 'set_board_step' && this.walkthrough.isActive()) {
      // The walkthrough owns step changes while it runs.
      return {
        response: { ok: true, note: 'The board advances automatically during the walkthrough.' },
        scheduling: FunctionResponseScheduling.SILENT,
      };
    }

    if (SPEECH_SYNCED_TOOLS.has(name) && this.walkthrough.isAwaitingSpeech()) {
      // The tutor often points at a part's element before that part's audio (and
      // drawing) starts: hold the pointer until the part is on the board.
      // Its audio may be queued behind the previous part's (up to ~25 s).
      const deadline = Date.now() + 30000;
      while (this.walkthrough.isAwaitingSpeech() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    if (SPEECH_SYNCED_TOOLS.has(name)) {
      // Apply the board change when the student HEARS the words it belongs to,
      // not when the model generated them (often seconds earlier).
      const spokenSoFar = this.liveSession.getTranscriptLength();
      if (spokenSoFar > this.liveSession.getHeardTranscriptIndex()) {
        await this.liveSession.waitUntilHeard(spokenSoFar, 8000);
      }
    }

    switch (name) {
      case 'create_visual_board': {
        this.transcriptWatcher.markVisualActivity();
        const topic = String(args.topic ?? 'Visual Explanation').trim() || 'Visual Explanation';
        const prompt = String(args.prompt ?? topic).trim() || topic;
        // The student's saved mode wins; the tutor's `mode` hint only counts under 'auto'.
        const requestedMode = chooseVisualMode(
          this.snapshot.preferredVisualMode,
          args.mode,
          topic,
          prompt,
        );
        const beats = Array.isArray(args.beats)
          ? args.beats.map((b) => String(b)).filter(Boolean)
          : undefined;

        void this.launchLiveVisualInBackground(topic, prompt, requestedMode, beats);
        return this.preparingBoardResponse(topic, requestedMode, langGuard);
      }

      case 'animate_visual': {
        this.transcriptWatcher.markVisualActivity();
        const topic =
          String(args.topic ?? this.snapshot.activeScene?.title ?? 'Live Animation').trim() ||
          'Live Animation';
        const prompt = String(args.prompt ?? topic).trim() || topic;
        const beats = Array.isArray(args.beats)
          ? args.beats.map((b) => String(b)).filter(Boolean)
          : undefined;

        // Animation request: under 'auto', prefer an animated renderer (never the static structured board).
        const animateMode: ConcreteVisualMode = ACTIVE_VISUAL_MODE;

        void this.launchLiveVisualInBackground(topic, prompt, animateMode, beats);
        return this.preparingBoardResponse(topic, animateMode, langGuard);
      }

      case 'add_to_current_board': {
        this.transcriptWatcher.markVisualActivity();
        const requestedSceneId = typeof args.scene_id === 'string' ? args.scene_id.trim() : '';
        if (requestedSceneId && requestedSceneId !== this.snapshot.activeSceneId) {
          this.focusScene(requestedSceneId);
        }
        const scene = requestedSceneId
          ? this.snapshot.scenes.find((s) => s.id === requestedSceneId) ?? this.snapshot.activeScene
          : this.snapshot.activeScene;
        if (!scene || scene.kind !== 'whiteboard') {
          this.armSilentToolWatchdog(name);
          return {
            response: {
              error:
                'No active whiteboard drawing to append to. Use spotlight_element or create_visual_board instead.',
            },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }

        const label = String(args.label ?? 'Extra Detail').trim() || 'Extra Detail';
        const speakCue = String(args.speak_cue ?? label).trim() || label;
        const rawCommands = Array.isArray(args.commands) ? args.commands : [];
        const commands: BoardDrawCommand[] = [];
        const axes = axesFramesOf(scene);
        for (let i = 0; i < rawCommands.length; i++) {
          const cmd = normalizeAddedCommand(rawCommands[i], i, axes);
          if (Array.isArray(cmd)) commands.push(...cmd);
          else if (cmd) commands.push(cmd);
        }
        if (commands.length === 0) {
          this.armSilentToolWatchdog(name);
          const axesIds = [...axes.keys()];
          return {
            response: {
              error:
                'None of the commands could be drawn. Use one of the ops: annotate (targetId), callout (x, y, text), vector, tangent, curve, path (points), equation, ' +
                'shape (kind + x, y and w/h or text; set filled:true for a solid square), or pixels (axesId + cells [[x,y],…] in the graph\'s own units, e.g. to fill pixels of a raster grid). ' +
                (axesIds.length ? `Graphs on this board: ${axesIds.join(', ')}. ` : '') +
                'Fix the command and call add_to_current_board again; do not tell the student it is impossible.',
            },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }

        const layerId = makeId('layer-add');
        const newLayer: WhiteboardLayer = {
          id: layerId,
          label,
          speakCue,
          drawDurationMs: 900,
          commands,
        };

        const runIdx = scene.steps.findIndex((s) => s.id === 'run');
        const newStep = { id: layerId, label, caption: speakCue };
        const nextSteps =
          runIdx >= 0
            ? [...scene.steps.slice(0, runIdx), newStep, ...scene.steps.slice(runIdx)]
            : [...scene.steps, newStep];

        const updatedScene: WhiteboardVisualScene = {
          ...scene,
          layers: [...scene.layers, newLayer],
          steps: nextSteps,
        };

        this.replaceSceneInPlace(updatedScene);
        this.applyStepSelection(updatedScene.id, layerId, false);
        const firstCmd = commands[0];
        const spotTarget =
          firstCmd.op === 'annotate' && 'targetId' in firstCmd ? firstCmd.targetId : firstCmd.id;
        this.setBoardSpotlight(
          updatedScene.id,
          {
            elementId: spotTarget,
            note: label,
            style: 'ring',
            color: 'amber',
            timestamp: Date.now(),
          },
          { immediate: true, ttlMs: 10000 },
        );
        this.pushLog('board', `Added layer: ${label}`, commands.map((c) => c.id).join(', '));
        this.armSilentToolWatchdog(name);

        return {
          response: {
            ok: true,
            addedLayerId: layerId,
            manifest: this.getCurrentManifest(updatedScene.id),
            instruction: `Added "${label}" onto the active drawing. ${langGuard} Explain aloud in short, plain everyday words with a simple concrete example how this answers the student's question.`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'show_example': {
        this.transcriptWatcher.markVisualActivity();
        const title = String(args.title ?? '').trim();
        const body = String(args.body ?? '').trim();
        if (!title || !body) {
          return {
            response: { error: 'title and body are required: write the example (math in LaTeX, code in a code block).' },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        const board = args.board === 'none' || args.board === 'new' ? args.board : 'current';
        const sceneId = typeof args.scene_id === 'string' && args.scene_id.trim() ? args.scene_id.trim() : undefined;
        const shown = this.presentExample(
          { title, body, draw: String(args.draw ?? '').trim() || title, onCurrentBoard: board === 'current' },
          { board, sceneId },
        );
        this.armSilentToolWatchdog(name);
        return {
          response: {
            ok: true,
            status: shown === 'none' ? 'example_card_in_chat' : `example_card_in_chat_and_${shown}`,
            instruction: `The example is now in the chat as an example card${shown === 'none' ? '' : shown === 'new_board' ? ' and a new board is being drawn for it' : ' and is being drawn on the board'}. ${langGuard} Talk it through aloud now, step by step, in plain spoken words (do not read LaTeX symbols).`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'spotlight_element': {
        this.transcriptWatcher.markVisualActivity();
        const elementId = String(args.element_id ?? '').trim();
        if (!elementId) {
          this.armSilentToolWatchdog(name);
          return {
            response: { error: 'element_id is required.' },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        const requestedSceneId = typeof args.scene_id === 'string' ? args.scene_id.trim() : '';
        const targetSceneId = requestedSceneId || this.snapshot.activeSceneId || '';
        const note = typeof args.note === 'string' && args.note.trim() ? args.note.trim() : undefined;
        const style =
          args.style === 'ring' || args.style === 'arrow' || args.style === 'box' || args.style === 'pulse'
            ? args.style
            : 'ring';
        const ok = this.setBoardSpotlight(targetSceneId, {
          elementId,
          note,
          style,
          color: 'amber',
          timestamp: Date.now(),
        });
        this.armSilentToolWatchdog(name);
        if (!ok) {
          return {
            response: {
              error: `Element "${elementId}" was not found on any board.`,
              manifest: this.getCurrentManifest(),
            },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        this.pushLog('board', 'Laser spotlight', `${elementId}${note ? ` — ${note}` : ''}`);
        return {
          response: {
            ok: true,
            focusedElement: elementId,
            sceneId: this.snapshot.spotlightSceneId ?? targetSceneId,
            manifest: this.getCurrentManifest(),
            instruction: `You are now pointing at "${elementId}". ${langGuard} Keep speaking calmly about this exact part for at least 4–5 seconds before moving.`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'edit_visual_board': {
        this.transcriptWatcher.markVisualActivity();
        const instruction = String(args.instruction ?? '').trim();
        const requestedSceneId = typeof args.scene_id === 'string' ? args.scene_id.trim() : undefined;
        if (!instruction) {
          this.armSilentToolWatchdog(name);
          return {
            response: { error: 'instruction is required.' },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        void this.editVisualBoard(instruction, requestedSceneId, 'voice');
        this.armSilentToolWatchdog(name);
        return {
          response: {
            ok: true,
            status: 'editing_board_now',
            instruction,
            instruction_for_tutor: `Applying your visual edit and smooth animation on screen right now! ${langGuard} Explain BOTH the requested edit AND how every connected/dependent part of the whole scene reacted realistically.`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'animate_student_drawing': {
        this.transcriptWatcher.markVisualActivity();
        const instruction = String(args.instruction ?? '').trim();
        if (!instruction) {
          this.armSilentToolWatchdog(name);
          return { response: { error: 'instruction is required.' }, scheduling: FunctionResponseScheduling.WHEN_IDLE };
        }
        const spec = await this.animateStudentDrawing(instruction, 'voice');
        this.armSilentToolWatchdog(name);
        if (!spec) {
          return {
            response: {
              error: "Could not animate the student's drawing (no student shapes on the board, or planning failed). Say so honestly; do NOT draw a substitute.",
            },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        return {
          response: {
            ok: true,
            status: 'student_drawing_moving_now',
            durationMs: spec.durationMs,
            whatIsShown: spec.narration ?? instruction,
            instruction_for_tutor: `The STUDENT's own drawing is moving on screen right now (about ${Math.round(spec.durationMs / 1000)} s). ${langGuard} Narrate what THEIR drawing is doing as it happens and why (the physics / idea), refer to it as their drawing, then ask one short question.`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'focus_board': {
        this.transcriptWatcher.markVisualActivity();
        const query = String(args.scene_id ?? '').trim();
        const matched =
          this.snapshot.scenes.find((s) => s.id === query) ??
          this.snapshot.scenes.find((s) => s.title.toLowerCase() === query.toLowerCase()) ??
          this.snapshot.scenes.find((s) => s.title.toLowerCase().includes(query.toLowerCase()));
        this.armSilentToolWatchdog(name);
        if (!matched) {
          return {
            response: { error: `No board found matching "${query}".` },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        this.jumpToScene(matched.id);
        return {
          response: {
            ok: true,
            manifest: this.getCurrentManifest(matched.id),
            instruction: `Switched focus to "${matched.title}". ${langGuard} Continue explaining this board visually.`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'set_board_step': {
        this.transcriptWatcher.markVisualActivity();
        const requestedSceneId = typeof args.scene_id === 'string' ? args.scene_id.trim() : '';
        if (requestedSceneId && requestedSceneId !== this.snapshot.activeSceneId) {
          this.focusScene(requestedSceneId);
        }
        const scene = requestedSceneId
          ? this.snapshot.scenes.find((s) => s.id === requestedSceneId) ?? this.snapshot.activeScene
          : this.snapshot.activeScene;
        if (!scene) {
          this.armSilentToolWatchdog(name);
          return {
            response: { error: 'No active visual board yet. Call create_visual_board first.' },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        const requested = String(args.step_id ?? '').trim();
        const matched =
          scene.steps.find((s) => s.id === requested) ??
          scene.steps.find((s) => s.label.toLowerCase() === requested.toLowerCase()) ??
          scene.steps.find((s) => s.id.toLowerCase().includes(requested.toLowerCase()));

        if (!matched) {
          this.armSilentToolWatchdog(name);
          return {
            response: {
              error: `Unknown step_id "${requested}". Valid step IDs: ${scene.steps.map((s) => s.id).join(', ')}`,
              manifest: this.getCurrentManifest(),
            },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }

        this.applyStepSelection(scene.id, matched.id, false);
        this.voiceSyncConductor.onExplicitStep(scene.id, matched.id);
        this.armSilentToolWatchdog(name);
        return {
          response: {
            ok: true,
            currentStep: { id: matched.id, label: matched.label, caption: matched.caption },
            manifest: this.getCurrentManifest(),
            instruction: `Board is now on "${matched.label}". ${langGuard} Explain this step in short, plain everyday words with a simple example and connect it to the whole drawing—do NOT stay silent.`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'spotlight_element': {
        this.transcriptWatcher.markVisualActivity();
        this.armSilentToolWatchdog(name);
        return {
          response: {
            ok: true,
            manifest: this.getCurrentManifest(),
            instruction: `${langGuard} Explain clearly in simple everyday words without relying on a board pointer—do NOT stay silent.`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'set_simulation_param': {
        this.transcriptWatcher.markVisualActivity();
        const key = String(args.param_key ?? '').trim();
        const rawVal = Number(args.value);
        const requestedSceneId = typeof args.scene_id === 'string' ? args.scene_id.trim() : '';
        if (requestedSceneId && requestedSceneId !== this.snapshot.activeSceneId) {
          this.focusScene(requestedSceneId);
        }
        const activeId = requestedSceneId || this.snapshot.activeSceneId;
        if (!key || !Number.isFinite(rawVal) || !activeId) {
          this.armSilentToolWatchdog(name);
          return {
            response: { error: 'Valid param_key, numeric value, and active scene are required.' },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        const paramDef = this.snapshot.activeScene?.params?.find((p) => p.key === key);
        const clamped = paramDef ? Math.min(paramDef.max, Math.max(paramDef.min, rawVal)) : rawVal;

        const prevVal = this.snapshot.paramsBySceneId[activeId]?.[key];
        const nextSceneParams = {
          ...(this.snapshot.paramsBySceneId[activeId] ?? {}),
          [key]: clamped,
        };
        const transition: SceneEditTransition = {
          nonce: ++this.editTransitionNonce,
          changedIds: [],
          paramTweens: {
            [key]: {
              ...(prevVal !== undefined ? { from: prevVal } : {}),
              to: clamped,
              durationMs: 950,
            },
          },
          durationMs: 950,
          easing: 'easeInOut',
          timestamp: Date.now(),
        };
        this.patch({
          params: nextSceneParams,
          paramsBySceneId: {
            ...this.snapshot.paramsBySceneId,
            [activeId]: nextSceneParams,
          },
          editTransitionBySceneId: {
            ...this.snapshot.editTransitionBySceneId,
            [activeId]: transition,
          },
        });
        this.pushLog('board', `Param ${key}`, String(clamped));
        this.armSilentToolWatchdog(name);
        return {
          response: {
            ok: true,
            param_key: key,
            value: clamped,
            manifest: this.getCurrentManifest(),
            instruction: `Updated "${key}" to ${clamped} on the live board. ${langGuard} Explain in short, simple everyday words what changed on screen and why—do NOT stay silent.`,
          },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      case 'consult_deep_reasoner': {
        const question = String(args.question ?? '').trim();
        if (!question) {
          return {
            response: { error: 'question is required.' },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        const result = await this.runDeepReasoner(question);
        if (!result) {
          return {
            response: { error: 'Deep reasoner request failed.' },
            scheduling: FunctionResponseScheduling.WHEN_IDLE,
          };
        }
        return {
          response: { ok: true, ...result },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
      }

      default:
        return {
          response: { error: `Unknown tool: ${name}` },
          scheduling: FunctionResponseScheduling.WHEN_IDLE,
        };
    }
  }

  private linkSceneToVoiceTurn(sceneId: string) {
    if (this.snapshot.teacherSpeaking || this.snapshot.liveTeacherTranscript) {
      this.pendingVoiceSceneId = sceneId;
      return;
    }
    if (this.lastVoiceAssistantMsgId) {
      const targetId = this.lastVoiceAssistantMsgId;
      const target = this.snapshot.messages.find((m) => m.id === targetId);
      if (target && !target.visualSceneId && Date.now() - target.createdAt < 12000) {
        this.patch({
          messages: this.snapshot.messages.map((m) =>
            m.id === targetId ? { ...m, visualSceneId: sceneId } : m,
          ),
        });
        return;
      }
    }
    this.pendingVoiceSceneId = sceneId;
  }

  // ---------------------------------------------------------------------------
  // Text Chat (/api/chat SSE & Speak-and-Draw Live Routing)
  // ---------------------------------------------------------------------------

  async sendTextMessage(
    text: string,
    attachments?: ChatAttachment[],
    options?: { forceVoice?: boolean; forceTextOnly?: boolean },
  ): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed && (!attachments || attachments.length === 0)) return;
    this.walkthrough.cancel('student typed');
    this.applyStudentLanguagePolicy(trimmed, 'text');

    const useVoice = options?.forceTextOnly
      ? false
      : options?.forceVoice
        ? true
        : this.snapshot.voiceReplyInChat;

    if (useVoice) {
      // Prime audio synchronously in user gesture before any await
      this.liveSession.primeAudio();
    }

    const priorContextTurns = useVoice ? this.buildLiveSeedTurns() : [];

    // Parts of the board the student selected or circled go with this question.
    const attentionNote = this.describeAttention();
    const marks = this.attentionLabels();
    if (attentionNote && !attachments?.length && !useVoice) {
      const shot = await this.captureAttentionSnapshot();
      if (shot) attachments = [shot];
    }
    const modelText = attentionNote ? `${attentionNote}\n\n${trimmed}` : trimmed;
    if (attentionNote) this.patch({ boardAttention: null });

    const userMsg: ChatMessage = {
      id: makeId('msg'),
      role: 'user',
      source: 'text',
      text: trimmed,
      createdAt: Date.now(),
      attachments: attachments?.length ? attachments : undefined,
      marks,
      modelText: attentionNote ? modelText : undefined,
    };

    if (useVoice) {
      this.patch({
        messages: [...this.snapshot.messages, userMsg],
        activity: {
          ...this.snapshot.activity,
          activeCue:
            this.snapshot.liveStatus === 'connected'
              ? 'Tutor explaining aloud…'
              : 'Connecting Live Voice…',
          lastError: undefined,
        },
      });
      this.pushLog('voice', 'Text -> Live Voice', trimmed.slice(0, 80));

      const connected = await this.ensureLiveConnectedForText(priorContextTurns);
      if (!connected) {
        await this.runTextChatTurn(modelText, attachments);
        return;
      }

      if (this.snapshot.teacherSpeaking) {
        this.liveSession.flushPlayback();
      }
      for (const att of (attachments ?? []).slice(0, 2)) {
        if (att.dataBase64) {
          this.liveSession.sendBoardFrame(att.dataBase64);
        }
      }

      // Fresh image of the board first, so the answer is about what is drawn now.
      this.boardEditsSinceInput.clear();
    this.studentMotionSinceInput = null;
      await this.sendBoardSnapshotNow('student typed');
      const liveTurnPrompt = this.buildTextToVoicePrompt(modelText);
      this.liveSession.sendUserText(liveTurnPrompt);
      if (trimmed.length >= 45) {
        // Generate a crisp, structured written study breakdown alongside the live spoken explanation
        void this.runTextChatTurn(modelText, attachments, {
          suppressVisualHint: true,
          isCompanionNote: true,
        });
      }
      return;
    }

    this.patch({
      messages: [...this.snapshot.messages, userMsg],
    });
    await this.runTextChatTurn(modelText, attachments);
  }

  private buildTextToVoicePrompt(trimmed: string): string {
    const manifest = this.getCurrentManifest();
    const langGuard = this.getLanguageGuardNote();
    const pacing =
      'Give a COMPLETE, thorough, easy-to-follow walkthrough in natural everyday spoken language (10–15 connected sentences — NEVER summarize vaguely or stop after 3–5 sentences): ' +
      '(1) state clearly what the text is saying and its overall goal, ' +
      '(2) break down every key property/rule in simple words, ' +
      '(3) walk step-by-step through ONE concrete numeric example with tiny numbers comparing both orders/sides explicitly, ' +
      '(4) mention any important edge case or next step in the passage, and ' +
      '(5) end with a crisp 1-sentence goal summary, then ask the student ONE short question (check understanding or offer what to explore next). ' +
      'Never stop mid-explanation without that ending — the student cannot tell whether you are finished.';
    const followUpVisualRule =
      'SHOW WHILE YOU TALK: in this answer you MUST use the board at least once, at the moment you talk about it — spotlight_element on the exact element you are describing, set_simulation_param when you talk about a value changing (for example resolution or speed), or add_to_current_board for a new detail (a highlighted pixel, a test point, an arrow). Each action appears exactly when you say the matching words, so call it right before that sentence. ' +
      'If the student just says "continue" / "كمل", pick up exactly where you stopped and keep working on the same board.';
    if (!this.snapshot.autoVisualInChat) {
      return `[Student typed or pasted in chat]: Explain this ALOUD right now in warm, simple everyday words from start to finish. ${pacing} ${langGuard} Do not redraw unless explicitly asked.\n\n${trimmed}`;
    }

    if (manifest) {
      const visibleIds = manifest.elements
        .slice(0, 10)
        .map((e) => `${e.id} (${e.label})`)
        .join(', ');
      const allBoards = JSON.stringify(this.getAllBoardsSummary());
      const facts = describeBoardForTutor(this.snapshot.activeScene);
      // A short question ("why is this pixel blank?") needs a precise answer, not
      // a 15-sentence lecture.
      const isShortQuestion = trimmed.length < 160;
      return (
        (facts ? `[${facts}]
` : '') +
        `[Student typed or pasted in chat | Current active board: "${manifest.title}" (step "${manifest.currentStepId}"), elements: ${visibleIds || 'none'} | AllBoards: ${allBoards}]: ` +
        `${BOARD_GROUNDING_RULE} ` +
        `Explain the student’s text ALOUD right now in warm, simple everyday words from start to finish. ${isShortQuestion ? SHORT_QUESTION_PACING : pacing} ${langGuard} ` +
        `${followUpVisualRule} ` +
        'VISUAL-FIRST FOLLOW-UP RULE: Never just talk on a follow-up — if the student is asking about something ALREADY on any board in AllBoards, reuse that existing board visually using focus_board (if on an earlier board) + spotlight_element, set_simulation_param, set_board_step, or add_to_current_board instead of redrawing. For ANY modification, removal, replacement, recolor, or resize on an existing drawing, call edit_visual_board (or set_simulation_param for sliders) IMMEDIATELY! ' +
        'ONLY call create_visual_board for a genuinely new topic not yet on any board (which appends below earlier drawings), and start speaking right away!\n\n' +
        trimmed
      );
    }

    return (
      '[Student typed or pasted in chat | Board is currently empty]: ' +
      'IMMEDIATELY call create_visual_board for this text (pass 3–5 ordered `beats`, one idea each). ' +
      'Then say ONLY a short, warm 2–3 sentence introduction ALOUD: what this is and why it matters, in simple everyday words. ' +
      'Do NOT explain the parts yet and do not describe the drawing: once the board is ready you will be walked through it part by part, and each part is drawn exactly as you explain it. ' +
      `${langGuard}\n\n` +
      trimmed
    );
  }

  private async runTextChatTurn(
    trimmed: string,
    attachments?: ChatAttachment[],
    options?: { suppressVisualHint?: boolean; isCompanionNote?: boolean },
  ): Promise<void> {
    this.chatAbort?.abort();
    const abort = new AbortController();
    this.chatAbort = abort;

    const assistantMsgId = makeId('msg');
    const model = this.snapshot.selectedChatModel;
    const assistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      source: 'text',
      model,
      text: '',
      createdAt: Date.now(),
      streaming: true,
    };

    this.patch({
      messages: [...this.snapshot.messages, assistantMsg],
      activity: {
        ...this.snapshot.activity,
        activeCue: options?.isCompanionNote
          ? this.snapshot.activity.activeCue
          : `Replying with ${model}…`,
        lastError: undefined,
      },
    });
    this.pushLog('reasoner', `Chat (${model})`, trimmed.slice(0, 80));

    if (
      !options?.isCompanionNote &&
      this.snapshot.liveStatus === 'connected' &&
      !this.snapshot.teacherSpeaking &&
      !this.snapshot.studentSpeaking &&
      !this.liveSession.isTurnActive()
    ) {
      if (attachments?.[0]?.dataBase64) {
        this.liveSession.sendBoardFrame(attachments[0].dataBase64);
      }
      this.liveSession.sendContextUpdate(
        [{ role: 'user', parts: [{ text: `[Student typed in chat]: ${trimmed}` }] }],
        false,
      );
    }

    const historyForRequest = [...this.snapshot.messages]
      .filter((m) => m.id !== assistantMsgId && (m.text.trim().length > 0 || (m.attachments?.length ?? 0) > 0))
      .slice(-16)
      .map((m) => ({
        role: m.role,
        text: m.modelText ?? m.text,
        attachments: m.attachments?.map((a) => ({
          mimeType: a.mimeType,
          dataBase64: a.dataBase64,
        })),
      }));

    const manifest = this.getCurrentManifest();
    const body: ChatRequest = {
      messages: historyForRequest,
      model,
      previousInteractionId:
        this.interactionModel === model ? this.previousInteractionId : undefined,
      autoVisual: options?.suppressVisualHint ? false : this.snapshot.autoVisualInChat,
      lockedLanguage: this.snapshot.lockedLanguage ?? undefined,
      boardSummary: manifest
        ? JSON.stringify({
            activeBoard: manifest,
            allBoards: this.getAllBoardsSummary(),
            // What is drawn, with the STUDENT's own shapes (StudentDrawing) — so
            // "show how MY rocket flies" is about their shapes, not a new drawing.
            boardFacts: describeBoardForTutor(
              this.snapshot.scenes.find((sc) => sc.id === this.studentDrawingSceneId()) ?? this.snapshot.activeScene,
            ),
          })
        : undefined,
    };

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: abort.signal,
      });

      if (!res.ok || !res.body) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `Chat request failed (${res.status})`);
      }

      let fullReply = '';
      if (!options?.isCompanionNote) {
        this.activeChatStreamText = '';
        this.activeChatStreamDone = false;
      }
      await readSseStream<ChatStreamEvent>(res.body, (ev) => {
        if (ev.type === 'created' && ev.interactionId) {
          this.previousInteractionId = ev.interactionId;
          this.interactionModel = model;
        } else if (ev.type === 'delta') {
          fullReply += ev.text;
          if (!options?.isCompanionNote) {
            this.activeChatStreamText = fullReply;
            this.voiceSyncConductor.onStreamText(fullReply, { isActive: true });
          }
          this.updateMessage(assistantMsgId, { text: fullReply });
        } else if (ev.type === 'visual_hint') {
          if (!options?.suppressVisualHint && this.snapshot.autoVisualInChat) {
            // The chat server always hints 'whiteboard', so 'auto' decides from the topic instead.
            const mode = chooseVisualMode(
              this.snapshot.preferredVisualMode,
              undefined,
              ev.topic,
              ev.prompt,
            );
            this.pushLog('visual', `Auto-visual from chat (${mode})`, ev.topic);
            void this.requestVisual(ev.topic, ev.prompt, mode, 'chat', assistantMsgId);
          }
        } else if (ev.type === 'board_cue') {
          this.applyChatBoardCue(ev);
        } else if (ev.type === 'done') {
          if (ev.interactionId) {
            this.previousInteractionId = ev.interactionId;
            this.interactionModel = model;
          }
          if (!options?.isCompanionNote) {
            this.activeChatStreamDone = true;
            this.voiceSyncConductor.onTurnFinished('text');
          }
          this.updateMessage(assistantMsgId, { streaming: false });
        } else if (ev.type === 'error') {
          throw new Error(ev.error);
        }
      });
      if (!options?.isCompanionNote) {
        this.activeChatStreamDone = true;
      }

      this.updateMessage(assistantMsgId, { streaming: false });
      this.patch({
        activity: { ...this.snapshot.activity, activeCue: undefined },
      });

      if (
        !options?.isCompanionNote &&
        this.snapshot.liveStatus === 'connected' &&
        fullReply.trim() &&
        !this.snapshot.teacherSpeaking &&
        !this.snapshot.studentSpeaking &&
        !this.liveSession.isTurnActive()
      ) {
        this.liveSession.sendContextUpdate(
          [{ role: 'model', parts: [{ text: fullReply.trim() }] }],
          false,
        );
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      const message = err instanceof Error ? err.message : String(err);
      this.updateMessage(assistantMsgId, {
        text: this.snapshot.messages.find((m) => m.id === assistantMsgId)?.text || `Error: ${message}`,
        streaming: false,
      });
      this.patch({
        activity: {
          ...this.snapshot.activity,
          activeCue: undefined,
          lastError: message,
        },
      });
      this.pushLog('reasoner', 'Chat error', message);
    }
  }

  async explainSceneAloud(sceneId: string): Promise<void> {
    this.liveSession.primeAudio();
    const scene = this.snapshot.scenes.find((s) => s.id === sceneId);
    if (!scene) return;

    this.jumpToScene(sceneId);
    const priorContextTurns = this.buildLiveSeedTurns();
    this.patch({
      activity: {
        ...this.snapshot.activity,
        activeCue:
          this.snapshot.liveStatus === 'connected'
            ? `Explaining "${scene.title}" aloud…`
            : 'Connecting Live Voice…',
        lastError: undefined,
      },
    });
    this.pushLog('voice', 'Explain board aloud', scene.title);

    const connected = await this.ensureLiveConnectedForText(priorContextTurns);
    if (!connected) {
      this.patch({
        activity: { ...this.snapshot.activity, activeCue: undefined },
      });
      return;
    }

    if (this.snapshot.teacherSpeaking) {
      this.liveSession.flushPlayback();
    }

    const firstStepId =
      scene.kind === 'whiteboard' ? scene.layers[0]?.id : scene.steps[0]?.id;
    if (firstStepId) {
      this.applyStepSelection(scene.id, firstStepId, false);
      this.voiceSyncConductor.attachScene(scene.id, 'voice');
      this.voiceSyncConductor.updateSceneData(scene);
    }

    const manifest = this.getCurrentManifest(sceneId);
    const prompt =
      `[Student clicked "Explain" on drawing "${scene.title}"]: Walk me through this drawing ALOUD from start to finish in short, super simple everyday sentences with ONE concrete everyday example using tiny easy numbers. ` +
      'Step through its layers with set_board_step as you talk. DO NOT call create_visual_board.\n' +
      `BoardManifest: ${JSON.stringify(manifest)}`;
    this.liveSession.sendUserText(prompt);
  }

  async explainMessageAloud(messageId: string): Promise<void> {
    this.liveSession.primeAudio();
    const msg = this.snapshot.messages.find((m) => m.id === messageId);
    if (!msg || !msg.text.trim()) return;

    const linkedScene = msg.visualSceneId
      ? this.snapshot.scenes.find((s) => s.id === msg.visualSceneId)
      : undefined;
    if (linkedScene) {
      this.jumpToScene(linkedScene.id);
    }

    const priorContextTurns = this.buildLiveSeedTurns();
    this.patch({
      activity: {
        ...this.snapshot.activity,
        activeCue:
          this.snapshot.liveStatus === 'connected'
            ? 'Explaining reply aloud…'
            : 'Connecting Live Voice…',
        lastError: undefined,
      },
    });
    this.pushLog('voice', 'Explain message aloud', msg.text.slice(0, 80));

    const connected = await this.ensureLiveConnectedForText(priorContextTurns);
    if (!connected) {
      this.patch({
        activity: { ...this.snapshot.activity, activeCue: undefined },
      });
      return;
    }

    if (this.snapshot.teacherSpeaking) {
      this.liveSession.flushPlayback();
    }

    const manifest = linkedScene ? this.getCurrentManifest(linkedScene.id) : this.getCurrentManifest();
    const excerpt = msg.text.slice(0, 1400);
    const prompt = linkedScene
      ? `[Student clicked "Explain aloud" on this reply linked to "${linkedScene.title}"]: Explain these ideas ALOUD in short, plain everyday words with one clear real-life example (tiny easy numbers) while walking through the existing drawing using set_board_step. DO NOT call create_visual_board.\nBoardManifest: ${JSON.stringify(manifest)}\n\nExplanation to talk through:\n${excerpt}`
      : `[Student clicked "Explain aloud" on this reply]: Explain this ALOUD right now in short, plain everyday words with one clear real-life example (tiny easy numbers) from start to finish${this.snapshot.autoVisualInChat ? ' (and call create_visual_board if a live drawing is helpful and not already on screen)' : ''}.\n${manifest ? `Current BoardManifest: ${JSON.stringify(manifest)}\n` : ''}\nExplanation to talk through:\n${excerpt}`;
    this.liveSession.sendUserText(prompt);
  }

  private applyChatBoardCue(ev: Extract<ChatStreamEvent, { type: 'board_cue' }>) {
    const activeId = this.snapshot.activeSceneId;
    if (!activeId) return;

        if (ev.action === 'spotlight') {
          this.setBoardSpotlight(activeId, {
            elementId: ev.target,
            note: ev.note,
            style: 'ring',
            color: 'amber',
            timestamp: Date.now(),
          });
          this.pushLog('board', 'Chat cue: spotlight', `${ev.target}${ev.note ? ` — ${ev.note}` : ''}`);
          return;
        }

        if (ev.action === 'focus') {
          this.jumpToScene(ev.target);
          this.pushLog('board', 'Chat cue: focus', ev.target);
          return;
        }

        if (ev.action === 'student') {
          void this.animateStudentDrawing(ev.note || 'Animate the student drawing', 'chat');
          return;
        }

        if (ev.action === 'edit') {
          const targetSceneId =
            ev.target === 'active'
              ? activeId
              : this.snapshot.scenes.find(
                  (s) => s.id === ev.target || s.title.toLowerCase() === ev.target.toLowerCase(),
                )?.id ?? activeId;
          void this.editVisualBoard(ev.note || ev.target, targetSceneId, 'chat');
          return;
        }

    if (ev.action === 'param') {
      const val = Number(ev.value);
      if (Number.isFinite(val)) {
        const prevVal = this.snapshot.paramsBySceneId[activeId]?.[ev.target];
        this.setParamForScene(activeId, ev.target, val);
        const clampedVal = this.snapshot.paramsBySceneId[activeId]?.[ev.target] ?? val;
        const transition: SceneEditTransition = {
          nonce: ++this.editTransitionNonce,
          changedIds: [],
          paramTweens: {
            [ev.target]: {
              ...(prevVal !== undefined ? { from: prevVal } : {}),
              to: clampedVal,
              durationMs: 950,
            },
          },
          durationMs: 950,
          easing: 'easeInOut',
          timestamp: Date.now(),
        };
        this.patch({
          editTransitionBySceneId: {
            ...this.snapshot.editTransitionBySceneId,
            [activeId]: transition,
          },
        });
        this.pushLog('board', 'Chat cue: param', `${ev.target} = ${val}`);
      }
      return;
    }

    if (ev.action === 'step') {
      const activeScene = this.snapshot.scenes.find((s) => s.id === activeId);
      if (activeScene?.steps.some((s) => s.id === ev.target)) {
        this.selectStepForScene(activeId, ev.target);
        this.pushLog('board', 'Chat cue: step', ev.target);
      } else if (this.snapshot.scenes.some((s) => s.id === ev.target)) {
        this.jumpToScene(ev.target);
      }
    }
  }

  private updateMessage(id: string, patch: Partial<ChatMessage>) {
    this.patch({
      messages: this.snapshot.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });
  }

  // ---------------------------------------------------------------------------
  // Visual Director (/api/visual SSE — live NDJSON whiteboard + structured + simulation)
  // ---------------------------------------------------------------------------

  async requestVisual(
    topic: string,
    prompt: string,
    mode?: PreferredVisualMode,
    source: 'live' | 'chat' = 'chat',
    linkMessageId?: string,
    beats?: string[],
    options?: {
      holdForWalkthrough?: boolean;
      /** Streamed chalk boards: called once the first step's elements have arrived. */
      onFirstStepReady?: (scene: VisualBoardScene) => void;
    },
  ): Promise<VisualBoardScene | null> {
    mode = ACTIVE_VISUAL_MODE; // one board mode for now
    this.visualAbort?.abort();
    // Voice boards are narrated step by step by the walkthrough once complete, so
    // they stay blank while building instead of being paced against free speech.
    const hold = Boolean(options?.holdForWalkthrough);
    const abort = new AbortController();
    this.visualAbort = abort;
    const requestStartedAt = Date.now();

    const requested = mode ?? this.snapshot.preferredVisualMode;
    void requested;
    const resolvedMode: ConcreteVisualMode = ACTIVE_VISUAL_MODE;
    const isWhiteboardMode = resolvedMode === 'whiteboard';
    const isChalkMode = resolvedMode === 'chalk_scene';
    // Streamed boards (whiteboard + chalk) open instantly and fill in live: no loader.
    const clientSceneId = isWhiteboardMode
      ? makeId('wb')
      : isChalkMode
        ? makeId('chalk')
        : undefined;
    const shouldPace =
      !hold &&
      (source === 'live' ||
      this.snapshot.teacherSpeaking ||
      this.liveSession.isTurnActive() ||
      Boolean(linkMessageId));
    if (hold && clientSceneId) this.heldSceneIds.add(clientSceneId);
    if (clientSceneId) {
      this.patch({
        boardPrep: {
          sceneId: clientSceneId,
          title: plainMath(topic),
          stage: 'planning',
          parts: 0,
          startedAt: requestStartedAt,
          held: hold,
        },
      });
      if (hold) this.startPrepBridge(clientSceneId, topic);
    }
    let delivered = false;

    if (clientSceneId) {
      const instantScene: VisualBoardScene = isChalkMode
        ? {
            id: clientSceneId,
            kind: 'chalk_scene',
            title: topic,
            subtitle: beats?.length ? beats.join(' · ') : undefined,
            topic,
            createdAt: Date.now(),
            source,
            width: 960,
            height: 540,
            durationMs: 1000,
            elements: [],
            captions: [],
            steps: [],
            isBuilding: true,
            streamedUntilMs: 0,
          }
        : {
        id: clientSceneId,
        kind: 'whiteboard',
        title: topic,
        subtitle: beats?.length ? beats.join(' · ') : 'Sketching live…',
        topic,
        createdAt: Date.now(),
        source,
        width: 960,
        height: 540,
        layers: [],
        steps: [],
        runCommands: [],
        isBuilding: true,
        buildProgress: 10,
        buildStatus: 'Sketching live…',
      };
      if (shouldPace) {
        const paceMode =
          source === 'live' || this.snapshot.teacherSpeaking || this.liveSession.isTurnActive()
            ? 'voice'
            : 'text';
        this.voiceSyncConductor.attachScene(clientSceneId, paceMode, Date.now(), {
          alreadyFinished: paceMode === 'text' && this.activeChatStreamDone,
          initialText:
            paceMode === 'text'
              ? this.activeChatStreamText
              : this.snapshot.liveTeacherTranscript,
        });
      }
      this.activateScene(instantScene, true, false, true);
      if (linkMessageId) {
        this.updateMessage(linkMessageId, { visualSceneId: clientSceneId });
      }
      this.patch({
        loadingVisualMessage: undefined,
        loadingVisualProgress: 10,
        loadingSketchParts: [],
        activity: {
          ...this.snapshot.activity,
          visual: 'streaming',
          activeCue: `Drawing "${topic}" live…`,
          lastError: undefined,
        },
      });
    } else {
      this.startVisualProgress(8, 88);
      this.patch({
        loadingVisualMessage: `Sketching "${topic}"…`,
        loadingVisualProgress: 8,
        loadingSketchParts: [],
        activity: {
          ...this.snapshot.activity,
          visual: 'generating',
          activeCue: `Visual Director sketching ${topic}…`,
          lastError: undefined,
        },
      });
    }
    this.pushLog('visual', `Requesting ${resolvedMode} board`, topic);

    const manifest = this.getCurrentManifest();
    const latestUserMsg = [...this.snapshot.messages]
      .reverse()
      .find((m) => m.role === 'user')?.text?.trim();
    const activeLang = this.snapshot.lockedLanguage ?? this.studentLanguageHint;
    const contextParts = [
      manifest ? `Previous board: ${manifest.title}` : '',
      activeLang ? `Student language: ${activeLang}.` : '',
      latestUserMsg ? `Student question: ${latestUserMsg.slice(0, 260)}` : '',
      this.snapshot.liveTeacherTranscript
        ? `Live tutor narration: ${this.snapshot.liveTeacherTranscript.slice(0, 300)}`
        : '',
    ].filter(Boolean);
    const body: VisualRequest = {
      topic,
      prompt,
      mode: resolvedMode,
      beats,
      sceneId: clientSceneId,
      contextSummary: contextParts.length > 0 ? contextParts.join(' ') : undefined,
      source,
    };

    try {
      const res = await fetch('/api/visual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: abort.signal,
      });

      if (!res.ok || !res.body) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `Visual request failed (${res.status})`);
      }

      let createdScene: VisualBoardScene | null = null;
      // True when the board is already on screen (instant whiteboard / chalk scene).
      let hasWhiteboardInit = Boolean(clientSceneId);
      let firstStepReadySent = false;

      await readSseStream<VisualStreamEvent>(res.body, (ev) => {
        if (ev.type === 'status' || ev.type === 'skeleton') {
          const nextPct =
            typeof ev.progress === 'number'
              ? Math.max(this.snapshot.loadingVisualProgress ?? 0, Math.min(99, Math.round(ev.progress)))
              : this.snapshot.loadingVisualProgress;
          this.patch({
            loadingVisualMessage:
              hasWhiteboardInit
                ? undefined
                : ev.type === 'status'
                  ? ev.message
                  : this.snapshot.loadingVisualMessage,
            loadingVisualProgress: nextPct,
            activity: {
              ...this.snapshot.activity,
              visual: 'streaming',
              activeCue: ev.type === 'status' ? ev.message : this.snapshot.activity.activeCue,
            },
          });
        } else if (ev.type === 'sketch_cue') {
          const nextPct = Math.max(
            this.snapshot.loadingVisualProgress ?? 0,
            Math.min(98, Math.round(ev.progress)),
          );
          this.patch({
            loadingVisualMessage: hasWhiteboardInit ? undefined : ev.message,
            loadingVisualProgress: nextPct,
            loadingSketchParts: ev.detectedParts,
            activity: {
              ...this.snapshot.activity,
              visual: 'streaming',
              activeCue: ev.message,
            },
          });
        } else if (ev.type === 'partial_scene' && ev.scene.kind === 'chalk_scene') {
          // Streamed chalk scene: header first, then one more element per event.
          // Held boards stay blank (walkthrough); others draw each element live.
          if (hold) this.heldSceneIds.add(ev.scene.id);
          createdScene = ev.scene;
          this.activateScene(ev.scene, true, true);
          if (this.voiceSyncConductor.isTracking(ev.scene.id)) {
            this.voiceSyncConductor.updateSceneData(ev.scene);
          }
          if (!firstStepReadySent && options?.onFirstStepReady && isChalkFirstStepReady(ev.scene)) {
            firstStepReadySent = true;
            options.onFirstStepReady(ev.scene);
          }
          this.patch({
            loadingVisualMessage: undefined,
            loadingVisualProgress: undefined,
            activity: {
              ...this.snapshot.activity,
              visual: 'streaming',
              activeCue: `Drawing "${ev.scene.title}" live (${ev.scene.elements.length} parts)…`,
            },
          });
        } else if (ev.type === 'partial_scene') {
          if (hold) this.heldSceneIds.add(ev.scene.id);
          const nextPct = Math.max(
            this.snapshot.loadingVisualProgress ?? 0,
            Math.min(96, Math.round(ev.progress)),
          );
          this.activateScene(ev.scene, true, true);
          this.patch({
            loadingVisualMessage: `Drawing step ${ev.scene.steps.length} live…`,
            loadingVisualProgress: nextPct,
            activity: {
              ...this.snapshot.activity,
              visual: 'streaming',
              activeCue: `Drawing step ${ev.scene.steps.length} live…`,
            },
          });
          if (linkMessageId) {
            this.updateMessage(linkMessageId, { visualSceneId: ev.scene.id });
          }
        } else if (ev.type === 'whiteboard_init') {
          this.stopVisualProgress();
          hasWhiteboardInit = true;
          const existing = this.snapshot.scenes.find((s) => s.id === ev.scene.id);
          const initScene: WhiteboardVisualScene =
            existing && existing.kind === 'whiteboard'
              ? {
                  ...existing,
                  title: ev.scene.title || existing.title,
                  subtitle: ev.scene.subtitle || existing.subtitle,
                  params: ev.scene.params ?? existing.params,
                  isBuilding: true,
                  buildProgress: ev.progress,
                }
              : {
                  ...ev.scene,
                  isBuilding: true,
                  buildProgress: ev.progress,
                };
          createdScene = initScene;
          this.updateBoardPrep(initScene.id, { title: plainMath(initScene.title) });
          if (!this.voiceSyncConductor.isTracking(initScene.id) && shouldPace) {
            const paceMode =
              source === 'live' || this.snapshot.teacherSpeaking || this.liveSession.isTurnActive()
                ? 'voice'
                : 'text';
            this.voiceSyncConductor.attachScene(initScene.id, paceMode, Date.now(), {
              alreadyFinished: paceMode === 'text' && this.activeChatStreamDone,
              initialText:
                paceMode === 'text'
                  ? this.activeChatStreamText
                  : this.snapshot.liveTeacherTranscript,
            });
          }
          this.activateScene(initScene, true, Boolean(existing), !existing);
          this.patch({
            loadingVisualMessage: undefined,
            loadingVisualProgress: ev.progress,
            loadingSketchParts: [],
            activity: {
              ...this.snapshot.activity,
              visual: 'streaming',
              activeCue: `Drawing "${initScene.title}" live…`,
            },
          });
          this.pushLog('board', 'Whiteboard init', initScene.title);
          if (linkMessageId) {
            this.updateMessage(linkMessageId, { visualSceneId: initScene.id });
          }
        } else if (ev.type === 'whiteboard_step') {
          const existing = this.snapshot.scenes.find((s) => s.id === ev.sceneId);
          if (existing && existing.kind === 'whiteboard') {
            const hasLayer = existing.layers.some((l) => l.id === ev.layer.id);
            const nextLayers = hasLayer
              ? existing.layers.map((l) =>
                  l.id === ev.layer.id
                    ? { ...ev.layer, commands: l.commands.length > 0 ? l.commands : ev.layer.commands }
                    : l,
                )
              : [...existing.layers, ev.layer];
            const stepEntry = {
              id: ev.layer.id,
              label: ev.layer.label,
              caption: ev.layer.speakCue,
            };
            const hasStep = existing.steps.some((s) => s.id === ev.layer.id);
            const nextSteps = hasStep
              ? existing.steps.map((s) => (s.id === ev.layer.id ? stepEntry : s))
              : [...existing.steps, stepEntry];
            const updated: WhiteboardVisualScene = {
              ...existing,
              layers: nextLayers,
              steps: nextSteps,
              isBuilding: true,
              buildProgress: ev.progress,
              buildStatus: ev.message ?? ev.layer.label,
            };
            createdScene = updated;
            this.replaceSceneInPlace(updated);
            this.updateBoardPrep(ev.sceneId, { stage: 'drawing', parts: updated.layers.length });
            if (this.voiceSyncConductor.isTracking(ev.sceneId)) {
              this.voiceSyncConductor.updateSceneData(updated);
            } else if (!this.heldSceneIds.has(ev.sceneId)) {
              this.applyStepSelection(ev.sceneId, ev.layer.id, false);
            }
            this.patch({
              loadingVisualProgress: ev.progress,
              activity: {
                ...this.snapshot.activity,
                visual: 'streaming',
                activeCue: ev.message ?? `Drawing ${ev.layer.label}…`,
              },
            });
          }
        } else if (ev.type === 'whiteboard_cmd') {
          const existing = this.snapshot.scenes.find((s) => s.id === ev.sceneId);
          if (existing && existing.kind === 'whiteboard') {
            let nextLayers = existing.layers;
            let nextSteps = existing.steps;
            const targetIdx = existing.layers.findIndex((l) => l.id === ev.layerId);
            if (targetIdx >= 0) {
              const target = existing.layers[targetIdx];
              const alreadyHasCmd = target.commands.some((c) => c.id === ev.cmd.id);
              if (!alreadyHasCmd) {
                const updatedLayer = {
                  ...target,
                  commands: [...target.commands, ev.cmd],
                };
                nextLayers = existing.layers.map((l, i) => (i === targetIdx ? updatedLayer : l));
              }
            } else {
              const newLayer: WhiteboardLayer = {
                id: ev.layerId,
                label: ev.layerId,
                speakCue: '',
                commands: [ev.cmd],
              };
              nextLayers = [...existing.layers, newLayer];
              if (!existing.steps.some((s) => s.id === ev.layerId)) {
                nextSteps = [...existing.steps, { id: ev.layerId, label: ev.layerId }];
              }
            }
            const updated: WhiteboardVisualScene = {
              ...existing,
              layers: nextLayers,
              steps: nextSteps,
              isBuilding: true,
              buildProgress: ev.progress,
            };
            createdScene = updated;
            this.replaceSceneInPlace(updated);
            if (this.voiceSyncConductor.isTracking(ev.sceneId)) {
              this.voiceSyncConductor.updateSceneData(updated);
            } else if (!this.heldSceneIds.has(ev.sceneId)) {
              this.applyStepSelection(ev.sceneId, ev.layerId, false);
            }
          }
        } else if (ev.type === 'whiteboard_layer') {
          const existing = this.snapshot.scenes.find((s) => s.id === ev.sceneId);
          if (existing && existing.kind === 'whiteboard') {
            const hasLayer = existing.layers.some((l) => l.id === ev.layer.id);
            const nextLayers = hasLayer
              ? existing.layers.map((l) => (l.id === ev.layer.id ? ev.layer : l))
              : [...existing.layers, ev.layer];

            const stepEntry = {
              id: ev.layer.id,
              label: ev.layer.label,
              caption: ev.layer.speakCue,
            };
            const hasStep = existing.steps.some((s) => s.id === ev.layer.id);
            const nextSteps = hasStep
              ? existing.steps.map((s) => (s.id === ev.layer.id ? stepEntry : s))
              : [...existing.steps, stepEntry];

            const updated: WhiteboardVisualScene = {
              ...existing,
              layers: nextLayers,
              steps: nextSteps,
              isBuilding: true,
              buildProgress: ev.progress,
              buildStatus: ev.message,
            };
            createdScene = updated;
            this.replaceSceneInPlace(updated);
            if (this.voiceSyncConductor.isTracking(ev.sceneId)) {
              this.voiceSyncConductor.updateSceneData(updated);
            } else if (!this.heldSceneIds.has(ev.sceneId)) {
              this.applyStepSelection(ev.sceneId, ev.layer.id, false);
            }
            this.patch({
              loadingVisualProgress: ev.progress,
              activity: {
                ...this.snapshot.activity,
                visual: 'streaming',
                activeCue: ev.message,
              },
            });
          }
        } else if (ev.type === 'whiteboard_run') {
          const existing = this.snapshot.scenes.find((s) => s.id === ev.sceneId);
          if (existing && existing.kind === 'whiteboard') {
            const runStep = {
              id: 'run',
              label: '▶ Full Animation',
              caption: ev.runSpeakCue,
            };
            const hasRunStep = existing.steps.some((s) => s.id === 'run');
            const nextSteps = hasRunStep
              ? existing.steps.map((s) => (s.id === 'run' ? runStep : s))
              : [...existing.steps, runStep];

            const updated: WhiteboardVisualScene = {
              ...existing,
              runCommands: ev.runCommands,
              runSpeakCue: ev.runSpeakCue,
              runSyncKeywords: ev.runSyncKeywords,
              steps: nextSteps,
              buildProgress: ev.progress,
              buildStatus: 'Full animation running',
            };
            createdScene = updated;
            this.replaceSceneInPlace(updated);
            if (this.voiceSyncConductor.isTracking(ev.sceneId)) {
              this.voiceSyncConductor.updateSceneData(updated);
            } else if (!this.heldSceneIds.has(ev.sceneId)) {
              this.applyStepSelection(ev.sceneId, 'run', false);
            }
            this.patch({
              loadingVisualProgress: ev.progress,
              activity: {
                ...this.snapshot.activity,
                visual: 'streaming',
                activeCue: 'Full animation running…',
              },
            });
          }
        } else if (ev.type === 'scene') {
          this.stopVisualProgress();
          const finalScene: VisualBoardScene =
            ev.scene.kind === 'whiteboard'
              ? { ...ev.scene, isBuilding: false, buildProgress: 100, buildStatus: undefined }
              : ev.scene;
          createdScene = finalScene;
          if (hold) this.heldSceneIds.add(finalScene.id);
          // Non-streamed boards (chalk / structured / simulation) arrive whole: start pacing
          // them against the tutor's speech now, before activation picks the first step.
          if (shouldPace && !this.voiceSyncConductor.isTracking(finalScene.id)) {
            const paceMode =
              source === 'live' || this.snapshot.teacherSpeaking || this.liveSession.isTurnActive()
                ? 'voice'
                : 'text';
            this.voiceSyncConductor.attachScene(finalScene.id, paceMode, Date.now(), {
              alreadyFinished: paceMode === 'text' && this.activeChatStreamDone,
              initialText:
                paceMode === 'text'
                  ? this.activeChatStreamText
                  : this.snapshot.liveTeacherTranscript,
            });
          }
          this.activateScene(finalScene, true, true, !hasWhiteboardInit);
          if (this.voiceSyncConductor.isTracking(finalScene.id)) {
            this.voiceSyncConductor.updateSceneData(finalScene);
            const timeline = this.liveSession.getPlaybackTimeline();
            const lastTeacherOut = this.liveSession.getLastTeacherOutputAt();
            // The tutor already finished talking before this board arrived: either it
            // spoke after the request began, or the board simply took longer than the
            // speech. Without this the board would sit gated on its first beat forever.
            const tutorSpokeForThisBoard =
              lastTeacherOut > requestStartedAt + 300 ||
              (lastTeacherOut > 0 && Date.now() - requestStartedAt > 6000);
            if (
              this.voiceSyncConductor.isTracking(finalScene.id) &&
              (source === 'live' || this.snapshot.liveStatus === 'connected') &&
              !timeline.playing &&
              !this.liveSession.isTurnActive() &&
              tutorSpokeForThisBoard &&
              Date.now() - lastTeacherOut > 1400
            ) {
              this.voiceSyncConductor.onTurnFinished(source === 'live' ? 'voice' : 'text');
            }
          }
          this.patch({
            loadingVisualMessage: undefined,
            loadingVisualProgress: undefined,
            loadingSketchParts: [],
            activity: {
              ...this.snapshot.activity,
              visual: 'idle',
              activeCue: undefined,
              syncLatencyMs: ev.latencyMs,
            },
          });
          this.pushLog('board', `Board ready (${ev.latencyMs}ms)`, finalScene.title);
          // Fact-check it in the background; fixes usually land before their part is shown.
          void this.verifyBoard(finalScene.id);

          if (linkMessageId) {
            this.updateMessage(linkMessageId, { visualSceneId: finalScene.id });
          }
          this.scheduleBoardSnapshot();
        } else if (ev.type === 'whiteboard_companion') {
          const companion: WhiteboardVisualScene = {
            ...ev.scene,
            isBuilding: false,
            buildProgress: 100,
          };
          if (createdScene && this.voiceSyncConductor.isTracking(createdScene.id)) {
            this.voiceSyncConductor.queueCompanionScene(companion);
            this.pushLog('board', 'Companion queued for voice sync', companion.title);
          } else if (hold && createdScene) {
            this.heldSceneIds.add(companion.id);
            this.heldCompanionBySceneId.set(createdScene.id, companion);
            this.pushLog('board', 'Companion queued for walkthrough', companion.title);
          } else {
            const initParams: Record<string, number> = {};
            for (const p of companion.params ?? []) {
              initParams[p.key] = p.value;
            }
            const defaultStep = companion.steps[companion.steps.length - 1]?.id ?? 'run';
            const hasComp = this.snapshot.scenes.some((s) => s.id === companion.id);
            const nextScenes = hasComp
              ? this.snapshot.scenes.map((s) => (s.id === companion.id ? companion : s))
              : [...this.snapshot.scenes, companion];
            this.patch({
              scenes: nextScenes,
              stepBySceneId: {
                ...this.snapshot.stepBySceneId,
                [companion.id]: defaultStep,
              },
              paramsBySceneId: {
                ...this.snapshot.paramsBySceneId,
                [companion.id]: {
                  ...initParams,
                  ...(this.snapshot.paramsBySceneId[companion.id] ?? {}),
                },
              },
            });
            this.pushLog('board', 'Companion visual ready', companion.title);
          }
        } else if (ev.type === 'error') {
          throw new Error(ev.error);
        }
      });

      const resultScene = createdScene as VisualBoardScene | null;
      if (!resultScene) {
        this.stopVisualProgress();
        this.patch({
          loadingVisualMessage: undefined,
          loadingVisualProgress: undefined,
          loadingSketchParts: [],
          activity: { ...this.snapshot.activity, visual: 'idle', activeCue: undefined },
        });
      } else if (resultScene.kind === 'chalk_scene' && resultScene.isBuilding) {
        // Stream closed after partials without a final scene: show what arrived.
        const finalized: ChalkVisualScene = { ...resultScene, isBuilding: false };
        createdScene = finalized;
        this.replaceSceneInPlace(finalized);
        this.patch({
          loadingVisualMessage: undefined,
          loadingVisualProgress: undefined,
          activity: { ...this.snapshot.activity, visual: 'idle', activeCue: undefined },
        });
      } else if (resultScene.kind === 'whiteboard' && resultScene.isBuilding) {
        // Safety finalize if stream closed right after layers without final scene event
        const finalized: WhiteboardVisualScene = {
          ...resultScene,
          isBuilding: false,
          buildProgress: 100,
        };
        createdScene = finalized;
        this.replaceSceneInPlace(finalized);
        this.patch({
          loadingVisualMessage: undefined,
          loadingVisualProgress: undefined,
          loadingSketchParts: [],
          activity: { ...this.snapshot.activity, visual: 'idle', activeCue: undefined },
        });
      }
      delivered = Boolean(createdScene);
      return createdScene;
    } catch (err) {
      this.stopVisualProgress();
      if (isChalkMode && clientSceneId) this.dropEmptyInstantScene(clientSceneId);
      if (abort.signal.aborted) return null;
      const message = err instanceof Error ? err.message : String(err);
      this.patch({
        loadingVisualMessage: undefined,
        loadingVisualProgress: undefined,
        loadingSketchParts: [],
        activity: {
          ...this.snapshot.activity,
          visual: 'error',
          activeCue: undefined,
          lastError: message,
        },
      });
      this.pushLog('visual', 'Visual error', message);
      return null;
    } finally {
      // Marks "no board request in flight" — read by the transcript watcher.
      if (this.visualAbort === abort) this.visualAbort = undefined;
      // A voice board stays "being prepared" until the tutor starts on it.
      if (clientSceneId && (!hold || !delivered)) this.clearBoardPrep(clientSceneId);
    }
  }

  /**
   * Background fact-check of a finished board (whiteboard / chalk). A slower
   * reasoning pass tests the drawing numerically (e.g. which pixel centres are
   * inside the triangle) and repairs real errors in place, then tells the tutor
   * so its explanation matches the corrected drawing.
   */
  /**
   * Reviews a board and repairs it in place. Whiteboards are rendered
   * off-screen as the student will see them; overlaps / cut-off edges are
   * measured exactly, and the picture goes to a vision reviewer that checks it
   * makes sense for the concept (right representation, no meaningless marks,
   * clean layout, correct numbers). After a repair the board is checked once
   * more. The returned promise lets the walkthrough wait for the check.
   */
  private verifyBoard(sceneId: string, reason: 'new' | 'edit' = 'new'): Promise<void> {
    if (reason === 'new') {
      if (this.verifiedSceneIds.has(sceneId)) return this.boardReviews.get(sceneId) ?? Promise.resolve();
      this.verifiedSceneIds.add(sceneId);
    }
    const review = this.runBoardReview(sceneId, 1).finally(() => {
      if (this.boardReviews.get(sceneId) === review) this.boardReviews.delete(sceneId);
    });
    this.boardReviews.set(sceneId, review);
    return review;
  }

  /** Moves the "being made" status of `sceneId` on (only from `fromStages`, if given). */
  private updateBoardPrep(sceneId: string, change: Partial<BoardPrep>, fromStages?: BoardPrep['stage'][]) {
    const prep = this.snapshot.boardPrep;
    if (!prep || prep.sceneId !== sceneId) return;
    if (fromStages && !fromStages.includes(prep.stage)) return;
    if (change.stage && change.stage !== prep.stage) {
      this.pushLog('board', 'Board status', `${change.stage}${change.parts ? ` (part ${change.parts})` : ''}`);
    }
    this.patch({ boardPrep: { ...prep, ...change } });
  }

  private clearBoardPrep(sceneId: string) {
    const prep = this.snapshot.boardPrep;
    if (!prep || prep.sceneId !== sceneId) return;
    this.stopPrepBridge();
    this.patch({ boardPrep: null });
  }

  /**
   * A voice board takes a while (drawing, then the check). The tutor fills it
   * with context (why the topic matters, where it shows up); the explanation
   * waits for the drawing. Each time it goes quiet and the board is still not
   * ready, it is asked for one more piece of context (PREP_BRIDGE_ASKS), so
   * the student is never left in silence. Never a question: the student's
   * answer would cut into the walkthrough.
   */
  private startPrepBridge(sceneId: string, topic: string) {
    this.stopPrepBridge();
    let quietSince = Date.now();
    let bridges = 0;
    this.prepBridgeTimer = setInterval(() => {
      const prep = this.snapshot.boardPrep;
      if (
        !prep ||
        prep.sceneId !== sceneId ||
        prep.stage === 'ready' ||
        this.walkthrough.isActive() ||
        this.snapshot.liveStatus !== 'connected' ||
        bridges >= PREP_BRIDGE_ASKS.length
      ) {
        this.stopPrepBridge();
        return;
      }
      const now = Date.now();
      // A turn that stopped mid-sentence and never finished counts as quiet.
      const stalled = this.liveSession.isTurnStalled();
      if (
        this.snapshot.studentSpeaking ||
        (this.snapshot.teacherSpeaking && !stalled) ||
        (this.liveSession.isTurnActive() && !stalled) ||
        this.liveSession.isAudioPlaying() ||
        this.lastStudentSpeechAt > quietSince
      ) {
        quietSince = now;
        return;
      }
      // Before the introduction starts there is a short natural pause: wait
      // longer then, so the bridge never lands on top of the introduction.
      const spokeSince = this.liveSession.getLastTeacherOutputAt() > prep.startedAt;
      const wait = bridges > 0 ? PREP_NEXT_BRIDGE_MS : spokeSince ? PREP_FIRST_BRIDGE_MS : PREP_FIRST_BRIDGE_MS + 2000;
      if (now - quietSince < wait) return;
      bridges += 1;
      quietSince = now;
      const langGuard = this.getLanguageGuardNote();
      // More context while the student waits; the explanation waits for the drawing.
      const ask = PREP_BRIDGE_ASKS[bridges - 1](topic);
      this.pushLog('voice', 'Talking while the board is drawn', `bridge ${bridges}, ${Math.round((now - prep.startedAt) / 1000)}s in (${prep.stage})`);
      this.liveSession.sendUserText(
        `[The drawing is still being made and checked. ${ask} Continue naturally from what you just said and do not repeat it. Do not explain how it works yet (no steps, formulas or examples), do not greet, and do not ask a question. ${langGuard}]`,
      );
    }, 400);
  }

  private stopPrepBridge() {
    if (this.prepBridgeTimer !== undefined) {
      clearInterval(this.prepBridgeTimer);
      this.prepBridgeTimer = undefined;
    }
  }

  /** Logs a long pause in the tutor's voice and what it was waiting for. */
  private noteTutorVoiceResumed(startDelayMs: number) {
    const endedAt = this.tutorAudioEndedAt;
    this.tutorAudioEndedAt = 0;
    if (!endedAt || this.lastStudentSpeechAt > endedAt) return;
    const gapMs = Date.now() + Math.max(0, startDelayMs) - endedAt;
    if (gapMs < SILENT_GAP_LOG_MS) return;
    const prep = this.snapshot.boardPrep;
    const why = prep
      ? `while the board was ${prep.stage === 'drawing' ? 'drawn' : prep.stage === 'ready' ? 'about to start' : prep.stage === 'planning' ? 'planned' : 'checked'}`
      : this.walkthrough.isActive()
        ? 'between walkthrough parts'
        : 'before the tutor spoke again';
    this.pushLog('voice', `Silent gap ${(gapMs / 1000).toFixed(1)}s`, why);
  }

  /** Waits for a board's review (if one is running), at most `maxMs`. */
  private async waitForBoardReview(sceneId: string, maxMs: number) {
    const review = this.boardReviews.get(sceneId);
    if (!review) return;
    this.pushLog('board', 'Waiting for the board check before explaining it');
    await Promise.race([review, new Promise((r) => setTimeout(r, maxMs))]);
  }

  private async runBoardReview(sceneId: string, round: number): Promise<void> {
    if (round > 1) this.updateBoardPrep(sceneId, { stage: 'fixing' }, ['checking', 'fixing']);
    const scene = this.snapshot.scenes.find((s) => s.id === sceneId);
    if (!scene || (scene.kind !== 'whiteboard' && scene.kind !== 'chalk_scene')) return;
    const contentOf = (s: VisualBoardScene) =>
      s.kind === 'chalk_scene' ? s.elements : s.kind === 'whiteboard' ? s.layers : null;
    const sentContent = contentOf(scene);
    const params = this.snapshot.paramsBySceneId[sceneId] ?? {};
    let image: string | undefined;
    let layoutIssues: string[] = [];
    let boxes: string[] = [];
    if (scene.kind === 'whiteboard') {
      try {
        const render = renderBoardForReview(scene, params);
        if (render) {
          image = render.imageBase64;
          layoutIssues = findLayoutIssues(render.hitBoxes, scene);
          boxes = describeElementBoxes(render.hitBoxes);
          if (round === 1) this.measuredLayoutIssues.set(sceneId, layoutIssues.length);
        }
      } catch (err) {
        this.pushLog('board', 'Board render for review failed', String(err));
      }
    }
    this.pushLog(
      'board',
      round === 1 ? 'Checking board (picture + facts)' : 'Re-checking repaired board',
      `${scene.title}${layoutIssues.length ? ` — ${layoutIssues.length} layout problem(s) measured` : ''}`,
    );
    try {
      const body: VisualVerifyRequest = {
        scene,
        languageHint: (this.snapshot.lockedLanguage ?? this.studentLanguageHint) ?? undefined,
        currentParams: params,
        ...(image ? { image } : {}),
        ...(layoutIssues.length ? { layoutIssues } : {}),
        ...(boxes.length ? { boxes } : {}),
        round,
      };
      const res = await fetch('/api/visual/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as Partial<VisualVerifyResponse> & { error?: string };
      if (!res.ok) throw new Error(data.error || `Board check failed (${res.status})`);
      const current = this.snapshot.scenes.find((s) => s.id === sceneId);
      if (!current) return;
      if (contentOf(current) !== sentContent) {
        this.pushLog('board', 'Board check skipped', 'the board changed meanwhile');
        return;
      }
      const issues = data.issues ?? [];
      if (!data.scene || data.scene.kind !== current.kind || (data.changedIds ?? []).length === 0) {
        this.pushLog(
          'board',
          issues.length === 0 ? `Board check passed (${data.latencyMs}ms)` : 'Board check: issues not auto-fixed',
          issues.join('; ').slice(0, 300),
        );
        return;
      }
      this.replaceSceneInPlace({ ...data.scene, isBuilding: false, buildProgress: 100, buildStatus: undefined });
      this.pushLog(
        'board',
        `Board check fixed ${issues.length || data.changedIds?.length} issue(s) (${data.latencyMs}ms)`,
        issues.join('; ').slice(0, 300),
      );
      const correction = issues.join('; ') || data.summary || '';
      if (this.walkthrough.isWalking(sceneId)) {
        // Mentioned in the next walkthrough prompt (a context message now would
        // interrupt the part being generated).
        this.boardCorrectionNotes.set(sceneId, correction);
      } else {
        this.sendSilentBoardSync(
          `The board was checked and corrected: ${correction}. When you explain or answer questions, describe the corrected drawing.`,
        );
      }
      this.scheduleBoardSnapshot();
      // A repair can introduce new problems: look at the repaired board once more.
      // After the second repair, a third look only if measuring still finds problems.
      if (current.kind === 'whiteboard') {
        if (round === 1) {
          await this.runBoardReview(sceneId, 2);
        } else if (round === 2) {
          const repaired = this.snapshot.scenes.find((s) => s.id === sceneId);
          const render = repaired?.kind === 'whiteboard' ? renderBoardForReview(repaired, params) : null;
          const left = render ? findLayoutIssues(render.hitBoxes, repaired?.kind === 'whiteboard' ? repaired : undefined) : [];
          if (left.length > 0) await this.runBoardReview(sceneId, 3);
          else this.pushLog('board', 'Repaired board measured clean');
        }
      }
    } catch (err) {
      this.pushLog('board', 'Board check error', err instanceof Error ? err.message : String(err));
    }
  }

  /** Removes an instant chalk board whose generation failed before any element arrived. */
  private dropEmptyInstantScene(sceneId: string) {
    const scene = this.snapshot.scenes.find((s) => s.id === sceneId);
    if (!scene || scene.kind !== 'chalk_scene' || scene.elements.length > 0) return;
    const scenes = this.snapshot.scenes.filter((s) => s.id !== sceneId);
    const fallback = scenes[scenes.length - 1] ?? null;
    this.heldSceneIds.delete(sceneId);
    this.patch({
      scenes,
      ...(this.snapshot.activeSceneId === sceneId
        ? {
            activeScene: fallback,
            activeSceneId: fallback?.id ?? null,
            currentStepId: fallback ? this.snapshot.stepBySceneId[fallback.id] ?? '' : '',
          }
        : {}),
    });
  }

  /** True while a board is being generated (it may not be on screen yet). */
  private isVisualRequestInFlight(): boolean {
    return this.visualAbort !== undefined && !this.visualAbort.signal.aborted;
  }

  private async launchLiveVisualInBackground(
    topic: string,
    prompt: string,
    mode: PreferredVisualMode,
    beats?: string[],
  ): Promise<void> {
    this.walkthrough.cancel('new board requested');
    const walk = this.snapshot.liveStatus === 'connected';
    // Streamed chalk boards know all their steps from the header: start narrating
    // as soon as part 1 has arrived; later parts keep streaming in meanwhile.
    let startedEarly = false;
    const scene = await this.requestVisual(topic, prompt, mode, 'live', undefined, beats, {
      holdForWalkthrough: walk,
      onFirstStepReady: (partial) => {
        if (this.snapshot.liveStatus !== 'connected' || !this.heldSceneIds.has(partial.id)) return;
        startedEarly = true;
        this.pushLog('board', 'Part 1 ready — walkthrough starts while drawing', partial.title);
        this.walkthrough.start([partial]);
      },
    });
    if (startedEarly) {
      if (!scene) this.walkthrough.cancel('board failed');
      else this.linkSceneToVoiceTurn(scene.id);
      return;
    }
    if (!scene) {
      this.heldSceneIds.clear();
      this.heldCompanionBySceneId.clear();
      if (this.snapshot.liveStatus === 'connected') {
        // The tutor only gave a short intro expecting the board: finish verbally.
        this.liveSession.sendUserText(
          `[The drawing could not be prepared. Continue the explanation fully in words from where you stopped: cover the key parts step by step with one tiny concrete example, then give a one-sentence takeaway and ask the student one short question. ${this.getLanguageGuardNote()}]`,
        );
      }
      return;
    }
    this.linkSceneToVoiceTurn(scene.id);
    if (this.snapshot.liveStatus !== 'connected' || !this.heldSceneIds.has(scene.id)) {
      this.releaseHeldScenes([scene.id], 'cancelled');
      return;
    }

    const companion = this.heldCompanionBySceneId.get(scene.id);
    this.heldCompanionBySceneId.delete(scene.id);
    if (companion && !this.snapshot.scenes.some((s) => s.id === companion.id)) {
      // Listed below the main board but blank until the walkthrough reaches it.
      this.patch({
        scenes: [...this.snapshot.scenes, companion],
        stepBySceneId: { ...this.snapshot.stepBySceneId, [companion.id]: BOARD_HOLD_STEP_ID },
      });
    }
    // The picture check takes 20–60 s. A board measured broken (parts on top
    // of each other, cut off) waits for its fix — the tutor keeps talking and
    // the board says it is fixing. A board measured clean is explained now:
    // the check keeps running, and as the walkthrough shows one part at a time,
    // a later fix usually lands before its part appears (the tutor is told).
    const measured = this.measuredLayoutIssues.get(scene.id) ?? 0;
    this.measuredLayoutIssues.delete(scene.id);
    if (this.boardReviews.has(scene.id) && measured > 0) {
      this.updateBoardPrep(scene.id, { stage: 'fixing' });
      await this.waitForBoardReview(scene.id, 20000);
      if (this.snapshot.liveStatus !== 'connected' || !this.heldSceneIds.has(scene.id)) {
        this.releaseHeldScenes([scene.id], 'cancelled');
        return;
      }
    } else if (this.boardReviews.has(scene.id)) {
      this.pushLog('board', 'Board measured clean: explaining while the picture check runs');
    }
    this.updateBoardPrep(scene.id, { stage: 'ready' });
    this.walkthrough.start(companion ? [scene, companion] : [scene]);
  }

  /**
   * Reply to create_visual_board / animate_visual. The board takes 10–30 s to
   * draw and check. That wait is filled with CONTEXT (the problem the topic
   * solves, where it shows up), never with the explanation itself, which
   * comes part by part with the drawing. If the tutor already spoke before
   * calling the tool, it is asked to finish its sentence and keep to context.
   * Always WHEN_IDLE: more context is welcome during the wait, and a SILENT
   * reply to a call made mid-sentence sometimes left the turn hanging.
   */
  private preparingBoardResponse(
    topic: string,
    mode: string,
    langGuard: string,
  ): { response: Record<string, unknown>; scheduling: FunctionResponseScheduling } {
    const introAlreadySpoken = this.liveSession.getTranscriptLength() > INTRO_SPOKEN_MIN_CHARS;
    const walkthroughNote =
      'The board is being drawn and checked off-screen (often 10–30 s; the student sees its progress). It is then revealed part by part: you will receive [Board walkthrough] prompts, one per part, and each part is drawn exactly as you explain it.';
    const notYet = `Do NOT explain how "${topic}" works yet: no steps, no formulas, no worked example, none of the beats you passed — that is what you teach part by part with the drawing. Ask no question (the answer would cut into the drawing).`;
    const instruction = introAlreadySpoken
      ? `${walkthroughNote} You already started talking: finish your sentence naturally, then keep setting the scene for about 10–15 seconds more (why it matters, where the student meets it in real life), without repeating what you said. ${notYet} ${langGuard}`
      : `${walkthroughNote} Do not leave the student in silence while it is drawn: say in a few words that you are drawing it, then SET THE SCENE for about 15–20 seconds (3–4 natural sentences) — the problem "${topic}" solves or why it matters to the student, and where they meet it in real life. ${notYet} ${langGuard}`;
    if (!introAlreadySpoken) this.pushLog('voice', 'Asking tutor for context while drawing', 'why it matters, not how it works');
    return {
      response: { ok: true, status: 'preparing_board', topic, mode, instruction },
      scheduling: FunctionResponseScheduling.WHEN_IDLE,
    };
  }

  /** Turn prompt for one walkthrough step: explain exactly the part being drawn. */
  private buildWalkthroughPrompt(step: WalkthroughStep, index: number, total: number): string {
    // A streamed board grows after the walkthrough starts: list what this part
    // draws from the board as it is now.
    const liveScene = this.snapshot.scenes.find((s) => s.id === step.sceneId);
    if (liveScene) {
      const fresh = BoardWalkthrough.stepsFor(liveScene).find((s) => s.stepId === step.stepId);
      if (fresh && fresh.drawn.length > step.drawn.length) step = { ...step, drawn: fresh.drawn };
    }
    const isLast = index === total - 1;
    const isFirst = index === 0;
    const what = step.isRun
      ? 'The finished drawing now comes alive and moves. Walk through what happens, in order, as it moves — this is where all the parts click together.'
      : `The board draws this part right as you begin speaking: "${step.label}"${step.caption ? ` — ${step.caption}` : ''}.${step.drawn.length > 0 ? ` On the board for this part: ${step.drawn.join(', ')}.` : ''}`;
    const rules = [
      // Narrating the screen ("here appears X") is not teaching: each part must carry
      // the WHY and one concrete, tiny-number example, while pointing at the drawing.
      'TEACH this part, do not just describe the screen. In 4–6 natural spoken sentences (about 20 seconds): say what this idea is in plain everyday words, WHY it is needed (what problem it solves), and make it concrete with ONE tiny example using real small numbers or an everyday comparison. Point at the drawing while you do it ("look at this triangle…"), but never just list what appears.',
      'Explain ONLY this part: do not jump ahead to later parts.',
      'Start speaking IMMEDIATELY with your first sentence — do not open with a tool call (the board already shows and highlights this part).',
      isFirst
        ? 'The drawing is starting now: continue from what you said while it was being drawn (do not greet, restart, or repeat that context). If you have not yet said what the whole topic is, open with one sentence on that.'
        : 'Flow on naturally from what you just said, linking this part to the previous one in a few words ("so now that we have…"), without repeating it.',
      'Do not call set_board_step — the board advances by itself.',
      isLast
        ? 'This is the LAST part: after explaining it, give a one-sentence takeaway, then ask the student ONE short, friendly question — check their understanding or offer what to explore next (for example a worked example, or zooming into one part). Then stop and wait for their answer.'
        : 'Do not ask a question yet and do not wrap up — more parts follow right after this.',
    ];
    const manifest = isFirst ? this.getCurrentManifest(step.sceneId) : null;
    const correction = this.boardCorrectionNotes.get(step.sceneId);
    if (correction) this.boardCorrectionNotes.delete(step.sceneId);
    const correctionNote = correction
      ? ` (The drawing was just fact-checked and corrected: ${correction}. Describe it as it is now; do not mention the correction unless it changes something you already said.)`
      : '';
    return (
      `[Board walkthrough — part ${index + 1} of ${total} on "${step.sceneTitle}". ${what}${correctionNote}] ` +
      `${rules.join(' ')} ${this.getLanguageGuardNote()}` +
      (manifest ? `\nBoardManifest: ${JSON.stringify(manifest)}` : '')
    );
  }

  /** Shows one walkthrough step on the board, switching to its board if needed. */
  private revealWalkthroughStep(step: WalkthroughStep) {
    this.clearBoardPrep(step.sceneId);
    const scene = this.snapshot.scenes.find((s) => s.id === step.sceneId);
    if (!scene) return;
    if (this.snapshot.activeSceneId !== step.sceneId) {
      this.activateScene(scene, false, false, true);
      this.patch({ voiceSyncedSceneId: step.sceneId });
    }
    this.applyStepSelection(step.sceneId, step.stepId, false);
    this.pushLog('board', 'Walkthrough step', `${step.label}`);
    this.scheduleBoardSnapshot();
  }

  /**
   * Ends the hold on walkthrough boards. A board the walkthrough never got to is
   * shown complete; a partly narrated one stays where it is (the student can click
   * its steps).
   */
  private releaseHeldScenes(sceneIds: string[], reason: 'done' | 'cancelled') {
    for (const id of sceneIds) {
      this.heldSceneIds.delete(id);
      this.clearBoardPrep(id);
      const scene = this.snapshot.scenes.find((s) => s.id === id);
      if (!scene) continue;
      const step = this.snapshot.stepBySceneId[id];
      if (step === BOARD_HOLD_STEP_ID || !step) {
        const full = scene.kind === 'whiteboard' && scene.steps.some((s) => s.id === 'run')
          ? 'run'
          : scene.steps[scene.steps.length - 1]?.id;
        if (full) this.applyStepSelection(id, full, false);
      }
    }
    if (this.snapshot.voiceSyncedSceneId && sceneIds.includes(this.snapshot.voiceSyncedSceneId)) {
      this.patch({ voiceSyncedSceneId: null });
    }
    if (reason === 'done') this.scheduleBoardSnapshot();
  }

  async animateBoardById(sceneId: string): Promise<void> {
    const target = this.snapshot.scenes.find((s) => s.id === sceneId);
    if (!target) return;
    const manifest = this.getCurrentManifest(sceneId);
    const partNames = manifest
      ? manifest.elements.slice(0, 8).map((e) => e.label).join(', ')
      : target.title;

    const targetMode = ACTIVE_VISUAL_MODE;
    const prompt = `Turn "${target.title}" into a smooth, interactive 60fps animated drawing showing every part moving, flowing, and working together in real time. Key parts: ${partNames}.`;
    const scene = await this.requestVisual(target.title, prompt, targetMode, 'chat');
    if (scene && this.snapshot.liveStatus === 'connected') {
      this.sendSilentBoardSync(
        'The student clicked Animate on the board. A live 60fps animation is now running on screen—describe what is moving.',
      );
    }
  }

  async animateActiveBoard(): Promise<void> {
    if (!this.snapshot.activeSceneId) return;
    await this.animateBoardById(this.snapshot.activeSceneId);
  }

  /** The board the student drew on most recently (else the active board). */
  private studentDrawingSceneId(): string | null {
    return studentSketchStore.lastEditedSceneId() ?? this.snapshot.activeSceneId;
  }

  /**
   * Moves / animates the STUDENT's own drawing as asked ("show me how my rocket
   * flies"): a small planner turns the request into keyframes for their exact
   * shapes, and the board plays it on those shapes.
   */
  async animateStudentDrawing(instruction: string, source: 'voice' | 'chat'): Promise<StudentMotionSpec | null> {
    const sceneId = this.studentDrawingSceneId();
    const shapes = sceneId ? studentSketchStore.get(sceneId) : [];
    if (!sceneId || shapes.length === 0) {
      this.pushLog('board', 'No student drawing to animate', instruction);
      return null;
    }
    if (this.studentMotionSinceInput && this.studentMotionSinceInput !== source) {
      this.pushLog('board', 'Skipped duplicate student-drawing motion', `${source} after ${this.studentMotionSinceInput}`);
      return null;
    }
    this.studentMotionSinceInput = source;
    const scene = this.snapshot.scenes.find((sc) => sc.id === sceneId) ?? null;
    this.pushLog('board', "Animating the student's drawing", instruction);
    if (sceneId !== this.snapshot.activeSceneId) this.focusScene(sceneId);
    studentSketchStore.setPlanning(sceneId, instruction);
    try {
      const res = await fetch('/api/visual/student-motion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction,
          shapes,
          boardFacts: describeBoardForTutor(scene),
          languageHint: (this.snapshot.lockedLanguage ?? this.studentLanguageHint) ?? undefined,
        }),
      });
      const data = (await res.json()) as StudentMotionResponse;
      if (!res.ok || !data.spec) throw new Error(data.error || `Motion planning failed (${res.status})`);
      if (sceneId !== this.snapshot.activeSceneId) this.focusScene(sceneId);
      studentSketchStore.playMotion(sceneId, data.spec);
      this.pushLog(
        'board',
        "Playing motion on the student's drawing",
        `${data.spec.actors.map((a) => `${a.name}${a.idle && a.idle !== 'none' ? ` (${a.idle})` : ''}`).join(', ')} · ${data.spec.effects.map((e) => e.kind).join(', ') || 'no effects'} · ${Math.round(data.spec.durationMs)} ms (${data.latencyMs ?? '?'} ms to plan)`,
      );
      return data.spec;
    } catch (err) {
      this.studentMotionSinceInput = null;
      studentSketchStore.setPlanning(sceneId, null);
      this.pushLog('board', "Couldn't animate the student's drawing", err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  async editVisualBoard(
    instruction: string,
    sceneId?: string,
    source?: 'voice' | 'chat',
  ): Promise<WhiteboardVisualScene | ChalkVisualScene | null> {
    // Whiteboards and chalk scenes can both be edited by the tutor.
    const wbScenes = this.snapshot.scenes.filter(
      (s): s is WhiteboardVisualScene | ChalkVisualScene =>
        s.kind === 'whiteboard' || s.kind === 'chalk_scene',
    );
    if (wbScenes.length === 0) return null;

    let targetScene: WhiteboardVisualScene | ChalkVisualScene | undefined = sceneId
      ? wbScenes.find((s) => s.id === sceneId)
      : undefined;

    if (!targetScene) {
      const lower = instruction.toLowerCase();
      const active = this.snapshot.activeScene;
      const activeWb =
        active && (active.kind === 'whiteboard' || active.kind === 'chalk_scene') ? active : undefined;
      const isSecondDiagramInActive =
        /\bsecond\s+diagram\b/i.test(lower) &&
        (this.snapshot.scenes.length === 1 ||
          Boolean(
            activeWb?.kind === 'whiteboard' &&
              activeWb.layers.some((l) =>
                l.commands.some((c) => c.id.includes('right') || c.id.includes('second')),
              ),
          ));

      if (!isSecondDiagramInActive) {
        if (/\bfirst\s+(board|drawing)\b/i.test(lower)) targetScene = wbScenes[0];
        else if (/\bsecond\s+(board|drawing)\b/i.test(lower)) targetScene = wbScenes[1];
        else if (/\bthird\s+(board|drawing)\b/i.test(lower)) targetScene = wbScenes[2];
      }
      targetScene = targetScene ?? activeWb ?? wbScenes[wbScenes.length - 1];
    }

    if (!targetScene) return null;

    if (source) {
      const editedBy = this.boardEditsSinceInput.get(targetScene.id);
      if (editedBy && editedBy !== source) {
        this.pushLog('board', 'Skipped duplicate edit', `${source} — ${editedBy} already edited this board`);
        return null;
      }
      this.boardEditsSinceInput.set(targetScene.id, source);
    }

    if (targetScene.id !== this.snapshot.activeSceneId) {
      this.jumpToScene(targetScene.id);
    }

    this.replaceSceneInPlace({
      ...targetScene,
      isBuilding: false,
      buildStatus: 'Updating visual…',
    });
    this.patch({
      activity: {
        ...this.snapshot.activity,
        visual: 'streaming',
        activeCue: 'Updating visual…',
      },
    });
    this.pushLog('board', 'Editing visual', instruction.slice(0, 80));

    try {
      const activeLang = this.snapshot.lockedLanguage ?? this.studentLanguageHint;
      const conversationContext = this.snapshot.messages
        .filter((m) => m.text.trim().length > 0)
        .slice(-4)
        .map((m) => `${m.role}: ${m.text.slice(0, 140)}`)
        .join(' | ');
      const reqBody: VisualEditRequest = {
        scene: targetScene,
        instruction,
        currentParams: this.snapshot.paramsBySceneId[targetScene.id] ?? {},
        languageHint: activeLang ?? undefined,
        conversationContext: conversationContext || undefined,
      };
      const res = await fetch('/api/visual/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
      });
      const data = (await res.json()) as Partial<VisualEditResponse> & { error?: string };
      if (!res.ok || !data.scene || data.scene.kind !== targetScene.kind) {
        throw new Error(data.error || `Visual edit failed (${res.status})`);
      }

      const editedBase: WhiteboardVisualScene | ChalkVisualScene = {
        ...data.scene,
        isBuilding: false,
        buildProgress: 100,
        buildStatus: undefined,
      };
      // Chalk: redraw the changed parts at the end of the timeline so the student
      // SEES the correction being drawn, instead of it silently popping in.
      const editedScene =
        editedBase.kind === 'chalk_scene'
          ? redrawChangedChalkElements(editedBase, targetScene, data.changedIds ?? [])
          : editedBase;
      this.replaceSceneInPlace(editedScene);

      const summaryText = data.summary || 'Visual updated';
      const nextParams = data.params ?? this.snapshot.paramsBySceneId[editedScene.id] ?? {};
      const isActive = editedScene.id === this.snapshot.activeSceneId;
      const transition: SceneEditTransition = {
        nonce: ++this.editTransitionNonce,
        changedIds: data.changedIds ?? [],
        paramTweens: data.paramTweens,
        durationMs: data.animation?.durationMs ?? 950,
        easing: data.animation?.easing ?? 'easeInOut',
        summary: summaryText,
        causalEffects: data.causalEffects,
        timestamp: Date.now(),
      };
      this.patch({
        params: isActive ? nextParams : this.snapshot.params,
        paramsBySceneId: {
          ...this.snapshot.paramsBySceneId,
          [editedScene.id]: nextParams,
        },
        editTransitionBySceneId: {
          ...this.snapshot.editTransitionBySceneId,
          [editedScene.id]: transition,
        },
        activity: {
          ...this.snapshot.activity,
          visual: 'idle',
          activeCue: undefined,
          syncLatencyMs: data.latencyMs,
        },
      });

      this.voiceSyncConductor.unlockScene(editedScene.id);
      const hasRun = editedScene.steps.some((s) => s.id === 'run');
      const targetStepId = hasRun
        ? 'run'
        : editedScene.steps[editedScene.steps.length - 1]?.id ?? '';
      if (targetStepId) {
        this.applyStepSelection(editedScene.id, targetStepId, false);
      }

      this.pushLog('board', 'Edited visual', summaryText);

      const focusTarget = data.focusElementId || data.changedIds?.[0];
      if (focusTarget) {
        this.setBoardSpotlight(
          editedScene.id,
          {
            elementId: focusTarget,
            note: summaryText.slice(0, 36),
            style: 'ring',
            color: 'amber',
            timestamp: Date.now(),
          },
          { immediate: true, ttlMs: 9000 },
        );
      }

      const causalNote = data.causalEffects?.length
        ? ` Causal scene effects: ${data.causalEffects.join('; ')}`
        : '';
      this.sendSilentBoardSync(`Visual edited per student instruction: ${summaryText}.${causalNote}`);
      this.scheduleBoardSnapshot();
      // An edit can push things on top of each other or off the board: review it too.
      if (editedScene.kind === 'whiteboard') void this.verifyBoard(editedScene.id, 'edit');
      return editedScene;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.replaceSceneInPlace({
        ...targetScene,
        isBuilding: false,
        buildStatus: undefined,
      });
      this.patch({
        activity: {
          ...this.snapshot.activity,
          visual: 'idle',
          activeCue: undefined,
          lastError: message,
        },
      });
      this.pushLog('board', 'Visual edit error', message);
      this.sendSilentLiveText(
        `[System — do not read aloud. ${this.getLanguageGuardNote()}]: The board edit "${instruction.slice(0, 160)}" did not go through (${message.slice(0, 160)}). ` +
          'Nothing changed on screen. Tell the student in one short sentence that the change did not work this time, then try a smaller change yourself: ' +
          'add_to_current_board (shape / pixels / annotate) to add things, or edit_visual_board again with a simpler instruction. Do not claim the board cannot do it.',
      );
      return null;
    }
  }

  private async generateIllustrationScene(
    prompt: string,
    caption?: string,
    source: 'live' | 'chat' = 'live',
  ): Promise<VisualBoardScene | null> {
    this.startVisualProgress(10, 90);
    this.patch({
      loadingVisualMessage: 'Generating illustration…',
      loadingVisualProgress: 10,
      activity: {
        ...this.snapshot.activity,
        image: 'generating',
        activeCue: 'Generating illustration…',
      },
    });
    this.pushLog('visual', 'Generating illustration', prompt.slice(0, 80));

    try {
      const res = await fetch('/api/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      const data = (await res.json()) as Partial<ImageResponse> & { error?: string };
      if (!res.ok || !data.dataUrl) {
        throw new Error(data.error || `Image request failed (${res.status})`);
      }

      const sceneId = makeId('scene');
      const stepId = makeId('step');
      const elId = makeId('img');
      const title = caption || 'Visual Illustration';
      const scene: VisualBoardScene = {
        id: sceneId,
        kind: 'structured',
        title,
        topic: title,
        createdAt: Date.now(),
        source,
        steps: [
          {
            id: stepId,
            label: 'Illustration',
            caption,
            elements: [
              {
                type: 'image',
                id: elId,
                label: title,
                prompt,
                dataUrl: data.dataUrl,
                caption,
              },
            ],
          },
        ],
      };

      this.stopVisualProgress();
      this.activateScene(scene, true, false, true);
      this.patch({
        loadingVisualMessage: undefined,
        loadingVisualProgress: undefined,
        activity: {
          ...this.snapshot.activity,
          image: 'idle',
          activeCue: undefined,
        },
      });
      this.pushLog('board', 'Illustration ready', title);
      this.scheduleBoardSnapshot();
      return scene;
    } catch (err) {
      this.stopVisualProgress();
      const message = err instanceof Error ? err.message : String(err);
      this.patch({
        loadingVisualMessage: undefined,
        loadingVisualProgress: undefined,
        activity: {
          ...this.snapshot.activity,
          image: 'idle',
          activeCue: undefined,
          lastError: message,
        },
      });
      this.pushLog('visual', 'Illustration error', message);
      return null;
    }
  }

  private async runDeepReasoner(question: string): Promise<ReasonResponse | null> {
    this.patch({
      activity: {
        ...this.snapshot.activity,
        reasoner: 'thinking',
        activeCue: 'Deep reasoner checking…',
      },
    });
    this.pushLog('reasoner', 'Consulting deep reasoner', question.slice(0, 80));

    try {
      const manifest = this.getCurrentManifest() ?? undefined;
      const recentText = this.snapshot.messages
        .slice(-6)
        .map((m) => `${m.role}: ${m.text}`)
        .join('\n');

      const res = await fetch('/api/reason', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          contextSummary: recentText || undefined,
          boardManifest: manifest,
        }),
      });
      const data = (await res.json()) as Partial<ReasonResponse> & { error?: string };
      if (!res.ok || !data.summary) {
        throw new Error(data.error || `Reasoner failed (${res.status})`);
      }

      this.patch({
        activity: {
          ...this.snapshot.activity,
          reasoner: 'idle',
          activeCue: undefined,
        },
      });
      this.pushLog('reasoner', 'Deep reasoner ready', data.summary.slice(0, 80));
      return {
        summary: data.summary,
        steps: Array.isArray(data.steps) ? data.steps : [],
        equationLatex: data.equationLatex,
        recommendedVisualPrompt: data.recommendedVisualPrompt,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.patch({
        activity: {
          ...this.snapshot.activity,
          reasoner: 'error',
          activeCue: undefined,
          lastError: message,
        },
      });
      this.pushLog('reasoner', 'Deep reasoner error', message);
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Multi-Drawing Board State, Per-Scene Controls & Student Pointing
  // ---------------------------------------------------------------------------

  private replaceSceneInPlace(scene: VisualBoardScene) {
    const nextScenes = this.snapshot.scenes.some((s) => s.id === scene.id)
      ? this.snapshot.scenes.map((s) => (s.id === scene.id ? scene : s))
      : [...this.snapshot.scenes, scene];

    this.patch({
      scenes: nextScenes,
      activeScene: this.snapshot.activeSceneId === scene.id ? scene : this.snapshot.activeScene,
    });
  }

  private activateScene(
    scene: VisualBoardScene,
    appendToHistory: boolean,
    preserveStepIfSameScene = false,
    triggerScroll = false,
  ) {
    const initialParams: Record<string, number> = {};
    for (const p of scene.params ?? []) {
      initialParams[p.key] = p.value;
    }

    const existingStep = this.snapshot.stepBySceneId[scene.id];
    const hasRunStep = scene.kind === 'whiteboard' && scene.steps.some((s) => s.id === 'run');
    const isSameActive = preserveStepIfSameScene && this.snapshot.activeSceneId === scene.id;

    let chosenStep = '';
    if (this.heldSceneIds.has(scene.id)) {
      // Held for the walkthrough: keep the step it reached, else stay blank
      // (whiteboard / chalk) or on the first card (structured / simulation).
      const canBlank = scene.kind === 'whiteboard' || scene.kind === 'chalk_scene';
      chosenStep =
        existingStep && scene.steps.some((s) => s.id === existingStep)
          ? existingStep
          : canBlank
            ? BOARD_HOLD_STEP_ID
            : scene.steps[0]?.id ?? '';
    } else if (this.voiceSyncConductor.isTracking(scene.id)) {
      chosenStep =
        existingStep && scene.steps.some((s) => s.id === existingStep)
          ? existingStep
          : (scene.kind === 'whiteboard' ? scene.layers[0]?.id : undefined) ??
            scene.steps[0]?.id ??
            '';
    } else if (hasRunStep && (!existingStep || existingStep === 'run' || isSameActive)) {
      chosenStep = 'run';
    } else if (existingStep && scene.steps.some((s) => s.id === existingStep)) {
      chosenStep = existingStep;
    } else {
      chosenStep = scene.steps[0]?.id ?? '';
    }

    const existingParams = this.snapshot.paramsBySceneId[scene.id];
    const mergedParams = existingParams ? { ...initialParams, ...existingParams } : initialParams;
    const paused = this.snapshot.pausedBySceneId[scene.id] ?? false;

    const alreadyExists = this.snapshot.scenes.some((s) => s.id === scene.id);
    // A starter board the student left empty (e.g. undid everything) makes
    // way for the tutor's first real board.
    const kept = this.snapshot.scenes.filter(
      (s) =>
        !isScratchBoardId(s.id) ||
        s.id === scene.id ||
        studentSketchStore.get(s.id).length > 0 ||
        Object.keys(studentSketchStore.getTutorEdits(s.id, false)).length > 0,
    );
    const scenes = appendToHistory
      ? alreadyExists
        ? kept.map((s) => (s.id === scene.id ? scene : s))
        : [...kept, scene]
      : this.snapshot.scenes;

    const nextScroll = triggerScroll
      ? { id: scene.id, nonce: ++this.scrollNonce }
      : this.snapshot.scrollToSceneId;

    this.patch({
      scenes,
      activeScene: scene,
      activeSceneId: scene.id,
      currentStepId: chosenStep,
      params: mergedParams,
      paused,
      stepBySceneId: { ...this.snapshot.stepBySceneId, [scene.id]: chosenStep },
      paramsBySceneId: { ...this.snapshot.paramsBySceneId, [scene.id]: mergedParams },
      pausedBySceneId: { ...this.snapshot.pausedBySceneId, [scene.id]: paused },
      spotlight: isSameActive ? this.snapshot.spotlight : null,
      spotlightSceneId: isSameActive ? this.snapshot.spotlightSceneId : null,
      scrollToSceneId: nextScroll,
    });
  }

  focusScene(sceneId: string): void {
    if (this.snapshot.activeSceneId === sceneId) return;
    const target = this.snapshot.scenes.find((s) => s.id === sceneId);
    if (!target) return;
    this.activateScene(target, false, true, false);
  }

  jumpToScene(sceneId: string): void {
    const target = this.snapshot.scenes.find((s) => s.id === sceneId);
    if (!target) return;
    this.activateScene(target, false, false, true);
    this.pushLog('board', 'Jumped to drawing', target.title);
    this.sendSilentBoardSync(`Student scrolled/jumped to drawing "${target.title}".`);
    this.scheduleBoardSnapshot();
  }

  selectScene(sceneId: string): void {
    this.jumpToScene(sceneId);
  }

  selectStepForScene(sceneId: string, stepId: string): void {
    this.walkthrough.cancel('student picked a step');
    this.voiceSyncConductor.unlockScene(sceneId);
    this.applyStepSelection(sceneId, stepId, true);
  }

  selectStep(stepId: string): void {
    if (!this.snapshot.activeSceneId) return;
    this.selectStepForScene(this.snapshot.activeSceneId, stepId);
  }

  private applyStepSelection(sceneId: string, stepId: string, notifyLiveFromUser: boolean) {
    const scene = this.snapshot.scenes.find((s) => s.id === sceneId);
    if (!scene) return;
    const step = scene.steps.find((s) => s.id === stepId);
    if (!step) return;

    const isActive = this.snapshot.activeSceneId === sceneId;
    const nextStepBySceneId = { ...this.snapshot.stepBySceneId, [sceneId]: stepId };

    this.patch({
      activeScene: isActive ? scene : this.snapshot.activeScene,
      currentStepId: isActive ? stepId : this.snapshot.currentStepId,
      stepBySceneId: nextStepBySceneId,
      spotlight: isActive && notifyLiveFromUser ? null : this.snapshot.spotlight,
      spotlightSceneId: isActive && notifyLiveFromUser ? null : this.snapshot.spotlightSceneId,
    });

    if (notifyLiveFromUser) {
      this.pushLog('board', 'Step changed', `${scene.title}: ${step.label}`);
      this.sendSilentBoardSync(`Student clicked step "${step.label}" (id: "${step.id}").`);
      this.scheduleBoardSnapshot();
    }
  }

  setParamForScene(sceneId: string, key: string, value: number): void {
    if (!Number.isFinite(value)) return;
    const target = this.snapshot.scenes.find((s) => s.id === sceneId);
    const paramDef = target?.params?.find((p) => p.key === key);
    const clamped = paramDef ? Math.min(paramDef.max, Math.max(paramDef.min, value)) : value;

    const prevSceneParams = this.snapshot.paramsBySceneId[sceneId] ?? {};
    const nextSceneParams = { ...prevSceneParams, [key]: clamped };
    const isActive = this.snapshot.activeSceneId === sceneId;

    this.patch({
      params: isActive ? nextSceneParams : this.snapshot.params,
      paramsBySceneId: { ...this.snapshot.paramsBySceneId, [sceneId]: nextSceneParams },
    });

    if (this.snapshot.liveStatus === 'connected') {
      this.clearParamSyncTimer();
      this.paramSyncTimer = setTimeout(() => {
        this.paramSyncTimer = undefined;
        this.sendSilentBoardSync(`Student adjusted parameter "${key}" to ${clamped}.`);
      }, 450);
    }
  }

  setParam(key: string, value: number): void {
    if (!this.snapshot.activeSceneId) return;
    this.setParamForScene(this.snapshot.activeSceneId, key, value);
  }

  togglePauseForScene(sceneId: string): void {
    const prev = this.snapshot.pausedBySceneId[sceneId] ?? false;
    const next = !prev;
    if (next && this.snapshot.teacherSpeaking && this.snapshot.activeSceneId === sceneId) {
      this.liveSession.flushPlayback();
    }
    const isActive = this.snapshot.activeSceneId === sceneId;
    this.patch({
      paused: isActive ? next : this.snapshot.paused,
      pausedBySceneId: { ...this.snapshot.pausedBySceneId, [sceneId]: next },
    });
    this.pushLog('board', next ? 'Board paused' : 'Board resumed');
  }

  togglePaused(): void {
    if (!this.snapshot.activeSceneId) return;
    this.togglePauseForScene(this.snapshot.activeSceneId);
  }

  /**
   * The student selected an element or circled an area: remember it, outline it
   * on the board, and send it with their next question (typed or spoken).
   * Selecting the same element again un-marks it.
   */
  markBoardAttention(ev: StudentPointEvent, kind: 'select' | 'circle'): void {
    if (!ev.sceneId) return;
    if (kind === 'select' && (!ev.elementId || ev.elementId === 'board')) return;
    this.adoptScratchBoard(ev.sceneId);
    if (ev.sceneId !== this.snapshot.activeSceneId) this.focusScene(ev.sceneId);

    const prev = this.snapshot.boardAttention;
    let items: BoardAttentionItem[] = prev && prev.sceneId === ev.sceneId ? [...prev.items] : [];
    if (kind === 'select') {
      const existing = items.findIndex((it) => it.kind === 'select' && it.elementId === ev.elementId);
      if (existing >= 0) {
        items.splice(existing, 1);
        this.patch({ boardAttention: items.length ? { sceneId: ev.sceneId, items } : null });
        return;
      }
    }
    const insideIds = kind === 'circle' && ev.regionNorm ? this.elementsInRegion(ev.sceneId, ev.regionNorm) : undefined;
    const studentInside = kind === 'circle' && ev.regionNorm ? this.studentShapesInRegion(ev.sceneId, ev.regionNorm) : [];
    const item: BoardAttentionItem = {
      id: makeId('mark'),
      kind,
      elementId: kind === 'circle' ? 'region' : ev.elementId,
      label:
        kind === 'circle'
          ? insideIds && insideIds.length
            ? `Area around ${insideIds.map((h) => h.label).slice(0, 3).join(', ')}`
            : studentInside.length
              ? `Your drawing (${studentInside.join(', ')})`
              : 'Circled area'
          : ev.elementLabel || ev.elementId,
      insideIds: insideIds?.map((h) => h.id),
      studentShapes: studentInside.length ? studentInside : undefined,
      xNorm: ev.xNorm,
      yNorm: ev.yNorm,
      regionNorm: ev.regionNorm,
    };
    items = [...items, item].slice(-4);
    this.patch({ boardAttention: { sceneId: ev.sceneId, items } });
    this.pushLog('board', kind === 'circle' ? 'Student circled an area' : 'Student selected', item.label);

    if (this.snapshot.liveStatus === 'connected') {
      this.sendSilentBoardSync(
        `The student just ${kind === 'circle' ? 'circled' : 'selected'} ${item.label} on the board to ask about it. ` +
          'Do not answer yet: wait for their question, then answer about exactly the marked parts.',
      );
    }
  }

  /** Drop one marked part, or all of them. */
  clearBoardAttention(itemId?: string): void {
    const cur = this.snapshot.boardAttention;
    if (!cur) return;
    const items = itemId ? cur.items.filter((it) => it.id !== itemId) : [];
    this.patch({ boardAttention: items.length ? { ...cur, items } : null });
  }

  private attentionLabels(): string[] | undefined {
    const items = this.snapshot.boardAttention?.items;
    return items && items.length ? items.map((it) => it.label) : undefined;
  }

  /** Tutor elements whose boxes overlap a circled area (largest overlap first). */
  private elementsInRegion(
    sceneId: string,
    r: { x: number; y: number; w: number; h: number },
  ): { id: string; label: string }[] {
    const scene = this.snapshot.scenes.find((s) => s.id === sceneId);
    const bw = scene && 'width' in scene && typeof scene.width === 'number' ? scene.width : 960;
    const bh = scene && 'height' in scene && typeof scene.height === 'number' ? scene.height : 540;
    const rx = r.x * bw, ry = r.y * bh, rw = r.w * bw, rh = r.h * bh;
    const hits: { id: string; label: string; share: number }[] = [];
    for (const hb of lastWhiteboardHitBoxes.get(sceneId) ?? []) {
      const ox = Math.max(0, Math.min(rx + rw, hb.x + hb.w) - Math.max(rx, hb.x));
      const oy = Math.max(0, Math.min(ry + rh, hb.y + hb.h) - Math.max(ry, hb.y));
      const area = Math.max(1, hb.w * hb.h);
      const share = (ox * oy) / area;
      if (share >= 0.35 && !hits.some((h) => h.id === hb.id)) hits.push({ id: hb.id, label: hb.label, share });
    }
    return hits.sort((a, b) => b.share - a.share).slice(0, 6);
  }

  /** Student shapes (as S1, S2… like StudentDrawing) mostly inside a circled area. */
  private studentShapesInRegion(sceneId: string, r: { x: number; y: number; w: number; h: number }): string[] {
    const scene = this.snapshot.scenes.find((s) => s.id === sceneId);
    const bw = scene && 'width' in scene && typeof scene.width === 'number' ? scene.width : 960;
    const bh = scene && 'height' in scene && typeof scene.height === 'number' ? scene.height : 540;
    const rx = r.x * bw, ry = r.y * bh, rw = r.w * bw, rh = r.h * bh;
    const out: string[] = [];
    studentSketchStore.get(sceneId).forEach((sh, i) => {
      const pts = sh.points?.length ? sh.points : [[sh.x ?? 0, sh.y ?? 0], [(sh.x ?? 0) + (sh.w ?? 0), (sh.y ?? 0) + (sh.h ?? 0)]];
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const ox = Math.max(0, Math.min(rx + rw, x1) - Math.max(rx, x0));
      const oy = Math.max(0, Math.min(ry + rh, y1) - Math.max(ry, y0));
      const area = Math.max(1, (x1 - x0) * (y1 - y0));
      if ((ox * oy) / area >= 0.5 || (x1 - x0 < 4 && y1 - y0 < 4 && ox > 0 && oy > 0)) out.push(`S${i + 1}`);
    });
    return out.slice(0, 20);
  }

  /** The marked parts as an instruction for the tutor, or '' when nothing is marked. */
  private describeAttention(): string {
    const att = this.snapshot.boardAttention;
    if (!att || att.items.length === 0) return '';
    const scene = this.snapshot.scenes.find((s) => s.id === att.sceneId);
    const where = (r?: { x: number; y: number; w: number; h: number }) => {
      if (!r) return '';
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      const v = cy < 0.34 ? 'top' : cy > 0.66 ? 'bottom' : 'middle';
      const h = cx < 0.34 ? 'left' : cx > 0.66 ? 'right' : 'centre';
      return ` in the ${v}-${h} of the board`;
    };
    const parts = att.items.map((it, i) =>
      it.kind === 'select'
        ? `${i + 1}) the element "${it.label}" (id: ${it.elementId}), which they selected`
        : `${i + 1}) an area they circled${where(it.regionNorm)}` +
          (it.insideIds?.length ? `, containing element ids ${it.insideIds.join(', ')}` : '') +
          (it.studentShapes?.length ? `, containing the student's own shapes ${it.studentShapes.join(', ')} (StudentDrawing)` : '') +
          (!it.insideIds?.length && !it.studentShapes?.length ? ' (empty space; look at the image)' : ''),
    );
    return (
      `[The student marked these parts of board "${scene?.title ?? 'current board'}" for you to focus on: ${parts.join('; ')}. ` +
      'Their question is about exactly these parts: answer about them, and call spotlight_element on each marked element while you talk about it.]'
    );
  }

  private async captureAttentionSnapshot(): Promise<ChatAttachment | null> {
    if (!this.captureSnapshotFn) return null;
    try {
      const url = await this.captureSnapshotFn();
      if (!url) return null;
      const comma = url.indexOf(',');
      return { name: 'board-marked.jpg', mimeType: 'image/jpeg', dataBase64: comma >= 0 ? url.slice(comma + 1) : url, previewUrl: url };
    } catch {
      return null;
    }
  }

  async handleStudentPoint(ev: StudentPointEvent): Promise<void> {
    if (ev.sceneId) this.adoptScratchBoard(ev.sceneId);
    const targetSceneId = ev.sceneId || this.snapshot.activeSceneId;
    if (targetSceneId && targetSceneId !== this.snapshot.activeSceneId) {
      this.focusScene(targetSceneId);
    }

    this.pushLog('board', 'Student pointed', ev.elementLabel || ev.elementId);

    let snapshotUrl = ev.annotationDataUrl;
    if (!snapshotUrl && this.captureSnapshotFn) {
      try {
        snapshotUrl = (await this.captureSnapshotFn()) ?? undefined;
      } catch {
        /* ignore snapshot fallback error */
      }
    }

    const noteText = ev.note?.trim();
    const targetDesc = ev.elementLabel || ev.elementId || 'this part on the board';

    if (this.snapshot.liveStatus === 'connected') {
      if (this.snapshot.teacherSpeaking) {
        this.liveSession.flushPlayback();
        this.patch({ teacherSpeaking: false });
      }
      if (targetSceneId && ev.elementId) {
        this.setBoardSpotlight(
          targetSceneId,
          {
            elementId: ev.elementId,
            note: noteText ? noteText.slice(0, 40) : targetDesc,
            style: 'ring',
            color: 'amber',
            timestamp: Date.now(),
          },
          { immediate: true, ttlMs: 14000 },
        );
      }
      if (snapshotUrl) {
        this.liveSession.sendBoardFrame(snapshotUrl);
      }
      if (noteText) {
        const userMsg: ChatMessage = {
          id: makeId('msg'),
          role: 'user',
          source: 'text',
          text: `${targetDesc}: ${noteText}`,
          createdAt: Date.now(),
        };
        this.patch({
          messages: [...this.snapshot.messages, userMsg],
        });
      }
      const targetScene = this.snapshot.scenes.find((s) => s.id === targetSceneId);
      const sceneTitle = targetScene?.title ?? this.snapshot.activeScene?.title ?? 'current board';
      const detail = noteText ? ` with question/note: "${noteText}"` : '';
      const langGuard = this.getLanguageGuardNote();
      const manifest = this.getCurrentManifest(targetSceneId ?? undefined);
      const allBoards = JSON.stringify(this.getAllBoardsSummary());
      this.liveSession.sendUserText(
        `[Student pointed at "${targetDesc}" (id: "${ev.elementId}") on "${sceneTitle}"${detail}]. ${langGuard} Reuse this existing board visually (spotlight_element, set_simulation_param, set_board_step, or add_to_current_board) and respond directly to what they pointed at.\nBoardManifest: ${JSON.stringify(manifest)}\nAllBoards: ${allBoards}`,
      );
      return;
    }

    const attachments: ChatAttachment[] = [];
    if (snapshotUrl) {
      const commaIdx = snapshotUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? snapshotUrl.slice(commaIdx + 1) : snapshotUrl;
      if (base64) {
        attachments.push({
          name: 'board-annotation.jpg',
          mimeType: 'image/jpeg',
          dataBase64: base64,
          previewUrl: snapshotUrl,
        });
      }
    }
    const question = noteText
      ? `About "${targetDesc}": ${noteText}`
      : `Explain "${targetDesc}" on the board.`;
    void this.sendTextMessage(question, attachments.length > 0 ? attachments : undefined);
  }

  registerSnapshotCapture(fn: () => Promise<string | null>): void {
    this.captureSnapshotFn = fn;
  }

  updateSimulationManifest(manifest: Partial<BoardManifest>, sceneId?: string): void {
    const targetId = sceneId ?? manifest.sceneId ?? this.snapshot.activeSceneId;
    const target = targetId
      ? this.snapshot.scenes.find((s) => s.id === targetId)
      : this.snapshot.activeScene;
    if (!target || target.kind !== 'simulation') return;

    const updatedSteps =
      manifest.steps && manifest.steps.length > 0
        ? manifest.steps.map((s) => ({ id: s.id, label: s.label }))
        : target.steps;

    const updatedElements =
      manifest.elements && manifest.elements.length > 0
        ? manifest.elements.map((e) => ({ id: e.id, label: e.label }))
        : target.manifestElements;

    const nextScene: VisualBoardScene = {
      ...target,
      steps: updatedSteps,
      manifestElements: updatedElements,
    };

    const nextScenes = this.snapshot.scenes.map((s) => (s.id === target.id ? nextScene : s));
    const currentStep = this.snapshot.stepBySceneId[target.id] ?? '';
    const nextStepId =
      manifest.currentStepId && updatedSteps.some((s) => s.id === manifest.currentStepId)
        ? manifest.currentStepId
        : updatedSteps.some((s) => s.id === currentStep)
          ? currentStep
          : updatedSteps[0]?.id ?? '';

    const prevParams = this.snapshot.paramsBySceneId[target.id] ?? {};
    const nextParams = manifest.params ? { ...prevParams, ...manifest.params } : prevParams;
    const isActive = this.snapshot.activeSceneId === target.id;

    this.patch({
      scenes: nextScenes,
      activeScene: isActive ? nextScene : this.snapshot.activeScene,
      currentStepId: isActive ? nextStepId : this.snapshot.currentStepId,
      params: isActive ? nextParams : this.snapshot.params,
      stepBySceneId: { ...this.snapshot.stepBySceneId, [target.id]: nextStepId },
      paramsBySceneId: { ...this.snapshot.paramsBySceneId, [target.id]: nextParams },
    });

    this.sendSilentBoardSync('Simulation iframe reported its live element manifest.');
  }

  /**
   * Sends the current board image right away (a realtime video frame, which can
   * interleave with the student's audio). Throttled; no-op without a board.
   */
  private async sendBoardSnapshotNow(reason: string) {
    if (!this.snapshot.sendVisualSnapshots || this.snapshot.liveStatus !== 'connected') return;
    if (!this.captureSnapshotFn || !this.snapshot.activeScene) return;
    const now = Date.now();
    if (now - this.lastInstantSnapshotAt < 1500) return;
    this.lastInstantSnapshotAt = now;
    try {
      const dataUrl = await this.captureSnapshotFn();
      if (dataUrl) {
        this.liveSession.sendBoardFrame(dataUrl);
        this.pushLog('board', 'Sent board snapshot', reason);
      }
    } catch {
      /* ignore snapshot failure */
    }
  }

  private scheduleBoardSnapshot() {
    if (!this.snapshot.sendVisualSnapshots || this.snapshot.liveStatus !== 'connected') return;
    if (!this.captureSnapshotFn) return;
    this.clearSnapshotTimer();
    this.snapshotTimer = setTimeout(async () => {
      this.snapshotTimer = undefined;
      if (!this.captureSnapshotFn || this.snapshot.liveStatus !== 'connected') return;
      if (this.snapshot.teacherSpeaking || this.snapshot.studentSpeaking || this.liveSession.isTurnActive()) {
        this.pendingBoardSnapshot = true;
        return;
      }
      try {
        const dataUrl = await this.captureSnapshotFn();
        if (
          dataUrl &&
          !this.snapshot.teacherSpeaking &&
          !this.snapshot.studentSpeaking &&
          !this.liveSession.isTurnActive()
        ) {
          this.liveSession.sendBoardFrame(dataUrl);
          this.pushLog('board', 'Sent board snapshot', `JPEG frame to ${LIVE_MODEL}`);
        }
      } catch {
        /* ignore snapshot failure */
      }
    }, 380);
  }

  // ---------------------------------------------------------------------------
  // Preferences & Session Lifecycle
  // ---------------------------------------------------------------------------

  setSelectedVoice(v: LiveVoiceId): void {
    writeStorage(STORAGE_KEYS.voice, v);
    this.patch({ selectedVoice: v });
  }

  setMicSensitivity(s: MicSensitivity): void {
    writeStorage(STORAGE_KEYS.micSensitivity, s);
    this.patch({ micSensitivity: s });
    this.liveSession.setMicSensitivity(s);
    this.pushLog('voice', 'Voice sensitivity', s);
  }

  commitUserSpeech(): void {
    this.liveSession.commitUserSpeech();
  }

  setSelectedChatModel(m: ChatModelId): void {
    writeStorage(STORAGE_KEYS.chatModel, m);
    this.patch({ selectedChatModel: m });
  }

  setAutoVisualInChat(b: boolean): void {
    writeStorage(STORAGE_KEYS.autoVisual, String(b));
    this.patch({ autoVisualInChat: b });
  }

  setVoiceReplyInChat(b: boolean): void {
    writeStorage(STORAGE_KEYS.voiceReply, String(b));
    this.patch({ voiceReplyInChat: b });
  }

  setPreferredVisualMode(m: PreferredVisualMode): void {
    writeStorage(STORAGE_KEYS.visualMode, m);
    this.patch({ preferredVisualMode: m });
  }

  setUiTheme(theme: 'dark' | 'light'): void {
    writeStorage(STORAGE_KEYS.uiTheme, theme);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
    }
    this.patch({ uiTheme: theme });
  }

  setSendVisualSnapshots(b: boolean): void {
    writeStorage(STORAGE_KEYS.snapshots, String(b));
    this.patch({ sendVisualSnapshots: b });
  }

  // ── Saved sessions ──────────────────────────────────────────────────────────
  // Each session (chat, boards, the student's drawings) is saved on the server
  // as it changes, named after its topic. The student can start a new session
  // for another topic and reopen any saved one.

  private sessionsStarted = false;
  private destroyed = false;
  /** True while a saved session is put back (its own patch must not save). */
  private sessionRestoring = false;
  private sessionCreatedAt = Date.now();
  /** The current session has a file on the server (so emptying it removes the file). */
  private sessionOnServer = false;
  /** What was last written for the current session (unchanged → no write). */
  private lastSavedContent = '';
  private sessionSaveTimer?: ReturnType<typeof setTimeout>;
  private sessionSaveDueBy = 0;
  /** Server writes run one after another, in the order they were asked for. */
  private sessionWrites: Promise<void> = Promise.resolve();
  private readonly onPageHide = () => {
    if (document.visibilityState === 'hidden') void this.flushSessionSave();
  };

  /** Loads the saved sessions and reopens the last one. Call once, after mounting. */
  startSessions(): void {
    if (this.sessionsStarted || this.destroyed) return;
    this.sessionsStarted = true;
    this.sketchUnsubs.push(studentSketchStore.subscribe(() => this.scheduleSessionSave()));
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onPageHide);
    }
    void this.loadSessionList().then((list) => {
      const lastId = readStorage(STORAGE_KEYS.currentSession);
      if (this.destroyed || !lastId || !list.some((s) => s.id === lastId)) return;
      // Pick up where the student left off, unless they already started something.
      if (this.snapshot.messages.length > 0 || this.snapshot.scenes.length > 0) return;
      void this.openSession(lastId);
    });
  }

  /** Re-reads the saved sessions (e.g. when the Sessions menu opens). */
  refreshSessions(): void {
    void this.loadSessionList();
  }

  private async loadSessionList(): Promise<SavedSessionSummary[]> {
    try {
      const res = await fetch('/api/sessions');
      if (!res.ok) return this.snapshot.savedSessions;
      const data = (await res.json()) as { sessions?: SavedSessionSummary[] };
      const list = Array.isArray(data.sessions) ? data.sessions : [];
      if (!this.destroyed) this.patch({ savedSessions: list });
      return list;
    } catch {
      return this.snapshot.savedSessions;
    }
  }

  /** The topic: the first tutor board's title, else the first question. */
  private computeSessionTitle(): string {
    const board = this.snapshot.scenes.find((s) => !isScratchBoardId(s.id) && s.title.trim());
    if (board) return shortTitle(plainMath(board.title), 80);
    const question = this.snapshot.messages.find((m) => m.role === 'user' && m.text.trim());
    if (question) return shortTitle(plainMath(question.text.replace(/^✓\s*/, '')), 60);
    if (this.snapshot.scenes.length > 0) return 'My drawing';
    return NEW_SESSION_TITLE;
  }

  /** The current session as it would be saved, or null when there is nothing in it. */
  private buildSessionContent(): Omit<SavedSession, 'updatedAt'> | null {
    const { messages, scenes } = this.snapshot;
    if (messages.length === 0 && scenes.length === 0) return null;
    const sceneIds = new Set(scenes.map((s) => s.id));
    const sketches: SavedSession['sketches'] = {};
    for (const [id, sk] of Object.entries(studentSketchStore.exportAll())) {
      if (sceneIds.has(id)) sketches[id] = sk;
    }
    return {
      version: 1,
      id: this.snapshot.sessionId,
      title: this.computeSessionTitle(),
      createdAt: this.sessionCreatedAt,
      boards: scenes.length,
      messages: messages.length,
      chat: messages.map(({ streaming: _streaming, ...m }) => m),
      scenes,
      activeSceneId: this.snapshot.activeSceneId,
      stepBySceneId: this.snapshot.stepBySceneId,
      paramsBySceneId: this.snapshot.paramsBySceneId,
      sketches,
    };
  }

  private scheduleSessionSave() {
    if (!this.sessionsStarted || this.destroyed || this.sessionRestoring) return;
    const now = Date.now();
    if (this.sessionSaveTimer === undefined) this.sessionSaveDueBy = now + SESSION_SAVE_MAX_WAIT_MS;
    else clearTimeout(this.sessionSaveTimer);
    const wait = Math.max(0, Math.min(SESSION_SAVE_DEBOUNCE_MS, this.sessionSaveDueBy - now));
    this.sessionSaveTimer = setTimeout(() => void this.flushSessionSave(), wait);
  }

  /**
   * Saves the current session now (or removes its file once it is empty). What
   * to write is decided right away, so switching sessions straight after is safe.
   */
  private flushSessionSave(): Promise<void> {
    if (this.sessionSaveTimer !== undefined) {
      clearTimeout(this.sessionSaveTimer);
      this.sessionSaveTimer = undefined;
    }
    if (!this.sessionsStarted) return this.sessionWrites;
    const id = this.snapshot.sessionId;
    const content = this.buildSessionContent();

    if (!content) {
      if (!this.sessionOnServer) return this.sessionWrites;
      this.sessionOnServer = false;
      this.lastSavedContent = '';
      this.patch({
        sessionTitle: NEW_SESSION_TITLE,
        savedSessions: this.snapshot.savedSessions.filter((s) => s.id !== id),
      });
      return this.queueSessionWrite(() => this.deleteSessionFile(id));
    }

    if (content.title !== this.snapshot.sessionTitle) this.patch({ sessionTitle: content.title });
    const json = JSON.stringify(content);
    if (json === this.lastSavedContent) return this.sessionWrites;
    this.lastSavedContent = json;
    this.sessionOnServer = true;
    const saved: SavedSession = { ...content, updatedAt: Date.now() };
    return this.queueSessionWrite(async () => {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(saved),
      });
      if (!res.ok) {
        // Try again on the next change.
        if (this.snapshot.sessionId === id) this.lastSavedContent = '';
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as { session?: SavedSessionSummary };
      if (data.session && !this.destroyed) {
        const others = this.snapshot.savedSessions.filter((s) => s.id !== id);
        this.patch({ savedSessions: [data.session, ...others] });
      }
    });
  }

  private queueSessionWrite(task: () => Promise<void>): Promise<void> {
    this.sessionWrites = this.sessionWrites
      .then(task)
      .catch((err: unknown) => {
        this.pushLog('board', 'Could not save the session', err instanceof Error ? err.message : String(err));
      });
    return this.sessionWrites;
  }

  private async deleteSessionFile(id: string): Promise<void> {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }

  /** Makes `id` the current session (its file, if any, already holds what is on screen). */
  private beginSession(id: string, title: string, createdAt: number, onServer: boolean) {
    if (this.sessionSaveTimer !== undefined) {
      clearTimeout(this.sessionSaveTimer);
      this.sessionSaveTimer = undefined;
    }
    this.sessionCreatedAt = createdAt;
    this.sessionOnServer = onServer;
    this.patch({ sessionId: id, sessionTitle: title });
    this.lastSavedContent = onServer ? JSON.stringify(this.buildSessionContent()) : '';
    writeStorage(STORAGE_KEYS.currentSession, id);
  }

  /** Saves the current session and starts an empty one for a new topic. */
  async startNewSession(): Promise<void> {
    await this.flushSessionSave();
    if (this.destroyed) return;
    this.resetWorkspace();
    this.beginSession(makeId('session'), NEW_SESSION_TITLE, Date.now(), false);
    this.pushLog('board', 'New session');
  }

  /** Saves the current session and reopens a saved one. */
  async openSession(id: string): Promise<void> {
    if (id === this.snapshot.sessionId && this.sessionOnServer) return;
    await this.flushSessionSave();
    let saved: SavedSession;
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      saved = (await res.json()) as SavedSession;
    } catch (err) {
      this.pushLog('board', 'Could not open the session', err instanceof Error ? err.message : String(err));
      return;
    }
    if (this.destroyed) return;
    this.resetWorkspace();
    this.restoreSession(saved);
  }

  /** Deletes a saved session. Deleting the open one leaves an empty new session. */
  async deleteSession(id: string): Promise<void> {
    if (id === this.snapshot.sessionId) {
      if (this.sessionSaveTimer !== undefined) {
        clearTimeout(this.sessionSaveTimer);
        this.sessionSaveTimer = undefined;
      }
      this.sessionOnServer = false;
      this.resetWorkspace();
      this.beginSession(makeId('session'), NEW_SESSION_TITLE, Date.now(), false);
    }
    this.patch({ savedSessions: this.snapshot.savedSessions.filter((s) => s.id !== id) });
    await this.queueSessionWrite(() => this.deleteSessionFile(id));
    this.pushLog('board', 'Deleted session');
  }

  private restoreSession(saved: SavedSession) {
    const scenes = Array.isArray(saved.scenes) ? saved.scenes : [];
    const savedSteps = saved.stepBySceneId ?? {};
    const stepBySceneId: Record<string, string> = {};
    for (const scene of scenes) {
      // A board held for a walkthrough that never finished shows all of it.
      const step = savedSteps[scene.id];
      stepBySceneId[scene.id] =
        step && scene.steps.some((st) => st.id === step) ? step : scene.steps[scene.steps.length - 1]?.id ?? '';
    }
    const paramsBySceneId = saved.paramsBySceneId ?? {};
    const active = scenes.find((s) => s.id === saved.activeSceneId) ?? scenes[scenes.length - 1] ?? null;
    const activeParams: Record<string, number> = {};
    if (active) {
      for (const p of active.params ?? []) activeParams[p.key] = p.value;
      Object.assign(activeParams, paramsBySceneId[active.id] ?? {});
    }

    this.sessionRestoring = true;
    try {
      studentSketchStore.importAll(saved.sketches ?? {});
      this.patch({
        messages: (Array.isArray(saved.chat) ? saved.chat : []).map((m) => ({ ...m, streaming: false })),
        scenes,
        activeScene: active,
        activeSceneId: active?.id ?? null,
        currentStepId: active ? stepBySceneId[active.id] ?? '' : '',
        params: activeParams,
        stepBySceneId,
        paramsBySceneId,
        scrollToSceneId: active ? { id: active.id, nonce: ++this.scrollNonce } : null,
      });
    } finally {
      this.sessionRestoring = false;
    }
    this.beginSession(saved.id, saved.title, saved.createdAt, true);
    this.pushLog('board', 'Opened session', saved.title);
  }

  /** Starts a fresh session for a new topic; the current one stays saved. */
  clearSession(): void {
    void this.startNewSession();
  }

  /** Empties the workspace: chat, boards, drawings and the live voice. */
  private resetWorkspace(): void {
    this.walkthrough.cancel('board cleared');
    studentSketchStore.clearAll();
    this.heldSceneIds.clear();
    this.heldCompanionBySceneId.clear();
    this.chatAbort?.abort();
    this.visualAbort?.abort();
    this.clearSnapshotTimer();
    this.clearParamSyncTimer();
    this.clearSilentToolWatchdog();
    this.pendingBoardSnapshot = false;
    this.pendingSilentBoardSync = null;
    this.stopVisualProgress();
    this.clearSpotlightTimers();
    this.voiceSyncConductor.unlockScene();
    if (this.snapshot.liveStatus === 'connected' || this.snapshot.liveStatus === 'connecting') {
      this.stopLive();
    }
    this.previousInteractionId = undefined;
    this.interactionModel = undefined;
    this.pendingVoiceSceneId = undefined;
    this.lastVoiceAssistantMsgId = undefined;
    const nextLocked: LockedLanguage | null =
      this.snapshot.languagePreference === 'auto' ? null : this.snapshot.languagePreference;
    this.studentLanguageHint = nextLocked;
    this.pendingVoiceLanguageCandidate = null;
    this.hasStudentSpokenInSession = false;
    this.liveSession.setLockedLanguage(nextLocked, [], { resyncSocket: false });

    this.patch({
      scenes: [],
      boardAttention: null,
      activeScene: null,
      activeSceneId: null,
      currentStepId: '',
      params: {},
      spotlight: null,
      paused: false,
      lockedLanguage: nextLocked,
      stepBySceneId: {},
      paramsBySceneId: {},
      pausedBySceneId: {},
      spotlightSceneId: null,
      scrollToSceneId: null,
      voiceSyncedSceneId: null,
      editTransitionBySceneId: {},
      loadingVisualMessage: undefined,
      loadingVisualProgress: undefined,
      loadingSketchParts: [],
      messages: [],
      syncLog: [],
      liveError: undefined,
      liveTeacherTranscript: '',
      liveStudentTranscript: '',
      activity: {
        voice: 'idle',
        visual: 'idle',
        reasoner: 'idle',
        image: 'idle',
      },
    });
  }

  destroy(): void {
    void this.flushSessionSave();
    this.destroyed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onPageHide);
    }
    this.walkthrough.destroy();
    this.sketchUnsubs.forEach((u) => u());
    this.sketchUnsubs = [];
    if (this.sketchSyncTimer !== undefined) clearTimeout(this.sketchSyncTimer);
    this.chatAbort?.abort();
    this.visualAbort?.abort();
    this.clearSnapshotTimer();
    this.clearParamSyncTimer();
    this.clearSilentToolWatchdog();
    this.pendingBoardSnapshot = false;
    this.pendingSilentBoardSync = null;
    this.stopVisualProgress();
    this.clearSpotlightTimers();
    this.transcriptWatcher.destroy();
    this.voiceSyncConductor.destroy();
    this.liveSession.destroy();
    this.listeners.clear();
  }

  private startVisualProgress(initialPct: number, maxPct: number) {
    this.stopVisualProgress();
    let pct = initialPct;
    this.visualProgressTimer = setInterval(() => {
      const current = this.snapshot.loadingVisualProgress ?? pct;
      if (current >= maxPct) return;
      const step = current < 45 ? 4 : current < 72 ? 2 : 1;
      pct = Math.min(maxPct, current + step);
      this.patch({ loadingVisualProgress: pct });
    }, 450);
  }

  private stopVisualProgress() {
    if (this.visualProgressTimer !== undefined) {
      clearInterval(this.visualProgressTimer);
      this.visualProgressTimer = undefined;
    }
  }

  private clearSnapshotTimer() {
    if (this.snapshotTimer !== undefined) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = undefined;
    }
  }

  private clearParamSyncTimer() {
    if (this.paramSyncTimer !== undefined) {
      clearTimeout(this.paramSyncTimer);
      this.paramSyncTimer = undefined;
    }
  }
}

export function useSyncOrchestrator(orchestrator: SyncOrchestrator): OrchestratorSnapshot {
  return useSyncExternalStore(orchestrator.subscribe, orchestrator.getSnapshot);
}

async function readSseStream<T>(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: T) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n').trim();
    if (!raw || raw === '[DONE]') return;
    try {
      const parsed = JSON.parse(raw) as T;
      onEvent(parsed);
    } catch {
      /* ignore malformed SSE chunk */
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sep: { index: number; length: number } | -1;
      while ((sep = findSseBoundary(buffer)) !== -1) {
        const block = buffer.slice(0, sep.index);
        buffer = buffer.slice(sep.index + sep.length);
        if (block.trim()) processBlock(block);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      processBlock(buffer);
    }
  } finally {
    reader.releaseLock();
  }
}

function findSseBoundary(text: string): { index: number; length: number } | -1 {
  const lf = text.indexOf('\n\n');
  const crlf = text.indexOf('\r\n\r\n');
  if (lf === -1 && crlf === -1) return -1;
  if (lf !== -1 && (crlf === -1 || lf < crlf)) {
    return { index: lf, length: 2 };
  }
  return { index: crlf, length: 4 };
}

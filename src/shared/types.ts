export const LIVE_MODEL = 'gemini-4-live';
export const VISUAL_MODEL = 'gemini-3.6-flash';
export const CHAT_MODELS = ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-argon'] as const;
export type ChatModelId = (typeof CHAT_MODELS)[number];
export const IMAGE_MODEL = 'gemini-3.1-flash-lite-image';

export const LIVE_VOICES = [
  { id: 'Charon', label: 'Charon', tone: 'Warm, grounded tutor' },
  { id: 'Aoede', label: 'Aoede', tone: 'Clear, engaging mentor' },
  { id: 'Kore', label: 'Kore', tone: 'Calm, structured explainer' },
  { id: 'Puck', label: 'Puck', tone: 'Energetic, curious guide' },
  { id: 'Fenrir', label: 'Fenrir', tone: 'Deep, steady instructor' },
  { id: 'Zephyr', label: 'Zephyr', tone: 'Friendly, conversational' },
] as const;

export type LiveVoiceId = (typeof LIVE_VOICES)[number]['id'];

export const MIC_SENSITIVITIES = ['high', 'balanced', 'noisy'] as const;
export type MicSensitivity = (typeof MIC_SENSITIVITIES)[number];

export const CONVERSATION_LANGUAGES = [
  { id: 'auto', label: 'Auto (Lock on 1st)', bcp47: undefined },
  { id: 'Arabic', label: 'Arabic (العربية)', bcp47: 'ar' },
  { id: 'English', label: 'English', bcp47: 'en-US' },
  { id: 'French', label: 'French (Français)', bcp47: 'fr-FR' },
  { id: 'Spanish', label: 'Spanish (Español)', bcp47: 'es-ES' },
  { id: 'German', label: 'German (Deutsch)', bcp47: 'de-DE' },
  { id: 'Turkish', label: 'Turkish (Türkçe)', bcp47: 'tr-TR' },
  { id: 'Italian', label: 'Italian (Italiano)', bcp47: 'it-IT' },
  { id: 'Portuguese', label: 'Portuguese (Português)', bcp47: 'pt-BR' },
  { id: 'Russian', label: 'Russian (Русский)', bcp47: 'ru-RU' },
  { id: 'Chinese', label: 'Chinese (中文)', bcp47: 'zh-CN' },
  { id: 'Japanese', label: 'Japanese (日本語)', bcp47: 'ja-JP' },
  { id: 'Korean', label: 'Korean (한국어)', bcp47: 'ko-KR' },
  { id: 'Hindi', label: 'Hindi (हिन्दी)', bcp47: 'hi-IN' },
  { id: 'Urdu', label: 'Urdu (اردو)', bcp47: 'ur-PK' },
  { id: 'Persian', label: 'Persian (فارسی)', bcp47: 'fa-IR' },
  { id: 'Dutch', label: 'Dutch (Nederlands)', bcp47: 'nl-NL' },
  { id: 'Polish', label: 'Polish (Polski)', bcp47: 'pl-PL' },
] as const;

export type ConversationLanguageId = (typeof CONVERSATION_LANGUAGES)[number]['id'];
export type LockedLanguage = Exclude<ConversationLanguageId, 'auto'>;

export type AccentColor = 'sky' | 'amber' | 'emerald' | 'rose';

export interface BoardParam {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
}

export interface DiagramNode {
  id: string;
  label: string;
  sublabel?: string;
  color?: AccentColor | 'slate';
  group?: string;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  accent?: AccentColor;
}

export interface PlotCurve {
  id: string;
  label: string;
  expression?: string;
  points?: [number, number][];
  color?: AccentColor;
  dashed?: boolean;
}

export interface PlotMarker {
  id: string;
  x: number;
  y?: number;
  label: string;
  color?: AccentColor;
  tangentSlope?: number;
}

export type VisualElement =
  | {
      type: 'equation';
      id: string;
      label?: string;
      latex: string;
      caption?: string;
      focusSymbol?: string;
    }
  | {
      type: 'diagram';
      id: string;
      label?: string;
      layout?: 'horizontal' | 'vertical' | 'grid';
      nodes: DiagramNode[];
      edges: DiagramEdge[];
    }
  | {
      type: 'plot';
      id: string;
      label?: string;
      xLabel: string;
      yLabel: string;
      xMin: number;
      xMax: number;
      yMin: number;
      yMax: number;
      curves: PlotCurve[];
      markers?: PlotMarker[];
      paramKey?: string;
      descentStartX?: number;
    }
  | {
      type: 'code';
      id: string;
      label?: string;
      language: string;
      lines: string[];
      activeLines?: number[];
      annotation?: string;
    }
  | {
      type: 'bars';
      id: string;
      label?: string;
      items: {
        id: string;
        label: string;
        value: number;
        max?: number;
        color?: AccentColor;
        note?: string;
      }[];
    }
  | {
      type: 'cards';
      id: string;
      label?: string;
      columns?: 2 | 3;
      items: {
        id?: string;
        title: string;
        body: string;
        accent?: AccentColor;
      }[];
    }
  | {
      type: 'image';
      id: string;
      label?: string;
      prompt: string;
      dataUrl?: string;
      caption?: string;
    };

export interface VisualStep {
  id: string;
  label: string;
  caption?: string;
  /** Words the tutor will say aloud for this step; used to reveal it in sync with speech. */
  syncKeywords?: string[];
  elements: VisualElement[];
}

export interface StructuredVisualScene {
  id: string;
  kind: 'structured';
  title: string;
  subtitle?: string;
  topic: string;
  createdAt: number;
  source: 'live' | 'chat';
  steps: VisualStep[];
  params?: BoardParam[];
}

export interface SimulationVisualScene {
  id: string;
  kind: 'simulation';
  title: string;
  subtitle?: string;
  topic: string;
  createdAt: number;
  source: 'live' | 'chat';
  html: string;
  steps: { id: string; label: string; caption?: string; syncKeywords?: string[] }[];
  params?: BoardParam[];
  manifestElements: { id: string; label: string }[];
}

export type DrawColor =
  | 'sky'
  | 'amber'
  | 'emerald'
  | 'rose'
  | 'red'
  | 'green'
  | 'blue'
  | 'yellow'
  | 'purple'
  | 'orange'
  | 'cyan'
  | 'pink'
  | 'neon'
  | 'slate'
  | 'white';

export type BoardShapeKind =
  | 'circle'
  | 'ellipse'
  | 'rect'
  | 'pill'
  | 'battery'
  | 'bulb'
  | 'switch'
  | 'resistor'
  | 'capacitor'
  | 'lens'
  | 'gear'
  | 'wave'
  | 'tank'
  | 'piston'
  | 'neon';

export type BoardDrawCommand =
  | {
      op: 'axes';
      id: string;
      label?: string;
      x: number;
      y: number;
      w: number;
      h: number;
      xMin: number;
      xMax: number;
      yMin: number;
      yMax: number;
      xLabel: string;
      yLabel: string;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'curve';
      id: string;
      label?: string;
      axesId: string;
      expr?: string;
      points?: [number, number][];
      width?: number;
      dashed?: boolean;
      fillUnder?: boolean;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'tangent';
      id: string;
      label?: string;
      axesId: string;
      curveExpr: string;
      atX: number;
      span?: number;
      slopeLabel?: string;
      showStepArrow?: 'left' | 'right';
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'path';
      id: string;
      label?: string;
      points: [number, number][];
      smooth?: boolean;
      closed?: boolean;
      fill?: string;
      width?: number;
      dashed?: boolean;
      arrowEnd?: boolean;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'shape';
      id: string;
      label?: string;
      kind: BoardShapeKind;
      x: number;
      y: number;
      w?: number;
      h?: number;
      r?: number;
      text?: string;
      subtext?: string;
      /** Solid fill (a pixel, a coloured cell) instead of the faint card look. */
      filled?: boolean;
      gateParam?: string;
      intensityParam?: string;
      angle?: number;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'array';
      id: string;
      label?: string;
      x: number;
      y: number;
      cellW?: number;
      cellH?: number;
      values: (string | number)[];
      highlightIndices?: number[];
      eliminatedIndices?: number[];
      pointers?: { index: number; name: string; color?: AccentColor }[];
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      /** A real matrix: a rows × cols grid in square brackets, e.g. A = [1 2; 3 4]. */
      op: 'matrix';
      id: string;
      label?: string;
      /** Top-left corner of the whole element (name included). */
      x: number;
      y: number;
      rows: (string | number)[][];
      /** Drawn before the brackets as "A =". */
      name?: string;
      /** Operator drawn after the right bracket, in line with it: "×", "=", "+". */
      after?: string;
      cellW?: number;
      cellH?: number;
      /** 0-based rows / columns / cells to highlight (e.g. row 0 of A × column 0 of B). */
      highlightRows?: number[];
      highlightCols?: number[];
      highlightCells?: [number, number][];
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'vector';
      id: string;
      label?: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      width?: number;
      text?: string;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'equation';
      id: string;
      label?: string;
      x: number;
      y: number;
      text: string;
      highlightText?: string;
      caption?: string;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'callout';
      id: string;
      label?: string;
      x: number;
      y: number;
      text: string;
      targetX?: number;
      targetY?: number;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'flow';
      id: string;
      label?: string;
      pathId?: string;
      points?: [number, number][];
      count?: number;
      speed?: number;
      radius?: number;
      speedParam?: string;
      gateParam?: string;
      reverse?: boolean;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'motion';
      id: string;
      label?: string;
      targetId?: string;
      kind: 'roll_on_curve' | 'pulse_glow' | 'oscillate' | 'orbit' | 'rotate' | 'sweep_pointers';
      axesId?: string;
      curveExpr?: string;
      startX?: number;
      paramKey?: string;
      gateParam?: string;
      intensityParam?: string;
      amplitude?: number;
      speed?: number;
      cx?: number;
      cy?: number;
      radius?: number;
      /** orbit: the element circled (the Sun, a planet); it may orbit too. */
      centerId?: string;
      /** orbit: real orbital period, same unit for every body on the board (e.g. days). */
      period?: number;
      /** orbit: 0 = circle; above 0 an ellipse with the centre at a focus (Kepler). */
      eccentricity?: number;
      /** orbit: planets go counter-clockwise (seen from above); set for the other way. */
      clockwise?: boolean;
      pointerFrames?: { low: number; mid: number; high: number; eliminated?: number[] }[];
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'annotate';
      id: string;
      label?: string;
      targetId: string;
      style: 'circle' | 'underline' | 'box';
      note?: string;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'arc';
      id: string;
      label?: string;
      cx: number;
      cy: number;
      r: number;
      startDeg: number;
      endDeg: number;
      dashed?: boolean;
      arrowEnd?: boolean;
      badgeText?: string;
      color?: DrawColor;
      drawMs?: number;
    }
  | {
      op: 'transform_viz';
      id: string;
      label?: string;
      axesId: string;
      order: 'rotate_only' | 'scale_then_rotate' | 'rotate_then_scale';
      stage?: 'setup' | 'orbit' | 'sweep' | 'step1' | 'step2' | 'full';
      shapePoints?: [number, number][];
      vector?: [number, number];
      angleParam?: string;
      angleDeg?: number;
      scaleParam?: string;
      scaleVal?: number;
      panelTitle?: string;
      showStepEquations?: boolean;
      color?: DrawColor;
      drawMs?: number;
    };

export interface WhiteboardLayer {
  id: string;
  label: string;
  speakCue: string;
  syncKeywords?: string[];
  drawDurationMs?: number;
  commands: BoardDrawCommand[];
}

export type PreferredVisualMode =
  | 'auto'
  | 'whiteboard'
  | 'chalk_scene'
  | 'structured'
  | 'simulation';

export type ChalkEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'spring';

export interface ChalkKeyframe {
  t: number;
  value: number;
  easing?: ChalkEasing;
}

export type ChalkAnimatableProp =
  | 'x'
  | 'y'
  | 'rotate'
  | 'scale'
  | 'scaleX'
  | 'scaleY'
  | 'opacity'
  | 'fillOpacity'
  | 'strokeWidth'
  | 'r'
  | 'rx'
  | 'ry'
  | 'width'
  | 'height'
  | 'x1'
  | 'y1'
  | 'x2'
  | 'y2';

export type ChalkKeyframes = Partial<Record<ChalkAnimatableProp, ChalkKeyframe[]>>;

export type ChalkMotion =
  | {
      type: 'follow_path';
      pathId?: string;
      d?: string;
      start: number;
      duration: number;
      easing?: ChalkEasing;
      autoRotate?: boolean;
      rotateOffsetDeg?: number;
      scaleTo?: number;
      trail?: boolean;
      trailColor?: string;
      trailDash?: string;
      loop?: boolean;
    }
  | {
      type: 'rotate';
      start: number;
      duration: number;
      fromDeg?: number;
      toDeg: number;
      easing?: ChalkEasing;
      loop?: boolean;
      pivotX?: number;
      pivotY?: number;
    }
  | {
      type: 'orbit';
      cx: number;
      cy: number;
      rx: number;
      ry?: number;
      start: number;
      duration: number;
      startAngleDeg?: number;
      revolutions?: number;
      easing?: ChalkEasing;
      loop?: boolean;
    }
  | {
      type: 'oscillate';
      axis: 'x' | 'y' | 'rotate' | 'scale';
      amplitude: number;
      frequency: number;
      phase?: number;
      start: number;
      duration?: number;
    }
  | {
      type: 'pulse';
      minScale?: number;
      maxScale?: number;
      frequency?: number;
      start: number;
      duration?: number;
    };

export type ChalkEffect =
  | {
      type: 'shake';
      amplitude?: number;
      frequency?: number;
      start: number;
      duration: number;
    }
  | {
      type: 'flicker';
      minOpacity?: number;
      maxOpacity?: number;
      frequency?: number;
      start: number;
      duration?: number;
    }
  | {
      type: 'pop';
      start: number;
      duration?: number;
      overshoot?: number;
    }
  | {
      type: 'fade';
      from: number;
      to: number;
      start: number;
      duration: number;
      easing?: ChalkEasing;
    };

export interface ChalkBaseElement {
  id: string;
  label?: string;
  start: number;
  duration: number;
  easing?: ChalkEasing;
  x?: number;
  y?: number;
  rotate?: number;
  scale?: number;
  opacity?: number;
  stroke?: string;
  strokeWidth?: number;
  strokeDasharray?: string;
  fill?: string;
  fillOpacity?: number;
  sparkle?: boolean;
  draggable?: boolean;
  keyframes?: ChalkKeyframes;
  motions?: ChalkMotion[];
  effects?: ChalkEffect[];
}

export type ChalkElement =
  | (ChalkBaseElement & {
      type: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    })
  | (ChalkBaseElement & {
      type: 'path';
      d: string;
      closed?: boolean;
    })
  | (ChalkBaseElement & {
      type: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
    })
  | (ChalkBaseElement & {
      type: 'circle';
      cx: number;
      cy: number;
      r: number;
    })
  | (ChalkBaseElement & {
      type: 'ellipse';
      cx: number;
      cy: number;
      rx: number;
      ry: number;
    })
  | (ChalkBaseElement & {
      type: 'polygon';
      points: [number, number][];
    })
  | (ChalkBaseElement & {
      type: 'arrow';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      headSize?: number;
      cx?: number;
      cy?: number;
    })
  | (ChalkBaseElement & {
      type: 'text';
      x: number;
      y: number;
      text: string;
      fontSize?: number;
      anchor?: 'start' | 'middle' | 'end';
      fontWeight?: number | string;
    })
  | (ChalkBaseElement & {
      type: 'equation';
      x: number;
      y: number;
      latex: string;
      fontSize?: number;
      width?: number;
      height?: number;
    })
  | (ChalkBaseElement & {
      type: 'group';
      x?: number;
      y?: number;
      rotate?: number;
      scale?: number;
      children: ChalkElement[];
    })
  | (ChalkBaseElement & {
      type: 'emitter';
      x: number;
      y: number;
      preset: 'sparkle' | 'smoke' | 'flame';
      rate?: number;
      maxParticles?: number;
      spreadDeg?: number;
      angleDeg?: number;
      speed?: number;
      gravity?: number;
      size?: number;
      color?: string;
      colorEnd?: string;
      lifetimeMs?: number;
      seed?: number;
    })
  | (ChalkBaseElement & {
      type: 'use';
      symbolId: string;
      x: number;
      y: number;
      width?: number;
      height?: number;
      rotate?: number;
      scale?: number;
      glowIntensity?: number;
    });

export interface ChalkSymbolDef {
  id: string;
  viewBox?: string;
  width?: number;
  height?: number;
  elements: ChalkElement[];
}

export interface ChalkCaption {
  id?: string;
  start: number;
  duration?: number;
  end?: number;
  text: string;
  color?: string;
}

export interface ChalkThemePiece {
  color: string;
  x: number;
  width: number;
  height?: number;
}

export interface ChalkThemeConfig {
  boardColor: string;
  boardColorCenter: string;
  frameColor: string;
  frameHighlight: string;
  frameShadow: string;
  trayColor: string;
  chalkPieces: ChalkThemePiece[];
  palette: Record<string, string>;
}

export interface ChalkStep {
  id: string;
  label: string;
  caption?: string;
  startMs?: number;
  syncKeywords?: string[];
}

export interface ChalkVisualScene {
  id: string;
  kind: 'chalk_scene';
  title: string;
  subtitle?: string;
  topic: string;
  createdAt: number;
  source: 'live' | 'chat';
  width: number;
  height: number;
  durationMs: number;
  theme?: Partial<ChalkThemeConfig>;
  symbols?: ChalkSymbolDef[];
  elements: ChalkElement[];
  captions: ChalkCaption[];
  /**
   * Ordered story beats. `startMs` marks where the beat begins on the scene timeline;
   * during voice/text sync the timeline plays up to the next beat's start and waits.
   */
  steps: ChalkStep[];
  params?: BoardParam[];
  isBuilding?: boolean;
  buildProgress?: number;
  buildStatus?: string;
  /**
   * While streaming (`isBuilding`): the timeline position up to which elements have
   * arrived. The player never runs past it, so nothing is skipped before it exists.
   */
  streamedUntilMs?: number;
}

export interface WhiteboardVisualScene {
  id: string;
  kind: 'whiteboard';
  title: string;
  subtitle?: string;
  topic: string;
  createdAt: number;
  source: 'live' | 'chat';
  width: number;
  height: number;
  params?: BoardParam[];
  steps: { id: string; label: string; caption?: string }[];
  layers: WhiteboardLayer[];
  runCommands: BoardDrawCommand[];
  runSpeakCue?: string;
  runSyncKeywords?: string[];
  isBuilding?: boolean;
  buildProgress?: number;
  buildStatus?: string;
}

/**
 * A board being made, as the student sees it: what is happening now, so a quiet
 * tutor never looks frozen. A voice board stays "being prepared" (blank) until
 * the tutor starts explaining it.
 */
export interface BoardPrep {
  sceneId: string;
  title: string;
  stage: 'planning' | 'drawing' | 'checking' | 'fixing' | 'ready';
  /** Parts drawn so far. */
  parts: number;
  startedAt: number;
  /** Held back for the voice walkthrough (blank until explained). */
  held: boolean;
}

export type VisualBoardScene =
  | WhiteboardVisualScene
  | ChalkVisualScene
  | StructuredVisualScene
  | SimulationVisualScene;

export interface BoardManifest {
  sceneId: string;
  title: string;
  kind: 'whiteboard' | 'chalk_scene' | 'structured' | 'simulation';
  currentStepId: string;
  steps: { id: string; label: string }[];
  elements: { id: string; label: string; type?: string }[];
  params: Record<string, number>;
}

export type SpotlightState = {
  elementId: string;
  note?: string;
  style: 'ring' | 'box' | 'pulse' | 'arrow';
  color?: AccentColor;
  timestamp: number;
} | null;

export interface StudentPointEvent {
  sceneId: string;
  elementId: string;
  elementLabel: string;
  note?: string;
  xNorm?: number;
  yNorm?: number;
  annotationDataUrl?: string;
  /** For a circled area: its bounds, as fractions of the board. */
  regionNorm?: { x: number; y: number; w: number; h: number };
}

/** One part of the board the student marked for the tutor to look at. */
export interface BoardAttentionItem {
  id: string;
  kind: 'select' | 'circle';
  /** Tutor element id (select), or 'region' for a circled area. */
  elementId: string;
  label: string;
  /** Tutor elements inside a circled area. */
  insideIds?: string[];
  /** The student's own shapes inside a circled area (S1, S2… as in StudentDrawing). */
  studentShapes?: string[];
  xNorm?: number;
  yNorm?: number;
  regionNorm?: { x: number; y: number; w: number; h: number };
}

/** What the student marked on a board; it goes with their next question. */
export interface BoardAttention {
  sceneId: string;
  items: BoardAttentionItem[];
}

export interface ModelActivityState {
  voice: 'idle' | 'connecting' | 'listening' | 'speaking' | 'muted' | 'error';
  visual: 'idle' | 'generating' | 'streaming' | 'error';
  reasoner: 'idle' | 'thinking' | 'streaming' | 'error';
  image: 'idle' | 'generating';
  activeCue?: string;
  syncLatencyMs?: number;
  lastError?: string;
}

export interface SyncEventLogItem {
  id: string;
  timestamp: number;
  lane: 'voice' | 'visual' | 'board' | 'reasoner';
  label: string;
  detail?: string;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  source: 'text' | 'voice';
  model?: string;
  text: string;
  createdAt: number;
  visualSceneId?: string;
  attachments?: ChatAttachment[];
  streaming?: boolean;
  /** Board parts the student marked for this question (shown as chips). */
  marks?: string[];
  /** What the model gets instead of `text` (e.g. with the marked parts spelled out). */
  modelText?: string;
}

/** A saved study session as listed in the Sessions menu. */
export interface SavedSessionSummary {
  id: string;
  /** The topic: the first board's title, else the first question. */
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Number of boards. */
  boards: number;
  /** Number of chat messages. */
  messages: number;
}

/** The student's drawing on one board, plus their moves/recolours of the tutor's parts. */
export interface SavedSketch {
  shapes: StudentShape[];
  tutor: Record<string, { dx: number; dy: number; color?: string; rotate?: number }>;
}

/** Everything needed to reopen a session: chat, boards and where each board was. */
export interface SavedSession extends SavedSessionSummary {
  version: 1;
  chat: ChatMessage[];
  scenes: VisualBoardScene[];
  activeSceneId: string | null;
  stepBySceneId: Record<string, string>;
  paramsBySceneId: Record<string, Record<string, number>>;
  sketches: Record<string, SavedSketch>;
}

/**
 * A worked example the tutor gave, written properly for reading (math in
 * LaTeX, code in fences, numbered steps) and drawn on the board.
 */
export interface ExampleCard {
  title: string;
  /** Markdown: `$…$` / `$$…$$` math, ``` fenced code, numbered steps. */
  body: string;
  /** What to draw for it: the exact objects, numbers and marks. */
  draw: string;
  /** True when it belongs on the board that is already shown. */
  onCurrentBoard: boolean;
}

export interface ExampleExtractRequest {
  /** What the tutor said aloud. */
  spoken: string;
  language?: string;
  activeBoardTitle?: string;
  boardFacts?: string;
}

export interface ExampleExtractResponse {
  example?: ExampleCard | null;
  error?: string;
  latencyMs: number;
}

/** What the voice tutor said, to be written for reading (digits, math). */
export interface SpokenTextRequest {
  text: string;
  language?: string;
}

export interface SpokenTextResponse {
  /** The text with numbers as digits and spoken math as LaTeX; absent if unchanged or unsafe. */
  text?: string;
  error?: string;
  latencyMs: number;
}

/** Chat text for an example card (rendered by MarkdownView as a card). */
export function exampleCardMarkdown(card: Pick<ExampleCard, 'title' | 'body'>): string {
  const title = card.title.replace(/\s+/g, ' ').trim();
  const body = card.body.replace(/^:::.*$/gm, '').trim();
  return `:::example ${title}\n${body}\n:::`;
}

export interface HealthResponse {
  ok: boolean;
  hasKey: boolean;
  models: {
    live: string;
    visual: string;
    chat: readonly string[];
    image: string;
  };
}

export interface TokenResponse {
  token: string;
  model: string;
  expiresAt: string;
}

export interface ChatRequest {
  messages: {
    role: 'user' | 'assistant';
    text: string;
    attachments?: { mimeType: string; dataBase64: string }[];
  }[];
  model?: ChatModelId;
  previousInteractionId?: string;
  autoVisual?: boolean;
  boardSummary?: string;
  lockedLanguage?: string;
}

export interface VisualRequest {
  sceneId?: string;
  topic: string;
  prompt: string;
  mode?: PreferredVisualMode;
  beats?: string[];
  contextSummary?: string;
  source: 'live' | 'chat';
}

export interface ReasonRequest {
  question: string;
  contextSummary?: string;
  boardManifest?: BoardManifest;
}

export interface ReasonResponse {
  summary: string;
  steps: string[];
  equationLatex?: string;
  recommendedVisualPrompt?: string;
}

export interface ImageRequest {
  prompt: string;
  aspectRatio?: string;
}

export interface ImageResponse {
  dataUrl: string;
  mimeType: string;
}

export type VisualStreamEvent =
  | { type: 'status'; message: string; progress?: number }
  | { type: 'skeleton'; scene: Partial<VisualBoardScene>; progress?: number }
  | {
      type: 'sketch_cue';
      progress: number;
      message: string;
      detectedParts: string[];
      streamChars: number;
    }
  | { type: 'partial_scene'; scene: VisualBoardScene; progress: number }
  | { type: 'whiteboard_init'; scene: WhiteboardVisualScene; progress: number }
  | {
      type: 'whiteboard_step';
      sceneId: string;
      layer: WhiteboardLayer;
      progress: number;
      message?: string;
    }
  | {
      type: 'whiteboard_cmd';
      sceneId: string;
      layerId: string;
      cmd: BoardDrawCommand;
      progress: number;
    }
  | {
      type: 'whiteboard_layer';
      sceneId: string;
      layer: WhiteboardLayer;
      progress: number;
      message: string;
    }
  | {
      type: 'whiteboard_run';
      sceneId: string;
      runCommands: BoardDrawCommand[];
      runSpeakCue?: string;
      runSyncKeywords?: string[];
      progress: number;
    }
  | { type: 'whiteboard_companion'; scene: WhiteboardVisualScene; progress?: number }
  | { type: 'chalk_init'; scene: ChalkVisualScene; progress: number }
  | { type: 'chalk_symbol'; sceneId: string; symbol: ChalkSymbolDef; progress: number }
  | { type: 'chalk_element'; sceneId: string; element: ChalkElement; progress: number; message?: string }
  | { type: 'chalk_caption'; sceneId: string; caption: ChalkCaption; progress: number }
  | { type: 'scene'; scene: VisualBoardScene; latencyMs: number; progress?: number }
  | { type: 'error'; error: string };

export type ChatStreamEvent =
  | { type: 'created'; interactionId?: string }
  | { type: 'delta'; text: string }
  | {
      type: 'visual_hint';
      topic: string;
      prompt: string;
      mode: 'whiteboard' | 'chalk_scene' | 'structured' | 'simulation';
    }
  | {
      type: 'board_cue';
      action: 'spotlight' | 'param' | 'step' | 'focus' | 'edit' | 'student';
      target: string;
      value?: string | number;
      note?: string;
    }
  | { type: 'done'; interactionId?: string }
  | { type: 'error'; error: string };

export interface BoardEditAnimation {
  durationMs?: number;
  easing?: 'easeInOut' | 'spring' | 'linear';
  replayChanged?: boolean;
}

export interface ParamTweenSpec {
  from?: number;
  to: number;
  durationMs?: number;
}

export interface SceneEditTransition {
  nonce: number;
  changedIds: string[];
  paramTweens?: Record<string, ParamTweenSpec>;
  durationMs?: number;
  easing?: 'easeInOut' | 'spring' | 'linear';
  summary?: string;
  causalEffects?: string[];
  timestamp: number;
}

export type BoardEditOp =
  | {
      op: 'update_cmd';
      targetId: string;
      patch: Record<string, unknown>;
      scaleFactor?: number;
      rotateDeg?: number;
    }
  | { op: 'remove_cmd'; targetId: string }
  | { op: 'replace_cmd'; targetId: string; command: Record<string, unknown> }
  | { op: 'add_cmd'; layerId?: string; layerLabel?: string; command: Record<string, unknown> }
  | { op: 'update_run'; targetId: string; patch: Record<string, unknown> }
  | { op: 'remove_run'; targetId: string }
  | { op: 'add_run'; command: Record<string, unknown> }
  | { op: 'set_run_commands'; commands: Record<string, unknown>[] }
  | { op: 'set_param'; key: string; value: number; fromValue?: number; durationMs?: number }
  | { op: 'add_param'; param: BoardParam }
  | { op: 'update_meta'; title?: string; subtitle?: string };

export interface VisualEditRequest {
  scene: WhiteboardVisualScene | ChalkVisualScene;
  instruction: string;
  currentParams?: Record<string, number>;
  languageHint?: string;
  conversationContext?: string;
}

export interface VisualEditResponse {
  scene: WhiteboardVisualScene | ChalkVisualScene;
  params: Record<string, number>;
  changedIds: string[];
  focusElementId?: string;
  summary: string;
  causalEffects?: string[];
  animation?: BoardEditAnimation;
  paramTweens?: Record<string, ParamTweenSpec>;
  latencyMs: number;
}

/** Background fact-check of a finished board. */
export interface VisualVerifyRequest {
  scene: WhiteboardVisualScene | ChalkVisualScene;
  languageHint?: string;
  currentParams?: Record<string, number>;
  /** The finished board as the student sees it (PNG, base64), for a visual review. */
  image?: string;
  /** Layout problems measured on the rendered board (overlaps, cut off at an edge). */
  layoutIssues?: string[];
  /** Where each element really is once drawn, one line per element (id, x..x, y..y). */
  boxes?: string[];
  /** 1 = first review, 2 = re-check after a repair. */
  round?: number;
}

export interface VisualVerifyResponse {
  /** Real errors found (empty when the drawing was correct). */
  issues: string[];
  /** The repaired scene, only when something was changed. */
  scene?: WhiteboardVisualScene | ChalkVisualScene;
  changedIds: string[];
  summary: string;
  latencyMs: number;
}

export function extractBoardManifest(
  scene: VisualBoardScene,
  currentStepId: string,
  params: Record<string, number>,
): BoardManifest {
  const steps = scene.steps.map((s) => ({ id: s.id, label: s.label }));
  const elements: { id: string; label: string; type?: string }[] = [];
  const seen = new Set<string>();

  const pushEl = (id: string, label: string, type?: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    elements.push({ id, label, type });
  };

  if (scene.kind === 'whiteboard') {
    for (const layer of scene.layers) {
      for (const cmd of layer.commands) {
        const fallbackLabel =
          'panelTitle' in cmd && typeof cmd.panelTitle === 'string' && cmd.panelTitle.trim()
            ? cmd.panelTitle.trim()
            : 'text' in cmd && typeof cmd.text === 'string' && cmd.text.trim()
              ? cmd.text.trim()
              : 'xLabel' in cmd
                ? `${cmd.yLabel} vs ${cmd.xLabel}`
                : cmd.id;
        pushEl(cmd.id, cmd.label || fallbackLabel, cmd.op);
        if (cmd.op === 'transform_viz' && cmd.order === 'rotate_only') {
          if (!cmd.stage || cmd.stage === 'setup' || cmd.stage === 'full') {
            pushEl('rot-origin', 'Origin O (0,0)', 'point');
            pushEl('rot-shape-a', 'Original shape A', 'shape');
          }
          if (!cmd.stage || cmd.stage === 'orbit' || cmd.stage === 'full') {
            pushEl('rot-orbit', 'Fixed distance d circle', 'arc');
          }
          if (!cmd.stage || cmd.stage === 'sweep' || cmd.stage === 'full') {
            pushEl('rot-shape-a-prime', "Rotated shape A' & angle badge", 'shape');
          }
        }
      }
    }
    for (const cmd of scene.runCommands) {
      pushEl(cmd.id, cmd.label || cmd.id, cmd.op);
    }
  } else if (scene.kind === 'chalk_scene') {
    const walkChalk = (items: ChalkElement[]) => {
      for (const el of items) {
        const fallbackLabel =
          el.label ||
          (el.type === 'text' ? el.text : el.type === 'equation' ? el.latex : el.id);
        pushEl(el.id, fallbackLabel, el.type);
        if (el.type === 'group') {
          walkChalk(el.children);
        }
      }
    };
    walkChalk(scene.elements);
  } else if (scene.kind === 'simulation') {
    for (const el of scene.manifestElements) {
      pushEl(el.id, el.label, 'simulation');
    }
  } else {
    const activeStep = scene.steps.find((s) => s.id === currentStepId) ?? scene.steps[0];
    if (activeStep) {
      for (const el of activeStep.elements) {
        pushEl(el.id, el.label || el.id, el.type);
        if (el.type === 'diagram') {
          for (const node of el.nodes) {
            pushEl(node.id, node.label, 'diagram_node');
          }
        } else if (el.type === 'bars') {
          for (const item of el.items) {
            pushEl(item.id, item.label, 'bar_item');
          }
        } else if (el.type === 'plot') {
          for (const marker of el.markers ?? []) {
            pushEl(marker.id, marker.label, 'plot_marker');
          }
        } else if (el.type === 'equation' && el.focusSymbol) {
          pushEl(el.focusSymbol, `Symbol ${el.focusSymbol}`, 'equation_symbol');
        }
      }
    }
  }

  return {
    sceneId: scene.id,
    title: scene.title,
    kind: scene.kind,
    currentStepId,
    steps,
    elements,
    params: { ...params },
  };
}

// ── Student sketch layer (the student's own drawings on a board) ──────────────

export type StudentShapeKind =
  | 'line'
  | 'arrow'
  | 'circle'
  | 'ellipse'
  | 'rect'
  | 'triangle'
  | 'polygon'
  | 'freehand'
  | 'text';

/**
 * One shape the student drew, in the board's logical coordinates (960x540, the
 * same space as the tutor's drawing). Box shapes (rect, ellipse, circle, text)
 * use x/y/w/h; the others use `points`.
 */
export interface StudentShape {
  id: string;
  kind: StudentShapeKind;
  color: string;
  filled?: boolean;
  strokeWidth?: number;
  points?: [number, number][];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
  fontSize?: number;
  /** Set when a rough freehand stroke was turned into this clean shape. */
  recognized?: boolean;
  /** Degrees clockwise around the box centre (box shapes and text; point shapes rotate their points). */
  rotation?: number;
}

/**
 * A motion the tutor plays ON THE STUDENT'S OWN SHAPES ("show how my rocket
 * flies"): keyframes move/rotate/scale the chosen shapes as one object.
 */
export interface StudentMotionKeyframe {
  /** ms from the start of the motion. */
  t: number;
  /** Offset of the object's centre from where the student drew it (board units). */
  dx: number;
  dy: number;
  /** Degrees, clockwise, around the object's centre. */
  rotate?: number;
  scale?: number;
  easing?: 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
}

/** A looping body motion an actor does while the scene plays. */
export type StudentActorIdle = 'none' | 'bob' | 'slither' | 'wiggle' | 'shake' | 'pulse' | 'flap' | 'spin' | 'sway';

/** Point an actor turns / grows around (a wing turns at the body: its 'left' or 'right' edge). */
export type StudentActorPivot = 'center' | 'left' | 'right' | 'top' | 'bottom';

/** One thing in the student's drawing that acts in the scene (a group of their shapes). */
export interface StudentSceneActor {
  /** Short id used by effects ("A1"). */
  id: string;
  /** What the student called it ("snake", "rocket"). */
  name: string;
  shapeIds: string[];
  /** Moves along with this actor (a wing on a body). */
  parent?: string;
  pivot?: StudentActorPivot;
  /** Path over time (offsets from where it was drawn; relative to the parent when it has one). */
  keyframes: StudentMotionKeyframe[];
  idle?: StudentActorIdle;
  /** Engine exhaust behind it while it moves (rocket). */
  exhaust?: 'flame' | 'smoke' | 'sparkle' | null;
  trail?: boolean;
}

export const STUDENT_SCENE_EFFECTS = [
  // On an actor (they follow it as it moves)
  'glow', // light around it, like a lit bulb
  'fire', // it is on fire
  'smoke', // smoke rising from it
  'sparkles', // twinkling stars around it
  'electrify', // electric arcs crackle over it, it flickers
  'hit', // it flashes and jolts (was struck)
  'shatter', // its own pieces fly apart and vanish (it explodes / breaks)
  'fade_out', // it disappears
  'stars', // dizzy stars circle above it
  'hearts', // hearts float up from it
  // Between two actors
  'lightning', // a jagged bolt from actor to target
  'beam', // a straight energy / laser beam
  'projectile', // a glowing ball flies from actor to target
  // At an actor or a point
  'explosion', // fireball, smoke and a shock ring
  'shockwave', // an expanding ring
  'confetti', // celebration
  // Whole board
  'flash', // the board flashes white
  'screen_shake', // everything shakes
] as const;
export type StudentSceneEffectKind = (typeof STUDENT_SCENE_EFFECTS)[number];

/** A visual effect at a moment in the scene, drawn over the student's drawing. */
export interface StudentSceneEffect {
  kind: StudentSceneEffectKind;
  /** ms from the start of the scene. */
  at: number;
  durationMs: number;
  /** Actor it is on, or comes from. */
  actor?: string;
  /** Actor it goes to (lightning, beam, projectile). */
  target?: string;
  /** Board point when no actor is given. */
  x?: number;
  y?: number;
  /** CSS colour (glow colour, bolt colour…). */
  color?: string;
  /** 0.5–2, how big / strong. */
  size?: number;
}

/**
 * A short live scene played ON THE STUDENT'S OWN DRAWING ("make my rocket fly
 * and explode", "the yellow one zaps the snake"): their shapes stay as drawn,
 * move as actors, and the tutor's effects are drawn over them.
 */
export interface StudentMotionSpec {
  actors: StudentSceneActor[];
  effects: StudentSceneEffect[];
  durationMs: number;
  /** After the scene: snap back to the drawing (default) or keep where things ended. */
  end?: 'return' | 'stay';
  /** One plain sentence describing what the scene shows (for the tutor to narrate). */
  narration?: string;
}

export interface StudentMotionRequest {
  instruction: string;
  /** Student shapes on that board, in order (S1 = first). */
  shapes: StudentShape[];
  /** Plain description of the board and the student drawing (BoardFacts). */
  boardFacts?: string;
  languageHint?: string;
}

export interface StudentMotionResponse {
  spec?: StudentMotionSpec;
  error?: string;
  latencyMs?: number;
}

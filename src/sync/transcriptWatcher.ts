/**
 * Lightweight debounced transcript watcher for Gemini Live.
 *
 * If the tutor speaks for >6 seconds about a substantial new concept while NO
 * visual scene exists yet on the board (`hasExistingScenes() === false`) and
 * no visual tool was called, this watcher quietly triggers visual generation
 * and injects the resulting `BoardManifest` silently into the live tutor (`gemini-4-live`).
 */

export interface TranscriptVisualTrigger {
  topic: string;
  prompt: string;
  transcript: string;
}

export interface TranscriptWatcherOptions {
  minSpeechMs?: number;
  cooldownMs?: number;
  minWords?: number;
  debounceMs?: number;
  hasExistingScenes?: () => boolean;
  onNeedVisual: (trigger: TranscriptVisualTrigger) => Promise<void> | void;
}

const DEFAULT_MIN_SPEECH_MS = 6000;
const DEFAULT_COOLDOWN_MS = 16000;
const DEFAULT_MIN_WORDS = 18;
const DEFAULT_DEBOUNCE_MS = 1100;

export class TranscriptWatcher {
  private speechStartedAt: number | null = null;
  private lastVisualActivityAt = 0;
  private buffer = '';
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight = false;
  private lastTriggeredSnippet = '';
  private destroyed = false;

  private readonly minSpeechMs: number;
  private readonly cooldownMs: number;
  private readonly minWords: number;
  private readonly debounceMs: number;

  constructor(private opts: TranscriptWatcherOptions) {
    this.minSpeechMs = opts.minSpeechMs ?? DEFAULT_MIN_SPEECH_MS;
    this.cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.minWords = opts.minWords ?? DEFAULT_MIN_WORDS;
    this.debounceMs = opts.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  }

  onTeacherSpeechStart() {
    if (this.destroyed) return;
    if (this.opts.hasExistingScenes?.()) return;
    if (this.speechStartedAt === null) {
      this.speechStartedAt = Date.now();
    }
  }

  onTeacherTranscript(delta: string) {
    if (this.destroyed || !delta) return;
    if (this.opts.hasExistingScenes?.()) {
      this.speechStartedAt = null;
      this.buffer = '';
      this.clearTimer();
      return;
    }
    const now = Date.now();
    if (this.speechStartedAt === null) {
      this.speechStartedAt = now;
    }
    this.buffer = (this.buffer + delta).slice(-1200);
    this.scheduleCheck(now);
  }

  onTeacherTurnEnd() {
    if (this.destroyed) return;
    if (this.opts.hasExistingScenes?.()) {
      this.speechStartedAt = null;
      this.buffer = '';
      this.clearTimer();
      return;
    }
    // Allow one final debounced check if the teacher finished a >6s monologue,
    // then clear segment state if nothing triggered.
    this.scheduleCheck(Date.now(), true);
  }

  /** Called whenever a visual tool or user visual request runs. */
  markVisualActivity() {
    this.lastVisualActivityAt = Date.now();
    this.speechStartedAt = null;
    this.buffer = '';
    this.clearTimer();
  }

  reset() {
    this.speechStartedAt = null;
    this.lastVisualActivityAt = 0;
    this.buffer = '';
    this.lastTriggeredSnippet = '';
    this.inFlight = false;
    this.clearTimer();
  }

  destroy() {
    this.destroyed = true;
    this.clearTimer();
  }

  private clearTimer() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private scheduleCheck(now: number, endOfTurn = false) {
    this.clearTimer();
    const elapsed = this.speechStartedAt ? now - this.speechStartedAt : 0;
    const waitMs =
      elapsed >= this.minSpeechMs
        ? this.debounceMs
        : Math.max(this.debounceMs, this.minSpeechMs - elapsed + 250);

    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.evaluate(endOfTurn);
    }, waitMs);
  }

  private async evaluate(endOfTurn: boolean) {
    if (this.destroyed || this.inFlight) return;
    if (this.opts.hasExistingScenes?.()) {
      this.speechStartedAt = null;
      this.buffer = '';
      return;
    }

    const now = Date.now();
    const text = this.buffer.trim();

    if (!this.speechStartedAt || now - this.speechStartedAt < this.minSpeechMs) {
      if (endOfTurn) {
        this.speechStartedAt = null;
        this.buffer = '';
      }
      return;
    }

    if (this.lastVisualActivityAt > 0 && now - this.lastVisualActivityAt < this.cooldownMs) {
      if (endOfTurn) {
        this.speechStartedAt = null;
        this.buffer = '';
      }
      return;
    }

    if (!isSubstantialExplanation(text, this.minWords)) {
      if (endOfTurn) {
        this.speechStartedAt = null;
        this.buffer = '';
      }
      return;
    }

    const snippetKey = text.slice(0, 100).toLowerCase();
    if (snippetKey === this.lastTriggeredSnippet) {
      return;
    }

    this.inFlight = true;
    this.lastTriggeredSnippet = snippetKey;
    const topic = extractTopicFromTranscript(text);
    const prompt = `Create a clean animated whiteboard illustrating what the tutor is currently explaining: "${text.slice(-500)}"`;

    try {
      this.markVisualActivity();
      await this.opts.onNeedVisual({
        topic,
        prompt,
        transcript: text,
      });
    } finally {
      this.inFlight = false;
    }
  }
}

const CONCEPT_SIGNAL_RE =
  /\b(because|means|works|step|steps|layer|layers|function|equation|graph|curve|slope|vector|matrix|algorithm|model|token|attention|gradient|loss|probability|search|node|edge|tree|packet|handshake|key|rate|force|velocity|energy|circuit|wave|cell|protein|reaction|when|if|therefore|notice|imagine|picture)\b/i;

function isSubstantialExplanation(text: string, minWords: number): boolean {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < minWords || text.length < 95) return false;
  return CONCEPT_SIGNAL_RE.test(text);
}

function extractTopicFromTranscript(text: string): string {
  const firstSentence = text.split(/[.!?]/).find((s) => s.trim().split(/\s+/).length >= 4) ?? text;
  const cleaned = firstSentence
    .replace(/^(so|now|okay|well|alright|hey|look|think about|imagine|let's look at)\b[\s,]*/i, '')
    .trim();
  const words = cleaned.split(/\s+/).slice(0, 6);
  const raw = words.join(' ').replace(/[,:;]+$/, '');
  if (!raw) return 'Concept Visual';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

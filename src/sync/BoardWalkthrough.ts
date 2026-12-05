/**
 * BoardWalkthrough — the board leads, the voice follows.
 *
 * Free-running speech and a separately generated board drift apart: the tutor
 * mentions things before or after they are drawn, and native-audio Live turns end
 * after a few sentences with no clear ending. Instead, once a voice board is ready
 * the walkthrough drives the tutor through it ONE STEP PER TURN, and draws each
 * part at the exact moment its audio starts playing.
 *
 * Seamless hand-over: the model finishes GENERATING a turn long before its audio
 * finishes PLAYING. As soon as part i is generated, part i + 1 is requested, so its
 * audio queues right behind part i's — no silent gap between parts. Part i + 1 is
 * drawn when that queued audio actually starts. At most one part is requested
 * ahead, so an interruption throws away little.
 *
 * The last part ends with a takeaway and a question to the student, so the tutor
 * never just stops. Any student input cancels the walkthrough.
 */
import type { VisualBoardScene } from '../shared/types';
import { toSyncScene } from './VoiceSyncConductor';

export interface WalkthroughStep {
  sceneId: string;
  sceneTitle: string;
  stepId: string;
  label: string;
  caption: string;
  /** Labels/texts of what this step draws, so the tutor can name them. */
  drawn: string[];
  /** Whiteboard "▶ Full Animation" step. */
  isRun: boolean;
}

export interface BoardWalkthroughCallbacks {
  /** Sends a turn prompt to the live tutor (it answers aloud). */
  sendTutorPrompt: (text: string) => void;
  /** Builds the prompt for one step (language rules etc. live in the caller). */
  buildPrompt: (step: WalkthroughStep, index: number, total: number) => string;
  /** Draws/plays this step on the board. */
  revealStep: (step: WalkthroughStep) => void;
  /** True when the tutor is not generating a turn and the student is quiet. */
  isTutorIdle: () => boolean;
  /** True while tutor audio is still playing. */
  isAudioPlaying: () => boolean;
  onStarted: (sceneIds: string[]) => void;
  onFinished: (sceneIds: string[], reason: 'done' | 'cancelled') => void;
  log: (label: string, detail?: string) => void;
}

/** Fallback pause when a part could not be requested ahead of time. */
const BETWEEN_STEPS_MS = 250;
/** If the tutor has not started talking about a part by then, draw it anyway. */
const SPEECH_START_TIMEOUT_MS = 7000;
/** Safety net if an audio-end event never arrives for a part. */
const STEP_MAX_MS = 45000;
/** Give up waiting for the tutor to finish its introduction after this long. */
const START_WAIT_MAX_MS = 40000;

export class BoardWalkthrough {
  private steps: WalkthroughStep[] = [];
  private active = false;
  private sceneIds: string[] = [];
  /** Last part whose prompt was sent to the tutor. */
  private prompted = -1;
  /** Last part whose audio was queued (its reveal is scheduled). */
  private scheduled = -1;
  /** Last part drawn on the board. */
  private revealed = -1;
  /** Last prompted part whose turn finished generating. */
  private generated = -1;
  private startTimer?: ReturnType<typeof setTimeout>;
  private noSpeechTimer?: ReturnType<typeof setTimeout>;
  private safetyTimer?: ReturnType<typeof setTimeout>;
  private fallbackTimer?: ReturnType<typeof setTimeout>;
  private revealTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(private cb: BoardWalkthroughCallbacks) {}

  /** Ordered steps for one board: its parts, then its run animation (whiteboard). */
  static stepsFor(scene: VisualBoardScene): WalkthroughStep[] {
    const sync = toSyncScene(scene);
    const steps: WalkthroughStep[] = sync.layers.map((layer) => ({
      sceneId: scene.id,
      sceneTitle: scene.title,
      stepId: layer.id,
      label: layer.label,
      caption: layer.speakCue,
      drawn: Array.from(new Set(layer.cueTexts.map((t) => t.trim()).filter(Boolean))).slice(0, 8),
      isRun: false,
    }));
    if (sync.hasRun) {
      steps.push({
        sceneId: scene.id,
        sceneTitle: scene.title,
        stepId: 'run',
        label: '▶ Full Animation',
        caption: sync.runSpeakCue ?? '',
        drawn: [],
        isRun: true,
      });
    }
    return steps;
  }

  isActive(): boolean {
    return this.active;
  }

  /** A part was requested but is not drawn yet (its audio has not started). */
  isAwaitingSpeech(): boolean {
    return this.active && this.prompted > this.revealed;
  }

  /** True while `sceneId` is (or is about to be) narrated step by step. */
  isWalking(sceneId: string): boolean {
    return this.active && this.sceneIds.includes(sceneId);
  }

  start(scenes: VisualBoardScene[]) {
    this.cancel('replaced');
    this.steps = scenes.flatMap((s) => BoardWalkthrough.stepsFor(s));
    this.sceneIds = scenes.map((s) => s.id);
    if (this.steps.length === 0) return;
    this.prompted = this.scheduled = this.revealed = this.generated = -1;
    this.active = true;
    this.cb.onStarted(this.sceneIds);
    this.cb.log('Walkthrough queued', `${this.steps.length} parts`);
    const queuedAt = Date.now();
    const poll = () => {
      this.startTimer = undefined;
      if (!this.active || this.prompted >= 0) return;
      if (this.cb.isTutorIdle() || Date.now() - queuedAt > START_WAIT_MAX_MS) {
        this.promptNext();
      } else {
        this.startTimer = setTimeout(poll, 250);
      }
    };
    poll();
  }

  /** The tutor's turn started (kept for API compatibility; audio timing drives reveals). */
  onTutorTurnStart() {}

  /** The first audio of a tutor turn was queued and starts in `startDelayMs`. */
  onTutorAudioScheduled(startDelayMs: number) {
    if (!this.active || this.scheduled >= this.prompted) return; // not a walkthrough turn
    const i = ++this.scheduled;
    this.clearTimer('noSpeech');
    this.cb.log('Walkthrough audio queued', `part ${i + 1} starts in ${Math.round(startDelayMs)}ms`);
    const t = setTimeout(() => {
      this.revealTimers.delete(t);
      this.reveal(i);
    }, Math.max(0, startDelayMs));
    this.revealTimers.add(t);
  }

  /** The tutor finished GENERATING its turn (its audio may still be playing). */
  onTutorTurnEnd() {
    if (!this.active || this.scheduled !== this.prompted || this.prompted < 0) return;
    this.generated = this.prompted;
    this.cb.log('Walkthrough part generated', `part ${this.prompted + 1}`);
    this.maybePrefetch();
  }

  /** All queued tutor audio finished playing. */
  onTutorAudioEnd() {
    if (!this.active) return;
    if (this.prompted > this.scheduled) {
      // The next part was requested but its voice is ~1–2 s away (model latency).
      // Start drawing it now, so the board moves through the pause and the voice
      // joins while the part is being drawn — instead of a dead gap.
      this.cb.log('Walkthrough: drawing next part while the tutor starts', `part ${this.prompted + 1}`);
      this.reveal(this.prompted);
      this.armNoSpeech();
      return;
    }
    if (this.scheduled > this.revealed) return; // a reveal is about to fire
    if (this.revealed >= this.steps.length - 1) {
      this.finish('done');
      return;
    }
    // The next part was not requested ahead (e.g. no turn-end event): ask now.
    this.clearTimer('fallback');
    this.fallbackTimer = setTimeout(() => this.promptNext(), BETWEEN_STEPS_MS);
  }

  /** Student spoke, typed, clicked, or interrupted: hand control back to them. */
  cancel(reason: string) {
    if (!this.active) return;
    this.clearAllTimers();
    this.cb.log('Walkthrough stopped', reason);
    this.finish('cancelled');
  }

  destroy() {
    this.clearAllTimers();
    this.active = false;
  }

  private finish(reason: 'done' | 'cancelled') {
    this.clearAllTimers();
    this.active = false;
    const ids = this.sceneIds;
    this.sceneIds = [];
    if (reason === 'done') this.cb.log('Walkthrough complete');
    this.cb.onFinished(ids, reason);
  }

  /** Request the next part once the current one is drawn and fully generated. */
  private maybePrefetch() {
    if (
      this.generated === this.prompted &&
      this.prompted === this.revealed &&
      this.prompted + 1 < this.steps.length
    ) {
      this.promptNext();
    }
  }

  private promptNext() {
    if (!this.active) return;
    this.clearTimer('fallback');
    const i = this.prompted + 1;
    if (i >= this.steps.length) return;
    this.prompted = i;
    this.cb.log(
      'Walkthrough prompt',
      `part ${i + 1}/${this.steps.length}${this.cb.isAudioPlaying() ? ' (queued behind playing audio)' : ''}`,
    );
    this.cb.sendTutorPrompt(this.cb.buildPrompt(this.steps[i], i, this.steps.length));
    // Nothing playing: the tutor should start within a few seconds. Otherwise the
    // no-speech timer starts once the current audio ends.
    if (!this.cb.isAudioPlaying()) this.armNoSpeech();
  }

  private armNoSpeech() {
    this.clearTimer('noSpeech');
    const i = this.prompted;
    this.noSpeechTimer = setTimeout(() => {
      this.noSpeechTimer = undefined;
      if (!this.active || this.scheduled >= i) return;
      this.scheduled = i;
      if (this.revealed < i) {
        this.cb.log('Walkthrough: no speech yet, drawing anyway', this.steps[i]?.label);
        this.reveal(i);
      } else {
        // Drawn already but the tutor stayed silent: move on rather than stall.
        this.cb.log('Walkthrough: tutor silent on part', this.steps[i]?.label);
        this.onTutorAudioEnd();
      }
    }, SPEECH_START_TIMEOUT_MS);
  }

  private reveal(i: number) {
    if (!this.active || i <= this.revealed) return;
    const step = this.steps[i];
    if (!step) return;
    this.revealed = i;
    this.cb.revealStep(step);
    this.clearTimer('safety');
    this.safetyTimer = setTimeout(() => {
      this.safetyTimer = undefined;
      if (this.active && this.revealed === i && this.prompted === i) this.onTutorAudioEnd();
    }, STEP_MAX_MS);
    // The part's turn may already be fully generated: request the next one now.
    this.maybePrefetch();
  }

  private clearTimer(which: 'noSpeech' | 'safety' | 'fallback') {
    const key = `${which}Timer` as 'noSpeechTimer' | 'safetyTimer' | 'fallbackTimer';
    const t = this[key];
    if (t !== undefined) {
      clearTimeout(t);
      this[key] = undefined;
    }
  }

  private clearAllTimers() {
    if (this.startTimer !== undefined) clearTimeout(this.startTimer);
    this.startTimer = undefined;
    this.clearTimer('noSpeech');
    this.clearTimer('safety');
    this.clearTimer('fallback');
    for (const t of this.revealTimers) clearTimeout(t);
    this.revealTimers.clear();
  }
}

/**
 * Manages the real-time bidirectional voice + tool-calling + vision session
 * with Gemini Live (`gemini-4-live`) over an ephemeral token minted by
 * `POST /api/token`.
 */
import {
  EndSensitivity,
  FunctionResponseScheduling,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  type Content,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import {
  LIVE_MODEL,
  type LiveVoiceId,
  type LockedLanguage,
  type MicSensitivity,
  type TokenResponse,
} from '../shared/types';
import { getLanguageBcp47 } from './languageLock';

export function getServerVadConfig(sensitivity: MicSensitivity) {
  switch (sensitivity) {
    case 'balanced':
      return {
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
        prefixPaddingMs: 80,
        silenceDurationMs: 900,
      };
    case 'noisy':
      return {
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
        prefixPaddingMs: 120,
        silenceDurationMs: 850,
      };
    case 'high':
    default:
      return {
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
        prefixPaddingMs: 40,
        silenceDurationMs: 750,
      };
  }
}
import { MicCapture } from './audio-capture';
import { AudioPlayer } from './audio-player';
import { LIVE_TUTOR_SYSTEM_PROMPT } from './prompts';
import { LIVE_TUTOR_TOOLS } from './tools';

export type SessionStatus = 'idle' | 'connecting' | 'connected' | 'error';

export interface LiveToolCallResult {
  response: Record<string, unknown>;
  scheduling?: FunctionResponseScheduling;
}

export interface LivePlaybackTimeline {
  playing: boolean;
  isGenerating: boolean;
  playedSec: number;
  totalSec: number;
  ratio: number;
  fullTranscript: string;
  heardCharIdx: number;
}

export interface LiveSessionCallbacks {
  onStatusChange?: (status: SessionStatus, error?: string) => void;
  onSpeakingChange?: (who: 'teacher' | 'student', speaking: boolean) => void;
  onMuteChange?: (muted: boolean) => void;
  onStudentTranscript?: (partial: string) => void;
  onStudentTurnFinalized?: (text: string) => void;
  onTeacherTranscript?: (delta: string, accumulated: string) => void;
  onTeacherTurnFinalized?: (text: string, meta: { interrupted: boolean }) => void;
  onTeacherTurnStart?: () => void;
  onTeacherTurnEnd?: () => void;
  onTeacherAudioEnd?: () => void;
  /**
   * First audio of a tutor turn was queued; it starts playing in `startDelayMs`
   * (later than now when it queues behind audio that is still playing).
   */
  onTeacherAudioScheduled?: (startDelayMs: number) => void;
  onInterrupted?: (source: 'server' | 'client_vad') => void;
  onToolCall: (name: string, args: Record<string, unknown>, id: string) => Promise<LiveToolCallResult>;
  onLog?: (label: string, detail?: string) => void;
}

export interface LiveConnectOptions {
  voiceName?: LiveVoiceId;
  micSensitivity?: MicSensitivity;
  lockedLanguage?: LockedLanguage | null;
  /**
   * Auto mode: the language this student used last time. Used for speech
   * recognition and as a soft hint until the language is confirmed, so the
   * first Arabic sentence is not misheard as another language.
   */
  languageHint?: LockedLanguage | null;
  initialContextTurns?: Content[];
  kickoffPrompt?: string;
  enableMic?: boolean;
}

export class LiveSession {
  private session: Session | null = null;
  private player: AudioPlayer;
  private mic?: MicCapture;
  private micStarted = false;
  private connectPromise: Promise<boolean> | null = null;

  private status: SessionStatus = 'idle';
  private micMuted = false;
  private teacherSpeaking = false;
  private studentSpeaking = false;

  private resumeHandle?: string;
  private voiceName: LiveVoiceId = 'Charon';
  private micSensitivity: MicSensitivity = 'high';
  private lockedLanguage: LockedLanguage | null = null;
  private languageHint: LockedLanguage | null = null;
  /** Language the current socket was opened with (ASR + system prompt). */
  private socketLanguage: LockedLanguage | null = null;
  /** Last message to/from the server; a socket swap waits for a quiet gap. */
  private lastLiveActivityAt = 0;
  private languageResyncTimer?: ReturnType<typeof setTimeout>;
  private pendingLanguageResyncTurns: Content[] | null = null;
  private postEndSilenceUntil = 0;
  private shouldStayConnected = false;
  private reconnecting = false;
  private activeConnectionGen = 0;
  private nextConnectionGen = 0;
  private awaitingTeacherResponseUntil = 0;
  private queuedUserTexts: string[] = [];

  private studentBuffer = '';
  private teacherBuffer = '';
  private currentUtteranceTranscript = '';
  /**
   * For each transcript delta of the current utterance: the transcript length after
   * it, and the audio-clock time by which its words will have been played. Lets the
   * board act when a word is actually HEARD, not when the model generated it
   * (generation runs several seconds ahead of playback).
   */
  private transcriptMarks: Array<{ charEnd: number; audioEnd: number }> = [];
  private cancelledToolIds = new Set<string>();
  private turnActive = false;
  private turnHadAudio = false;
  private lastTeacherOutputAt = 0;

  constructor(private cb: LiveSessionCallbacks) {
    this.player = new AudioPlayer(() => {
      if (!this.turnActive) {
        if (this.teacherSpeaking) {
          this.setTeacherSpeaking(false);
        }
        if (this.turnHadAudio) {
          this.turnHadAudio = false;
          this.cb.onTeacherAudioEnd?.();
        }
        this.tryFlushPendingLanguageResync();
      }
    });
  }

  getStatus(): SessionStatus {
    return this.status;
  }

  isMuted(): boolean {
    return this.micMuted;
  }

  /** True when the tutor's CURRENT turn has already produced speech audio. */
  currentTurnHasAudio(): boolean {
    return this.turnActive && this.turnHadAudio;
  }

  /** True while tutor audio is still playing (possibly after its turn completed). */
  isAudioPlaying(): boolean {
    return this.player.isPlaying;
  }

  isTurnActive(): boolean {
    return this.turnActive;
  }

  /**
   * The tutor's turn is open but nothing has come for `ms` and no audio is
   * playing: a turn that will not finish by itself (seen after a board tool
   * call made mid-sentence). Treat it as quiet: the next prompt may go out.
   */
  isTurnStalled(ms = 5000): boolean {
    return this.turnActive && !this.player.isPlaying && Date.now() - this.lastTeacherOutputAt > ms;
  }

  /** A prompt, a tool reply or the student's words were sent and the tutor's reply has not finished. */
  isAwaitingResponse(): boolean {
    return Date.now() < this.awaitingTeacherResponseUntil;
  }

  getLastTeacherOutputAt(): number {
    return this.lastTeacherOutputAt;
  }

  /** Length of the current utterance transcript (generated so far, not necessarily heard). */
  /**
   * Characters the tutor has said in the CURRENT turn. A turn that opens with a
   * tool call has not started yet (no audio/transcript), and the buffer still
   * holds the previous turn: that must count as nothing said, or the tutor is
   * told it "already introduced the topic" and stays silent.
   */
  getTranscriptLength(): number {
    return this.turnActive ? this.currentUtteranceTranscript.length : 0;
  }

  /** How many characters of the current utterance the student has actually heard. */
  getHeardTranscriptIndex(): number {
    const total = this.currentUtteranceTranscript.length;
    if (!this.player.isPlaying) {
      // Nothing playing: all generated text has been spoken (or is about to start).
      return this.turnActive && this.transcriptMarks.length === 0 ? 0 : total;
    }
    const now = this.player.getCurrentTime();
    let heard = 0;
    for (const mark of this.transcriptMarks) {
      if (mark.audioEnd <= now) heard = mark.charEnd;
      else break;
    }
    return Math.min(total, heard);
  }

  /**
   * Resolves once playback has reached transcript position `charIdx` of the current
   * utterance (or playback stopped, or `timeoutMs` passed). Used to apply a board
   * action at the moment the tutor says the words it belongs to.
   */
  waitUntilHeard(charIdx: number, timeoutMs = 8000): Promise<void> {
    const startedAt = Date.now();
    const utteranceAtStart = this.transcriptMarks;
    return new Promise((resolve) => {
      const check = () => {
        const done =
          this.transcriptMarks !== utteranceAtStart || // a new utterance started
          !this.player.isPlaying ||
          this.getHeardTranscriptIndex() >= charIdx ||
          Date.now() - startedAt >= timeoutMs;
        if (done) resolve();
        else setTimeout(check, 80);
      };
      check();
    });
  }

  private resetUtteranceTranscript() {
    this.currentUtteranceTranscript = '';
    this.transcriptMarks = [];
  }

  getPlaybackTimeline(): LivePlaybackTimeline {
    const p = this.player.getPlaybackProgress();
    const fullTranscript = this.currentUtteranceTranscript;
    const heardCharIdx = this.getHeardTranscriptIndex();
    return {
      playing: p.playing,
      isGenerating: this.turnActive,
      playedSec: p.playedSec,
      totalSec: p.totalSec,
      ratio: p.ratio,
      fullTranscript,
      heardCharIdx,
    };
  }

  getAudioLevels(): [number, number] {
    return [this.player.getLevel(), this.mic?.level ?? 0];
  }

  /** Must be called from a user gesture when starting Live mode. */
  primeAudio() {
    this.player.prime();
  }

  async connect(opts: LiveConnectOptions = {}): Promise<boolean> {
    if (this.status === 'connected') return true;
    if (this.status === 'connecting' && this.connectPromise) {
      return this.connectPromise;
    }

    const enableMic = opts.enableMic !== false;
    this.voiceName = opts.voiceName ?? 'Charon';
    if (opts.micSensitivity) {
      this.micSensitivity = opts.micSensitivity;
    }
    this.lockedLanguage = opts.lockedLanguage ?? null;
    this.languageHint = opts.languageHint ?? null;
    this.postEndSilenceUntil = 0;
    this.shouldStayConnected = true;
    this.resumeHandle = undefined;
    this.studentBuffer = '';
    this.teacherBuffer = '';
    this.resetUtteranceTranscript();
    this.turnHadAudio = false;
    this.cancelledToolIds.clear();
    this.player.prime();
    this.setStatus('connecting');

    const run = async (): Promise<boolean> => {
      try {
        const gen = ++this.nextConnectionGen;
        this.activeConnectionGen = gen;
        const session = await this.openSocketSession(gen, false);
        this.socketLanguage = this.lockedLanguage ?? this.languageHint;
        if (!this.shouldStayConnected || gen !== this.activeConnectionGen) {
          try {
            session.close();
          } catch {
            /* ignore */
          }
          return false;
        }

        this.session = session;
        this.setStatus('connected');

        if (!enableMic) {
          this.micMuted = true;
          this.micStarted = false;
          this.cb.onMuteChange?.(true);
          this.cb.onLog?.('Voice ready (speaker on, mic muted)');
        } else {
          this.micMuted = false;
          this.cb.onMuteChange?.(false);
          await this.startMicSafely();
          if (!this.shouldStayConnected || gen !== this.activeConnectionGen || this.status !== 'connected') {
            return false;
          }
        }

        // Seed prior chat / board context seamlessly before opening prompt
        if (opts.initialContextTurns && opts.initialContextTurns.length > 0) {
          this.sendContextUpdate(opts.initialContextTurns, false);
        }

        if (opts.kickoffPrompt) {
          this.sendUserText(opts.kickoffPrompt);
        }
        return true;
      } catch (err) {
        this.shouldStayConnected = false;
        this.cleanupAudio();
        const message = err instanceof Error ? err.message : String(err);
        this.setStatus('error', message);
        return false;
      } finally {
        this.connectPromise = null;
      }
    };

    this.connectPromise = run();
    return this.connectPromise;
  }

  private async startMicSafely(): Promise<boolean> {
    if (this.micStarted && this.mic) {
      this.micMuted = false;
      this.mic.setMuted(false);
      this.cb.onMuteChange?.(false);
      return true;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.micStarted = false;
      this.micMuted = true;
      this.cb.onMuteChange?.(true);
      this.cb.onLog?.('Mic unavailable — speaker & text mode active');
      return false;
    }

    const mic = new MicCapture(
      {
        onAudioChunk: (base64Pcm16k, { speaking }) => {
          if (!this.session || this.status !== 'connected' || this.reconnecting) return;
          if (!speaking && Date.now() < this.postEndSilenceUntil) {
            return;
          }
          if (speaking) {
            this.postEndSilenceUntil = 0;
          }
          try {
            this.session.sendRealtimeInput({
              audio: {
                data: base64Pcm16k,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } catch {
            /* ignore transient send error during reconnect/close */
          }
        },
        onSpeechStart: () => {
          this.postEndSilenceUntil = 0;
          this.setStudentSpeaking(true);
        },
        onSpeechEnd: ({ durationMs }) => {
          this.setStudentSpeaking(false);
          if (
            durationMs >= 200 &&
            !this.micMuted &&
            !this.teacherSpeaking &&
            !this.turnActive &&
            this.session &&
            this.status === 'connected' &&
            !this.reconnecting
          ) {
            try {
              this.session.sendRealtimeInput({ audioStreamEnd: true });
              this.postEndSilenceUntil = Date.now() + 320;
              this.cb.onLog?.('Hybrid VAD finalized utterance', `${durationMs}ms`);
            } catch {
              /* ignore transient send error */
            }
          }
        },
      },
      this.micSensitivity,
    );

    try {
      await mic.start();
      if (!this.shouldStayConnected || this.status !== 'connected') {
        mic.stop();
        return false;
      }
      this.mic = mic;
      this.micStarted = true;
      this.micMuted = false;
      this.mic.setMuted(false);
      this.cb.onMuteChange?.(false);
      return true;
    } catch (err) {
      mic.stop();
      this.mic = undefined;
      this.micStarted = false;
      this.micMuted = true;
      this.cb.onMuteChange?.(true);
      const errMsg = err instanceof Error ? err.message : String(err);
      this.cb.onLog?.('Mic unavailable — speaker & text mode active', errMsg);
      return false;
    }
  }

  private async fetchEphemeralToken(): Promise<{ token: string; model: string }> {
    const res = await fetch('/api/token', { method: 'POST' });
    const data = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & { error?: string };
    if (!res.ok || !data.token) {
      throw new Error(data.error || 'Missing GEMINI_API_KEY. Add it to .env and restart the server.');
    }
    return {
      token: data.token,
      model: data.model || LIVE_MODEL,
    };
  }

  private async openSocketSession(connectionGen: number, isResume: boolean): Promise<Session> {
    const { token, model } = await this.fetchEphemeralToken();
    const ai = new GoogleGenAI({
      apiKey: token,
      httpOptions: { apiVersion: 'v1beta' },
    });

    const handleToUse = isResume ? this.resumeHandle : undefined;
    const bcp47 = getLanguageBcp47(this.lockedLanguage ?? this.languageHint);
    const sysPrompt = this.lockedLanguage
      ? `${LIVE_TUTOR_SYSTEM_PROMPT}\n\n[ACTIVE SESSION LANGUAGE LOCK: ${this.lockedLanguage}]\nSpeak and respond 100% in natural everyday ${this.lockedLanguage}. NEVER switch to another language unless the student explicitly commands you to switch.`
      : this.languageHint
        ? `${LIVE_TUTOR_SYSTEM_PROMPT}\n\n[LIKELY SESSION LANGUAGE: ${this.languageHint}]\nThis student usually speaks ${this.languageHint}: greet and answer in natural everyday ${this.languageHint}. If the student clearly speaks or writes another language, answer in that language instead.`
        : LIVE_TUTOR_SYSTEM_PROMPT;

    return ai.live.connect({
      model,
      config: {
        // CRITICAL Gemini Live rules (gemini-3.8-live, kept for gemini-4-live):
        // NEVER pass enableAffectiveDialog, proactiveAudio: false, or thinkingConfig.
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: this.voiceName,
            },
          },
        },
        inputAudioTranscription: bcp47 ? ({ languageCodes: [bcp47] } as Record<string, unknown>) : {},
        outputAudioTranscription: {},
        realtimeInputConfig: {
          automaticActivityDetection: getServerVadConfig(this.micSensitivity),
        },
        contextWindowCompression: {
          slidingWindow: {},
        },
        sessionResumption: handleToUse ? { handle: handleToUse } : {},
        systemInstruction: {
          parts: [{ text: sysPrompt }],
        },
        tools: [{ functionDeclarations: LIVE_TUTOR_TOOLS }],
      },
      callbacks: {
        onopen: () => {
          if (connectionGen !== this.activeConnectionGen && connectionGen !== this.nextConnectionGen) return;
          this.cb.onLog?.(isResume ? 'Live session resumed' : 'Live session connected', model);
        },
        onmessage: (msg: LiveServerMessage) => {
          if (connectionGen !== this.activeConnectionGen) return;
          this.lastLiveActivityAt = Date.now();
          void this.handleServerMessage(msg);
        },
        onerror: (err: unknown) => {
          if (connectionGen !== this.activeConnectionGen) return;
          const errMsg =
            err && typeof err === 'object' && 'message' in err
              ? String((err as { message?: unknown }).message)
              : 'Live connection error. Check your Gemini API key and network.';
          this.cb.onLog?.('Live socket error', errMsg);
          if (!this.reconnecting) {
            this.shouldStayConnected = false;
            this.cleanupAudio();
            this.setStatus('error', errMsg);
          }
        },
        onclose: () => {
          // Ignore close events from superseded sockets (e.g. after goAway swap)
          if (connectionGen !== this.activeConnectionGen) return;
          this.finalizeStudentBuffer();
          this.finalizeTeacherBuffer(false);
          if (this.shouldStayConnected && this.resumeHandle && !this.reconnecting) {
            void this.reconnectWithResumption('socket closed unexpectedly');
            return;
          }
          this.cleanupAudio();
          if (this.status !== 'error') {
            this.setTeacherSpeaking(false);
            this.setStudentSpeaking(false);
            this.setStatus('idle');
          }
        },
      },
    });
  }

  private async reconnectWithResumption(reason: string) {
    if (this.reconnecting || !this.shouldStayConnected || !this.resumeHandle) return;
    this.reconnecting = true;
    this.cb.onLog?.('Resuming Live session', reason);

    const oldSession = this.session;
    const nextGen = ++this.nextConnectionGen;

    try {
      const nextSession = await this.openSocketSession(nextGen, true);
      if (!this.shouldStayConnected || nextGen !== this.nextConnectionGen) {
        try {
          nextSession.close();
        } catch {
          /* ignore */
        }
        return;
      }
      this.activeConnectionGen = nextGen;
      this.session = nextSession;
      try {
        oldSession?.close();
      } catch {
        /* ignore */
      }
      this.setStatus('connected');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.shouldStayConnected = false;
      this.cleanupAudio();
      this.setStatus('error', `Session resume failed: ${message}`);
    } finally {
      this.reconnecting = false;
    }
  }

  private async handleServerMessage(msg: LiveServerMessage) {
    // 1. Transparent session resumption & GoAway handling
    if (msg.sessionResumptionUpdate) {
      const { resumable, newHandle } = msg.sessionResumptionUpdate;
      if (resumable && newHandle) {
        this.resumeHandle = newHandle;
      }
    }
    if (msg.goAway) {
      this.cb.onLog?.('Live GoAway received', msg.goAway.timeLeft ? `timeLeft=${msg.goAway.timeLeft}` : undefined);
      if (this.resumeHandle) {
        void this.reconnectWithResumption('server GoAway');
      }
    }

    // 2. Cancelled tool calls (e.g. after barge-in)
    if (msg.toolCallCancellation?.ids) {
      for (const id of msg.toolCallCancellation.ids) {
        this.cancelledToolIds.add(id);
      }
    }

    // 3. Server audio, transcriptions, and turn lifecycle
    const content = msg.serverContent;
    if (content) {
      if (content.interrupted) {
        this.awaitingTeacherResponseUntil = 0;
        this.player.flush();
        this.turnActive = false;
        this.turnHadAudio = false;
        this.resetUtteranceTranscript();
        this.setTeacherSpeaking(false);
        this.finalizeTeacherBuffer(true);
        this.cb.onInterrupted?.('server');
      }

      if (content.modelTurn?.parts) {
        // If student was speaking right before model starts responding, finalize student turn
        this.finalizeStudentBuffer();
        if (!this.turnActive) {
          this.turnActive = true;
          this.turnHadAudio = false;
          this.resetUtteranceTranscript();
          this.cb.onTeacherTurnStart?.();
        }
        for (const part of content.modelTurn.parts) {
          if (part.inlineData?.data) {
            const firstAudioOfTurn = !this.turnHadAudio;
            if (firstAudioOfTurn) {
              this.player.prime();
              this.cb.onLog?.('Tutor audio playing', `${part.inlineData.data.length}b`);
            }
            // Where this turn's audio lands on the playback clock (it queues behind
            // a previous turn that is still playing).
            const startDelayMs = Math.max(
              0,
              (this.player.getQueuedEndTime() - this.player.getCurrentTime()) * 1000,
            );
            this.turnHadAudio = true;
            this.lastTeacherOutputAt = Date.now();
            this.player.enqueueBase64Pcm24k(part.inlineData.data);
            if (firstAudioOfTurn) this.cb.onTeacherAudioScheduled?.(startDelayMs);
            this.setTeacherSpeaking(true);
          }
        }
      }

      if (content.inputTranscription) {
        const chunk = content.inputTranscription.text ?? '';
        if (chunk) {
          this.studentBuffer += chunk;
          this.cb.onStudentTranscript?.(this.studentBuffer);
        }
        if (content.inputTranscription.finished) {
          this.finalizeStudentBuffer();
        }
      }

      if (content.outputTranscription) {
        const delta = content.outputTranscription.text ?? '';
        if (delta) {
          this.lastTeacherOutputAt = Date.now();
          this.finalizeStudentBuffer();
          if (!this.turnActive) {
            this.turnActive = true;
            this.turnHadAudio = false;
            this.resetUtteranceTranscript();
            this.cb.onTeacherTurnStart?.();
          }
          this.teacherBuffer += delta;
          this.currentUtteranceTranscript += delta;
          // Output transcription trails its audio, so these words end no later than
          // the audio queued so far.
          this.transcriptMarks.push({
            charEnd: this.currentUtteranceTranscript.length,
            audioEnd: this.player.getQueuedEndTime(),
          });
          this.cb.onTeacherTranscript?.(delta, cleanSpokenTranscript(this.teacherBuffer));
        }
        if (content.outputTranscription.finished) {
          this.finalizeTeacherBuffer(false);
        }
      }

      if (content.turnComplete) {
        this.awaitingTeacherResponseUntil = 0;
        this.turnActive = false;
        this.finalizeStudentBuffer();
        this.finalizeTeacherBuffer(false);
        this.cb.onTeacherTurnEnd?.();
        if (!this.player.isPlaying) {
          this.setTeacherSpeaking(false);
          if (this.turnHadAudio) {
            this.turnHadAudio = false;
            this.cb.onTeacherAudioEnd?.();
          }
          this.tryFlushPendingLanguageResync();
        }
      }
    }

    // 4. Execute non-blocking tool calls; batch fast UI tools into one atomic FunctionResponse
    if (msg.toolCall?.functionCalls?.length) {
      const fastCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
      const slowCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];

      for (const call of msg.toolCall.functionCalls) {
        const callId = call.id ?? '';
        const callName = call.name ?? '';
        if (!callName) continue;
        const args = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown>;
        if (callName === 'consult_deep_reasoner') {
          slowCalls.push({ id: callId, name: callName, args });
        } else {
          fastCalls.push({ id: callId, name: callName, args });
        }
      }

      for (const c of slowCalls) {
        void this.executeToolCall(c.id, c.name, c.args);
      }
      if (fastCalls.length > 0) {
        void this.executeToolCallBatch(fastCalls);
      }
    }
  }

  private async runSingleToolCall(
    id: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ id: string; name: string; response: Record<string, unknown>; scheduling: FunctionResponseScheduling }> {
    let result: LiveToolCallResult;
    try {
      result = await this.cb.onToolCall(name, args, id);
    } catch (err) {
      result = {
        response: { error: err instanceof Error ? err.message : String(err) },
        scheduling: FunctionResponseScheduling.WHEN_IDLE,
      };
    }
    return {
      id,
      name,
      response: result.response,
      scheduling: result.scheduling ?? FunctionResponseScheduling.WHEN_IDLE,
    };
  }

  private async executeToolCall(id: string, name: string, args: Record<string, unknown>) {
    const item = await this.runSingleToolCall(id, name, args);
    if (item.id && this.cancelledToolIds.has(item.id)) {
      this.cancelledToolIds.delete(item.id);
      return;
    }
    this.sendToolResponse(item.id, item.name, item.response, item.scheduling);
  }

  private async executeToolCallBatch(
    calls: Array<{ id: string; name: string; args: Record<string, unknown> }>,
  ) {
    const resolved = await Promise.all(
      calls.map((c) => this.runSingleToolCall(c.id, c.name, c.args)),
    );
    const active = resolved.filter((item) => {
      if (item.id && this.cancelledToolIds.has(item.id)) {
        this.cancelledToolIds.delete(item.id);
        return false;
      }
      return true;
    });
    if (active.length === 0) return;
    this.sendToolResponses(active);
  }

  /** Sends a FunctionResponse with `scheduling` as sibling property of id/name/response. */
  sendToolResponse(
    id: string,
    name: string,
    response: Record<string, unknown>,
    scheduling: FunctionResponseScheduling = FunctionResponseScheduling.WHEN_IDLE,
  ) {
    this.sendToolResponses([{ id, name, response, scheduling }]);
  }

  /** Sends one or more FunctionResponses atomically with sibling `scheduling`. */
  sendToolResponses(
    items: Array<{
      id: string;
      name: string;
      response: Record<string, unknown>;
      scheduling: FunctionResponseScheduling;
    }>,
  ) {
    if (!this.session || this.status !== 'connected' || items.length === 0) return;
    this.lastLiveActivityAt = Date.now();
    // The model usually continues its turn after a (non-silent) tool reply: a
    // socket swap now would cut that continuation off (it lost the first intro).
    if (items.some((it) => it.scheduling !== FunctionResponseScheduling.SILENT)) {
      this.awaitingTeacherResponseUntil = Math.max(this.awaitingTeacherResponseUntil, Date.now() + 9000);
    }
    try {
      this.session.sendToolResponse({
        functionResponses: items.map((item) => ({
          id: item.id,
          name: item.name,
          response: item.response,
          scheduling: item.scheduling,
        })),
      });
    } catch (err) {
      this.cb.onLog?.('Tool response send failed', err instanceof Error ? err.message : String(err));
    }
  }

  /** Instantaneous (< 1 ms) audio playback flush for barge-in. */
  flushPlayback() {
    this.player.flush();
    this.turnActive = false;
    this.turnHadAudio = false;
    this.resetUtteranceTranscript();
    this.setTeacherSpeaking(false);
  }

  /** Sends a compressed JPEG board or student-annotation frame to the live session. */
  sendBoardFrame(base64OrDataUrl: string) {
    if (!this.session || this.status !== 'connected') return;
    const base64 = base64OrDataUrl.includes(',')
      ? base64OrDataUrl.slice(base64OrDataUrl.indexOf(',') + 1)
      : base64OrDataUrl;
    if (!base64) return;
    try {
      this.session.sendRealtimeInput({
        video: {
          data: base64,
          mimeType: 'image/jpeg',
        },
      });
    } catch {
      /* ignore transient send error */
    }
  }

  /** Sends ordered context turns (e.g. chat history, silent BoardManifest updates). */
  sendContextUpdate(turns: Content[], turnComplete = false) {
    if (!this.session || this.status !== 'connected') return;
    try {
      this.session.sendClientContent({ turns, turnComplete });
    } catch {
      /* ignore transient send error */
    }
  }

  /** Sends a user text turn into the live session and triggers a tutor response. */
  sendUserText(text: string) {
    if (!this.session || this.status !== 'connected') return;
    const trimmed = text.trim();
    if (!trimmed) return;
    this.awaitingTeacherResponseUntil = Date.now() + 9000;
    this.lastLiveActivityAt = Date.now();
    if (this.reconnecting) {
      this.queuedUserTexts.push(trimmed);
      return;
    }
    this.sendContextUpdate([{ role: 'user', parts: [{ text: trimmed }] }], true);
  }

  toggleMute(): boolean {
    const next = !this.micMuted;
    if (next) {
      this.micMuted = true;
      this.mic?.setMuted(true);
      if (this.micStarted) {
        try {
          this.session?.sendRealtimeInput({ audioStreamEnd: true });
        } catch {
          /* ignore */
        }
      }
      this.cb.onMuteChange?.(true);
      return true;
    }

    if (this.micStarted && this.mic) {
      this.micMuted = false;
      this.mic.setMuted(false);
      this.cb.onMuteChange?.(false);
      return false;
    }

    if (this.status === 'connected') {
      void this.startMicSafely();
      return false;
    }
    return this.micMuted;
  }

  /** Manually flushes the audio stream to force immediate turn commit (Hybrid VAD). */
  commitUserSpeech(): void {
    if (!this.session || this.status !== 'connected' || this.micMuted || this.reconnecting) {
      return;
    }
    try {
      this.session.sendRealtimeInput({ audioStreamEnd: true });
      this.postEndSilenceUntil = Date.now() + 320;
      this.setStudentSpeaking(false);
      this.cb.onLog?.('Manual Hybrid VAD commit');
    } catch {
      /* ignore transient send error */
    }
  }

  setMicSensitivity(sensitivity: MicSensitivity): void {
    this.micSensitivity = sensitivity;
    this.mic?.setSensitivity(sensitivity);
    if (
      this.status === 'connected' &&
      this.resumeHandle &&
      !this.reconnecting &&
      !this.turnActive &&
      !this.studentSpeaking &&
      !this.teacherSpeaking
    ) {
      void this.reconnectWithResumption('mic sensitivity updated');
    }
  }

  setLockedLanguage(
    lang: LockedLanguage | null,
    seedTurns: Content[],
    options?: { resyncSocket?: boolean; deferMs?: number },
  ): void {
    this.lockedLanguage = lang;
    if (this.status !== 'connected' || !this.session || options?.resyncSocket === false) {
      return;
    }
    if (lang && lang === this.socketLanguage) {
      // The socket was opened with this language as its hint: speech recognition
      // is already right, so a note is enough (no reconnect, no lost turn).
      if (!this.reconnecting) {
        const note = `[System language lock updated]: The session is now strictly locked to ${lang}. Respond 100% in natural everyday ${lang} and never switch unless explicitly commanded.`;
        this.sendContextUpdate([{ role: 'user', parts: [{ text: note }] }], false);
      }
      this.pendingLanguageResyncTurns = null;
      return;
    }
    if (!this.reconnecting) {
      const note = lang
        ? `[System language lock updated]: The session is now strictly locked to ${lang}. Respond 100% in natural everyday ${lang} and never switch unless explicitly commanded.`
        : `[System language lock updated]: Auto language lock is active; match the student's first language.`;
      this.sendContextUpdate([{ role: 'user', parts: [{ text: note }] }], false);
    }
    this.scheduleLanguageSocketResync(seedTurns, options?.deferMs ?? 1200);
  }

  private scheduleLanguageSocketResync(seedTurns: Content[], deferMs = 1200) {
    this.pendingLanguageResyncTurns = seedTurns;
    if (this.languageResyncTimer !== undefined) {
      clearTimeout(this.languageResyncTimer);
      this.languageResyncTimer = undefined;
    }
    this.languageResyncTimer = setTimeout(() => {
      this.languageResyncTimer = undefined;
      this.tryFlushPendingLanguageResync();
    }, deferMs);
  }

  private isIdleExcludingReconnect(): boolean {
    return (
      !this.turnActive &&
      !this.teacherSpeaking &&
      !this.studentSpeaking &&
      !this.player.isPlaying &&
      Date.now() >= this.awaitingTeacherResponseUntil &&
      // A tool call, its reply and the continuation look idle for a moment;
      // only a real quiet gap is safe for swapping the socket.
      Date.now() - this.lastLiveActivityAt >= 4000
    );
  }

  private isIdleForResync(): boolean {
    return !this.reconnecting && this.isIdleExcludingReconnect();
  }

  private tryFlushPendingLanguageResync() {
    if (!this.pendingLanguageResyncTurns || this.status !== 'connected') return;
    if (!this.isIdleForResync()) {
      if (this.languageResyncTimer === undefined) {
        this.languageResyncTimer = setTimeout(() => {
          this.languageResyncTimer = undefined;
          this.tryFlushPendingLanguageResync();
        }, 350);
      }
      return;
    }
    if (this.languageResyncTimer !== undefined) {
      clearTimeout(this.languageResyncTimer);
      this.languageResyncTimer = undefined;
    }
    const turns = this.pendingLanguageResyncTurns;
    this.pendingLanguageResyncTurns = null;
    void this.reopenSessionWithLanguageLock(turns);
  }

  private async reopenSessionWithLanguageLock(seedTurns: Content[]) {
    if (this.reconnecting || !this.shouldStayConnected || this.status !== 'connected') return;
    this.reconnecting = true;
    this.cb.onLog?.('Resyncing Live ASR language lock', this.lockedLanguage ?? 'auto');

    const oldSession = this.session;
    const nextGen = ++this.nextConnectionGen;

    try {
      const nextSession = await this.openSocketSession(nextGen, false);
      if (!this.shouldStayConnected || nextGen !== this.nextConnectionGen) {
        try {
          nextSession.close();
        } catch {
          /* ignore */
        }
        return;
      }
      if (!this.isIdleExcludingReconnect()) {
        try {
          nextSession.close();
        } catch {
          /* ignore */
        }
        this.pendingLanguageResyncTurns = seedTurns;
        if (this.languageResyncTimer === undefined) {
          this.languageResyncTimer = setTimeout(() => {
            this.languageResyncTimer = undefined;
            this.tryFlushPendingLanguageResync();
          }, 350);
        }
        return;
      }
      this.activeConnectionGen = nextGen;
      this.session = nextSession;
      this.socketLanguage = this.lockedLanguage ?? this.languageHint;
      this.resumeHandle = undefined;
      if (seedTurns.length > 0) {
        this.sendContextUpdate(seedTurns, false);
      }
      try {
        oldSession?.close();
      } catch {
        /* ignore */
      }
      const queued = this.queuedUserTexts.splice(0, this.queuedUserTexts.length);
      for (const q of queued) {
        this.sendUserText(q);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.cb.onLog?.('Language ASR resync warning (kept existing socket)', message);
    } finally {
      this.reconnecting = false;
    }
  }

  disconnect() {
    this.shouldStayConnected = false;
    this.reconnecting = false;
    this.activeConnectionGen++;
    this.turnActive = false;
    this.awaitingTeacherResponseUntil = 0;
    this.queuedUserTexts = [];
    this.resetUtteranceTranscript();
    this.pendingLanguageResyncTurns = null;
    if (this.languageResyncTimer !== undefined) {
      clearTimeout(this.languageResyncTimer);
      this.languageResyncTimer = undefined;
    }
    this.finalizeStudentBuffer();
    this.finalizeTeacherBuffer(false);
    try {
      this.session?.close();
    } catch {
      /* ignore */
    }
    this.session = null;
    this.cleanupAudio();
    this.setTeacherSpeaking(false);
    this.setStudentSpeaking(false);
    this.setStatus('idle');
  }

  destroy() {
    this.disconnect();
    this.player.destroy();
  }

  private finalizeStudentBuffer() {
    const text = this.studentBuffer.trim();
    if (!text) return;
    this.awaitingTeacherResponseUntil = Date.now() + 9000;
    this.studentBuffer = '';
    this.cb.onStudentTranscript?.('');
    this.cb.onStudentTurnFinalized?.(text);
  }

  private finalizeTeacherBuffer(interrupted: boolean) {
    const text = cleanSpokenTranscript(this.teacherBuffer);
    if (!text) return;
    this.teacherBuffer = '';
    this.cb.onTeacherTurnFinalized?.(text, { interrupted });
  }

  private setStatus(status: SessionStatus, error?: string) {
    this.status = status;
    this.cb.onStatusChange?.(status, error);
  }

  private setTeacherSpeaking(speaking: boolean) {
    if (this.teacherSpeaking === speaking) return;
    this.teacherSpeaking = speaking;
    this.cb.onSpeakingChange?.('teacher', speaking);
  }

  private setStudentSpeaking(speaking: boolean) {
    if (this.studentSpeaking === speaking) return;
    this.studentSpeaking = speaking;
    this.cb.onSpeakingChange?.('student', speaking);
  }

  private cleanupAudio() {
    this.player.flush();
    this.mic?.stop();
    this.mic = undefined;
    this.micStarted = false;
  }
}

/**
 * The voice model sometimes "says" a stray code fence or an empty JSON object
 * at the end of a turn (e.g. "```json {} ```"). It is not speech; keep it out
 * of the chat and the transcript.
 */
export function cleanSpokenTranscript(text: string): string {
  return text
    .replace(/```\w*/g, ' ')
    .replace(/(^|\s)[{[]\s*[}\]](?=\s|$)/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

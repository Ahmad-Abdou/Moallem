/**
 * Gapless 24kHz PCM audio player for Gemini Live output.
 * Tracks every scheduled AudioBufferSourceNode so playback stops and flushes
 * instantaneously (< 1 ms) when the student interrupts, and safely queues
 * chunks if AudioContext starts in 'suspended' state.
 */
export class AudioPlayer {
  private ctx?: AudioContext;
  private analyser?: AnalyserNode;
  private gain?: GainNode;
  private nextStartTime = 0;
  private turnStartCtxTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private freqBuf = new Uint8Array(64);
  private onIdle?: () => void;
  private pendingChunks: string[] = [];
  private unlockAttached = false;

  constructor(onIdle?: () => void) {
    this.onIdle = onIdle;
  }

  setOnIdle(cb?: () => void) {
    this.onIdle = cb;
  }

  /** Resume/create AudioContext inside a user gesture to prevent autoplay blocks. */
  prime() {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => this.drainPendingChunks())
        .catch(() => {});
    }
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      try {
        this.ctx = new AudioContext({ sampleRate: 24000 });
      } catch {
        this.ctx = new AudioContext();
      }
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.75;
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 1.0;
      this.gain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.nextStartTime = 0;
    }
    return this.ctx;
  }

  private handleUnlockGesture = () => {
    this.detachAutoUnlock();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx
        .resume()
        .then(() => this.drainPendingChunks())
        .catch(() => {});
    } else {
      this.drainPendingChunks();
    }
  };

  private attachAutoUnlock() {
    if (this.unlockAttached || typeof window === 'undefined') return;
    this.unlockAttached = true;
    window.addEventListener('pointerdown', this.handleUnlockGesture, { passive: true, once: true });
    window.addEventListener('keydown', this.handleUnlockGesture, { passive: true, once: true });
  }

  private detachAutoUnlock() {
    if (!this.unlockAttached || typeof window === 'undefined') return;
    this.unlockAttached = false;
    window.removeEventListener('pointerdown', this.handleUnlockGesture);
    window.removeEventListener('keydown', this.handleUnlockGesture);
  }

  private drainPendingChunks() {
    if (!this.ctx || this.ctx.state !== 'running' || this.pendingChunks.length === 0) {
      return;
    }
    const chunks = this.pendingChunks.splice(0, this.pendingChunks.length);
    for (const chunk of chunks) {
      this.schedulePcm24k(this.ctx, chunk);
    }
  }

  private schedulePcm24k(ctx: AudioContext, base64: string) {
    const bin = atob(base64);
    const numSamples = Math.floor(bin.length / 2);
    if (numSamples === 0) return;

    const float32 = new Float32Array(numSamples);
    for (let i = 0; i < numSamples; i++) {
      const lo = bin.charCodeAt(i * 2);
      const hi = bin.charCodeAt(i * 2 + 1);
      let val = (hi << 8) | lo;
      if (val & 0x8000) val -= 0x10000;
      float32[i] = val / 32768;
    }

    const buffer = ctx.createBuffer(1, numSamples, 24000);
    buffer.copyToChannel(float32, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gain!);

    const now = ctx.currentTime;
    if (this.activeSources.size === 0) {
      this.turnStartCtxTime = Math.max(now + 0.012, this.nextStartTime);
    }
    const startAt = Math.max(now + 0.012, this.nextStartTime);
    src.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
      if (this.activeSources.size === 0) {
        this.onIdle?.();
      }
    };
  }

  /** Enqueue a base64-encoded 16-bit little-endian 24kHz mono PCM chunk. */
  enqueueBase64Pcm24k(base64: string) {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      if (this.pendingChunks.length < 250) {
        this.pendingChunks.push(base64);
      }
      this.attachAutoUnlock();
      void ctx
        .resume()
        .then(() => this.drainPendingChunks())
        .catch(() => {});
      return;
    }
    this.drainPendingChunks();
    this.schedulePcm24k(ctx, base64);
  }

  /** Immediately stop all scheduled audio (called when the student interrupts). */
  flush() {
    this.pendingChunks = [];
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop(0);
        src.disconnect();
      } catch {
        /* already stopped */
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
  }

  get isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  /** AudioContext clock time (seconds), or 0 before the context exists. */
  getCurrentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /**
   * AudioContext time at which everything queued so far will have finished playing.
   * Text that arrives now belongs to audio ending no later than this moment.
   */
  getQueuedEndTime(): number {
    const now = this.getCurrentTime();
    return Math.max(now, this.nextStartTime);
  }

  getPlaybackProgress(): {
    playing: boolean;
    playedSec: number;
    totalSec: number;
    ratio: number;
  } {
    if (!this.ctx || !this.isPlaying) {
      return { playing: false, playedSec: 0, totalSec: 0, ratio: 0 };
    }
    const totalSec = Math.max(0, this.nextStartTime - this.turnStartCtxTime);
    const playedSec = Math.max(0, Math.min(totalSec, this.ctx.currentTime - this.turnStartCtxTime));
    const ratio = totalSec > 0.05 ? Math.max(0, Math.min(1, playedSec / totalSec)) : 0;
    return { playing: true, playedSec, totalSec, ratio };
  }

  /** Returns 0..1 audio output energy for the AI voice orb visualizer. */
  getLevel(): number {
    if (!this.analyser || !this.isPlaying) return 0;
    this.analyser.getByteFrequencyData(this.freqBuf);
    let sum = 0;
    for (let i = 0; i < this.freqBuf.length; i++) sum += this.freqBuf[i];
    return Math.min(1, sum / (this.freqBuf.length * 145));
  }

  destroy() {
    this.detachAutoUnlock();
    this.flush();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = undefined;
    this.analyser = undefined;
    this.gain = undefined;
  }
}

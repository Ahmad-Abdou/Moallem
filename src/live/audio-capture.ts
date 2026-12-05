/**
 * Captures microphone audio, downsamples to 16kHz 16-bit PCM mono, and emits
 * base64 chunks (~40ms each) suitable for `session.sendRealtimeInput`.
 * Includes an adaptive noise-floor Voice Activity Detector with speech-gated
 * soft gain so quiet or quick utterances are reliably caught without amplifying
 * background noise, plus duration tracking for Hybrid VAD (`audioStreamEnd`).
 */
import type { MicSensitivity } from '../shared/types';

export interface VoiceDetectorPreset {
  minThreshold: number;
  noiseMultiplier: number;
  startFrames: number;
  endSilenceFrames: number;
  targetSpeechRms: number;
  maxGain: number;
}

export const VOICE_DETECTOR_PRESETS: Record<MicSensitivity, VoiceDetectorPreset> = {
  high: {
    minThreshold: 0.010,
    noiseMultiplier: 1.85,
    startFrames: 2, // ~80ms
    endSilenceFrames: 19, // ~760ms
    targetSpeechRms: 0.11,
    maxGain: 2.6,
  },
  balanced: {
    minThreshold: 0.017,
    noiseMultiplier: 2.4,
    startFrames: 3, // ~120ms
    endSilenceFrames: 21, // ~840ms
    targetSpeechRms: 0.09,
    maxGain: 1.7,
  },
  noisy: {
    minThreshold: 0.030,
    noiseMultiplier: 3.0,
    startFrames: 4, // ~160ms
    endSilenceFrames: 22, // ~880ms
    targetSpeechRms: 0.08,
    maxGain: 1.0,
  },
};

export interface VoiceFrameResult {
  speaking: boolean;
  started: boolean;
  ended: boolean;
  speechDurationMs: number;
  gain: number;
  uiLevel: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Pure adaptive noise-floor VAD + speech-gated preamp, usable both in the live
 * browser MicCapture pipeline and deterministic unit tests.
 */
export class AdaptiveVoiceDetector {
  private sensitivity: MicSensitivity;
  private noiseFloor = 0.005;
  private speaking = false;
  private speechFrames = 0;
  private silenceFrames = 0;
  private activeSpeechFrames = 0;
  private activeSpeechMs = 0;
  private gain = 1.0;

  constructor(sensitivity: MicSensitivity = 'high') {
    this.sensitivity = sensitivity;
  }

  getSensitivity(): MicSensitivity {
    return this.sensitivity;
  }

  getNoiseFloor(): number {
    return this.noiseFloor;
  }

  setSensitivity(sensitivity: MicSensitivity) {
    this.sensitivity = sensitivity;
  }

  reset(): { wasSpeaking: boolean; speechDurationMs: number } {
    const wasSpeaking = this.speaking;
    const speechDurationMs = this.activeSpeechMs;
    this.speaking = false;
    this.speechFrames = 0;
    this.silenceFrames = 0;
    this.activeSpeechFrames = 0;
    this.activeSpeechMs = 0;
    this.gain = 1.0;
    this.noiseFloor = 0.005;
    return { wasSpeaking, speechDurationMs };
  }

  processFrame(rms: number, frameMs = 40): VoiceFrameResult {
    const cfg = VOICE_DETECTOR_PRESETS[this.sensitivity];
    const headroom = this.sensitivity === 'high' ? 0.002 : this.sensitivity === 'balanced' ? 0.003 : 0.004;
    const speechThreshold = Math.max(
      cfg.minThreshold,
      Math.min(0.065, this.noiseFloor * cfg.noiseMultiplier + headroom),
    );
    const releaseThreshold = speechThreshold * 0.62;

    let started = false;
    let ended = false;
    let speechDurationMs = 0;

    if (!this.speaking) {
      if (rms < speechThreshold * 1.1) {
        const rate = rms < this.noiseFloor ? 0.06 : 0.03;
        this.noiseFloor = clamp(
          this.noiseFloor * (1 - rate) + rms * rate,
          0.0015,
          0.035,
        );
      }

      if (rms >= speechThreshold) {
        this.speechFrames += 1;
        this.silenceFrames = 0;
        if (this.speechFrames >= cfg.startFrames) {
          this.speaking = true;
          started = true;
          this.activeSpeechFrames = this.speechFrames;
          this.activeSpeechMs = this.speechFrames * frameMs;
        }
      } else {
        this.speechFrames = 0;
      }
    } else {
      this.activeSpeechFrames += 1;
      this.activeSpeechMs += frameMs;
      if (rms >= releaseThreshold) {
        this.silenceFrames = 0;
      } else {
        this.silenceFrames += 1;
        if (this.silenceFrames >= cfg.endSilenceFrames) {
          this.speaking = false;
          ended = true;
          // Exclude trailing silence tail from spoken duration calculation
          const spokenFrames = Math.max(
            1,
            this.activeSpeechFrames - this.silenceFrames,
          );
          speechDurationMs = Math.max(
            Math.round(spokenFrames * frameMs),
            Math.round(this.activeSpeechMs - this.silenceFrames * frameMs),
          );
          this.speechFrames = 0;
          this.silenceFrames = 0;
          this.activeSpeechFrames = 0;
          this.activeSpeechMs = 0;
        }
      }
    }

    // Speech-gated soft gain: gently boosts quiet voice during speech, relaxes to 1.0 during silence
    const inSpeechWindow = this.speaking || rms > speechThreshold * 0.85;
    if (inSpeechWindow && cfg.maxGain > 1) {
      const desiredGain = clamp(
        cfg.targetSpeechRms / Math.max(rms, 0.005),
        1.0,
        cfg.maxGain,
      );
      this.gain += (desiredGain - this.gain) * 0.35;
    } else {
      this.gain += (1.0 - this.gain) * 0.08;
    }

    const uiLevel = clamp((rms - this.noiseFloor * 0.8) * 14, 0, 1);

    return {
      speaking: this.speaking,
      started,
      ended,
      speechDurationMs,
      gain: this.gain,
      uiLevel,
    };
  }
}

export interface MicCaptureCallbacks {
  onAudioChunk(base64Pcm16k: string, meta: { speaking: boolean; rms: number }): void;
  onSpeechStart?(): void;
  onSpeechEnd?(meta: { durationMs: number }): void;
}

export class MicCapture {
  private stream?: MediaStream;
  private ctx?: AudioContext;
  private workletNode?: AudioWorkletNode | ScriptProcessorNode;
  private source?: MediaStreamAudioSourceNode;
  private detector: AdaptiveVoiceDetector;
  private stopped = false;
  muted = false;
  level = 0;

  constructor(private cb: MicCaptureCallbacks, sensitivity: MicSensitivity = 'high') {
    this.detector = new AdaptiveVoiceDetector(sensitivity);
  }

  setSensitivity(sensitivity: MicSensitivity) {
    this.detector.setSensitivity(sensitivity);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) {
      this.level = 0;
      const { wasSpeaking } = this.detector.reset();
      if (wasSpeaking) {
        this.cb.onSpeechEnd?.({ durationMs: 0 });
      }
    }
  }

  async start() {
    this.stopped = false;
    this.detector.reset();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: 16000,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.ctx = new AudioContext({ sampleRate: 16000 });
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    const actualRate = this.ctx.sampleRate;
    this.source = this.ctx.createMediaStreamSource(this.stream);

    // Use AudioWorklet when available (~40ms frames for crisp VAD), falling back to ScriptProcessorNode
    if (this.ctx.audioWorklet) {
      const chunkSamples = Math.max(256, Math.round(actualRate * 0.04));
      const workletCode = `
        class PcmCaptureProcessor extends AudioWorkletProcessor {
          constructor() {
            super();
            this.buf = new Float32Array(${chunkSamples});
            this.offset = 0;
          }
          process(inputs) {
            const ch = inputs[0]?.[0];
            if (!ch) return true;
            for (let i = 0; i < ch.length; i++) {
              this.buf[this.offset++] = ch[i];
              if (this.offset >= this.buf.length) {
                this.port.postMessage(this.buf.slice(0));
                this.offset = 0;
              }
            }
            return true;
          }
        }
        registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
      `;
      const blob = new Blob([workletCode], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      try {
        await this.ctx.audioWorklet.addModule(url);
        if (this.stopped) return;
        const node = new AudioWorkletNode(this.ctx, 'pcm-capture-processor');
        node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
          this.handleSamples(ev.data, actualRate);
        };
        this.source.connect(node);
        this.workletNode = node;
      } finally {
        URL.revokeObjectURL(url);
      }
    } else {
      const proc = this.ctx.createScriptProcessor(1024, 1, 1);
      proc.onaudioprocess = (ev) => {
        this.handleSamples(ev.inputBuffer.getChannelData(0), actualRate);
      };
      this.source.connect(proc);
      proc.connect(this.ctx.destination);
      this.workletNode = proc;
    }
  }

  private handleSamples(samples: Float32Array, inputRate: number) {
    if (this.stopped || this.muted) {
      this.level = 0;
      return;
    }

    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
    const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
    const frameMs = (samples.length / Math.max(8000, inputRate)) * 1000;
    const res = this.detector.processFrame(rms, frameMs);
    this.level = res.uiLevel;

    if (res.started) {
      this.cb.onSpeechStart?.();
    }
    if (res.ended) {
      this.cb.onSpeechEnd?.({ durationMs: res.speechDurationMs });
    }

    // Downsample if hardware/browser ignored the 16kHz request
    const resampled =
      inputRate === 16000 ? samples : downsampleBuffer(samples, inputRate, 16000);
    const bytes = new Uint8Array(resampled.length * 2);
    const view = new DataView(bytes.buffer);
    const gain = res.gain;

    for (let i = 0; i < resampled.length; i++) {
      const amplified = resampled[i] * gain;
      const softLimited =
        Math.abs(amplified) > 0.85
          ? Math.sign(amplified) *
            (0.85 + 0.15 * Math.tanh((Math.abs(amplified) - 0.85) / 0.15))
          : amplified;
      const s = clamp(softLimited, -1, 1);
      view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }

    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    this.cb.onAudioChunk(btoa(binary), { speaking: res.speaking, rms });
  }

  stop() {
    this.stopped = true;
    this.workletNode?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.workletNode = undefined;
    this.source = undefined;
    this.stream = undefined;
    this.ctx = undefined;
    this.level = 0;
    const { wasSpeaking } = this.detector.reset();
    if (wasSpeaking) {
      this.cb.onSpeechEnd?.({ durationMs: 0 });
    }
  }
}

function downsampleBuffer(
  buffer: Float32Array,
  sampleRate: number,
  outRate: number,
): Float32Array {
  if (outRate >= sampleRate) return buffer;
  const ratio = sampleRate / outRate;
  const newLen = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLen);
  let offsetBuffer = 0;
  for (let i = 0; i < newLen; i++) {
    const nextOffsetBuffer = Math.min(buffer.length, Math.round((i + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let j = offsetBuffer; j < nextOffsetBuffer; j++) {
      accum += buffer[j];
      count++;
    }
    result[i] = count > 0 ? accum / count : 0;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

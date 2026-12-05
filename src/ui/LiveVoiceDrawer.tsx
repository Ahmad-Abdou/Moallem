import React, { useEffect } from 'react';
import {
  CONVERSATION_LANGUAGES,
  LIVE_VOICES,
  MIC_SENSITIVITIES,
  type ConversationLanguageId,
  type LiveVoiceId,
  type LockedLanguage,
  type MicSensitivity,
} from '../shared/types';
import { Icon } from './Icon';
import { LanguageSelect, useAudioLevels, voiceStatusText, type LiveStatus } from './LiveDock';

const SENSITIVITY_LABELS: Record<MicSensitivity, string> = {
  high: 'High',
  balanced: 'Balanced',
  noisy: 'Noisy Room',
};

const METER_STEPS = [0.08, 0.18, 0.32, 0.48, 0.66, 0.85];

const toDb = (level: number) => (level <= 0.001 ? '−∞ dB' : `${Math.max(-60, Math.round(20 * Math.log10(level)))} dB`);

const Meter: React.FC<{ label: string; level: number; kind: 'mic' | 'tutor'; active: boolean }> = ({ label, level, kind, active }) => (
  <div className={`meter is-${kind}`}>
    <div className="meter-head">
      <span>{label}</span>
      <span className="mono">{active ? toDb(level) : '—'}</span>
    </div>
    <div className="meter-bars" aria-label={kind === 'mic' ? 'Student microphone meter' : 'Tutor voice output meter'}>
      {METER_STEPS.map((t) => (
        <span key={t} className={active && level >= t ? 'on' : ''} />
      ))}
    </div>
  </div>
);

interface LiveVoiceDrawerProps {
  open: boolean;
  onClose: () => void;
  liveStatus: LiveStatus;
  micMuted: boolean;
  teacherSpeaking: boolean;
  studentSpeaking: boolean;
  paused: boolean;
  selectedVoice: LiveVoiceId;
  languagePreference: ConversationLanguageId;
  lockedLanguage: LockedLanguage | null;
  micSensitivity: MicSensitivity;
  liveStudentTranscript: string;
  stepLabel?: string | null;
  getAudioLevels: () => [number, number];
  onStartLive: () => Promise<void> | void;
  onStopLive: () => void;
  onToggleMute: () => void;
  onCommitVoice?: () => void;
  onInterrupt: () => void;
  onSelectVoice: (voice: LiveVoiceId) => void;
  onChangeLanguage: (lang: ConversationLanguageId) => void;
  onUnlockAutoLanguage?: () => void;
  onChangeMicSensitivity: (s: MicSensitivity) => void;
}

/** "Live Voice Studio" side drawer: voice persona, meters, language and mic. */
export const LiveVoiceDrawer: React.FC<LiveVoiceDrawerProps> = (props) => {
  const {
    open,
    onClose,
    liveStatus,
    micMuted,
    studentSpeaking,
    selectedVoice,
    languagePreference,
    lockedLanguage,
    micSensitivity,
    liveStudentTranscript,
    stepLabel,
    getAudioLevels,
  } = props;
  const isConnected = liveStatus === 'connected';
  const isConnecting = liveStatus === 'connecting';
  const [teacherLevel, studentLevel] = useAudioLevels(open && isConnected, getAudioLevels);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const status = voiceStatusText(props);
  const level = Math.max(teacherLevel, studentLevel);

  return (
    <>
      <div className="voice-drawer-scrim" onClick={onClose} aria-hidden="true" />
      <aside className="voice-drawer" role="dialog" aria-modal="true" aria-label="Live Voice Studio Drawer">
        <header className="voice-drawer-head">
          <h2>
            <span className={`live-dot ${isConnected ? 'is-live' : ''}`} aria-hidden="true" />
            Live Voice Studio
          </h2>
          <button type="button" className="dock-btn is-icon" onClick={onClose} aria-label="Close voice drawer">
            <Icon name="close" />
          </button>
        </header>

        <div className="voice-drawer-body">
          <section className="drawer-section">
            <div className="drawer-now">
              <div
                className={`drawer-orb ${studentSpeaking ? 'is-student' : isConnected ? 'is-live' : ''}`}
                style={{ transform: `scale(${(1 + Math.min(0.2, level * 0.3)).toFixed(3)})` }}
                aria-hidden="true"
              >
                <Icon name={studentSpeaking ? 'mic' : 'graphic_eq'} className="ms-lg" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="voice-dock-title">{status}</div>
                <div className="voice-dock-sub">
                  {isConnected ? `Real-time audio${stepLabel ? ` · Synced to ${stepLabel}` : ''}` : 'Start Live Voice to talk with the tutor'}
                </div>
              </div>
            </div>
            <div className="drawer-meters">
              <Meter label="Your Mic" level={micMuted ? 0 : studentLevel} kind="mic" active={isConnected && !micMuted} />
              <Meter label="Tutor Audio" level={teacherLevel} kind="tutor" active={isConnected} />
            </div>
          </section>

          <section className="drawer-section">
            <div className="drawer-section-head">
              <h3>Voice Persona</h3>
              <span>{LIVE_VOICES.length} voices</span>
            </div>
            <div className="persona-grid">
              {LIVE_VOICES.map((v) => {
                const on = v.id === selectedVoice;
                return (
                  <button
                    key={v.id}
                    type="button"
                    className="persona-card"
                    aria-pressed={on}
                    disabled={!on && (isConnected || isConnecting)}
                    onClick={() => props.onSelectVoice(v.id)}
                    title={isConnected ? 'End the live session to change voice' : `Use ${v.label}`}
                  >
                    <span className="persona-name">
                      <span>{v.label}</span>
                      {on && <Icon name="check_circle" className="ms-sm" />}
                    </span>
                    <span className="persona-tone">{v.tone}</span>
                  </button>
                );
              })}
            </div>
            {isConnected && <p className="drawer-note">End the live session to switch voice.</p>}
          </section>

          <section className="drawer-section">
            <div className="drawer-fields">
              <label className="drawer-field" htmlFor="drawer-lang">
                <span>Language ({CONVERSATION_LANGUAGES.length - 1})</span>
                <LanguageSelect
                  id="drawer-lang"
                  languagePreference={languagePreference}
                  lockedLanguage={lockedLanguage}
                  onChangeLanguage={props.onChangeLanguage}
                  onUnlockAutoLanguage={props.onUnlockAutoLanguage}
                />
              </label>
              <label className="drawer-field" htmlFor="drawer-vad">
                <span>Mic Sensitivity</span>
                <select
                  id="drawer-vad"
                  className="studio-select"
                  value={micSensitivity}
                  onChange={(e) => props.onChangeMicSensitivity(e.target.value as MicSensitivity)}
                >
                  {MIC_SENSITIVITIES.map((s) => (
                    <option key={s} value={s}>
                      {SENSITIVITY_LABELS[s]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
        </div>

        <footer className="voice-drawer-foot">
          <div className="row">
            {!isConnected ? (
              <button type="button" className="dock-btn is-primary" onClick={() => void props.onStartLive()} disabled={isConnecting}>
                <Icon name="mic" className="ms-sm" />
                <span>{isConnecting ? 'Connecting…' : 'Start Live Voice'}</span>
              </button>
            ) : (
              <>
                <button type="button" className={`dock-btn ${micMuted ? 'is-warn' : ''}`} onClick={props.onToggleMute}>
                  <Icon name={micMuted ? 'mic_off' : 'mic'} className="ms-sm" />
                  <span>{micMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
                </button>
                <button
                  type="button"
                  className="dock-btn"
                  onClick={props.onCommitVoice}
                  disabled={!props.onCommitVoice || micMuted || (!studentSpeaking && !liveStudentTranscript)}
                  title="Finish speaking and send to tutor right away"
                >
                  Send Now
                </button>
                <button type="button" className="dock-btn is-danger" onClick={props.onStopLive}>
                  End
                </button>
              </>
            )}
          </div>
          <button type="button" className="dock-btn is-wide" onClick={props.onInterrupt}>
            <Icon name="pan_tool" className="ms-sm icon-warn" />
            <span>Wait — I didn’t get that</span>
            <kbd className="kbd">Space</kbd>
          </button>
        </footer>
      </aside>
    </>
  );
};

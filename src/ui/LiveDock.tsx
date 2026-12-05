import React, { useEffect, useRef, useState } from 'react';
import {
  CONVERSATION_LANGUAGES,
  LIVE_MODEL,
  type ConversationLanguageId,
  type LiveVoiceId,
  type LockedLanguage,
} from '../shared/types';
import { Icon } from './Icon';
import { spokenNumbersToDigits } from '../shared/spokenNumbers';

export type LiveStatus = 'idle' | 'connecting' | 'connected' | 'error';

/** Tutor and mic levels (0..1), polled while a live session is connected. */
export function useAudioLevels(active: boolean, getAudioLevels: () => [number, number]): [number, number] {
  const [levels, setLevels] = useState<[number, number]>([0, 0]);
  const rafRef = useRef<number>(0);
  useEffect(() => {
    if (!active) {
      setLevels([0, 0]);
      return;
    }
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let last = 0;
    const tick = (now: number) => {
      if (now - last >= (reducedMotion ? 180 : 45)) {
        last = now;
        setLevels(getAudioLevels());
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [active, getAudioLevels]);
  return levels;
}

export function voiceStatusText(o: {
  liveStatus: LiveStatus;
  studentSpeaking: boolean;
  teacherSpeaking: boolean;
  paused: boolean;
  micMuted: boolean;
  selectedVoice: LiveVoiceId;
}): string {
  if (o.liveStatus === 'connecting') return 'Connecting voice studio…';
  if (o.liveStatus !== 'connected') return `Voice ready · ${o.selectedVoice}`;
  if (o.studentSpeaking) return 'Listening to you…';
  if (o.teacherSpeaking) return `Tutor speaking (${o.selectedVoice})`;
  if (o.paused) return 'Paused on board';
  if (o.micMuted) return 'Speaker on · Mic muted';
  return 'Live voice ready';
}

/** Conversation language picker with the auto-lock / unlock behaviour. */
export const LanguageSelect: React.FC<{
  languagePreference: ConversationLanguageId;
  lockedLanguage: LockedLanguage | null;
  onChangeLanguage: (lang: ConversationLanguageId) => void;
  onUnlockAutoLanguage?: () => void;
  id?: string;
}> = ({ languagePreference, lockedLanguage, onChangeLanguage, onUnlockAutoLanguage, id }) => (
  <select
    id={id}
    data-testid="language-lock-select"
    className={`studio-select lang-picker ${lockedLanguage ? 'is-locked' : ''}`}
    value={languagePreference}
    onChange={(e) => {
      if (e.target.value === '__unlock__') {
        onUnlockAutoLanguage?.();
        return;
      }
      onChangeLanguage(e.target.value as ConversationLanguageId);
    }}
    aria-label="Conversation language lock"
    title={
      lockedLanguage
        ? `Locked to ${lockedLanguage} — stays in ${lockedLanguage} unless you explicitly switch`
        : 'Auto-locks to your first spoken or typed language'
    }
  >
    {CONVERSATION_LANGUAGES.map((lang) => (
      <React.Fragment key={lang.id}>
        <option value={lang.id}>
          {lang.id === 'auto'
            ? lockedLanguage
              ? `🔒 Auto · ${lockedLanguage}`
              : '🌐 Auto (Lock 1st)'
            : languagePreference === lang.id
              ? `🔒 ${lang.label}`
              : lang.label}
        </option>
        {lang.id === 'auto' && languagePreference === 'auto' && lockedLanguage !== null && (
          <option value="__unlock__">🔓 Unlock Auto (re-detect)</option>
        )}
      </React.Fragment>
    ))}
  </select>
);

interface LiveDockProps {
  liveStatus: LiveStatus;
  liveError?: string | null;
  hasApiKey: boolean | null;
  micMuted: boolean;
  teacherSpeaking: boolean;
  studentSpeaking: boolean;
  paused: boolean;
  selectedVoice: LiveVoiceId;
  lockedLanguage: LockedLanguage | null;
  showCaptions: boolean;
  liveTeacherTranscript: string;
  liveStudentTranscript: string;
  getAudioLevels: () => [number, number];
  onStartLive: () => Promise<void> | void;
  onStopLive: () => void;
  onToggleMute: () => void;
  onCommitVoice?: () => void;
  onInterrupt: () => void;
  onToggleCaptions: () => void;
  onOpenVoiceStudio: () => void;
}

/** Compact voice dock at the bottom of the dialogue pane. */
export const LiveDock: React.FC<LiveDockProps> = ({
  liveStatus,
  liveError,
  hasApiKey,
  micMuted,
  teacherSpeaking,
  studentSpeaking,
  paused,
  selectedVoice,
  lockedLanguage,
  showCaptions,
  liveTeacherTranscript,
  liveStudentTranscript,
  getAudioLevels,
  onStartLive,
  onStopLive,
  onToggleMute,
  onCommitVoice,
  onInterrupt,
  onToggleCaptions,
  onOpenVoiceStudio,
}) => {
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  useEffect(() => {
    if (liveError) setDismissedError(null);
  }, [liveError]);

  const isConnected = liveStatus === 'connected';
  const isConnecting = liveStatus === 'connecting';
  const [teacherLevel, studentLevel] = useAudioLevels(isConnected, getAudioLevels);
  const level = Math.max(teacherLevel, studentLevel);

  const statusText = voiceStatusText({ liveStatus, studentSpeaking, teacherSpeaking, paused, micMuted, selectedVoice });
  const sub = isConnected
    ? `${lockedLanguage ?? 'Auto language'} · ${LIVE_MODEL}`
    : 'Text & board stay synced';

  const visibleError =
    liveError && liveError !== dismissedError
      ? liveError
      : hasApiKey === false && liveStatus === 'error'
        ? 'GEMINI_API_KEY is missing in .env. Add it and restart the server to start Live Voice.'
        : null;

  return (
    <section className="live-dock" aria-label="Live Voice Controls">
      {visibleError && (
        <div className="live-error-banner" role="alert">
          <div className="live-error-text">
            <strong>Voice Notice:</strong> {visibleError}
          </div>
          <button
            type="button"
            className="studio-btn-icon"
            onClick={() => setDismissedError(liveError ?? null)}
            aria-label="Dismiss voice error"
          >
            ✕
          </button>
        </div>
      )}

      {showCaptions && (liveTeacherTranscript || liveStudentTranscript) && (
        <div className="live-captions-strip" aria-live="polite">
          {liveStudentTranscript && (
            <div className="caption-line caption-student">
              <span className="caption-who">You:</span> {liveStudentTranscript}
            </div>
          )}
          {liveTeacherTranscript && (
            <div className="caption-line caption-teacher">
              <span className="caption-who">Tutor:</span> {spokenNumbersToDigits(liveTeacherTranscript)}
            </div>
          )}
        </div>
      )}

      <div className="voice-dock-row">
        <div className="voice-dock-who">
          <div
            className={`voice-badge ${studentSpeaking ? 'is-student' : isConnected ? 'is-live' : ''}`}
            style={{ transform: `scale(${(1 + Math.min(0.18, level * 0.25)).toFixed(3)})` }}
            aria-hidden="true"
          >
            <Icon name={studentSpeaking ? 'mic' : isConnected ? 'graphic_eq' : 'record_voice_over'} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="voice-dock-title">{statusText}</div>
            <div className="voice-dock-sub">{sub}</div>
          </div>
        </div>

        <div className="voice-dock-actions">
          {!isConnected ? (
            <button type="button" className="dock-btn is-primary" onClick={() => void onStartLive()} disabled={isConnecting}>
              <Icon name="mic" className="ms-sm" />
              <span>{isConnecting ? 'Connecting…' : 'Start Voice'}</span>
            </button>
          ) : (
            <>
              {!micMuted && (studentSpeaking || liveStudentTranscript) && onCommitVoice && (
                <button type="button" className="dock-btn is-primary" onClick={onCommitVoice} title="Finish speaking and send to tutor right away">
                  Send now
                </button>
              )}
              <button
                type="button"
                className={`dock-btn is-icon ${micMuted ? 'is-warn' : ''}`}
                onClick={onToggleMute}
                title={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
              >
                <Icon name={micMuted ? 'mic_off' : 'mic'} />
              </button>
              <button type="button" className="dock-btn is-danger" onClick={onStopLive}>
                End Live
              </button>
            </>
          )}
          <button
            type="button"
            className={`dock-btn is-icon ${showCaptions ? 'is-on' : ''}`}
            onClick={onToggleCaptions}
            aria-pressed={showCaptions}
            title="Toggle live spoken captions"
            aria-label="Captions"
          >
            <Icon name="closed_caption" />
          </button>
          <button
            type="button"
            className="dock-btn is-icon"
            onClick={onOpenVoiceStudio}
            title="Live Voice Studio: voice, language and mic settings"
            aria-label="Open Live Voice Studio"
          >
            <Icon name="tune" />
          </button>
        </div>
      </div>

      <button
        type="button"
        className="dock-btn is-wide"
        onClick={onInterrupt}
        title="Pauses immediately and asks the tutor to simplify"
      >
        <Icon name="pan_tool" className="ms-sm icon-warn" />
        <span>Wait — I didn’t get that</span>
        <kbd className="kbd">Space</kbd>
      </button>
    </section>
  );
};

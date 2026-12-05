import React from 'react';
import type { LiveVoiceId } from '../shared/types';
import { Icon } from './Icon';
import type { LiveStatus } from './LiveDock';

/** Compact voice pill at the bottom right of focus mode (Stitch). */
export const FocusVoicePill: React.FC<{
  liveStatus: LiveStatus;
  micMuted: boolean;
  teacherSpeaking: boolean;
  studentSpeaking: boolean;
  selectedVoice: LiveVoiceId;
  onStartLive: () => Promise<void> | void;
  onOpenChat: () => void;
  onOpenVoiceStudio: () => void;
}> = (p) => {
  const isConnected = p.liveStatus === 'connected';
  const state =
    p.liveStatus === 'connecting'
      ? 'Connecting'
      : !isConnected
        ? 'Voice off'
        : p.studentSpeaking
          ? 'Listening'
          : p.teacherSpeaking
            ? 'Speaking'
            : p.micMuted
              ? 'Mic muted'
              : 'Ready';
  return (
    <div className="focus-voice-pill" role="group" aria-label="Live voice">
      <button
        type="button"
        className={`voice-badge is-small ${p.studentSpeaking ? 'is-student' : isConnected ? 'is-live' : ''}`}
        onClick={p.onOpenVoiceStudio}
        title="Live Voice Studio"
        aria-label="Open Live Voice Studio"
      >
        <Icon name={p.studentSpeaking ? 'mic' : 'graphic_eq'} className="ms-sm" />
      </button>
      <div className="label">
        <strong>{p.selectedVoice}</strong>
        <span> · {state}</span>
      </div>
      {!isConnected && (
        <button
          type="button"
          className="focus-pill-btn is-primary"
          onClick={() => void p.onStartLive()}
          disabled={p.liveStatus === 'connecting'}
        >
          Start
        </button>
      )}
      <button type="button" className="focus-pill-btn" onClick={p.onOpenChat} aria-label="Open dialogue">
        Chat
      </button>
    </div>
  );
};

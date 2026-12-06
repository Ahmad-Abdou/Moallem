import React, { useState } from 'react';
import {
  LIVE_MODEL,
  VISUAL_MODEL,
  type ChatModelId,
  type HealthResponse,
  type ModelActivityState,
  type SyncEventLogItem,
} from '../shared/types';
import { Icon } from './Icon';

interface ModelActivityBarProps {
  health: HealthResponse | null;
  healthChecked: boolean;
  activity: ModelActivityState;
  selectedChatModel: ChatModelId;
  syncLog: SyncEventLogItem[];
  onOpenSettings: () => void;
  uiTheme: 'dark' | 'light';
  onToggleTheme: () => void;
  /** The Sessions menu, shown first among the header buttons. */
  sessionsMenu?: React.ReactNode;
}

function formatModelShort(modelId: string): string {
  switch (modelId) {
    case 'gemini-3.6-flash':
      return '3.6 Flash';
    case 'gemini-4-live':
      return '4 Live';
    case 'gemini-3.8-live':
      return '3.8 Live';
    case 'gemini-4-hydrogen':
      return '4 Hydrogen';
    case 'gemini-4-neon':
      return '4 Neon';
    case 'gemini-4-argon':
      return '4 Argon';
    default:
      return modelId.replace(/^gemini-/, '');
  }
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export const ModelActivityBar: React.FC<ModelActivityBarProps> = ({
  health,
  healthChecked,
  activity,
  selectedChatModel,
  syncLog,
  onOpenSettings,
  uiTheme,
  onToggleTheme,
  sessionsMenu,
}) => {
  const [traceOpen, setTraceOpen] = useState(false);

  const voiceTone =
    activity.voice === 'speaking' || activity.voice === 'listening'
      ? 'emerald'
      : activity.voice === 'connecting'
        ? 'amber'
        : activity.voice === 'error'
          ? 'rose'
          : 'idle';

  const voiceStateLabel =
    activity.voice === 'muted' ? 'mic muted' : activity.voice;

  const visualBusy =
    activity.visual === 'generating' ||
    activity.visual === 'streaming' ||
    activity.image === 'generating';

  const chatBusy = activity.reasoner === 'thinking' || activity.reasoner === 'streaming';

  const apiWarning =
    healthChecked && (!health?.ok || !health?.hasKey);

  const voiceLive = activity.voice === 'speaking' || activity.voice === 'listening';
  const voiceLabel =
    activity.voice === 'speaking'
      ? 'Voice Speaking'
      : activity.voice === 'listening'
        ? 'Voice Listening'
        : activity.voice === 'connecting'
          ? 'Voice Connecting'
          : activity.voice === 'muted'
            ? 'Mic Muted'
            : activity.voice === 'error'
              ? 'Voice Error'
              : 'Voice Idle';
  const boardLabel = visualBusy
    ? activity.image === 'generating'
      ? 'Illustrating'
      : 'Drawing'
    : chatBusy
      ? 'Thinking'
      : 'Board Synced';
  const modelsTitle = `Voice: ${formatModelShort(health?.models.live ?? LIVE_MODEL)} (${voiceStateLabel}) · Visuals: ${formatModelShort(
    health?.models.visual ?? VISUAL_MODEL,
  )} (${activity.visual}) · Chat: ${formatModelShort(selectedChatModel)} (${activity.reasoner})`;

  return (
    <header className="studio-header">
      <div className="studio-brand">
        <div className="studio-mark" aria-hidden="true">
          <span>π</span>
        </div>
        <div className="studio-title-group">
          <h1 className="studio-title">Interactive AI Tutor</h1>
          <span className="studio-subtitle">Study Studio</span>
        </div>
      </div>

      {apiWarning ? (
        <button
          type="button"
          className="status-pill is-warn"
          onClick={onOpenSettings}
          title="Check API configuration in Settings"
        >
          <span className="status-dot is-error" />
          <span>{!health?.ok ? 'Backend offline' : 'Missing GEMINI_API_KEY in .env'}</span>
        </button>
      ) : (
        <div className="status-pill" aria-label="Studio status" title={modelsTitle}>
          <span className="status-seg">
            <span className={`status-dot ${healthChecked ? 'is-ok' : ''}`} />
            <span>{healthChecked ? 'Studio Ready' : 'Connecting…'}</span>
          </span>
          <span className="status-sep" aria-hidden="true">·</span>
          <span
            className={`status-seg ${
              voiceLive ? 'tone-live' : voiceTone === 'amber' ? 'tone-warn' : voiceTone === 'rose' ? 'tone-error' : 'status-muted'
            }`}
          >
            <Icon name={voiceLive ? 'graphic_eq' : activity.voice === 'muted' ? 'mic_off' : 'mic'} className="ms-sm" />
            <span>{voiceLabel}</span>
          </span>
          <span className="status-sep" aria-hidden="true">·</span>
          <span className={`status-seg ${visualBusy || chatBusy ? 'tone-busy' : 'status-muted'}`}>
            {activity.activeCue && !visualBusy && !chatBusy ? (
              <span className="status-cue">{activity.activeCue}</span>
            ) : (
              <span>{boardLabel}</span>
            )}
            {activity.syncLatencyMs !== undefined && (
              <span className="mono" style={{ color: 'var(--text-primary)' }}>
                {activity.syncLatencyMs}ms
              </span>
            )}
          </span>
        </div>
      )}

      <div className="header-actions">
        {sessionsMenu}
        <button
          type="button"
          className="top-btn is-square"
          onClick={onToggleTheme}
          aria-label={uiTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={uiTheme === 'dark' ? 'Light theme' : 'Dark theme'}
        >
          <Icon name={uiTheme === 'dark' ? 'light_mode' : 'dark_mode'} />
        </button>
        <button
          type="button"
          className={`top-btn is-quiet ${traceOpen ? 'is-active' : ''}`}
          onClick={() => setTraceOpen((v) => !v)}
          aria-expanded={traceOpen}
        >
          <Icon name="timeline" />
          <span>Sync Trace</span>
          <span className="count">{syncLog.length}</span>
        </button>

        <button
          type="button"
          className="top-btn"
          onClick={onOpenSettings}
          title="Studio Settings & Model Roles"
        >
          <Icon name="tune" />
          <span>Settings</span>
        </button>
      </div>

      {traceOpen && (
        <aside className="sync-trace-drawer" aria-label="Sync Trace Log">
          <div className="sync-trace-head">
            <div className="sync-trace-title">
              <span>Live Sync Trace</span>
              <span className="sync-trace-count">{syncLog.length} events</span>
            </div>
            <button
              type="button"
              className="studio-btn-icon"
              onClick={() => setTraceOpen(false)}
              aria-label="Close Sync Trace"
            >
              ✕
            </button>
          </div>
          {syncLog.length === 0 ? (
            <div className="sync-trace-empty">
              No sync events yet. Ask a question or start Live Voice to watch voice, visual, and board coordination in real time.
            </div>
          ) : (
            <ul className="sync-trace-list">
              {syncLog
                .slice()
                .reverse()
                .map((item) => (
                  <li key={item.id} className="sync-trace-item">
                    <span className={`lane-tag lane-${item.lane}`}>{item.lane}</span>
                    <div className="sync-trace-body">
                      <div className="sync-trace-label">{item.label}</div>
                      {item.detail && <div className="sync-trace-detail">{item.detail}</div>}
                    </div>
                    <time className="sync-trace-time">{formatTime(item.timestamp)}</time>
                  </li>
                ))}
            </ul>
          )}
        </aside>
      )}
    </header>
  );
};

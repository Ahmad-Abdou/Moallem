import React, { useEffect } from 'react';
import {
  CHAT_MODELS,
  CONVERSATION_LANGUAGES,
  IMAGE_MODEL,
  LIVE_MODEL,
  LIVE_VOICES,
  MIC_SENSITIVITIES,
  VISUAL_MODEL,
  type ChatModelId,
  type ConversationLanguageId,
  type HealthResponse,
  type LiveVoiceId,
  type LockedLanguage,
  type MicSensitivity,
  type PreferredVisualMode,
} from '../shared/types';

interface SettingsModalProps {
  open: boolean;
  health: HealthResponse | null;
  healthChecked: boolean;
  selectedVoice: LiveVoiceId;
  selectedChatModel: ChatModelId;
  micSensitivity: MicSensitivity;
  languagePreference: ConversationLanguageId;
  lockedLanguage: LockedLanguage | null;
  preferredVisualMode: PreferredVisualMode;
  uiTheme: 'dark' | 'light';
  autoVisualInChat: boolean;
  voiceReplyInChat: boolean;
  sendVisualSnapshots: boolean;
  onClose: () => void;
  onRefreshHealth: () => void;
  onSelectVoice: (v: LiveVoiceId) => void;
  onSelectChatModel: (m: ChatModelId) => void;
  onChangeMicSensitivity: (s: MicSensitivity) => void;
  onChangeLanguage: (lang: ConversationLanguageId) => void;
  onUnlockAutoLanguage?: () => void;
  onChangePreferredVisualMode: (m: PreferredVisualMode) => void;
  onChangeUiTheme: (t: 'dark' | 'light') => void;
  onToggleAutoVisualInChat: (b: boolean) => void;
  onToggleVoiceReplyInChat: (b: boolean) => void;
  onToggleSendVisualSnapshots: (b: boolean) => void;
  onClearSession: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  health,
  healthChecked,
  selectedVoice,
  selectedChatModel,
  micSensitivity,
  languagePreference,
  lockedLanguage,
  preferredVisualMode,
  uiTheme,
  autoVisualInChat,
  voiceReplyInChat,
  sendVisualSnapshots,
  onClose,
  onRefreshHealth,
  onSelectVoice,
  onSelectChatModel,
  onChangeMicSensitivity,
  onChangeLanguage,
  onUnlockAutoLanguage,
  onChangePreferredVisualMode,
  onChangeUiTheme,
  onToggleAutoVisualInChat,
  onToggleVoiceReplyInChat,
  onToggleSendVisualSnapshots,
  onClearSession,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
      >
        <div className="modal-header">
          <div>
            <h2 id="settings-modal-title" className="modal-title">
              Studio Settings
            </h2>
            <p className="modal-subtitle">
              Multi-model configuration, visual preferences, and backend health
            </p>
          </div>
          <button
            type="button"
            className="studio-btn-icon"
            onClick={onClose}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className="modal-body">
          <section className="settings-section">
            <div className="section-head">
              <h3 className="section-title">Backend & API Health</h3>
              <button
                type="button"
                className="studio-btn studio-btn-ghost studio-btn-xs"
                onClick={onRefreshHealth}
              >
                Recheck
              </button>
            </div>
            <div className="health-grid">
              <div className="health-row">
                <span className="health-key">Express Server</span>
                <span className={`health-val ${health?.ok ? 'val-ok' : 'val-warn'}`}>
                  {!healthChecked
                    ? 'Checking…'
                    : health?.ok
                      ? 'Online (/api/health)'
                      : 'Unreachable'}
                </span>
              </div>
              <div className="health-row">
                <span className="health-key">GEMINI_API_KEY</span>
                <span className={`health-val ${health?.hasKey ? 'val-ok' : 'val-warn'}`}>
                  {!healthChecked
                    ? 'Checking…'
                    : health?.hasKey
                      ? 'Configured in .env'
                      : 'Missing or placeholder in .env'}
                </span>
              </div>
            </div>
          </section>

          <section className="settings-section">
            <h3 className="section-title">Active Model Roles</h3>
            <div className="roles-grid">
              <div className="role-card">
                <span className="role-name">Live Voice Tutor</span>
                <code className="role-model">{health?.models.live ?? LIVE_MODEL}</code>
              </div>
              <div className="role-card">
                <span className="role-name">Visual Director</span>
                <code className="role-model">{health?.models.visual ?? VISUAL_MODEL}</code>
              </div>
              <div className="role-card">
                <span className="role-name">Chat & Deep Reasoner</span>
                <code className="role-model">{selectedChatModel}</code>
              </div>
              <div className="role-card">
                <span className="role-name">Board Illustrations</span>
                <code className="role-model">{health?.models.image ?? IMAGE_MODEL}</code>
              </div>
            </div>
          </section>

          <section className="settings-section">
            <h3 className="section-title">Tutor & Board Preferences</h3>

            <div className="setting-row">
              <div className="setting-copy">
                <span className="setting-label">Preferred Visual Mode</span>
                <span className="setting-desc">
                  Choose automatic selection, canvas whiteboard, animated SVG chalk scene, structured diagrams, or HTML simulations
                </span>
              </div>
              <div className="segmented-control" role="group" aria-label="Preferred visual mode">
                {(['auto', 'whiteboard', 'chalk_scene', 'structured', 'simulation'] as const).map(
                  (mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`segment-btn ${preferredVisualMode === mode ? 'is-active' : ''}`}
                      onClick={() => onChangePreferredVisualMode(mode)}
                    >
                      {mode === 'auto'
                        ? 'Auto'
                        : mode === 'whiteboard'
                          ? 'Whiteboard'
                          : mode === 'chalk_scene'
                            ? 'Chalk Scene'
                            : mode === 'structured'
                              ? 'Structured'
                              : 'Simulation'}
                    </button>
                  ),
                )}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-copy">
                <span className="setting-label">Studio Appearance</span>
                <span className="setting-desc">
                  Switch between dark and light app themes (the Chalk Scene board keeps its green chalkboard look in both)
                </span>
              </div>
              <div className="segmented-control" role="group" aria-label="Studio appearance">
                {(['dark', 'light'] as const).map((themeMode) => (
                  <button
                    key={themeMode}
                    type="button"
                    className={`segment-btn ${uiTheme === themeMode ? 'is-active' : ''}`}
                    onClick={() => onChangeUiTheme(themeMode)}
                  >
                    {themeMode === 'dark' ? 'Dark' : 'Light'}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-copy">
                <span className="setting-label">Chat Model</span>
                <span className="setting-desc">
                  Model used for text chat turns and deep reasoning calls
                </span>
              </div>
              <select
                className="studio-select"
                value={selectedChatModel}
                onChange={(e) => onSelectChatModel(e.target.value as ChatModelId)}
              >
                {CHAT_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="setting-row">
              <div className="setting-copy">
                <span className="setting-label">Voice Detection Sensitivity</span>
                <span className="setting-desc">
                  High catches quiet or short speech on the first try; switch to Noisy Room if background audio triggers it
                </span>
              </div>
              <div className="segmented-control" role="group" aria-label="Voice detection sensitivity">
                {MIC_SENSITIVITIES.map((level) => (
                  <button
                    key={level}
                    type="button"
                    className={`segment-btn ${micSensitivity === level ? 'is-active' : ''}`}
                    onClick={() => onChangeMicSensitivity(level)}
                  >
                    {level === 'high'
                      ? 'High'
                      : level === 'balanced'
                        ? 'Balanced'
                        : 'Noisy Room'}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-copy">
                <span className="setting-label">Conversation Language Lock</span>
                <span className="setting-desc">
                  Locks voice recognition and tutor replies to one language unless you explicitly ask to switch.
                  {lockedLanguage && (
                    <span className="lang-lock-status">
                      {' '}
                      Currently locked: {lockedLanguage}
                    </span>
                  )}
                </span>
              </div>
              <select
                className="studio-select"
                data-testid="settings-language-select"
                value={languagePreference}
                onChange={(e) => {
                  if (e.target.value === '__unlock__') {
                    onUnlockAutoLanguage?.();
                    return;
                  }
                  onChangeLanguage(e.target.value as ConversationLanguageId);
                }}
              >
                {CONVERSATION_LANGUAGES.map((lang) => (
                  <React.Fragment key={lang.id}>
                    <option value={lang.id}>{lang.label}</option>
                    {lang.id === 'auto' &&
                      languagePreference === 'auto' &&
                      lockedLanguage !== null && (
                        <option value="__unlock__">
                          🔓 Unlock Auto (re-detect)
                        </option>
                      )}
                  </React.Fragment>
                ))}
              </select>
            </div>

            <div className="setting-row">
              <div className="setting-copy">
                <span className="setting-label">Live Voice Persona</span>
                <span className="setting-desc">
                  Voice used when starting a Live Voice session
                </span>
              </div>
              <select
                className="studio-select"
                value={selectedVoice}
                onChange={(e) => onSelectVoice(e.target.value as LiveVoiceId)}
              >
                {LIVE_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} — {v.tone}
                  </option>
                ))}
              </select>
            </div>

            <label className="setting-toggle-row">
              <div className="setting-copy">
                <span className="setting-label">Voice Reply for Typed / Pasted Text (Speak &amp; Draw)</span>
                <span className="setting-desc">
                  Have the Live Voice tutor explain typed or pasted text aloud while drawing visuals live
                </span>
              </div>
              <input
                type="checkbox"
                checked={voiceReplyInChat}
                onChange={(e) => onToggleVoiceReplyInChat(e.target.checked)}
              />
            </label>

            <label className="setting-toggle-row">
              <div className="setting-copy">
                <span className="setting-label">Auto-visualize in Text Chat</span>
                <span className="setting-desc">
                  Automatically generate a matching Visual Board when a text answer introduces a visual concept
                </span>
              </div>
              <input
                type="checkbox"
                checked={autoVisualInChat}
                onChange={(e) => onToggleAutoVisualInChat(e.target.checked)}
              />
            </label>

            <label className="setting-toggle-row">
              <div className="setting-copy">
                <span className="setting-label">Visual Snapshot Feedback to Live Voice</span>
                <span className="setting-desc">
                  Share compressed board snapshots and freehand annotations with Live Voice so the tutor can see what you circled
                </span>
              </div>
              <input
                type="checkbox"
                checked={sendVisualSnapshots}
                onChange={(e) => onToggleSendVisualSnapshots(e.target.checked)}
              />
            </label>
          </section>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="studio-btn studio-btn-ghost"
            title="Start a new session for a fresh topic (this one stays saved under Sessions)"
            onClick={() => {
              onClearSession();
              onClose();
            }}
          >
            Start New Session
          </button>
          <button type="button" className="studio-btn studio-btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

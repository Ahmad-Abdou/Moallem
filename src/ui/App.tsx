import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VisualBoard } from '../board/VisualBoard';
import type { HealthResponse } from '../shared/types';
import { SyncOrchestrator, useSyncOrchestrator } from '../sync/SyncOrchestrator';
import { BoardHistoryStrip } from './BoardHistoryStrip';
import { ChatPanel } from './ChatPanel';
import { isScratchBoardId, newScratchBoardId } from '../shared/scratchBoard';
import { FocusVoicePill } from './FocusVoicePill';
import { LiveDock } from './LiveDock';
import { LiveVoiceDrawer } from './LiveVoiceDrawer';
import { ModelActivityBar } from './ModelActivityBar';
import { SettingsModal } from './SettingsModal';
import { SessionsMenu } from './SessionsMenu';

export function App() {
  const [orchestrator, setOrchestrator] = useState<SyncOrchestrator>(
    () => new SyncOrchestrator(),
  );
  const destroyedRef = useRef(false);

  useEffect(() => {
    if (destroyedRef.current) {
      destroyedRef.current = false;
      setOrchestrator(new SyncOrchestrator());
      return;
    }
    return () => {
      destroyedRef.current = true;
      orchestrator.destroy();
    };
  }, [orchestrator]);

  const snap = useSyncOrchestrator(orchestrator);

  // Saved sessions start with the orchestrator that is actually mounted.
  useEffect(() => {
    orchestrator.startSessions();
  }, [orchestrator]);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthChecked, setHealthChecked] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showCaptions, setShowCaptions] = useState(false);
  const [voiceStudioOpen, setVoiceStudioOpen] = useState(false);
  const [focusSceneId, setFocusSceneId] = useState<string | null>(null);
  const [scratchSceneId] = useState(newScratchBoardId);

  // Leave focus mode if its board goes away (cleared session, or the blank
  // starter board made way for the tutor's first board).
  useEffect(() => {
    if (!focusSceneId) return;
    const exists =
      snap.scenes.some((s) => s.id === focusSceneId) ||
      (isScratchBoardId(focusSceneId) && snap.scenes.length === 0);
    if (!exists) setFocusSceneId(null);
  }, [focusSceneId, snap.scenes]);

  // "Step 2/4" of the board the voice is explaining, for the voice studio.
  const voiceStepLabel = (() => {
    const id = snap.voiceSyncedSceneId;
    const scene = id ? snap.scenes.find((s) => s.id === id) : undefined;
    if (!scene || scene.steps.length === 0) return null;
    const idx = scene.steps.findIndex((st) => st.id === snap.stepBySceneId[scene.id]);
    return idx >= 0 ? `Step ${idx + 1}/${scene.steps.length}` : null;
  })();

  const checkHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) {
        setHealth(null);
      } else {
        const data = (await res.json()) as HealthResponse;
        setHealth(data);
      }
    } catch {
      setHealth(null);
    } finally {
      setHealthChecked(true);
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  // Global Space shortcut for instant "Wait — I didn't get that" freeze & clarify
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen || voiceStudioOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        void orchestrator.triggerInterrupt();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [orchestrator, settingsOpen, voiceStudioOpen]);

  const handleRegisterSnapshot = useCallback(
    (fn: () => Promise<string | null>) => {
      orchestrator.registerSnapshotCapture(fn);
    },
    [orchestrator],
  );

  const getAudioLevels = useCallback(
    () => orchestrator.getAudioLevels(),
    [orchestrator],
  );

  return (
    <div className="studio-shell" data-theme={snap.uiTheme}>
      <ModelActivityBar
        health={health}
        healthChecked={healthChecked}
        activity={snap.activity}
        selectedChatModel={snap.selectedChatModel}
        syncLog={snap.syncLog}
        onOpenSettings={() => setSettingsOpen(true)}
        uiTheme={snap.uiTheme}
        onToggleTheme={() => orchestrator.setUiTheme(snap.uiTheme === 'dark' ? 'light' : 'dark')}
        sessionsMenu={
          <SessionsMenu
            currentId={snap.sessionId}
            currentTitle={snap.sessionTitle}
            sessions={snap.savedSessions}
            onNewSession={() => void orchestrator.startNewSession()}
            onOpenSession={(id) => void orchestrator.openSession(id)}
            onDeleteSession={(id) => void orchestrator.deleteSession(id)}
            onRefresh={() => orchestrator.refreshSessions()}
          />
        }
      />

      <main className="studio-workspace">
        <section className="board-pane" aria-label="Interactive Visual Board">
          <BoardHistoryStrip
            scenes={snap.scenes}
            activeSceneId={snap.activeSceneId}
            hasMessages={snap.messages.length > 0}
            onSelectScene={(id) => orchestrator.jumpToScene(id)}
            onClearSession={() => orchestrator.clearSession()}
          />

          <div className="board-stage-container">
            <VisualBoard
              scenes={snap.scenes}
              activeSceneId={snap.activeSceneId}
              stepBySceneId={snap.stepBySceneId}
              paramsBySceneId={snap.paramsBySceneId}
              spotlight={snap.spotlight}
              spotlightSceneId={snap.spotlightSceneId}
              pausedBySceneId={snap.pausedBySceneId}
              voiceSyncedSceneId={snap.voiceSyncedSceneId}
              editTransitionBySceneId={snap.editTransitionBySceneId}
              loadingMessage={snap.loadingVisualMessage ?? undefined}
              loadingProgress={snap.loadingVisualProgress ?? undefined}
              loadingSketchParts={snap.loadingSketchParts}
              scrollToSceneId={snap.scrollToSceneId}
              onFocusScene={(id) => orchestrator.focusScene(id)}
              onSelectStep={(sceneId, stepId) =>
                orchestrator.selectStepForScene(sceneId, stepId)
              }
              onParamChange={(sceneId, key, val) =>
                orchestrator.setParamForScene(sceneId, key, val)
              }
              onTogglePauseScene={(sceneId) =>
                orchestrator.togglePauseForScene(sceneId)
              }
              onStudentPoint={(ev) => orchestrator.handleStudentPoint(ev)}
              onRegisterSnapshotCapture={handleRegisterSnapshot}
              onSimulationManifest={(sceneId, manifest) =>
                orchestrator.updateSimulationManifest(manifest, sceneId)
              }
              boardAttention={snap.boardAttention}
              boardPrep={snap.boardPrep}
              onMarkAttention={(ev, kind) => orchestrator.markBoardAttention(ev, kind)}
              onClearAttention={(id) => orchestrator.clearBoardAttention(id)}
              onSendText={(text) => void orchestrator.sendTextMessage(text)}
              onAnimateBoard={(sceneId) =>
                void orchestrator.animateBoardById(sceneId)
              }
              onExplainScene={(sceneId) =>
                void orchestrator.explainSceneAloud(sceneId)
              }
              focusSceneId={focusSceneId}
              onFocusModeChange={setFocusSceneId}
              scratchSceneId={scratchSceneId}
              onInterrupt={() => void orchestrator.triggerInterrupt()}
              uiTheme={snap.uiTheme}
              onToggleTheme={() => orchestrator.setUiTheme(snap.uiTheme === 'dark' ? 'light' : 'dark')}
              focusVoicePill={
                <FocusVoicePill
                  liveStatus={snap.liveStatus}
                  micMuted={snap.micMuted}
                  teacherSpeaking={snap.teacherSpeaking}
                  studentSpeaking={snap.studentSpeaking}
                  selectedVoice={snap.selectedVoice}
                  onStartLive={() => orchestrator.startLive()}
                  onOpenChat={() => setFocusSceneId(null)}
                  onOpenVoiceStudio={() => setVoiceStudioOpen(true)}
                />
              }
            />
          </div>
        </section>

        <aside className="dialogue-pane" aria-label="Chat and Live Voice Panel">
          <ChatPanel
            messages={snap.messages}
            scenes={snap.scenes}
            activeSceneId={snap.activeSceneId}
            selectedChatModel={snap.selectedChatModel}
            autoVisualInChat={snap.autoVisualInChat}
            voiceReplyInChat={snap.voiceReplyInChat}
            liveStatus={snap.liveStatus}
            micMuted={snap.micMuted}
            liveTeacherTranscript={snap.liveTeacherTranscript}
            liveStudentTranscript={snap.liveStudentTranscript}
            onChangeChatModel={(m) => orchestrator.setSelectedChatModel(m)}
            onToggleAutoVisual={(b) => orchestrator.setAutoVisualInChat(b)}
            onToggleVoiceReply={(b) => orchestrator.setVoiceReplyInChat(b)}
            onSendMessage={(text, attachments) =>
              orchestrator.sendTextMessage(text, attachments)
            }
            onSpeakMessage={(id) => void orchestrator.explainMessageAloud(id)}
            onSelectScene={(id) => orchestrator.jumpToScene(id)}
            attention={snap.boardAttention?.items}
            onClearAttention={(id) => orchestrator.clearBoardAttention(id)}
          />

          <LiveDock
            liveStatus={snap.liveStatus}
            liveError={snap.liveError}
            hasApiKey={health ? health.hasKey : null}
            micMuted={snap.micMuted}
            teacherSpeaking={snap.teacherSpeaking}
            studentSpeaking={snap.studentSpeaking}
            paused={snap.paused}
            selectedVoice={snap.selectedVoice}
            lockedLanguage={snap.lockedLanguage}
            showCaptions={showCaptions}
            liveTeacherTranscript={snap.liveTeacherTranscript}
            liveStudentTranscript={snap.liveStudentTranscript}
            getAudioLevels={getAudioLevels}
            onStartLive={() => orchestrator.startLive()}
            onStopLive={() => orchestrator.stopLive()}
            onToggleMute={() => orchestrator.toggleMute()}
            onCommitVoice={() => orchestrator.commitUserSpeech()}
            onInterrupt={() => void orchestrator.triggerInterrupt()}
            onToggleCaptions={() => setShowCaptions((c) => !c)}
            onOpenVoiceStudio={() => setVoiceStudioOpen(true)}
          />
        </aside>
      </main>


      <LiveVoiceDrawer
        open={voiceStudioOpen}
        onClose={() => setVoiceStudioOpen(false)}
        liveStatus={snap.liveStatus}
        micMuted={snap.micMuted}
        teacherSpeaking={snap.teacherSpeaking}
        studentSpeaking={snap.studentSpeaking}
        paused={snap.paused}
        selectedVoice={snap.selectedVoice}
        languagePreference={snap.languagePreference}
        lockedLanguage={snap.lockedLanguage}
        micSensitivity={snap.micSensitivity}
        liveStudentTranscript={snap.liveStudentTranscript}
        stepLabel={voiceStepLabel}
        getAudioLevels={getAudioLevels}
        onStartLive={() => orchestrator.startLive()}
        onStopLive={() => orchestrator.stopLive()}
        onToggleMute={() => orchestrator.toggleMute()}
        onCommitVoice={() => orchestrator.commitUserSpeech()}
        onInterrupt={() => void orchestrator.triggerInterrupt()}
        onSelectVoice={(v) => orchestrator.setSelectedVoice(v)}
        onChangeLanguage={(lang) => orchestrator.setConversationLanguage(lang)}
        onUnlockAutoLanguage={() => orchestrator.unlockAutoLanguage()}
        onChangeMicSensitivity={(s) => orchestrator.setMicSensitivity(s)}
      />

      <SettingsModal
        open={settingsOpen}
        health={health}
        healthChecked={healthChecked}
        selectedVoice={snap.selectedVoice}
        selectedChatModel={snap.selectedChatModel}
        micSensitivity={snap.micSensitivity}
        languagePreference={snap.languagePreference}
        lockedLanguage={snap.lockedLanguage}
        preferredVisualMode={snap.preferredVisualMode}
        uiTheme={snap.uiTheme}
        autoVisualInChat={snap.autoVisualInChat}
        voiceReplyInChat={snap.voiceReplyInChat}
        sendVisualSnapshots={snap.sendVisualSnapshots}
        onClose={() => setSettingsOpen(false)}
        onRefreshHealth={() => void checkHealth()}
        onSelectVoice={(v) => orchestrator.setSelectedVoice(v)}
        onSelectChatModel={(m) => orchestrator.setSelectedChatModel(m)}
        onChangeMicSensitivity={(s) => orchestrator.setMicSensitivity(s)}
        onChangeLanguage={(lang) => orchestrator.setConversationLanguage(lang)}
        onUnlockAutoLanguage={() => orchestrator.unlockAutoLanguage()}
        onChangePreferredVisualMode={(m) =>
          orchestrator.setPreferredVisualMode(m)
        }
        onChangeUiTheme={(t) => orchestrator.setUiTheme(t)}
        onToggleAutoVisualInChat={(b) => orchestrator.setAutoVisualInChat(b)}
        onToggleVoiceReplyInChat={(b) => orchestrator.setVoiceReplyInChat(b)}
        onToggleSendVisualSnapshots={(b) =>
          orchestrator.setSendVisualSnapshots(b)
        }
        onClearSession={() => orchestrator.clearSession()}
      />
    </div>
  );
}

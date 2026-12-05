import React, { useEffect, useMemo, useRef } from 'react';
import type {
  BoardManifest,
  SimulationVisualScene,
  SpotlightState,
  StudentPointEvent,
} from '../shared/types';
import {
  buildInjectedSimulationHtml,
  isSimToHostMessage,
  type HostToSimMessage,
} from './TutorBoardBridge';

export interface SandboxCanvasProps {
  scene: SimulationVisualScene;
  currentStepId: string;
  params: Record<string, number>;
  spotlight: SpotlightState;
  paused: boolean;
  onStudentPoint: (ev: StudentPointEvent) => void;
  onSimulationManifest?: (manifest: Partial<BoardManifest>) => void;
  onParamChange?: (key: string, value: number) => void;
  onSelectStep?: (stepId: string) => void;
}

export const SandboxCanvas: React.FC<SandboxCanvasProps> = ({
  scene,
  currentStepId,
  params,
  spotlight,
  paused,
  onStudentPoint,
  onSimulationManifest,
  onParamChange,
  onSelectStep,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const initialStateRef = useRef({ stepId: currentStepId, params, paused });

  // Update initial ref only when the scene itself changes so srcDoc isn't rebuilt on state updates
  const srcDoc = useMemo(() => {
    initialStateRef.current = { stepId: currentStepId, params, paused };
    return buildInjectedSimulationHtml(scene.html, initialStateRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene.id, scene.html]);

  const postToIframe = (msg: HostToSimMessage) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(msg, '*');
  };

  // Sync step changes (<10ms)
  useEffect(() => {
    if (!currentStepId) return;
    postToIframe({ source: 'tutor-host', type: 'goToStep', stepId: currentStepId });
  }, [currentStepId]);

  // Sync params (<10ms)
  useEffect(() => {
    postToIframe({ source: 'tutor-host', type: 'setParams', params });
  }, [params]);

  // Sync spotlight (<10ms)
  useEffect(() => {
    postToIframe({ source: 'tutor-host', type: 'spotlight', spotlight });
  }, [spotlight]);

  // Sync paused state (<10ms)
  useEffect(() => {
    postToIframe({ source: 'tutor-host', type: 'setPaused', paused });
  }, [paused]);

  // Listen to simulation -> host postMessages
  useEffect(() => {
    const handleMessage = (ev: MessageEvent) => {
      if (ev.source !== iframeRef.current?.contentWindow) return;
      if (!isSimToHostMessage(ev.data)) return;

      const msg = ev.data;
      if (msg.type === 'ready') {
        if (msg.manifest) {
          onSimulationManifest?.(msg.manifest);
        }
        // Re-push latest host state on ready handshake
        postToIframe({ source: 'tutor-host', type: 'goToStep', stepId: currentStepId });
        postToIframe({ source: 'tutor-host', type: 'setParams', params });
        postToIframe({ source: 'tutor-host', type: 'setPaused', paused });
        if (spotlight) {
          postToIframe({ source: 'tutor-host', type: 'spotlight', spotlight });
        }
      } else if (msg.type === 'point') {
        onStudentPoint({
          sceneId: scene.id,
          elementId: msg.elementId,
          elementLabel: msg.elementLabel,
          note: msg.note,
          xNorm: msg.xNorm,
          yNorm: msg.yNorm,
        });
      } else if (msg.type === 'paramChange') {
        onParamChange?.(msg.key, msg.value);
      } else if (msg.type === 'stepChange') {
        onSelectStep?.(msg.stepId);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    scene.id,
    currentStepId,
    params,
    paused,
    spotlight,
    onStudentPoint,
    onSimulationManifest,
    onParamChange,
    onSelectStep,
  ]);

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        minHeight: 420,
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
      }}
    >
      <iframe
        ref={iframeRef}
        title={scene.title || 'Interactive Simulation'}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        style={{
          width: '100%',
          height: '100%',
          flex: 1,
          border: 'none',
          background: '#0F172A',
          display: 'block',
        }}
      />
    </div>
  );
};

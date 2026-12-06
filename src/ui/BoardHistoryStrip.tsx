import React from 'react';
import type { VisualBoardScene } from '../shared/types';
import { Icon } from './Icon';

interface BoardHistoryStripProps {
  scenes: VisualBoardScene[];
  activeSceneId: string | null;
  hasMessages: boolean;
  onSelectScene: (sceneId: string) => void;
  onClearSession: () => void;
}

function getSceneBadge(scene: VisualBoardScene): { label: string; cls: string } {
  if (scene.kind === 'whiteboard') {
    return {
      label: scene.isBuilding ? 'Drawing…' : 'Board',
      cls: 'kind-whiteboard',
    };
  }
  if (scene.kind === 'chalk_scene') {
    return {
      label: scene.isBuilding ? 'Chalk…' : 'Chalk',
      cls: 'kind-chalk',
    };
  }
  if (scene.kind === 'simulation') {
    return { label: 'Sim', cls: 'kind-simulation' };
  }
  return { label: 'Board', cls: 'kind-structured' };
}

export const BoardHistoryStrip: React.FC<BoardHistoryStripProps> = ({
  scenes,
  activeSceneId,
  hasMessages,
  onSelectScene,
  onClearSession,
}) => {
  return (
    <div className="board-history-strip" aria-label="Visualization mode and drawing history">
      <div className="history-chips-scroll">
        {scenes.length === 0 ? (
          <span className="history-empty-hint">
            Drawings from this session will stack here
          </span>
        ) : (
          <>
            <span className="history-outline-label">Drawings</span>
            {scenes.map((scene, index) => {
              const isActive = scene.id === activeSceneId;
              const badge = getSceneBadge(scene);
              return (
                <button
                  key={scene.id}
                  type="button"
                  className={`history-chip ${isActive ? 'is-active' : ''}`}
                  onClick={() => onSelectScene(scene.id)}
                  title={`Jump to ${index + 1}. ${scene.title} (${badge.label} · from ${scene.source})`}
                >
                  <span className="history-title">
                    {index + 1}. {scene.title}
                  </span>
                  <span className={`history-kind ${badge.cls}`}>{isActive ? 'Live' : badge.label}</span>
                </button>
              );
            })}
          </>
        )}
      </div>

      <div className="board-strip-actions">

        {(scenes.length > 0 || hasMessages) && (
          <button
            type="button"
            className="history-clear-btn"
            onClick={onClearSession}
            title="Start a new session for a fresh topic (this one stays saved under Sessions)"
          >
            <Icon name="add" className="ms-sm" />
            <span>New session</span>
          </button>
        )}
      </div>
    </div>
  );
};

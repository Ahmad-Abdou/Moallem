import React, { useEffect, useState } from 'react';
import type { BoardPrep } from '../shared/types';
import { Icon } from '../ui/Icon';

/**
 * Shown on a board while it is being made, so a quiet moment never looks like
 * a frozen tutor: what is happening now (planning, drawing part n, checking),
 * the steps still to come, and how long it has taken so far.
 */
const STAGES = ['Plan', 'Draw', 'Check', 'Explain'] as const;

function stageIndex(stage: BoardPrep['stage']): number {
  switch (stage) {
    case 'planning':
      return 0;
    case 'drawing':
      return 1;
    case 'checking':
    case 'fixing':
      return 2;
    default:
      return 3;
  }
}

function headline(prep: BoardPrep): string {
  switch (prep.stage) {
    case 'planning':
      return 'Planning the drawing…';
    case 'drawing':
      return prep.parts > 0 ? `Drawing part ${prep.parts}…` : 'Drawing…';
    case 'checking':
      return 'Checking the drawing is correct…';
    case 'fixing':
      return 'Fixing the layout before explaining it…';
    default:
      return 'Ready: the explanation is starting';
  }
}

export const BoardPrepOverlay: React.FC<{ prep: BoardPrep }> = ({ prep }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);
  const secs = Math.max(0, Math.floor((now - prep.startedAt) / 1000));
  const current = stageIndex(prep.stage);

  return (
    <div className="board-prep" role="status" aria-live="polite">
      <div className="board-prep-card">
        <div className="board-prep-pen" aria-hidden="true">
          <Icon name={prep.stage === 'checking' || prep.stage === 'fixing' ? 'fact_check' : 'draw'} />
        </div>
        <div className="board-prep-headline">{headline(prep)}</div>
        {prep.title && (
          <div className="board-prep-title" dir="auto">
            {prep.title}
          </div>
        )}
        <ol className="board-prep-steps">
          {STAGES.map((label, i) => (
            <li key={label} className={i < current ? 'is-done' : i === current ? 'is-active' : undefined}>
              <span className="board-prep-dot" aria-hidden="true">
                {i < current ? <Icon name="check" className="ms-sm" /> : null}
              </span>
              {label}
            </li>
          ))}
        </ol>
        <div className="board-prep-bar" aria-hidden="true">
          <span />
        </div>
        <div className="board-prep-time">{secs}s</div>
      </div>
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import type { SavedSessionSummary } from '../shared/types';
import { Icon } from './Icon';

interface SessionsMenuProps {
  currentId: string;
  currentTitle: string;
  sessions: SavedSessionSummary[];
  onNewSession: () => void;
  onOpenSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  /** Called when the menu opens, to re-read the saved sessions. */
  onRefresh: () => void;
}

function formatWhen(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  if (d.toDateString() === now.toDateString()) return `Today ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })} ${time}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Header menu: the current session's topic, a New session button and the saved sessions. */
export const SessionsMenu: React.FC<SessionsMenuProps> = ({
  currentId,
  currentTitle,
  sessions,
  onNewSession,
  onOpenSession,
  onDeleteSession,
  onRefresh,
}) => {
  const [open, setOpen] = useState(false);
  /** A session whose delete button was clicked once (a second click deletes it). */
  const [confirmId, setConfirmId] = useState<string | null>(null);
  /** Open towards the right when the button sits on the left (narrow, wrapped header). */
  const [alignLeft, setAlignLeft] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    onRefresh();
    const rect = rootRef.current?.getBoundingClientRect();
    if (rect) setAlignLeft(rect.right < Math.min(400, window.innerWidth - 28) + 14);
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
    // Re-read once per opening, not whenever the parent re-renders.
  }, [open]);

  useEffect(() => {
    if (!confirmId) return;
    const t = setTimeout(() => setConfirmId(null), 5000);
    return () => clearTimeout(t);
  }, [confirmId]);

  return (
    <div className="sessions-menu" ref={rootRef}>
      <button
        type="button"
        className={`top-btn is-quiet sessions-trigger ${open ? 'is-active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`Session: ${currentTitle}. Open saved sessions or start a new one`}
      >
        <Icon name="history" />
        <span className="sessions-trigger-title">{currentTitle}</span>
        <Icon name={open ? 'expand_less' : 'expand_more'} className="ms-sm" />
      </button>

      {open && (
        <aside className={`sessions-drawer ${alignLeft ? 'is-left' : ''}`} role="dialog" aria-label="Sessions">
          <div className="sessions-head">
            <span className="sessions-head-title">Sessions</span>
            <button
              type="button"
              className="sessions-new-btn"
              onClick={() => {
                onNewSession();
                setOpen(false);
              }}
              title="Save this session and start a new one for a different topic"
            >
              <Icon name="add" className="ms-sm" />
              <span>New session</span>
            </button>
          </div>

          {sessions.length === 0 ? (
            <div className="sessions-empty">
              No saved sessions yet. A session is saved automatically, named after its topic, as soon as you ask
              something or draw.
            </div>
          ) : (
            <ul className="sessions-list">
              {sessions.map((s) => {
                const isCurrent = s.id === currentId;
                const confirming = confirmId === s.id;
                return (
                  <li key={s.id} className={`sessions-item ${isCurrent ? 'is-current' : ''}`}>
                    <button
                      type="button"
                      className="sessions-open"
                      onClick={() => {
                        if (!isCurrent) onOpenSession(s.id);
                        setOpen(false);
                      }}
                      title={isCurrent ? 'This session is open' : `Open "${s.title}"`}
                    >
                      <span className="sessions-item-title">{s.title}</span>
                      <span className="sessions-item-meta">
                        {isCurrent && <span className="sessions-current-tag">Open</span>}
                        <span>{formatWhen(s.updatedAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{plural(s.boards, 'board')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{plural(s.messages, 'message')}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`sessions-delete ${confirming ? 'is-confirming' : ''}`}
                      onClick={() => {
                        if (confirming) {
                          setConfirmId(null);
                          onDeleteSession(s.id);
                        } else {
                          setConfirmId(s.id);
                        }
                      }}
                      aria-label={confirming ? `Confirm deleting "${s.title}"` : `Delete "${s.title}"`}
                      title={confirming ? 'Click again to delete' : 'Delete this session'}
                    >
                      {confirming ? <span>Delete?</span> : <Icon name="delete" className="ms-sm" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      )}
    </div>
  );
};

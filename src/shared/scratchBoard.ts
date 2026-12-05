/**
 * The blank board shown before the tutor has drawn anything, so the student can
 * draw first and then ask. It lives only on screen until the student draws on
 * it (or asks about it); then it becomes a real board the tutor can see. The
 * tutor never sees an empty board, so it still starts a new board for a new
 * topic instead of adding to a blank one.
 */
import type { WhiteboardVisualScene } from './types';

export const SCRATCH_PREFIX = 'scratch-';

export const isScratchBoardId = (id: string | null | undefined): boolean => Boolean(id && id.startsWith(SCRATCH_PREFIX));

export const newScratchBoardId = (): string => `${SCRATCH_PREFIX}${Math.random().toString(36).slice(2, 10)}`;

export function makeScratchBoard(id: string): WhiteboardVisualScene {
  return {
    id,
    kind: 'whiteboard',
    title: 'Your Board',
    subtitle: 'Draw anything here, then ask the tutor about it',
    topic: 'The student’s own drawing',
    createdAt: Date.now(),
    source: 'chat',
    width: 960,
    height: 540,
    steps: [],
    layers: [],
    runCommands: [],
  };
}

/**
 * The student's changes to the TUTOR's drawing: an element moved and/or
 * recoloured. Kept as overrides (by element id) instead of rewriting the scene,
 * so the tutor's own scene stays as generated, undo is trivial, and both
 * renderers (chalk SVG, whiteboard canvas) apply the same small record.
 */
import type { BoardDrawCommand } from '../shared/types';

export interface TutorEdit {
  /** Offset in board units (960x540). */
  dx: number;
  dy: number;
  /** Palette name ("yellow", "red"…) both renderers understand. */
  color?: string;
  /** Degrees clockwise around the element's centre. */
  rotate?: number;
}

/** Whiteboard ops a student can drag as a whole (curves follow their axes). */
export const MOVABLE_WHITEBOARD_OPS = new Set<BoardDrawCommand['op']>([
  'axes',
  'shape',
  'array',
  'matrix',
  'equation',
  'callout',
  'vector',
  'path',
  'flow',
  'arc',
]);

const shiftPts = (pts: [number, number][], dx: number, dy: number) =>
  pts.map(([x, y]) => [x + dx, y + dy] as [number, number]);

/** A whiteboard command as the student left it (moved, recoloured). */
export function applyTutorEdit<T extends BoardDrawCommand>(cmd: T, edit: TutorEdit | undefined): T {
  if (!edit) return cmd;
  const { dx, dy } = edit;
  const c = { ...cmd } as BoardDrawCommand;
  if (edit.color) c.color = edit.color as BoardDrawCommand['color'];
  if (dx || dy) {
    switch (c.op) {
      case 'axes':
      case 'shape':
      case 'array':
      case 'matrix':
      case 'equation':
      case 'callout':
        c.x += dx;
        c.y += dy;
        break;
      case 'vector':
        c.x1 += dx;
        c.y1 += dy;
        c.x2 += dx;
        c.y2 += dy;
        break;
      case 'path':
        c.points = shiftPts(c.points, dx, dy);
        break;
      case 'flow':
        if (c.points) c.points = shiftPts(c.points, dx, dy);
        break;
      case 'arc':
        c.cx += dx;
        c.cy += dy;
        break;
      default:
        break;
    }
  }
  return c as T;
}

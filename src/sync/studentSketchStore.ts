/**
 * The student's own drawings, per board.
 *
 * The sketch layer (in the board) writes here; the orchestrator reads it so the
 * tutor knows what the student drew, moved or changed when they ask about it.
 * A plain module store (not props) because the board and the orchestrator are
 * wired together in App, and this feature should not need App changes.
 */
import type { StudentMotionSpec, StudentShape } from '../shared/types';
import type { TutorEdit } from '../board/tutorEdits';

type TutorEdits = Record<string, TutorEdit>;
interface Snapshot {
  shapes: StudentShape[];
  tutor: TutorEdits;
}
const NO_EDITS: TutorEdits = {};

export interface SketchEdit {
  sceneId: string;
  /** Plain description for the tutor ("moved S2 (circle) from (300,200) to (420,210)"). */
  description: string;
  at: number;
}

export interface SketchAsk {
  sceneId: string;
  question: string;
}

const EMPTY: StudentShape[] = [];
const MAX_UNDO = 60;
const MAX_EDITS = 16;

class StudentSketchStore {
  private shapes = new Map<string, StudentShape[]>();
  /** Student's moves/recolours of the TUTOR's elements, per board, by element id. */
  private tutor = new Map<string, TutorEdits>();
  /** A tutor element being dragged right now (not yet an undo step). */
  private preview: { sceneId: string; id: string; edit: TutorEdit } | null = null;
  private undoStack = new Map<string, Snapshot[]>();
  private edits: SketchEdit[] = [];
  private listeners = new Set<() => void>();
  /** Bumps on every change (shapes, tutor edits, live drags) — a cheap React snapshot. */
  private version = 0;
  private editListeners = new Set<(e: SketchEdit) => void>();
  private askListeners = new Set<(a: SketchAsk) => void>();
  private motionListeners = new Set<(m: { sceneId: string; spec: StudentMotionSpec }) => void>();
  private planning = new Map<string, string>();
  private lastMotion = new Map<string, StudentMotionSpec>();
  /** Board whose drawing tools are open (auto-scrolling it would move the paper). */
  sketchingSceneId: string | null = null;
  /** A pen stroke / drag is in progress right now. */
  strokeActive = false;

  /** True when auto-scrolling to `sceneId` now would disturb the student's drawing. */
  shouldHoldScroll(sceneId?: string | null): boolean {
    return this.strokeActive || (Boolean(sceneId) && sceneId === this.sketchingSceneId);
  }

  getVersion(): number {
    return this.version;
  }

  get(sceneId: string): StudentShape[] {
    return this.shapes.get(sceneId) ?? EMPTY;
  }

  /** Replaces a board's shapes (one undoable step) and records what changed. */
  set(sceneId: string, next: StudentShape[], description: string) {
    if (this.get(sceneId) === next) return;
    this.pushUndo(sceneId);
    this.commit(sceneId, next, this.getTutorEdits(sceneId, false), description);
  }

  /**
   * The student's moves/recolours of the tutor's elements on one board. With
   * `withPreview`, an element being dragged right now is included.
   */
  getTutorEdits(sceneId: string, withPreview = true): TutorEdits {
    const base = this.tutor.get(sceneId) ?? NO_EDITS;
    const pv = this.preview;
    if (!withPreview || !pv || pv.sceneId !== sceneId) return base;
    return { ...base, [pv.id]: pv.edit };
  }

  tutorEdit(sceneId: string, id: string): TutorEdit | undefined {
    const pv = this.preview;
    if (pv && pv.sceneId === sceneId && pv.id === id) return pv.edit;
    return this.tutor.get(sceneId)?.[id];
  }

  /** The colours the student gave tutor elements, as a stable string (for React). */
  tutorColorKey(sceneId: string): string {
    const edits = this.tutor.get(sceneId);
    if (!edits) return '';
    const colors: Record<string, string> = {};
    for (const [id, e] of Object.entries(edits)) if (e.color) colors[id] = e.color;
    return Object.keys(colors).length ? JSON.stringify(colors) : '';
  }

  /** Live drag of a tutor element (shown, not yet committed). `null` ends it. */
  previewTutorEdit(sceneId: string, id: string, edit: TutorEdit | null) {
    this.preview = edit ? { sceneId, id, edit } : null;
    this.version++;
    for (const l of this.listeners) l();
  }

  /** Moves/recolours a tutor element (one undoable step); `null` restores it. */
  setTutorEdit(sceneId: string, id: string, edit: TutorEdit | null, description: string) {
    this.preview = null;
    const prev = this.getTutorEdits(sceneId, false);
    const next: TutorEdits = { ...prev };
    if (edit && (edit.dx || edit.dy || edit.color || (edit.rotate ?? 0) % 360)) next[id] = edit;
    else delete next[id];
    this.pushUndo(sceneId);
    this.commit(sceneId, this.get(sceneId), next, description);
  }

  /** Puts every tutor element back where the tutor drew it. */
  resetTutorEdits(sceneId: string) {
    if (Object.keys(this.getTutorEdits(sceneId, false)).length === 0) return;
    this.pushUndo(sceneId);
    this.commit(sceneId, this.get(sceneId), NO_EDITS, "put the tutor's drawing back as it was");
  }

  canUndo(sceneId: string): boolean {
    return (this.undoStack.get(sceneId)?.length ?? 0) > 0;
  }

  undo(sceneId: string) {
    const stack = this.undoStack.get(sceneId);
    const prev = stack?.pop();
    if (!prev) return;
    this.preview = null;
    this.commit(sceneId, prev.shapes, prev.tutor, 'undid their last change');
  }

  /** The board the student changed most recently. */
  lastEditedSceneId(): string | null {
    return this.edits.length ? this.edits[this.edits.length - 1].sceneId : null;
  }

  /** Recent edits on one board, oldest first. */
  recentEdits(sceneId: string, n = 5): SketchEdit[] {
    return this.edits.filter((e) => e.sceneId === sceneId).slice(-n);
  }

  /** The student asks the tutor about their drawing ("is this right?"). */
  ask(sceneId: string, question: string) {
    for (const l of this.askListeners) l({ sceneId, question });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onEdit(listener: (e: SketchEdit) => void): () => void {
    this.editListeners.add(listener);
    return () => this.editListeners.delete(listener);
  }

  /** The tutor plays a motion on the student's own shapes (the board draws it). */
  playMotion(sceneId: string, spec: StudentMotionSpec) {
    this.lastMotion.set(sceneId, spec);
    this.planning.delete(sceneId);
    this.version++;
    for (const l of this.listeners) l();
    for (const l of this.motionListeners) l({ sceneId, spec });
  }

  /** The tutor is planning a scene on this board (shown so the wait is not silent). */
  setPlanning(sceneId: string, what: string | null) {
    if (what) this.planning.set(sceneId, what);
    else this.planning.delete(sceneId);
    this.version++;
    for (const l of this.listeners) l();
  }

  getPlanning(sceneId: string): string | null {
    return this.planning.get(sceneId) ?? null;
  }

  /** Last scene played on this board (for "Play again"). */
  getLastMotion(sceneId: string): StudentMotionSpec | null {
    return this.lastMotion.get(sceneId) ?? null;
  }

  onMotion(listener: (m: { sceneId: string; spec: StudentMotionSpec }) => void): () => void {
    this.motionListeners.add(listener);
    return () => this.motionListeners.delete(listener);
  }

  onAsk(listener: (a: SketchAsk) => void): () => void {
    this.askListeners.add(listener);
    return () => this.askListeners.delete(listener);
  }

  /** Every board's drawing and tutor edits, for saving a session. */
  exportAll(): Record<string, { shapes: StudentShape[]; tutor: TutorEdits }> {
    const out: Record<string, { shapes: StudentShape[]; tutor: TutorEdits }> = {};
    const ids = new Set([...this.shapes.keys(), ...this.tutor.keys()]);
    for (const id of ids) {
      const shapes = this.get(id);
      const tutor = this.getTutorEdits(id, false);
      if (shapes.length === 0 && Object.keys(tutor).length === 0) continue;
      out[id] = { shapes, tutor };
    }
    return out;
  }

  /** Replaces everything with a saved session's drawings (no undo history). */
  importAll(saved: Record<string, { shapes: StudentShape[]; tutor: TutorEdits }>) {
    this.clearAll();
    for (const [id, s] of Object.entries(saved)) {
      if (Array.isArray(s.shapes) && s.shapes.length > 0) this.shapes.set(id, s.shapes);
      if (s.tutor && Object.keys(s.tutor).length > 0) this.tutor.set(id, s.tutor);
    }
    this.version++;
    for (const l of this.listeners) l();
  }

  clearAll() {
    this.shapes.clear();
    this.tutor.clear();
    this.preview = null;
    this.undoStack.clear();
    this.edits = [];
    this.planning.clear();
    this.lastMotion.clear();
    this.version++;
    for (const l of this.listeners) l();
  }

  private pushUndo(sceneId: string) {
    const stack = this.undoStack.get(sceneId) ?? [];
    stack.push({ shapes: this.get(sceneId), tutor: this.getTutorEdits(sceneId, false) });
    if (stack.length > MAX_UNDO) stack.shift();
    this.undoStack.set(sceneId, stack);
  }

  private commit(sceneId: string, next: StudentShape[], tutor: TutorEdits, description: string) {
    this.shapes.set(sceneId, next);
    this.tutor.set(sceneId, tutor);
    this.version++;
    const edit = { sceneId, description, at: Date.now() };
    this.edits.push(edit);
    if (this.edits.length > MAX_EDITS) this.edits.shift();
    for (const l of this.listeners) l();
    for (const l of this.editListeners) l(edit);
  }
}

export const studentSketchStore = new StudentSketchStore();

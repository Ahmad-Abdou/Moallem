import React, { useEffect, useState } from 'react';
import type { BoardAttentionItem, VisualBoardScene } from '../shared/types';
import { lastWhiteboardHitBoxes } from './DrawCommandEngine';

// Inline colours (not CSS) so the outlines survive into the board snapshot.
const MARK = '#FBBF24';
const MARK_FILL = 'rgba(251, 191, 36, 0.10)';

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Numbered outlines over the parts of the board the student selected or
 * circled. They let clicks through, are drawn into the board image the tutor
 * sees, and the tutor also gets the same parts as text with the next question.
 */
export const AttentionMarks: React.FC<{
  scene: VisualBoardScene;
  items: BoardAttentionItem[];
  stageRef: React.RefObject<HTMLDivElement | null>;
}> = ({ scene, items, stageRef }) => {
  const [stage, setStage] = useState<{ w: number; h: number; surf: Box } | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || items.length === 0) return;
    const measure = () => {
      const sr = el.getBoundingClientRect();
      const surfEl =
        el.querySelector('[data-testid="chalk-scene-svg"]') ??
        Array.from(el.querySelectorAll('canvas'))
          .filter((c) => !c.closest('[data-annotation-overlay]'))
          .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ??
        el;
      const r = surfEl.getBoundingClientRect();
      setStage({ w: sr.width, h: sr.height, surf: { left: r.left - sr.left, top: r.top - sr.top, width: r.width, height: r.height } });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stageRef, items.length]);

  if (!stage || items.length === 0 || stage.w === 0) return null;

  const VW = scene.kind === 'whiteboard' && scene.width > 0 ? scene.width : 960;
  const VH = scene.kind === 'whiteboard' && scene.height > 0 ? scene.height : 540;
  const { surf } = stage;
  // Stage fractions (circled areas, chalk clicks) → board units.
  const bx = (fx: number) => ((fx * stage.w - surf.left) / surf.width) * VW;
  const by = (fy: number) => ((fy * stage.h - surf.top) / surf.height) * VH;
  const unit = surf.width / VW || 1;
  const pad = 8 / unit;

  const shapes = items.map((it, i) => {
    const n = i + 1;
    if (it.kind === 'circle' && it.regionNorm) {
      const r = it.regionNorm;
      const x0 = bx(r.x), y0 = by(r.y), x1 = bx(r.x + r.w), y1 = by(r.y + r.h);
      return { key: it.id, n, ellipse: { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: (x1 - x0) / 2 + pad, ry: (y1 - y0) / 2 + pad }, tag: [x0, y0] as const };
    }
    const boxes = (lastWhiteboardHitBoxes.get(scene.id) ?? []).filter((h) => h.id === it.elementId);
    if (boxes.length) {
      const x0 = Math.min(...boxes.map((b) => b.x)) - pad;
      const y0 = Math.min(...boxes.map((b) => b.y)) - pad;
      const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + pad;
      const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + pad;
      return { key: it.id, n, rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, tag: [x0, y0] as const };
    }
    // No box known (chalk board): a ring where the student clicked.
    const cx = bx(it.xNorm ?? 0.5), cy = by(it.yNorm ?? 0.5);
    const rr = 26 / unit;
    return { key: it.id, n, ellipse: { cx, cy, rx: rr, ry: rr }, tag: [cx - rr, cy - rr] as const };
  });

  const tagR = 10 / unit;
  return (
    <svg
      className="attention-marks"
      data-snapshot-layer="top"
      viewBox={`0 0 ${VW} ${VH}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{ left: surf.left, top: surf.top, width: surf.width, height: surf.height }}
    >
      {shapes.map((s) => (
        <g key={s.key}>
          {'rect' in s && s.rect ? (
            <rect x={s.rect.x} y={s.rect.y} width={s.rect.w} height={s.rect.h} rx={8 / unit} fill={MARK_FILL} stroke={MARK} strokeWidth={2 / unit} strokeDasharray={`${6 / unit} ${4 / unit}`} />
          ) : 'ellipse' in s && s.ellipse ? (
            <ellipse {...s.ellipse} fill={MARK_FILL} stroke={MARK} strokeWidth={2 / unit} strokeDasharray={`${6 / unit} ${4 / unit}`} />
          ) : null}
          <circle cx={s.tag[0]} cy={s.tag[1]} r={tagR} fill={MARK} />
          <text x={s.tag[0]} y={s.tag[1]} fontSize={12 / unit} fontWeight={700} fontFamily="Inter, sans-serif" fill="#111827" dy="0.35em" textAnchor="middle">
            {s.n}
          </text>
        </g>
      ))}
    </svg>
  );
};

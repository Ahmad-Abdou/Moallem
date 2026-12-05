import React, { useEffect, useRef, useState } from 'react';
import type { StudentPointEvent } from '../shared/types';
import { captureBoardSnapshot } from './captureSnapshot';

export interface AnnotationOverlayProps {
  active: boolean;
  sceneId: string;
  boardContainerRef: React.RefObject<HTMLDivElement | null>;
  onCompleteAnnotation: (ev: StudentPointEvent) => void;
  onCancel?: () => void;
}

interface StrokePoint {
  x: number;
  y: number;
}

function findTargetElementAtPoint(
  container: HTMLElement | null,
  clientX: number,
  clientY: number,
): { elementId: string; elementLabel: string } {
  if (!container) {
    return { elementId: 'board', elementLabel: 'Circled Board Area' };
  }

  const candidates = Array.from(
    container.querySelectorAll<HTMLElement | SVGElement>('[data-board-id]'),
  );

  let best: { id: string; label: string; area: number } | null = null;
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    if (
      clientX >= r.left &&
      clientX <= r.right &&
      clientY >= r.top &&
      clientY <= r.bottom
    ) {
      const id = el.getAttribute('data-board-id');
      if (!id) continue;
      const area = r.width * r.height;
      // Prefer the innermost (smallest area) matching board element
      if (!best || area < best.area) {
        best = {
          id,
          label: el.getAttribute('data-board-label') || id,
          area,
        };
      }
    }
  }

  if (best) {
    return { elementId: best.id, elementLabel: best.label };
  }
  return { elementId: 'board', elementLabel: 'Circled Board Area' };
}

export const AnnotationOverlay: React.FC<AnnotationOverlayProps> = ({
  active,
  sceneId,
  boardContainerRef,
  onCompleteAnnotation,
  onCancel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointsRef = useRef<StrokePoint[]>([]);
  const drawingRef = useRef(false);
  const [capturing, setCapturing] = useState(false);

  // Resize canvas to match board container
  useEffect(() => {
    if (!active) return;
    const syncSize = () => {
      const canvas = canvasRef.current;
      const container = boardContainerRef.current;
      if (!canvas || !container) return;
      const rect = container.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width));
      canvas.height = Math.max(1, Math.round(rect.height));
    };
    syncSize();
    window.addEventListener('resize', syncSize);
    return () => window.removeEventListener('resize', syncSize);
  }, [active, boardContainerRef]);

  if (!active) return null;

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  };

  const getLocalPos = (ev: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const rect = ev.currentTarget.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
    };
  };

  const redrawStroke = (pts: StrokePoint[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (pts.length === 0) return;

    ctx.save();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(245, 158, 11, 0.55)';
    ctx.shadowBlur = 8;

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
  };

  const handlePointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (capturing) return;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    drawingRef.current = true;
    const pt = getLocalPos(ev);
    pointsRef.current = [pt];
    redrawStroke(pointsRef.current);
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const pt = getLocalPos(ev);
    pointsRef.current.push(pt);
    redrawStroke(pointsRef.current);
  };

  const finishStroke = async (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore if capture already released
    }

    const pts = pointsRef.current;
    if (pts.length < 2) {
      clearCanvas();
      pointsRef.current = [];
      return;
    }

    setCapturing(true);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const centerLocalX = (minX + maxX) / 2;
    const centerLocalY = (minY + maxY) / 2;
    const container = boardContainerRef.current;
    const rect = container?.getBoundingClientRect();

    const clientX = rect ? rect.left + centerLocalX : ev.clientX;
    const clientY = rect ? rect.top + centerLocalY : ev.clientY;
    const target = findTargetElementAtPoint(container, clientX, clientY);

    const xNorm =
      rect && rect.width > 0
        ? Number(Math.max(0, Math.min(1, centerLocalX / rect.width)).toFixed(3))
        : undefined;
    const yNorm =
      rect && rect.height > 0
        ? Number(Math.max(0, Math.min(1, centerLocalY / rect.height)).toFixed(3))
        : undefined;

    const annotationDataUrl = await captureBoardSnapshot(container, canvasRef.current);

    clearCanvas();
    pointsRef.current = [];
    setCapturing(false);

    onCompleteAnnotation({
      sceneId,
      elementId: target.elementId,
      elementLabel: target.elementLabel,
      note: `Student circled "${target.elementLabel}" on the board`,
      xNorm,
      yNorm,
      regionNorm:
        rect && rect.width > 0 && rect.height > 0
          ? {
              x: Math.max(0, minX / rect.width),
              y: Math.max(0, minY / rect.height),
              w: Math.min(1, (maxX - minX) / rect.width),
              h: Math.min(1, (maxY - minY) / rect.height),
            }
          : undefined,
      annotationDataUrl: annotationDataUrl ?? undefined,
    });
  };

  return (
    <div
      data-annotation-overlay="true"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 25,
        background: 'rgba(15, 23, 42, 0.14)',
      }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          cursor: 'crosshair',
          touchAction: 'none',
        }}
      />

      <div
        style={{
          position: 'absolute',
          top: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 10,
          padding: '6px 14px',
          borderRadius: 999,
          background: 'rgba(11, 17, 32, 0.94)',
          border: '1px solid rgba(245, 158, 11, 0.55)',
          color: '#FEF3C7',
          fontSize: 12.5,
          fontWeight: 500,
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)',
          pointerEvents: 'auto',
        }}
      >
        <span>
          {capturing
            ? 'Capturing snapshot…'
            : 'Circle the parts you want the tutor to look at, then ask'}
        </span>
        {onCancel && !capturing && (
          <button
            type="button"
            onClick={() => {
              clearCanvas();
              onCancel();
            }}
            style={{
              background: 'rgba(255, 255, 255, 0.08)',
              border: '1px solid rgba(255, 255, 255, 0.16)',
              color: '#E2E8F0',
              borderRadius: 999,
              padding: '2px 9px',
              fontSize: 11.5,
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
};

import React, { useEffect, useRef } from 'react';

export interface LiveSketchCanvasProps {
  topic?: string;
  message?: string;
  progress?: number;
  parts?: string[];
}

export const LiveSketchCanvas: React.FC<LiveSketchCanvasProps> = ({
  topic,
  message,
  progress = 12,
  parts = [],
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stateRef = useRef({
    topic: topic || 'Visual Board',
    message: message || 'Sketching live…',
    progress,
    parts,
  });

  stateRef.current = {
    topic: topic || 'Visual Board',
    message: message || 'Sketching live…',
    progress,
    parts,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let displayPct = Math.max(8, stateRef.current.progress);
    const startTs = performance.now();

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(320, Math.round(rect.width));
      const h = Math.max(260, Math.round(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
    };

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(wrap);
    resize();

    const drawPartialPolyline = (
      pts: [number, number][],
      t: number,
      stroke: string,
      width: number,
    ): [number, number] | null => {
      if (t <= 0 || pts.length < 2) return null;
      const clamped = Math.max(0, Math.min(1, t));
      const segLens: number[] = [];
      let total = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
        segLens.push(d);
        total += d;
      }
      if (total <= 0) return pts[0];

      let target = clamped * total;
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);

      let tip: [number, number] = pts[pts.length - 1];
      for (let i = 0; i < segLens.length; i++) {
        const seg = segLens[i];
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[i + 1];
        if (target >= seg) {
          ctx.lineTo(x1, y1);
          target -= seg;
          tip = [x1, y1];
        } else {
          const r = seg > 0 ? target / seg : 0;
          const xt = x0 + (x1 - x0) * r;
          const yt = y0 + (y1 - y0) * r;
          ctx.lineTo(xt, yt);
          tip = [xt, yt];
          break;
        }
      }
      ctx.stroke();
      ctx.restore();
      return tip;
    };

    const drawPartialArc = (
      x0: number,
      y0: number,
      cx: number,
      cy: number,
      x1: number,
      y1: number,
      t: number,
      stroke: string,
    ): [number, number] | null => {
      if (t <= 0) return null;
      const uMax = Math.max(0, Math.min(1, t));
      const steps = 28;
      const count = Math.max(1, Math.floor(steps * uMax));
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      let tip: [number, number] = [x0, y0];
      for (let i = 0; i <= count; i++) {
        const uu = (i / count) * uMax;
        const inv = 1 - uu;
        const x = inv * inv * x0 + 2 * inv * uu * cx + uu * uu * x1;
        const y = inv * inv * y0 + 2 * inv * uu * cy + uu * uu * y1;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        tip = [x, y];
      }
      ctx.stroke();
      ctx.restore();
      return tip;
    };

    const render = (now: number) => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(320, rect.width);
      const h = Math.max(260, rect.height);
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      const cur = stateRef.current;
      displayPct += (cur.progress - displayPct) * (reducedMotion ? 1 : 0.14);
      const elapsedSec = (now - startTs) / 1000;
      const norm = Math.max(0.08, Math.min(1, displayPct / 100));

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2 - 26;
      const bw = Math.min(480, w * 0.72);
      const bh = Math.min(230, h * 0.45);
      const left = cx - bw / 2;
      const top = cy - bh / 2;

      let activeStylus: [number, number] | null = null;

      // 1. Blueprint frame drawing progressively
      const frameTip = drawPartialPolyline(
        [
          [left, top + 16],
          [left, top],
          [left + bw, top],
          [left + bw, top + bh],
          [left, top + bh],
          [left, top + 16],
        ],
        Math.min(1, norm * 1.45),
        'rgba(56, 189, 248, 0.35)',
        1.6,
      );
      if (norm * 1.45 < 1 && frameTip) activeStylus = frameTip;

      // 2. Three schematic nodes + curved chalk paths connecting them
      const n1: [number, number] = [left + bw * 0.18, cy];
      const n2: [number, number] = [cx, cy - bh * 0.16];
      const n3: [number, number] = [left + bw * 0.82, cy];

      const arc1Prog = Math.max(0, Math.min(1, (norm - 0.12) * 2.2));
      const arc2Prog = Math.max(0, Math.min(1, (norm - 0.38) * 2.2));
      const returnArcProg = Math.max(0, Math.min(1, (norm - 0.62) * 2.6));

      const t1 = drawPartialArc(
        n1[0],
        n1[1],
        (n1[0] + n2[0]) / 2,
        n1[1] - 46,
        n2[0],
        n2[1],
        arc1Prog,
        'rgba(56, 189, 248, 0.78)',
      );
      if (arc1Prog > 0 && arc1Prog < 1 && t1) activeStylus = t1;

      const t2 = drawPartialArc(
        n2[0],
        n2[1],
        (n2[0] + n3[0]) / 2,
        n3[1] - 46,
        n3[0],
        n3[1],
        arc2Prog,
        'rgba(52, 211, 153, 0.78)',
      );
      if (arc2Prog > 0 && arc2Prog < 1 && t2) activeStylus = t2;

      const t3 = drawPartialArc(
        n3[0],
        n3[1],
        cx,
        cy + bh * 0.32,
        n1[0],
        n1[1],
        returnArcProg,
        'rgba(245, 158, 11, 0.65)',
      );
      if (returnArcProg > 0 && returnArcProg < 1 && t3) activeStylus = t3;

      const nodeSpecs: { pos: [number, number]; color: string; threshold: number; label: string }[] =
        [
          { pos: n1, color: '#38BDF8', threshold: 0.1, label: cur.parts[0] || 'Part 1' },
          { pos: n2, color: '#F59E0B', threshold: 0.3, label: cur.parts[1] || 'Part 2' },
          { pos: n3, color: '#34D399', threshold: 0.52, label: cur.parts[2] || 'Part 3' },
        ];

      nodeSpecs.forEach((n, idx) => {
        const reveal = Math.max(0, Math.min(1, (norm - n.threshold) * 4));
        if (reveal <= 0) return;
        const pulse = reducedMotion ? 1 : 1 + 0.08 * Math.sin(elapsedSec * 3.5 + idx);
        ctx.save();
        ctx.globalAlpha = reveal;
        ctx.beginPath();
        ctx.arc(n.pos[0], n.pos[1], 18 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.fill();
        ctx.strokeStyle = n.color;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(n.pos[0], n.pos[1], 5.5, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();

        ctx.font = '600 12px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#E2E8F0';
        ctx.textAlign = 'center';
        const shortLabel = n.label.length > 18 ? `${n.label.slice(0, 17)}…` : n.label;
        ctx.fillText(shortLabel, n.pos[0], n.pos[1] + 34);
        ctx.restore();
      });

      // Moving energy dot along completed loop
      if (!reducedMotion && norm > 0.25) {
        const loopT = (elapsedSec * 0.55) % 1;
        const u = loopT * 2;
        let px: number;
        let py: number;
        if (u < 1) {
          const inv = 1 - u;
          px = inv * inv * n1[0] + 2 * inv * u * ((n1[0] + n2[0]) / 2) + u * u * n2[0];
          py = inv * inv * n1[1] + 2 * inv * u * (n1[1] - 46) + u * u * n2[1];
        } else {
          const v = u - 1;
          const inv = 1 - v;
          px = inv * inv * n2[0] + 2 * inv * v * ((n2[0] + n3[0]) / 2) + v * v * n3[0];
          py = inv * inv * n2[1] + 2 * inv * v * (n3[1] - 46) + v * v * n3[1];
        }
        ctx.save();
        ctx.beginPath();
        ctx.arc(px, py, 7, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, py, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = '#38BDF8';
        ctx.fill();
        ctx.restore();
      }

      // Active chalk stylus glow
      if (!reducedMotion) {
        const sx = activeStylus
          ? activeStylus[0]
          : cx + Math.cos(elapsedSec * 2.2) * (bw * 0.24);
        const sy = activeStylus ? activeStylus[1] : cy + Math.sin(elapsedSec * 3.1) * 16;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, 13, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.26)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx, sy, 4.8, 0, Math.PI * 2);
        ctx.fillStyle = '#FBBF24';
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();

      if (!reducedMotion) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, []);

  const pct = Math.max(0, Math.min(100, Math.round(progress)));

  return (
    <div
      ref={wrapRef}
      role="status"
      aria-live="polite"
      style={{
        position: 'relative',
        flex: 1,
        width: '100%',
        height: '100%',
        minHeight: 320,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        alignItems: 'center',
        padding: '24px 20px',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />

      {/* Compact live sketching status HUD below the blueprint canvas */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          width: '100%',
          maxWidth: 460,
          padding: '14px 18px',
          borderRadius: 12,
          background: 'rgba(11, 17, 32, 0.92)',
          border: '1px solid #1E293B',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: '#F1F5F9',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {message || (topic ? `Sketching ${topic}…` : 'Sketching live…')}
          </span>
          <span
            style={{
              fontSize: 14,
              fontWeight: 700,
              color: '#38BDF8',
              fontVariantNumeric: 'tabular-nums',
              flexShrink: 0,
            }}
          >
            {pct}%
          </span>
        </div>

        <div
          style={{
            width: '100%',
            height: 6,
            borderRadius: 999,
            background: '#1E293B',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              borderRadius: 999,
              background: '#38BDF8',
              transition: 'width 260ms cubic-bezier(0.23, 1, 0.32, 1)',
            }}
          />
        </div>

        {parts.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
            }}
          >
            {parts.slice(0, 6).map((part) => (
              <span
                key={part}
                style={{
                  fontSize: 11.5,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(56, 189, 248, 0.12)',
                  border: '1px solid rgba(56, 189, 248, 0.3)',
                  color: '#BAE6FD',
                }}
              >
                {part}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

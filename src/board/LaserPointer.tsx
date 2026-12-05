import React, { useCallback, useEffect, useState } from 'react';
import type { AccentColor, SpotlightState } from '../shared/types';

export interface LaserPointerProps {
  spotlight: SpotlightState;
  containerRef: React.RefObject<HTMLDivElement | null>;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  activeKey?: string;
}

interface MeasuredBox {
  left: number;
  top: number;
  width: number;
  height: number;
  containerWidth: number;
  containerHeight: number;
}

const SPOTLIGHT_COLORS: Record<AccentColor, { main: string; glow: string; bg: string }> = {
  amber: {
    main: '#F59E0B',
    glow: 'rgba(245, 158, 11, 0.42)',
    bg: 'rgba(245, 158, 11, 0.08)',
  },
  sky: {
    main: '#38BDF8',
    glow: 'rgba(56, 189, 248, 0.42)',
    bg: 'rgba(56, 189, 248, 0.08)',
  },
  emerald: {
    main: '#34D399',
    glow: 'rgba(52, 211, 153, 0.42)',
    bg: 'rgba(52, 211, 153, 0.08)',
  },
  rose: {
    main: '#FB7185',
    glow: 'rgba(251, 113, 133, 0.42)',
    bg: 'rgba(251, 113, 133, 0.08)',
  },
};

export const LaserPointer: React.FC<LaserPointerProps> = ({
  spotlight,
  containerRef,
  scrollContainerRef,
  activeKey,
}) => {
  const [box, setBox] = useState<MeasuredBox | null>(null);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container || !spotlight?.elementId) {
      setBox(null);
      return;
    }

    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(spotlight.elementId)
        : spotlight.elementId.replace(/"/g, '\\"');

    const target = container.querySelector<HTMLElement | SVGElement>(
      `[data-board-id="${escaped}"]`,
    );

    if (!target) {
      setBox(null);
      return;
    }

    const cRect = container.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    if (tRect.width <= 0 || tRect.height <= 0 || cRect.width <= 0 || cRect.height <= 0) {
      setBox(null);
      return;
    }

    const pad = 6;
    setBox({
      left: tRect.left - cRect.left - pad,
      top: tRect.top - cRect.top - pad,
      width: tRect.width + pad * 2,
      height: tRect.height + pad * 2,
      containerWidth: cRect.width,
      containerHeight: cRect.height,
    });
  }, [containerRef, spotlight]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(measure);
    const timer = window.setTimeout(measure, 120);

    const container = containerRef.current;
    const scroller = scrollContainerRef?.current;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && container) {
      ro = new ResizeObserver(measure);
      ro.observe(container);
    }

    window.addEventListener('resize', measure);
    scroller?.addEventListener('scroll', measure, { passive: true });

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      scroller?.removeEventListener('scroll', measure);
    };
  }, [measure, activeKey, containerRef, scrollContainerRef]);

  if (!spotlight || !box) return null;

  const palette = SPOTLIGHT_COLORS[spotlight.color ?? 'amber'] ?? SPOTLIGHT_COLORS.amber;
  const styleKind = spotlight.style || 'ring';

  // Position note callout cleanly within container bounds
  const noteMaxWidth = 240;
  const centerX = box.left + box.width / 2;
  const clampedNoteLeft = Math.max(
    12,
    Math.min(box.containerWidth - noteMaxWidth - 12, centerX - noteMaxWidth / 2),
  );
  const placeAbove = box.top > 68 && box.top + box.height + 54 > box.containerHeight;
  const noteTop = placeAbove
    ? Math.max(10, box.top - 42)
    : Math.min(box.containerHeight - 44, box.top + box.height + 10);

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
        zIndex: 18,
      }}
    >
      <style>{`
        @keyframes tutorLaserPulse {
          0% { transform: scale(0.98); opacity: 0.9; }
          50% { transform: scale(1.03); opacity: 0.45; }
          100% { transform: scale(0.98); opacity: 0.9; }
        }
        @keyframes tutorDotBeacon {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.28); }
        }
      `}</style>

      {/* Target Highlight Ring / Box / Pulse / Arrow */}
      <div
        style={{
          position: 'absolute',
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
          borderRadius: styleKind === 'box' ? 10 : 14,
          border:
            styleKind === 'box'
              ? `2px dashed ${palette.main}`
              : `2px solid ${palette.main}`,
          background: palette.bg,
          boxShadow: `0 0 22px ${palette.glow}`,
          transition:
            'left 260ms cubic-bezier(0.22, 1, 0.36, 1), top 260ms cubic-bezier(0.22, 1, 0.36, 1), width 260ms cubic-bezier(0.22, 1, 0.36, 1), height 260ms cubic-bezier(0.22, 1, 0.36, 1)',
          animation:
            styleKind === 'pulse' ? 'tutorLaserPulse 1.5s ease-in-out infinite' : undefined,
        }}
      >
        {/* Warm laser dot */}
        <div
          style={{
            position: 'absolute',
            top: -6,
            right: -6,
            width: 12,
            height: 12,
            borderRadius: '50%',
            background: palette.main,
            border: '2px solid #0F172A',
            boxShadow: `0 0 14px ${palette.main}`,
            animation: 'tutorDotBeacon 1.2s ease-in-out infinite',
          }}
        />

        {/* Directional Arrow badge when style === 'arrow' */}
        {styleKind === 'arrow' && (
          <svg
            data-snapshot-skip="true"
            width="28"
            height="28"
            viewBox="0 0 28 28"
            style={{
              position: 'absolute',
              top: -26,
              left: 10,
              filter: `drop-shadow(0 0 6px ${palette.glow})`,
            }}
          >
            <path
              d="M4 4 L21 21 M21 21 L21 11 M21 21 L11 21"
              fill="none"
              stroke={palette.main}
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>

      {/* Note Callout Pill */}
      {spotlight.note && (
        <div
          style={{
            position: 'absolute',
            left: clampedNoteLeft,
            top: noteTop,
            maxWidth: noteMaxWidth,
            padding: '6px 12px',
            borderRadius: 9,
            background: 'rgba(15, 23, 42, 0.96)',
            border: `1px solid ${palette.main}`,
            boxShadow: `0 10px 24px rgba(0, 0, 0, 0.55), 0 0 14px ${palette.glow}`,
            color: '#F8FAFC',
            fontSize: 12.5,
            fontWeight: 500,
            lineHeight: 1.35,
            transition: 'left 260ms ease, top 260ms ease',
          }}
        >
          {spotlight.note}
        </div>
      )}
    </div>
  );
};

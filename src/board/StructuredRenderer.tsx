import React, { useMemo } from 'react';
import katex from 'katex';
import type {
  StructuredVisualScene,
  StudentPointEvent,
  VisualElement,
} from '../shared/types';
import { DiagramView, PlotView, getAccent } from './DiagramPrimitives';

export interface StructuredRendererProps {
  scene: StructuredVisualScene;
  currentStepId: string;
  params: Record<string, number>;
  paused?: boolean;
  replayKey?: number;
  boardContainerRef: React.RefObject<HTMLDivElement | null>;
  onStudentPoint: (ev: StudentPointEvent) => void;
}

function computeNormPoint(
  ev: React.MouseEvent,
  container: HTMLElement | null,
): { xNorm?: number; yNorm?: number } {
  if (!container) return {};
  const rect = container.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return {};
  return {
    xNorm: Number(Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)).toFixed(3)),
    yNorm: Number(Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height)).toFixed(3)),
  };
}

function computeElementGridSpans(elements: VisualElement[]): number[] {
  const baseSpans = elements.map((el) => {
    if (elements.length === 1) return 12;
    if (el.type === 'diagram' || el.type === 'plot') return 12;
    if (el.type === 'cards' && el.columns === 3) return 12;
    if (el.type === 'code' && elements.length > 2) return 12;
    return 6;
  });

  // Avoid orphan half-width cards (e.g. a span-6 equation above a span-12 diagram)
  const resolved = [...baseSpans];
  let rowCol = 0;
  for (let i = 0; i < resolved.length; i++) {
    const span = resolved[i];
    if (span === 12) {
      rowCol = 0;
      continue;
    }
    if (rowCol === 0) {
      const next = resolved[i + 1];
      if (next === undefined || next === 12) {
        resolved[i] = 12;
        rowCol = 0;
      } else {
        rowCol = 6;
      }
    } else {
      rowCol = 0;
    }
  }
  return resolved;
}

const EquationElement: React.FC<{
  el: Extract<VisualElement, { type: 'equation' }>;
  onPoint: (id: string, label: string, ev: React.MouseEvent) => void;
}> = ({ el, onPoint }) => {
  const html = useMemo(() => {
    try {
      return katex.renderToString(el.latex, {
        displayMode: true,
        throwOnError: false,
        strict: false,
      });
    } catch {
      return el.latex;
    }
  }, [el.latex]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <style>{`
        .tutor-equation-katex .katex-display {
          margin: 0;
          max-width: 100%;
        }
        .tutor-equation-katex .katex {
          font-size: 1.05em;
        }
      `}</style>
      <div
        className="tutor-equation-katex"
        data-snapshot-text="true"
        style={{
          padding: '16px 20px',
          borderRadius: 10,
          background: '#0B1222',
          border: '1px solid #1E293B',
          maxWidth: '100%',
          overflowX: 'auto',
          color: '#F8FAFC',
          fontSize: 'clamp(0.95rem, 1.45vw, 1.2rem)',
          textAlign: 'center',
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {(el.focusSymbol || el.caption) && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          {el.caption ? (
            <span
              data-snapshot-text="true"
              style={{ fontSize: 13, color: '#CBD5E1', lineHeight: 1.45 }}
            >
              {el.caption}
            </span>
          ) : (
            <span />
          )}

          {el.focusSymbol && (
            <button
              type="button"
              data-board-id={el.focusSymbol}
              data-board-label={`Symbol ${el.focusSymbol}`}
              onClick={(ev) => {
                ev.stopPropagation();
                onPoint(el.focusSymbol!, `Symbol ${el.focusSymbol}`, ev);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 999,
                background: 'rgba(245, 158, 11, 0.14)',
                border: '1px solid rgba(245, 158, 11, 0.45)',
                color: '#FCD34D',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: '#F59E0B',
                }}
              />
              <span>Focus: {el.focusSymbol}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const CodeElement: React.FC<{
  el: Extract<VisualElement, { type: 'code' }>;
}> = ({ el }) => {
  const activeSet = useMemo(() => new Set(el.activeLines ?? []), [el.activeLines]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          borderRadius: 10,
          background: '#090F1D',
          border: '1px solid #1E293B',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '6px 12px',
            background: '#0E1729',
            borderBottom: '1px solid #1E293B',
            fontSize: 11.5,
            color: '#94A3B8',
          }}
        >
          <span>{el.language || 'code'}</span>
          {el.activeLines && el.activeLines.length > 0 && (
            <span style={{ color: '#38BDF8' }}>
              Active line{el.activeLines.length > 1 ? 's' : ''}: {el.activeLines.join(', ')}
            </span>
          )}
        </div>

        <div
          data-snapshot-text="true"
          style={{
            padding: '8px 0',
            overflowX: 'auto',
            fontFamily:
              "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: 12.5,
            lineHeight: 1.55,
          }}
        >
          {el.lines.map((line, idx) => {
            const lineNum = idx + 1;
            const isActive = activeSet.has(lineNum);
            return (
              <div
                key={lineNum}
                style={{
                  display: 'flex',
                  padding: '1px 12px',
                  background: isActive ? 'rgba(56, 189, 248, 0.13)' : 'transparent',
                  borderLeft: isActive ? '3px solid #38BDF8' : '3px solid transparent',
                }}
              >
                <span
                  style={{
                    width: 30,
                    flexShrink: 0,
                    textAlign: 'right',
                    paddingRight: 12,
                    color: isActive ? '#38BDF8' : '#475569',
                    userSelect: 'none',
                  }}
                >
                  {lineNum}
                </span>
                <span
                  style={{
                    whiteSpace: 'pre',
                    color: isActive ? '#F8FAFC' : '#CBD5E1',
                  }}
                >
                  {line || ' '}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {el.annotation && (
        <div
          data-snapshot-text="true"
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            background: 'rgba(56, 189, 248, 0.09)',
            border: '1px solid rgba(56, 189, 248, 0.3)',
            color: '#E0F2FE',
            fontSize: 12.5,
            lineHeight: 1.45,
          }}
        >
          {el.annotation}
        </div>
      )}
    </div>
  );
};

const BarsElement: React.FC<{
  el: Extract<VisualElement, { type: 'bars' }>;
  onPoint: (id: string, label: string, ev: React.MouseEvent) => void;
}> = ({ el, onPoint }) => {
  const allUnit = el.items.every((i) => i.value >= 0 && i.value <= 1);
  const fallbackMax = allUnit
    ? 1
    : Math.max(1, ...el.items.map((i) => Math.abs(i.value)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {el.items.map((item, idx) => {
        const maxVal = item.max && item.max > 0 ? item.max : fallbackMax;
        const pct = Math.max(0, Math.min(100, (item.value / maxVal) * 100));
        const palette = getAccent(item.color ?? (idx === 0 ? 'sky' : 'emerald'));
        const displayVal =
          maxVal === 1 && item.value <= 1
            ? `${(item.value * 100).toFixed(1)}%`
            : Number.isInteger(item.value)
              ? String(item.value)
              : item.value.toFixed(2);

        return (
          <div
            key={item.id}
            data-board-id={item.id}
            data-board-label={item.label}
            onClick={(ev) => {
              ev.stopPropagation();
              onPoint(item.id, item.label, ev);
            }}
            style={{
              padding: '8px 10px',
              borderRadius: 9,
              background: '#0B1222',
              border: '1px solid #1E293B',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div
              data-snapshot-text="true"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: 8,
                fontSize: 13,
              }}
            >
              <span style={{ color: '#F1F5F9', fontWeight: 600 }}>{item.label}</span>
              <span style={{ color: palette.muted, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {displayVal}
              </span>
            </div>

            <div
              style={{
                height: 8,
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
                  background: palette.stroke,
                  transition: 'width 260ms ease',
                }}
              />
            </div>

            {item.note && (
              <div style={{ fontSize: 11.5, color: '#94A3B8' }}>{item.note}</div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const CardsElement: React.FC<{
  el: Extract<VisualElement, { type: 'cards' }>;
  onPoint: (id: string, label: string, ev: React.MouseEvent) => void;
}> = ({ el, onPoint }) => {
  const cols = el.columns === 3 ? 3 : 2;
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gap: 10,
      }}
    >
      {el.items.map((item, idx) => {
        const palette = getAccent(item.accent ?? 'sky');
        const itemId = item.id || `${el.id}-card-${idx}`;
        return (
          <div
            key={itemId}
            data-board-id={itemId}
            data-board-label={item.title}
            onClick={(ev) => {
              ev.stopPropagation();
              onPoint(itemId, item.title, ev);
            }}
            style={{
              padding: '12px 13px',
              borderRadius: 10,
              background: '#0B1222',
              border: `1px solid ${palette.border}`,
              borderTop: `3px solid ${palette.stroke}`,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div
              data-snapshot-text="true"
              style={{ fontSize: 13.5, fontWeight: 600, color: palette.text }}
            >
              {item.title}
            </div>
            <div
              data-snapshot-text="true"
              style={{ fontSize: 12.5, color: '#CBD5E1', lineHeight: 1.5 }}
            >
              {item.body}
            </div>
          </div>
        );
      })}
    </div>
  );
};

const ImageElement: React.FC<{
  el: Extract<VisualElement, { type: 'image' }>;
}> = ({ el }) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {el.dataUrl ? (
        <img
          src={el.dataUrl}
          alt={el.caption || el.label || el.prompt}
          style={{
            width: '100%',
            maxHeight: 320,
            objectFit: 'contain',
            borderRadius: 10,
            background: '#0B1222',
            border: '1px solid #1E293B',
          }}
        />
      ) : (
        <div
          data-snapshot-text="true"
          style={{
            minHeight: 150,
            padding: 18,
            borderRadius: 10,
            background: '#0B1222',
            border: '1px dashed rgba(56, 189, 248, 0.35)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 8,
            color: '#94A3B8',
            fontSize: 12.5,
          }}
        >
          <span style={{ color: '#38BDF8', fontWeight: 600 }}>Illustration Sketch</span>
          <span style={{ maxWidth: 420, lineHeight: 1.45 }}>{el.prompt}</span>
        </div>
      )}

      {el.caption && (
        <div data-snapshot-text="true" style={{ fontSize: 12.5, color: '#CBD5E1' }}>
          {el.caption}
        </div>
      )}
    </div>
  );
};

export const StructuredRenderer: React.FC<StructuredRendererProps> = ({
  scene,
  currentStepId,
  params,
  paused = false,
  replayKey = 0,
  boardContainerRef,
  onStudentPoint,
}) => {
  const activeStep =
    scene.steps.find((s) => s.id === currentStepId) ?? scene.steps[0];

  const handlePoint = (elementId: string, elementLabel: string, ev: React.MouseEvent) => {
    const coords = computeNormPoint(ev, boardContainerRef.current);
    onStudentPoint({
      sceneId: scene.id,
      elementId,
      elementLabel,
      ...coords,
    });
  };

  if (!activeStep) {
    return (
      <div style={{ padding: 28, color: '#94A3B8', fontSize: 14 }}>
        This board scene has no steps yet.
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        padding: '18px 20px 24px',
      }}
    >
      {/* Active Step Banner */}
      {(activeStep.label || activeStep.caption) && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            paddingBottom: 8,
            borderBottom: '1px solid rgba(30, 41, 59, 0.9)',
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 600, color: '#F8FAFC' }}>
            {activeStep.label}
          </div>
          {activeStep.caption && (
            <div style={{ fontSize: 13, color: '#94A3B8', lineHeight: 1.45 }}>
              {activeStep.caption}
            </div>
          )}
        </div>
      )}

      {/* 12-column responsive board grid */}
      <style>{`
        .tutor-board-card-enter {
          opacity: 0;
          animation: tutorBoardCardIn 320ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
        }
        @keyframes tutorBoardCardIn {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @media (prefers-reduced-motion: reduce) {
          .tutor-board-card-enter {
            animation: none !important;
            opacity: 1 !important;
          }
        }
      `}</style>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
          gap: 14,
        }}
      >
        {(() => {
          const spans = computeElementGridSpans(activeStep.elements);
          return activeStep.elements.map((el, idx) => {
            const span = spans[idx] ?? 12;
            const elementLabel = el.label || el.id;

            return (
            <section
              key={`${scene.id}:${activeStep.id}:${replayKey}:${el.id}`}
              data-board-id={el.id}
              data-board-label={elementLabel}
              data-board-card="true"
              className="tutor-board-card-enter"
              onClick={(ev) => handlePoint(el.id, elementLabel, ev)}
              style={{
                gridColumn: `span ${span} / span ${span}`,
                background: 'rgba(22, 32, 51, 0.9)',
                border: '1px solid #1E293B',
                borderRadius: 12,
                padding: '14px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                cursor: 'pointer',
                minWidth: 0,
                animationDelay: `${Math.min(idx, 6) * 55}ms`,
              }}
            >
              {el.label && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span
                    style={{
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: '#94A3B8',
                    }}
                  >
                    {el.label}
                  </span>
                </div>
              )}

              {el.type === 'equation' && (
                <EquationElement el={el} onPoint={handlePoint} />
              )}

              {el.type === 'diagram' && (
                <DiagramView
                  id={el.id}
                  layout={el.layout}
                  nodes={el.nodes}
                  edges={el.edges}
                  paused={paused}
                  replayKey={replayKey}
                  onPoint={handlePoint}
                />
              )}

              {el.type === 'plot' && (
                <PlotView
                  id={el.id}
                  xLabel={el.xLabel}
                  yLabel={el.yLabel}
                  xMin={el.xMin}
                  xMax={el.xMax}
                  yMin={el.yMin}
                  yMax={el.yMax}
                  curves={el.curves}
                  markers={el.markers}
                  paramKey={el.paramKey}
                  descentStartX={el.descentStartX}
                  params={params}
                  paused={paused}
                  replayKey={replayKey}
                  onPoint={handlePoint}
                />
              )}

              {el.type === 'code' && <CodeElement el={el} />}

              {el.type === 'bars' && <BarsElement el={el} onPoint={handlePoint} />}

              {el.type === 'cards' && <CardsElement el={el} onPoint={handlePoint} />}

              {el.type === 'image' && <ImageElement el={el} />}
            </section>
          );
          });
        })()}
      </div>
    </div>
  );
};

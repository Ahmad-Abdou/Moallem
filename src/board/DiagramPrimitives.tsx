import React, { useMemo } from 'react';
import type {
  AccentColor,
  DiagramEdge,
  DiagramNode,
  PlotCurve,
  PlotMarker,
} from '../shared/types';

export interface AccentPalette {
  stroke: string;
  fill: string;
  border: string;
  text: string;
  muted: string;
  glow: string;
}

export const ACCENT_PALETTE: Record<AccentColor | 'slate', AccentPalette> = {
  sky: {
    stroke: '#38BDF8',
    fill: 'rgba(56, 189, 248, 0.13)',
    border: 'rgba(56, 189, 248, 0.48)',
    text: '#E0F2FE',
    muted: '#7DD3FC',
    glow: 'rgba(56, 189, 248, 0.32)',
  },
  amber: {
    stroke: '#F59E0B',
    fill: 'rgba(245, 158, 11, 0.14)',
    border: 'rgba(245, 158, 11, 0.5)',
    text: '#FEF3C7',
    muted: '#FCD34D',
    glow: 'rgba(245, 158, 11, 0.34)',
  },
  emerald: {
    stroke: '#34D399',
    fill: 'rgba(52, 211, 153, 0.13)',
    border: 'rgba(52, 211, 153, 0.48)',
    text: '#D1FAE5',
    muted: '#6EE7B7',
    glow: 'rgba(52, 211, 153, 0.32)',
  },
  rose: {
    stroke: '#FB7185',
    fill: 'rgba(251, 113, 133, 0.14)',
    border: 'rgba(251, 113, 133, 0.5)',
    text: '#FFE4E6',
    muted: '#FDA4AF',
    glow: 'rgba(251, 113, 133, 0.32)',
  },
  slate: {
    stroke: '#94A3B8',
    fill: 'rgba(148, 163, 184, 0.1)',
    border: 'rgba(148, 163, 184, 0.34)',
    text: '#E2E8F0',
    muted: '#CBD5E1',
    glow: 'rgba(148, 163, 184, 0.2)',
  },
};

export function getAccent(color?: AccentColor | 'slate'): AccentPalette {
  return ACCENT_PALETTE[color ?? 'sky'] ?? ACCENT_PALETTE.sky;
}

// ============================================================================
// Safe Recursive-Descent Math Expression Parser (Zero eval / Zero new Function)
// ============================================================================

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

type ExprFn = (x: number, params: Record<string, number>) => number;

const MATH_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (a) => Math.sin(a),
  cos: (a) => Math.cos(a),
  tan: (a) => Math.tan(a),
  asin: (a) => Math.asin(a),
  acos: (a) => Math.acos(a),
  atan: (a) => Math.atan(a),
  sinh: (a) => Math.sinh(a),
  cosh: (a) => Math.cosh(a),
  tanh: (a) => Math.tanh(a),
  exp: (a) => Math.exp(a),
  log: (a) => Math.log(a),
  ln: (a) => Math.log(a),
  log10: (a) => Math.log10(a),
  log2: (a) => Math.log2(a),
  sqrt: (a) => Math.sqrt(a),
  abs: (a) => Math.abs(a),
  floor: (a) => Math.floor(a),
  ceil: (a) => Math.ceil(a),
  round: (a) => Math.round(a),
  sign: (a) => Math.sign(a),
  relu: (a) => Math.max(0, a),
  sigmoid: (a) => 1 / (1 + Math.exp(-a)),
  min: (...args) => (args.length ? Math.min(...args) : NaN),
  max: (...args) => (args.length ? Math.max(...args) : NaN),
  pow: (a, b) => Math.pow(a, b),
  clamp: (v, lo, hi) => Math.min(Math.max(v, lo), hi),
};

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  PI: Math.PI,
  e: Math.E,
  E: Math.E,
  tau: Math.PI * 2,
};

function tokenizeMath(input: string): Token[] | null {
  const raw: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let end = i;
      let sawDot = false;
      while (end < len) {
        const c = input[end];
        if (c >= '0' && c <= '9') {
          end++;
        } else if (c === '.' && !sawDot) {
          sawDot = true;
          end++;
        } else {
          break;
        }
      }
      // Scientific notation e.g. 1e-4 or 2.5E+3
      if (end < len && (input[end] === 'e' || input[end] === 'E')) {
        let expEnd = end + 1;
        if (expEnd < len && (input[expEnd] === '+' || input[expEnd] === '-')) {
          expEnd++;
        }
        const digitStart = expEnd;
        while (expEnd < len && input[expEnd] >= '0' && input[expEnd] <= '9') {
          expEnd++;
        }
        if (expEnd > digitStart) {
          end = expEnd;
        }
      }
      const num = Number(input.slice(i, end));
      if (!Number.isFinite(num)) return null;
      raw.push({ type: 'num', value: num });
      i = end;
      continue;
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let end = i + 1;
      while (end < len) {
        const c = input[end];
        if (
          (c >= 'a' && c <= 'z') ||
          (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') ||
          c === '_'
        ) {
          end++;
        } else {
          break;
        }
      }
      raw.push({ type: 'ident', value: input.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      raw.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      raw.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      raw.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      raw.push({ type: 'comma' });
      i++;
      continue;
    }
    return null;
  }

  // Insert implicit multiplication tokens (e.g., 2x, 2(x+1), (x)(y), x pi)
  const out: Token[] = [];
  for (let idx = 0; idx < raw.length; idx++) {
    const cur = raw[idx];
    if (idx > 0) {
      const prev = raw[idx - 1];
      const prevEndsValue =
        prev.type === 'num' || prev.type === 'rparen' || prev.type === 'ident';
      const curStartsValue =
        cur.type === 'num' || cur.type === 'lparen' || cur.type === 'ident';

      const isFnCall =
        prev.type === 'ident' &&
        cur.type === 'lparen' &&
        Object.prototype.hasOwnProperty.call(MATH_FUNCTIONS, prev.value);

      if (prevEndsValue && curStartsValue && !isFnCall) {
        out.push({ type: 'op', value: '*' });
      }
    }
    out.push(cur);
  }
  return out;
}

export function compileMathExpression(expression: string): ExprFn {
  const trimmed = expression.trim();
  if (!trimmed) return () => NaN;

  const tokens = tokenizeMath(trimmed);
  if (!tokens || tokens.length === 0) return () => NaN;

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  function parseExpr(): ExprFn | null {
    let left = parseTerm();
    if (!left) return null;

    while (true) {
      const tok = peek();
      if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseTerm();
        if (!right) return null;
        const prev: ExprFn = left;
        left =
          tok.value === '+'
            ? (x, p): number => prev(x, p) + right(x, p)
            : (x, p): number => prev(x, p) - right(x, p);
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): ExprFn | null {
    let left = parseUnary();
    if (!left) return null;

    while (true) {
      const tok = peek();
      if (tok?.type === 'op' && (tok.value === '*' || tok.value === '/')) {
        consume();
        const right = parseUnary();
        if (!right) return null;
        const prev: ExprFn = left;
        left =
          tok.value === '*'
            ? (x, p): number => prev(x, p) * right(x, p)
            : (x, p): number => prev(x, p) / right(x, p);
      } else {
        break;
      }
    }
    return left;
  }

  function parseUnary(): ExprFn | null {
    const tok = peek();
    if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const inner = parseUnary();
      if (!inner) return null;
      return tok.value === '-' ? (x, p) => -inner(x, p) : inner;
    }
    return parsePower();
  }

  function parsePower(): ExprFn | null {
    const base = parsePrimary();
    if (!base) return null;

    const tok = peek();
    if (tok?.type === 'op' && tok.value === '^') {
      consume();
      const exp = parseUnary();
      if (!exp) return null;
      return (x, p) => Math.pow(base(x, p), exp(x, p));
    }
    return base;
  }

  function parsePrimary(): ExprFn | null {
    const tok = peek();
    if (!tok) return null;

    if (tok.type === 'num') {
      consume();
      const val = tok.value;
      return () => val;
    }

    if (tok.type === 'lparen') {
      consume();
      const inner = parseExpr();
      if (!inner) return null;
      const close = peek();
      if (close?.type !== 'rparen') return null;
      consume();
      return inner;
    }

    if (tok.type === 'ident') {
      consume();
      const name = tok.value;

      if (peek()?.type === 'lparen') {
        const fn = Object.prototype.hasOwnProperty.call(MATH_FUNCTIONS, name)
          ? MATH_FUNCTIONS[name]
          : null;
        if (!fn) return null;
        consume(); // '('
        const args: ExprFn[] = [];
        if (peek()?.type !== 'rparen') {
          while (true) {
            const arg = parseExpr();
            if (!arg) return null;
            args.push(arg);
            if (peek()?.type === 'comma') {
              consume();
            } else {
              break;
            }
          }
        }
        if (peek()?.type !== 'rparen') return null;
        consume();
        return (x, p) => fn(...args.map((a) => a(x, p)));
      }

      if (name === 'x') {
        return (x) => x;
      }

      if (Object.prototype.hasOwnProperty.call(MATH_CONSTANTS, name)) {
        const c = MATH_CONSTANTS[name];
        return (x, p) => (Object.prototype.hasOwnProperty.call(p, name) ? p[name] : c);
      }

      return (_x, p) => (Object.prototype.hasOwnProperty.call(p, name) ? p[name] : NaN);
    }

    return null;
  }

  const ast = parseExpr();
  if (!ast || pos !== tokens.length) {
    return () => NaN;
  }
  return ast;
}

export function evaluateMathExpression(
  expression: string,
  x: number,
  params: Record<string, number> = {},
): number {
  return compileMathExpression(expression)(x, params);
}

// ============================================================================
// Diagram Primitive Renderer
// ============================================================================

interface PositionedNode {
  node: DiagramNode;
  x: number;
  y: number;
  w: number;
  h: number;
  layer: number;
  order: number;
}

function layoutDiagramNodes(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  layout?: 'horizontal' | 'vertical' | 'grid',
): { positioned: PositionedNode[]; width: number; height: number } {
  if (nodes.length === 0) {
    return { positioned: [], width: 400, height: 180 };
  }

  const nodeW = 166;
  const nodeH = 64;
  const padX = 40;
  const padY = 36;
  const gapX = 64;
  const gapY = 34;

  const effectiveLayout =
    layout ?? (edges.length === 0 ? 'grid' : nodes.length > 6 ? 'grid' : 'horizontal');

  if (effectiveLayout === 'grid') {
    const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(nodes.length))));
    const rows = Math.ceil(nodes.length / cols);
    const positioned = nodes.map((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      return {
        node,
        x: padX + col * (nodeW + gapX * 0.72),
        y: padY + row * (nodeH + gapY * 1.15),
        w: nodeW,
        h: nodeH,
        layer: col,
        order: row,
      };
    });
    const width = padX * 2 + cols * nodeW + Math.max(0, cols - 1) * (gapX * 0.72);
    const height = padY * 2 + rows * nodeH + Math.max(0, rows - 1) * (gapY * 1.15);
    return { positioned, width, height };
  }

  // Layered DAG assignment via longest-path relaxation (safe on cycles)
  const idToIndex = new Map<string, number>();
  nodes.forEach((n, idx) => idToIndex.set(n.id, idx));

  const layers = new Array<number>(nodes.length).fill(0);
  const maxPasses = nodes.length;
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (const edge of edges) {
      const fromIdx = idToIndex.get(edge.from);
      const toIdx = idToIndex.get(edge.to);
      if (fromIdx === undefined || toIdx === undefined || fromIdx === toIdx) continue;
      if (layers[toIdx] < layers[fromIdx] + 1 && layers[fromIdx] + 1 < nodes.length) {
        layers[toIdx] = layers[fromIdx] + 1;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Group nodes into layers
  const layerBuckets = new Map<number, number[]>();
  nodes.forEach((_, idx) => {
    const l = layers[idx];
    const bucket = layerBuckets.get(l) ?? [];
    bucket.push(idx);
    layerBuckets.set(l, bucket);
  });

  const sortedLayerKeys = Array.from(layerBuckets.keys()).sort((a, b) => a - b);

  const positioned: PositionedNode[] = new Array(nodes.length);

  if (effectiveLayout === 'horizontal') {
    // Wrap large layers into sub-columns (max 4 rows per sub-column) so tall diagrams
    // expand horizontally across the wide board canvas instead of shrinking vertically.
    const maxRowsPerCol = 4;
    const expandedCols: number[][] = [];
    for (const layerKey of sortedLayerKeys) {
      const bucket = layerBuckets.get(layerKey) ?? [];
      if (bucket.length <= maxRowsPerCol) {
        expandedCols.push(bucket);
      } else {
        for (let i = 0; i < bucket.length; i += maxRowsPerCol) {
          expandedCols.push(bucket.slice(i, i + maxRowsPerCol));
        }
      }
    }

    const colMaxRows = Math.max(1, ...expandedCols.map((c) => c.length));
    const totalHeight =
      padY * 2 + colMaxRows * nodeH + Math.max(0, colMaxRows - 1) * gapY;
    const totalWidth =
      padX * 2 + expandedCols.length * nodeW + Math.max(0, expandedCols.length - 1) * gapX;

    expandedCols.forEach((bucket, colIdx) => {
      const bucketH = bucket.length * nodeH + Math.max(0, bucket.length - 1) * gapY;
      const startY = (totalHeight - bucketH) / 2;
      bucket.forEach((nodeIdx, order) => {
        positioned[nodeIdx] = {
          node: nodes[nodeIdx],
          x: padX + colIdx * (nodeW + gapX),
          y: startY + order * (nodeH + gapY),
          w: nodeW,
          h: nodeH,
          layer: colIdx,
          order,
        };
      });
    });

    return { positioned, width: totalWidth, height: totalHeight };
  }

  // Vertical layout — wrap wide layers into sub-rows (max 4 cols) with generous spacing
  const vGapX = 52;
  const vGapY = 54;
  const maxColsPerRow = 4;
  const expandedRows: number[][] = [];
  for (const layerKey of sortedLayerKeys) {
    const bucket = layerBuckets.get(layerKey) ?? [];
    if (bucket.length <= maxColsPerRow) {
      expandedRows.push(bucket);
    } else {
      for (let i = 0; i < bucket.length; i += maxColsPerRow) {
        expandedRows.push(bucket.slice(i, i + maxColsPerRow));
      }
    }
  }

  const rowMaxCols = Math.max(1, ...expandedRows.map((r) => r.length));
  const totalWidth =
    padX * 2 + rowMaxCols * nodeW + Math.max(0, rowMaxCols - 1) * vGapX;
  const totalHeight =
    padY * 2 + expandedRows.length * nodeH + Math.max(0, expandedRows.length - 1) * vGapY;

  expandedRows.forEach((bucket, rowIdx) => {
    const bucketW = bucket.length * nodeW + Math.max(0, bucket.length - 1) * vGapX;
    const startX = (totalWidth - bucketW) / 2;
    bucket.forEach((nodeIdx, order) => {
      positioned[nodeIdx] = {
        node: nodes[nodeIdx],
        x: startX + order * (nodeW + vGapX),
        y: padY + rowIdx * (nodeH + vGapY),
        w: nodeW,
        h: nodeH,
        layer: rowIdx,
        order,
      };
    });
  });

  return { positioned, width: totalWidth, height: totalHeight };
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

export interface DiagramViewProps {
  id: string;
  layout?: 'horizontal' | 'vertical' | 'grid';
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  paused?: boolean;
  replayKey?: number;
  onPoint: (elementId: string, elementLabel: string, ev: React.MouseEvent) => void;
}

export const DiagramView: React.FC<DiagramViewProps> = ({
  id,
  layout,
  nodes,
  edges,
  paused = false,
  replayKey = 0,
  onPoint,
}) => {
  const { positioned, width, height } = useMemo(
    () => layoutDiagramNodes(nodes, edges, layout),
    [nodes, edges, layout],
  );

  const posMap = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    for (const p of positioned) {
      map.set(p.node.id, p);
    }
    return map;
  }, [positioned]);

  const edgeKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const e of edges) {
      set.add(`${e.from}->${e.to}`);
    }
    return set;
  }, [edges]);

  const markerPrefix = `arrow-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  return (
    <svg
      key={`${id}-${replayKey}`}
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: '100%', height: 'auto', maxHeight: 460, display: 'block' }}
      role="img"
      aria-label="Node diagram"
    >
      <style>{`
        .${markerPrefix}-edge-draw {
          stroke-dasharray: 1;
          stroke-dashoffset: 1;
          animation: ${markerPrefix}-draw 620ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
        }
        .${markerPrefix}-edge-fade {
          opacity: 0;
          animation: ${markerPrefix}-fade 420ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
        }
        .${markerPrefix}-node-pop {
          opacity: 0;
          animation: ${markerPrefix}-pop 340ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
        }
        @keyframes ${markerPrefix}-draw {
          to { stroke-dashoffset: 0; }
        }
        @keyframes ${markerPrefix}-fade {
          to { opacity: 0.82; }
        }
        @keyframes ${markerPrefix}-pop {
          from { opacity: 0; transform: translateY(6px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @media (prefers-reduced-motion: reduce) {
          .${markerPrefix}-edge-draw,
          .${markerPrefix}-edge-fade,
          .${markerPrefix}-node-pop {
            animation: none !important;
            opacity: 1 !important;
            stroke-dashoffset: 0 !important;
          }
        }
      `}</style>
      <defs>
        {(['sky', 'amber', 'emerald', 'rose', 'slate'] as const).map((accent) => (
          <marker
            key={accent}
            id={`${markerPrefix}-${accent}`}
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={ACCENT_PALETTE[accent].stroke} />
          </marker>
        ))}
      </defs>

      {/* Edges */}
      {edges.map((edge, idx) => {
        const from = posMap.get(edge.from);
        const to = posMap.get(edge.to);
        if (!from || !to) return null;

        const accentKey = edge.accent ?? 'slate';
        const palette = getAccent(accentKey);
        const markerId = `url(#${markerPrefix}-${accentKey})`;

        // Self-loop edge
        if (edge.from === edge.to) {
          const cx = from.x + from.w / 2;
          const topY = from.y;
          const d = `M ${cx - 18} ${topY} C ${cx - 26} ${topY - 34}, ${cx + 26} ${topY - 34}, ${cx + 18} ${topY}`;
          return (
            <g key={`${edge.from}-${edge.to}-${idx}`}>
              <path
                d={d}
                fill="none"
                stroke={palette.stroke}
                strokeWidth={1.9}
                strokeDasharray={edge.dashed ? '5 4' : undefined}
                markerEnd={markerId}
              />
              {edge.label && (
                <text
                  x={cx}
                  y={topY - 28}
                  textAnchor="middle"
                  fill={palette.muted}
                  fontSize="11"
                  fontWeight={600}
                >
                  {truncateText(edge.label, 22)}
                </text>
              )}
            </g>
          );
        }

        const fromCx = from.x + from.w / 2;
        const fromCy = from.y + from.h / 2;
        const toCx = to.x + to.w / 2;
        const toCy = to.y + to.h / 2;

        const dx = toCx - fromCx;
        const dy = toCy - fromCy;
        const horizontalDominant = Math.abs(dx) >= Math.abs(dy);

        let sx: number;
        let sy: number;
        let ex: number;
        let ey: number;

        if (horizontalDominant) {
          sx = dx >= 0 ? from.x + from.w : from.x;
          sy = fromCy;
          ex = dx >= 0 ? to.x : to.x + to.w;
          ey = toCy;
        } else {
          sx = fromCx;
          sy = dy >= 0 ? from.y + from.h : from.y;
          ex = toCx;
          ey = dy >= 0 ? to.y : to.y + to.h;
        }

        const hasReverse = edgeKeySet.has(`${edge.to}->${edge.from}`);
        const dist = Math.hypot(ex - sx, ey - sy) || 1;
        const nx = -(ey - sy) / dist;
        const ny = (ex - sx) / dist;
        const curveSign = hasReverse ? (edge.from < edge.to ? 1 : -1) : 0;
        const bow = curveSign * 22;

        let c1x: number;
        let c1y: number;
        let c2x: number;
        let c2y: number;

        if (horizontalDominant) {
          const midX = (sx + ex) / 2;
          c1x = midX + nx * bow;
          c1y = sy + ny * bow;
          c2x = midX + nx * bow;
          c2y = ey + ny * bow;
        } else {
          const midY = (sy + ey) / 2;
          c1x = sx + nx * bow;
          c1y = midY + ny * bow;
          c2x = ex + nx * bow;
          c2y = midY + ny * bow;
        }

        const pathD = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`;
        const labelX = (sx + 3 * c1x + 3 * c2x + ex) / 8;
        const labelY = (sy + 3 * c1y + 3 * c2y + ey) / 8;

        return (
          <g key={`${edge.from}-${edge.to}-${idx}`}>
            <path
              d={pathD}
              fill="none"
              stroke={palette.stroke}
              strokeOpacity={0.82}
              strokeWidth={1.9}
              pathLength={edge.dashed ? undefined : 1}
              strokeDasharray={edge.dashed ? '6 4' : undefined}
              className={edge.dashed ? `${markerPrefix}-edge-fade` : `${markerPrefix}-edge-draw`}
              style={{ animationDelay: `${Math.min(idx, 10) * 65}ms` }}
              markerEnd={markerId}
            />
            {!paused && !reducedMotion && (
              <circle r="3.4" fill={palette.stroke} opacity="0.9">
                <animateMotion
                  dur="2.2s"
                  begin={`${(idx % 5) * 0.28}s`}
                  repeatCount="indefinite"
                  path={pathD}
                />
              </circle>
            )}
            {edge.label && (
              <g transform={`translate(${labelX}, ${labelY})`}>
                <rect
                  x={-Math.min(72, edge.label.length * 3.4 + 10)}
                  y={-10}
                  width={Math.min(144, edge.label.length * 6.8 + 20)}
                  height={20}
                  rx={6}
                  fill="#0B1120"
                  stroke={palette.border}
                  strokeWidth={1}
                />
                <text
                  x={0}
                  y={4}
                  textAnchor="middle"
                  fill={palette.text}
                  fontSize="11"
                  fontWeight={500}
                >
                  {truncateText(edge.label, 20)}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* Nodes */}
      {positioned.map(({ node, x, y, w, h }, idx) => {
        const palette = getAccent(node.color ?? 'sky');
        const hasSub = Boolean(node.sublabel);
        return (
          <g
            key={node.id}
            data-board-id={node.id}
            data-board-label={node.label}
            className={`${markerPrefix}-node-pop`}
            onClick={(ev) => {
              ev.stopPropagation();
              onPoint(node.id, node.label, ev);
            }}
            style={{
              cursor: 'pointer',
              animationDelay: `${Math.min(idx, 10) * 45}ms`,
            }}
          >
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={12}
              fill="#0F172A"
              stroke={palette.border}
              strokeWidth={1.6}
            />
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={12}
              fill={palette.fill}
            />
            <rect
              x={x}
              y={y + 10}
              width={4}
              height={h - 20}
              rx={2}
              fill={palette.stroke}
            />
            <text
              x={x + w / 2 + 2}
              y={hasSub ? y + 27 : y + 36}
              textAnchor="middle"
              fill={palette.text}
              fontSize="13.5"
              fontWeight={600}
            >
              {truncateText(node.label, 20)}
            </text>
            {hasSub && (
              <text
                x={x + w / 2 + 2}
                y={y + 46}
                textAnchor="middle"
                fill={palette.muted}
                fontSize="11"
                opacity={0.9}
              >
                {truncateText(node.sublabel!, 24)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// Plot Primitive Renderer
// ============================================================================

function niceTickStep(min: number, max: number, approxCount = 5): number {
  const span = Math.abs(max - min);
  if (span <= 0 || !Number.isFinite(span)) return 1;
  const raw = span / approxCount;
  const pow10 = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / pow10;
  let niceFrac = 1;
  if (frac <= 1.5) niceFrac = 1;
  else if (frac <= 3) niceFrac = 2;
  else if (frac <= 7) niceFrac = 5;
  else niceFrac = 10;
  return niceFrac * pow10;
}

function generateTicks(min: number, max: number, approxCount = 5): number[] {
  const step = niceTickStep(min, max, approxCount);
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 1e-6 && ticks.length < 16; v += step) {
    const clean = Math.abs(v) < step * 1e-6 ? 0 : Number(v.toPrecision(6));
    ticks.push(clean);
  }
  return ticks;
}

function formatTick(val: number): string {
  if (Math.abs(val) < 1e-9) return '0';
  if (Math.abs(val) >= 1000 || (Math.abs(val) > 0 && Math.abs(val) < 0.01)) {
    return val.toExponential(1);
  }
  return Number(val.toFixed(2)).toString();
}

function interpolatePoints(points: [number, number][], x: number): number {
  if (points.length === 0) return NaN;
  if (points.length === 1) return points[0][1];
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  if (x <= sorted[0][0]) return sorted[0][1];
  if (x >= sorted[sorted.length - 1][0]) return sorted[sorted.length - 1][1];
  for (let i = 0; i < sorted.length - 1; i++) {
    const [x0, y0] = sorted[i];
    const [x1, y1] = sorted[i + 1];
    if (x >= x0 && x <= x1) {
      const dx = x1 - x0;
      if (Math.abs(dx) < 1e-12) return y0;
      return y0 + ((x - x0) / dx) * (y1 - y0);
    }
  }
  return NaN;
}

export interface PlotViewProps {
  id: string;
  xLabel: string;
  yLabel: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  curves: PlotCurve[];
  markers?: PlotMarker[];
  paramKey?: string;
  descentStartX?: number;
  params: Record<string, number>;
  paused?: boolean;
  replayKey?: number;
  onPoint: (elementId: string, elementLabel: string, ev: React.MouseEvent) => void;
}

export const PlotView: React.FC<PlotViewProps> = ({
  id,
  xLabel,
  yLabel,
  xMin: rawXMin,
  xMax: rawXMax,
  yMin: rawYMin,
  yMax: rawYMax,
  curves,
  markers,
  paramKey,
  descentStartX,
  params,
  paused = false,
  replayKey = 0,
  onPoint,
}) => {
  const xMin = Number.isFinite(rawXMin) ? rawXMin : -5;
  const xMax = Number.isFinite(rawXMax) && rawXMax > xMin ? rawXMax : xMin + 10;
  const yMin = Number.isFinite(rawYMin) ? rawYMin : -2;
  const yMax = Number.isFinite(rawYMax) && rawYMax > yMin ? rawYMax : yMin + 10;

  const svgW = 640;
  const svgH = 340;
  const padL = 56;
  const padR = 24;
  const padT = 22;
  const padB = 46;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const toSvgX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const toSvgY = (y: number) => padT + (1 - (y - yMin) / (yMax - yMin)) * plotH;

  const compiledCurves = useMemo(() => {
    return curves.map((curve) => ({
      curve,
      fn: curve.expression ? compileMathExpression(curve.expression) : null,
    }));
  }, [curves]);

  const evalPrimaryY = (x: number): number => {
    for (const item of compiledCurves) {
      if (item.fn) {
        const y = item.fn(x, params);
        if (Number.isFinite(y)) return y;
      } else if (item.curve.points && item.curve.points.length > 0) {
        const y = interpolatePoints(item.curve.points, x);
        if (Number.isFinite(y)) return y;
      }
    }
    return NaN;
  };

  const curvePaths = useMemo(() => {
    const samples = 180;
    const ySpan = yMax - yMin;

    return compiledCurves.map(({ curve, fn }) => {
      const pts: [number, number][] = [];
      if (fn) {
        for (let i = 0; i <= samples; i++) {
          const x = xMin + (i / samples) * (xMax - xMin);
          const y = fn(x, params);
          pts.push([x, y]);
        }
      } else if (curve.points) {
        for (const pt of curve.points) {
          pts.push(pt);
        }
      }

      const segments: string[] = [];
      let currentD = '';
      let prevY: number | null = null;

      for (const [x, y] of pts) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          if (currentD) {
            segments.push(currentD);
            currentD = '';
          }
          prevY = null;
          continue;
        }
        if (prevY !== null && Math.abs(y - prevY) > ySpan * 2.5) {
          if (currentD) {
            segments.push(currentD);
            currentD = '';
          }
        }
        const sx = toSvgX(x);
        const sy = toSvgY(y);
        currentD += currentD ? ` L ${sx.toFixed(2)} ${sy.toFixed(2)}` : `M ${sx.toFixed(2)} ${sy.toFixed(2)}`;
        prevY = y;
      }
      if (currentD) segments.push(currentD);

      return { curve, d: segments.join(' ') };
    });
  }, [compiledCurves, params, xMin, xMax, yMin, yMax]);

  // Gradient-descent bounce trail when descentStartX and paramKey are present
  const descentTrail = useMemo(() => {
    if (descentStartX === undefined || !paramKey) return null;
    const rawLr = params[paramKey];
    const lr = Number.isFinite(rawLr) ? rawLr : 0.15;
    const h = Math.max(1e-5, (xMax - xMin) * 1e-4);

    const points: { x: number; y: number; grad: number }[] = [];
    let x = descentStartX;

    for (let step = 0; step < 14; step++) {
      const y = evalPrimaryY(x);
      const yPlus = evalPrimaryY(x + h);
      const yMinus = evalPrimaryY(x - h);
      if (!Number.isFinite(y) || !Number.isFinite(yPlus) || !Number.isFinite(yMinus)) {
        break;
      }
      const grad = (yPlus - yMinus) / (2 * h);
      points.push({ x, y, grad });

      if (Math.abs(grad) < 1e-4) break;
      const nextX = x - lr * grad;
      if (!Number.isFinite(nextX) || Math.abs(nextX) > 1e6) break;
      x = nextX;
    }

    if (points.length === 0) return null;
    const last = points[points.length - 1];
    const diverged = Math.abs(last.x) > Math.max(Math.abs(xMin), Math.abs(xMax)) * 2.5;
    return { points, lr, last, diverged };
  }, [descentStartX, paramKey, params, xMin, xMax, compiledCurves]);

  const xTicks = useMemo(() => generateTicks(xMin, xMax, 6), [xMin, xMax]);
  const yTicks = useMemo(() => generateTicks(yMin, yMax, 5), [yMin, yMax]);
  const clipId = `plot-clip-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const plotAnimPrefix = `plot-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const zeroX = xMin <= 0 && xMax >= 0 ? toSvgX(0) : null;
  const zeroY = yMin <= 0 && yMax >= 0 ? toSvgY(0) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <svg
        key={`${id}-${replayKey}`}
        viewBox={`0 0 ${svgW} ${svgH}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label={`Plot of ${yLabel} vs ${xLabel}`}
      >
        <style>{`
          .${plotAnimPrefix}-curve {
            stroke-dasharray: 1;
            stroke-dashoffset: 1;
            animation: ${plotAnimPrefix}-draw 850ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
          }
          .${plotAnimPrefix}-hop {
            opacity: 0;
            animation: ${plotAnimPrefix}-hop-in 300ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
          }
          @keyframes ${plotAnimPrefix}-draw {
            to { stroke-dashoffset: 0; }
          }
          @keyframes ${plotAnimPrefix}-hop-in {
            to { opacity: 1; }
          }
          @media (prefers-reduced-motion: reduce) {
            .${plotAnimPrefix}-curve,
            .${plotAnimPrefix}-hop {
              animation: none !important;
              opacity: 1 !important;
              stroke-dashoffset: 0 !important;
            }
          }
        `}</style>
        <defs>
          <clipPath id={clipId}>
            <rect x={padL} y={padT} width={plotW} height={plotH} rx={4} />
          </clipPath>
        </defs>

        {/* Plot backdrop */}
        <rect
          x={padL}
          y={padT}
          width={plotW}
          height={plotH}
          rx={6}
          fill="#0B1222"
          stroke="#1E293B"
          strokeWidth={1}
        />

        {/* Grid lines */}
        {xTicks.map((t) => {
          const sx = toSvgX(t);
          return (
            <g key={`xt-${t}`}>
              <line
                x1={sx}
                y1={padT}
                x2={sx}
                y2={padT + plotH}
                stroke="#1E293B"
                strokeWidth={1}
              />
              <text
                x={sx}
                y={padT + plotH + 16}
                textAnchor="middle"
                fill="#94A3B8"
                fontSize="11"
              >
                {formatTick(t)}
              </text>
            </g>
          );
        })}

        {yTicks.map((t) => {
          const sy = toSvgY(t);
          return (
            <g key={`yt-${t}`}>
              <line
                x1={padL}
                y1={sy}
                x2={padL + plotW}
                y2={sy}
                stroke="#1E293B"
                strokeWidth={1}
              />
              <text
                x={padL - 8}
                y={sy + 4}
                textAnchor="end"
                fill="#94A3B8"
                fontSize="11"
              >
                {formatTick(t)}
              </text>
            </g>
          );
        })}

        {/* Zero Axes */}
        {zeroX !== null && (
          <line
            x1={zeroX}
            y1={padT}
            x2={zeroX}
            y2={padT + plotH}
            stroke="rgba(148, 163, 184, 0.35)"
            strokeWidth={1.2}
          />
        )}
        {zeroY !== null && (
          <line
            x1={padL}
            y1={zeroY}
            x2={padL + plotW}
            y2={zeroY}
            stroke="rgba(148, 163, 184, 0.35)"
            strokeWidth={1.2}
          />
        )}

        {/* Clipped curves, tangents, markers, and descent bounce trail */}
        <g clipPath={`url(#${clipId})`}>
          {curvePaths.map(({ curve, d }, idx) => {
            const palette = getAccent(curve.color ?? (idx === 0 ? 'sky' : 'emerald'));
            if (!d) return null;
            return (
              <path
                key={`${curve.id}-${replayKey}`}
                d={d}
                fill="none"
                stroke={palette.stroke}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={curve.dashed ? undefined : 1}
                className={curve.dashed ? undefined : `${plotAnimPrefix}-curve`}
                strokeDasharray={curve.dashed ? '6 5' : undefined}
                style={curve.dashed ? undefined : { animationDelay: `${idx * 140}ms` }}
              />
            );
          })}

          {/* Gradient Descent Bounce Trail */}
          {descentTrail && descentTrail.points.length > 0 && (
            <g>
              {descentTrail.points.slice(0, -1).map((pt, i) => {
                const next = descentTrail.points[i + 1];
                const x1 = toSvgX(pt.x);
                const y1 = toSvgY(pt.y);
                const x2 = toSvgX(next.x);
                const y2 = toSvgY(next.y);
                return (
                  <line
                    key={`gd-seg-${i}`}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={descentTrail.diverged ? '#FB7185' : '#F59E0B'}
                    strokeWidth={1.8}
                    strokeDasharray="4 3"
                    strokeOpacity={0.85}
                    className={paused ? undefined : `${plotAnimPrefix}-hop`}
                    style={paused ? undefined : { animationDelay: `${260 + i * 110}ms` }}
                  />
                );
              })}

              {descentTrail.points.map((pt, i) => {
                const isFirst = i === 0;
                const isLast = i === descentTrail.points.length - 1;
                const sx = toSvgX(pt.x);
                const sy = toSvgY(pt.y);
                const color = isLast
                  ? descentTrail.diverged
                    ? '#FB7185'
                    : '#34D399'
                  : '#F59E0B';
                return (
                  <g
                    key={`gd-pt-${i}`}
                    className={paused ? undefined : `${plotAnimPrefix}-hop`}
                    style={paused ? undefined : { animationDelay: `${220 + i * 110}ms` }}
                  >
                    <circle
                      cx={sx}
                      cy={sy}
                      r={isFirst || isLast ? 5.5 : 3.5}
                      fill={color}
                      stroke="#0F172A"
                      strokeWidth={1.5}
                      opacity={0.45 + (0.55 * (i + 1)) / descentTrail.points.length}
                    />
                  </g>
                );
              })}
            </g>
          )}

          {/* Plot Markers & Tangent Slopes */}
          {(markers ?? []).map((marker) => {
            const my =
              marker.y !== undefined && Number.isFinite(marker.y)
                ? marker.y
                : evalPrimaryY(marker.x);
            if (!Number.isFinite(my)) return null;

            const sx = toSvgX(marker.x);
            const sy = toSvgY(my);
            const palette = getAccent(marker.color ?? 'amber');

            // Tangent line segment in data coordinates
            let tangentEl: React.ReactNode = null;
            if (marker.tangentSlope !== undefined && Number.isFinite(marker.tangentSlope)) {
              const halfDx = (xMax - xMin) * 0.14;
              const tx1 = marker.x - halfDx;
              const ty1 = my - marker.tangentSlope * halfDx;
              const tx2 = marker.x + halfDx;
              const ty2 = my + marker.tangentSlope * halfDx;
              tangentEl = (
                <line
                  x1={toSvgX(tx1)}
                  y1={toSvgY(ty1)}
                  x2={toSvgX(tx2)}
                  y2={toSvgY(ty2)}
                  stroke={palette.stroke}
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  opacity={0.9}
                />
              );
            }

            const labelRight = sx < padL + plotW * 0.65;
            const labelX = labelRight ? sx + 10 : sx - 10;
            const labelAnchor = labelRight ? 'start' : 'end';
            const labelY = Math.max(padT + 18, Math.min(padT + plotH - 12, sy - 10));

            return (
              <g
                key={marker.id}
                data-board-id={marker.id}
                data-board-label={marker.label}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onPoint(marker.id, marker.label, ev);
                }}
                style={{ cursor: 'pointer' }}
              >
                {tangentEl}
                <circle
                  cx={sx}
                  cy={sy}
                  r={11}
                  fill={palette.glow}
                  opacity={0.55}
                />
                <circle
                  cx={sx}
                  cy={sy}
                  r={5.5}
                  fill={palette.stroke}
                  stroke="#0F172A"
                  strokeWidth={1.8}
                />
                <text
                  x={labelX}
                  y={labelY}
                  textAnchor={labelAnchor}
                  fill={palette.text}
                  fontSize="11.5"
                  fontWeight={600}
                  style={{ paintOrder: 'stroke', stroke: '#0B1222', strokeWidth: 4 }}
                >
                  {marker.label}
                </text>
              </g>
            );
          })}
        </g>

        {/* Axis Titles */}
        <text
          x={padL + plotW / 2}
          y={svgH - 8}
          textAnchor="middle"
          fill="#CBD5E1"
          fontSize="12"
          fontWeight={500}
        >
          {xLabel}
        </text>
        <text
          x={16}
          y={padT + plotH / 2}
          textAnchor="middle"
          fill="#CBD5E1"
          fontSize="12"
          fontWeight={500}
          transform={`rotate(-90 16 ${padT + plotH / 2})`}
        >
          {yLabel}
        </text>
      </svg>

      {/* Curve legend + live descent summary */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          paddingInline: 4,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {curves.map((curve, idx) => {
            const palette = getAccent(curve.color ?? (idx === 0 ? 'sky' : 'emerald'));
            return (
              <div
                key={curve.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: '#CBD5E1',
                }}
              >
                <span
                  style={{
                    width: 14,
                    height: 3,
                    borderRadius: 2,
                    background: palette.stroke,
                    display: 'inline-block',
                  }}
                />
                <span>{curve.label}</span>
              </div>
            );
          })}
        </div>

        {descentTrail && (
          <div
            style={{
              fontSize: 11.5,
              color: descentTrail.diverged ? '#FDA4AF' : '#FCD34D',
              background: descentTrail.diverged
                ? 'rgba(251, 113, 133, 0.12)'
                : 'rgba(245, 158, 11, 0.12)',
              border: `1px solid ${
                descentTrail.diverged ? 'rgba(251, 113, 133, 0.4)' : 'rgba(245, 158, 11, 0.35)'
              }`,
              borderRadius: 999,
              padding: '2px 10px',
            }}
          >
            {descentTrail.diverged
              ? `Diverged at ${paramKey}=${descentTrail.lr.toFixed(2)}`
              : `${descentTrail.points.length - 1} descent steps · final x=${descentTrail.last.x.toFixed(2)}`}
          </div>
        )}
      </div>
    </div>
  );
};

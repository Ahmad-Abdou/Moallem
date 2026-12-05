import type {
  AccentColor,
  BoardParam,
  DiagramEdge,
  DiagramNode,
  PlotCurve,
  PlotMarker,
  SimulationVisualScene,
  StructuredVisualScene,
  VisualElement,
  VisualRequest,
  VisualStep,
} from '../../src/shared/types';
import { parseJsonSafe } from './genai';
import { normalizeSyncKeywords } from './whiteboardNormalizer';

const VALID_ACCENTS = new Set<AccentColor>(['sky', 'amber', 'emerald', 'rose']);
const VALID_NODE_COLORS = new Set<AccentColor | 'slate'>(['sky', 'amber', 'emerald', 'rose', 'slate']);

export function asAccent(val: unknown): AccentColor | undefined {
  return typeof val === 'string' && VALID_ACCENTS.has(val as AccentColor)
    ? (val as AccentColor)
    : undefined;
}

function asNodeColor(val: unknown): AccentColor | 'slate' | undefined {
  return typeof val === 'string' && VALID_NODE_COLORS.has(val as AccentColor | 'slate')
    ? (val as AccentColor | 'slate')
    : undefined;
}

export function asNonEmptyString(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback;
}

export function asFiniteNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

/**
 * Generates guaranteed unique non-empty IDs scoped to a Set.
 */
export function makeUniqueIdAllocator(prefix = 'id') {
  const used = new Set<string>();
  let counter = 0;

  return (candidate: unknown, localPrefix = prefix): string => {
    const cleaned =
      typeof candidate === 'string'
        ? candidate
            .trim()
            .replace(/[^a-zA-Z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '')
        : '';

    let base = cleaned || `${localPrefix}-${++counter}`;
    let finalId = base;
    let suffix = 2;
    while (used.has(finalId)) {
      finalId = `${base}-${suffix++}`;
    }
    used.add(finalId);
    return finalId;
  };
}

/**
 * JSON Schema for Gemini Interactions `response_format` when generating a StructuredVisualScene.
 * Kept flat and free of `oneOf`/`anyOf` complexity so constrained decoding never rejects it.
 */
export const STRUCTURED_VISUAL_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['title', 'steps'],
  properties: {
    title: { type: 'string', description: 'Concise board title (3-8 words).' },
    subtitle: { type: 'string', description: 'Short 1-line subtitle summarizing the visual.' },
    params: {
      type: 'array',
      description: 'Optional interactive sliders synced with plots (e.g., learning_rate, k, amplitude).',
      items: {
        type: 'object',
        required: ['key', 'label', 'min', 'max', 'step', 'value'],
        properties: {
          key: { type: 'string' },
          label: { type: 'string' },
          min: { type: 'number' },
          max: { type: 'number' },
          step: { type: 'number' },
          value: { type: 'number' },
          unit: { type: 'string' },
        },
      },
    },
    steps: {
      type: 'array',
      description: 'Ordered pedagogical steps (2-5 steps).',
      items: {
        type: 'object',
        required: ['id', 'label', 'caption', 'syncKeywords', 'elements'],
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          caption: {
            type: 'string',
            description: 'One plain everyday sentence the tutor says while this step is on screen.',
          },
          syncKeywords: {
            type: 'array',
            items: { type: 'string' },
            description: '4-8 words the tutor will say aloud for this step (used to reveal it in sync with speech).',
          },
          elements: {
            type: 'array',
            items: {
              type: 'object',
              required: ['type', 'id'],
              properties: {
                type: {
                  type: 'string',
                  enum: ['equation', 'diagram', 'plot', 'code', 'bars', 'cards', 'image'],
                },
                id: { type: 'string' },
                label: { type: 'string' },
                // equation
                latex: { type: 'string', description: 'For type=equation: valid KaTeX LaTeX expression.' },
                caption: { type: 'string', description: 'For type=equation or image: explanatory caption.' },
                focusSymbol: { type: 'string', description: 'For type=equation: key symbol to highlight.' },
                // diagram
                layout: { type: 'string', enum: ['horizontal', 'vertical', 'grid'] },
                nodes: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['id', 'label'],
                    properties: {
                      id: { type: 'string' },
                      label: { type: 'string' },
                      sublabel: { type: 'string' },
                      color: { type: 'string', enum: ['sky', 'amber', 'emerald', 'rose', 'slate'] },
                      group: { type: 'string' },
                    },
                  },
                },
                edges: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['from', 'to'],
                    properties: {
                      from: { type: 'string' },
                      to: { type: 'string' },
                      label: { type: 'string' },
                      dashed: { type: 'boolean' },
                      accent: { type: 'string', enum: ['sky', 'amber', 'emerald', 'rose'] },
                    },
                  },
                },
                // plot
                xLabel: { type: 'string' },
                yLabel: { type: 'string' },
                xMin: { type: 'number' },
                xMax: { type: 'number' },
                yMin: { type: 'number' },
                yMax: { type: 'number' },
                paramKey: { type: 'string', description: 'Matches a param key in scene.params.' },
                descentStartX: { type: 'number' },
                curves: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['id', 'label'],
                    properties: {
                      id: { type: 'string' },
                      label: { type: 'string' },
                      expression: {
                        type: 'string',
                        description: 'Math expression in x (and optional param key), using + - * / ^ () sin cos tan exp log sqrt abs pi e.',
                      },
                      points: {
                        type: 'array',
                        items: { type: 'array', items: { type: 'number' } },
                      },
                      color: { type: 'string', enum: ['sky', 'amber', 'emerald', 'rose'] },
                      dashed: { type: 'boolean' },
                    },
                  },
                },
                markers: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['id', 'x', 'label'],
                    properties: {
                      id: { type: 'string' },
                      x: { type: 'number' },
                      y: { type: 'number' },
                      label: { type: 'string' },
                      color: { type: 'string', enum: ['sky', 'amber', 'emerald', 'rose'] },
                      tangentSlope: { type: 'number' },
                    },
                  },
                },
                // code
                language: { type: 'string' },
                lines: { type: 'array', items: { type: 'string' } },
                activeLines: { type: 'array', items: { type: 'number' } },
                annotation: { type: 'string' },
                // bars & cards items
                columns: { type: 'number', enum: [2, 3] },
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      label: { type: 'string' },
                      value: { type: 'number' },
                      max: { type: 'number' },
                      color: { type: 'string', enum: ['sky', 'amber', 'emerald', 'rose'] },
                      note: { type: 'string' },
                      title: { type: 'string' },
                      body: { type: 'string' },
                      accent: { type: 'string', enum: ['sky', 'amber', 'emerald', 'rose'] },
                    },
                  },
                },
                // image
                prompt: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
};

/**
 * JSON Schema for Gemini Interactions `response_format` when generating a SimulationVisualScene.
 */
export const SIMULATION_VISUAL_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['title', 'steps', 'manifestElements', 'html'],
  properties: {
    title: { type: 'string' },
    subtitle: { type: 'string' },
    params: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'label', 'min', 'max', 'step', 'value'],
        properties: {
          key: { type: 'string' },
          label: { type: 'string' },
          min: { type: 'number' },
          max: { type: 'number' },
          step: { type: 'number' },
          value: { type: 'number' },
          unit: { type: 'string' },
        },
      },
    },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'label', 'caption', 'syncKeywords'],
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          caption: { type: 'string' },
          syncKeywords: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    manifestElements: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'label'],
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
        },
      },
    },
    html: {
      type: 'string',
      description: 'Complete self-contained HTML5/Canvas/SVG micro-app implementing window.TutorBoard.',
    },
  },
};

export function normalizeParams(rawParams: unknown): BoardParam[] {
  if (!Array.isArray(rawParams)) return [];
  const alloc = makeUniqueIdAllocator('param');
  const params: BoardParam[] = [];

  for (const item of rawParams) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const key = alloc(obj.key, 'param');
    const label = asNonEmptyString(obj.label, key);
    let min = asFiniteNumber(obj.min, 0);
    let max = asFiniteNumber(obj.max, 1);
    if (max <= min) {
      max = min + 1;
    }
    let step = asFiniteNumber(obj.step, (max - min) / 20);
    if (step <= 0) {
      step = (max - min) / 20;
    }
    const rawVal = asFiniteNumber(obj.value, (min + max) / 2);
    const value = Math.min(max, Math.max(min, rawVal));
    const param: BoardParam = { key, label, min, max, step, value };
    if (typeof obj.unit === 'string' && obj.unit.trim()) {
      param.unit = obj.unit.trim();
    }
    params.push(param);
  }

  return params;
}

function normalizeElement(
  rawEl: unknown,
  allocElId: (candidate: unknown, prefix?: string) => string,
  allocSubId: (candidate: unknown, prefix?: string) => string,
): VisualElement | null {
  if (!rawEl || typeof rawEl !== 'object') return null;
  const obj = rawEl as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type.trim() : '';
  const id = allocElId(obj.id, type || 'el');
  const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined;

  switch (type) {
    case 'equation': {
      const latex = asNonEmptyString(obj.latex, 'f(x) = x');
      return {
        type: 'equation',
        id,
        label,
        latex,
        ...(typeof obj.caption === 'string' && obj.caption.trim() ? { caption: obj.caption.trim() } : {}),
        ...(typeof obj.focusSymbol === 'string' && obj.focusSymbol.trim()
          ? { focusSymbol: obj.focusSymbol.trim() }
          : {}),
      };
    }

    case 'diagram': {
      const layout =
        obj.layout === 'horizontal' || obj.layout === 'vertical' || obj.layout === 'grid'
          ? obj.layout
          : 'horizontal';
      const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
      const nodeIdMap = new Map<string, string>();
      const nodes: DiagramNode[] = [];

      for (const rn of rawNodes) {
        if (!rn || typeof rn !== 'object') continue;
        const nObj = rn as Record<string, unknown>;
        const originalId = typeof nObj.id === 'string' ? nObj.id.trim() : '';
        const nodeId = allocSubId(originalId, 'node');
        if (originalId && !nodeIdMap.has(originalId)) {
          nodeIdMap.set(originalId, nodeId);
        }
        nodes.push({
          id: nodeId,
          label: asNonEmptyString(nObj.label, nodeId),
          ...(typeof nObj.sublabel === 'string' && nObj.sublabel.trim()
            ? { sublabel: nObj.sublabel.trim() }
            : {}),
          ...(asNodeColor(nObj.color) ? { color: asNodeColor(nObj.color) } : {}),
          ...(typeof nObj.group === 'string' && nObj.group.trim() ? { group: nObj.group.trim() } : {}),
        });
      }

      if (nodes.length === 0) {
        nodes.push({ id: allocSubId(null, 'node'), label: label || 'Concept', color: 'sky' });
      }

      const validNodeIds = new Set(nodes.map((n) => n.id));
      const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
      const edges: DiagramEdge[] = [];

      for (const re of rawEdges) {
        if (!re || typeof re !== 'object') continue;
        const eObj = re as Record<string, unknown>;
        const rawFrom = typeof eObj.from === 'string' ? eObj.from.trim() : '';
        const rawTo = typeof eObj.to === 'string' ? eObj.to.trim() : '';
        const from = nodeIdMap.get(rawFrom) ?? rawFrom;
        const to = nodeIdMap.get(rawTo) ?? rawTo;
        if (!validNodeIds.has(from) || !validNodeIds.has(to)) continue;
        edges.push({
          from,
          to,
          ...(typeof eObj.label === 'string' && eObj.label.trim() ? { label: eObj.label.trim() } : {}),
          ...(typeof eObj.dashed === 'boolean' ? { dashed: eObj.dashed } : {}),
          ...(asAccent(eObj.accent) ? { accent: asAccent(eObj.accent) } : {}),
        });
      }

      return {
        type: 'diagram',
        id,
        label,
        layout,
        nodes,
        edges,
      };
    }

    case 'plot': {
      let xMin = asFiniteNumber(obj.xMin, -5);
      let xMax = asFiniteNumber(obj.xMax, 5);
      if (xMax <= xMin) xMax = xMin + 10;
      let yMin = asFiniteNumber(obj.yMin, -5);
      let yMax = asFiniteNumber(obj.yMax, 5);
      if (yMax <= yMin) yMax = yMin + 10;

      const rawCurves = Array.isArray(obj.curves) ? obj.curves : [];
      const curves: PlotCurve[] = [];
      for (const rc of rawCurves) {
        if (!rc || typeof rc !== 'object') continue;
        const cObj = rc as Record<string, unknown>;
        const curveId = allocSubId(cObj.id, 'curve');
        const points = Array.isArray(cObj.points)
          ? cObj.points
              .filter(
                (pt): pt is [number, number] =>
                  Array.isArray(pt) &&
                  pt.length >= 2 &&
                  typeof pt[0] === 'number' &&
                  Number.isFinite(pt[0]) &&
                  typeof pt[1] === 'number' &&
                  Number.isFinite(pt[1]),
              )
              .map(([px, py]): [number, number] => [px, py])
          : undefined;
        const expression =
          typeof cObj.expression === 'string' && cObj.expression.trim()
            ? cObj.expression.trim()
            : undefined;
        if (!expression && (!points || points.length === 0)) continue;
        curves.push({
          id: curveId,
          label: asNonEmptyString(cObj.label, curveId),
          ...(expression ? { expression } : {}),
          ...(points && points.length > 0 ? { points } : {}),
          ...(asAccent(cObj.color) ? { color: asAccent(cObj.color) } : {}),
          ...(typeof cObj.dashed === 'boolean' ? { dashed: cObj.dashed } : {}),
        });
      }

      if (curves.length === 0) {
        curves.push({
          id: allocSubId(null, 'curve'),
          label: 'y = x^2',
          expression: 'x^2',
          color: 'sky',
        });
      }

      const rawMarkers = Array.isArray(obj.markers) ? obj.markers : [];
      const markers: PlotMarker[] = [];
      for (const rm of rawMarkers) {
        if (!rm || typeof rm !== 'object') continue;
        const mObj = rm as Record<string, unknown>;
        const markerId = allocSubId(mObj.id, 'marker');
        markers.push({
          id: markerId,
          x: asFiniteNumber(mObj.x, 0),
          ...(typeof mObj.y === 'number' && Number.isFinite(mObj.y) ? { y: mObj.y } : {}),
          label: asNonEmptyString(mObj.label, markerId),
          ...(asAccent(mObj.color) ? { color: asAccent(mObj.color) } : {}),
          ...(typeof mObj.tangentSlope === 'number' && Number.isFinite(mObj.tangentSlope)
            ? { tangentSlope: mObj.tangentSlope }
            : {}),
        });
      }

      return {
        type: 'plot',
        id,
        label,
        xLabel: asNonEmptyString(obj.xLabel, 'x'),
        yLabel: asNonEmptyString(obj.yLabel, 'y'),
        xMin,
        xMax,
        yMin,
        yMax,
        curves,
        ...(markers.length > 0 ? { markers } : {}),
        ...(typeof obj.paramKey === 'string' && obj.paramKey.trim()
          ? { paramKey: obj.paramKey.trim() }
          : {}),
        ...(typeof obj.descentStartX === 'number' && Number.isFinite(obj.descentStartX)
          ? { descentStartX: obj.descentStartX }
          : {}),
      };
    }

    case 'code': {
      const rawLines = Array.isArray(obj.lines)
        ? obj.lines.filter((l): l is string => typeof l === 'string')
        : [];
      const lines = rawLines.length > 0 ? rawLines : ['// No code lines provided'];
      const activeLines = Array.isArray(obj.activeLines)
        ? obj.activeLines.filter(
            (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= lines.length,
          )
        : undefined;

      return {
        type: 'code',
        id,
        label,
        language: asNonEmptyString(obj.language, 'typescript'),
        lines,
        ...(activeLines && activeLines.length > 0 ? { activeLines } : {}),
        ...(typeof obj.annotation === 'string' && obj.annotation.trim()
          ? { annotation: obj.annotation.trim() }
          : {}),
      };
    }

    case 'bars': {
      const rawItems = Array.isArray(obj.items) ? obj.items : [];
      const items = [];
      for (const ri of rawItems) {
        if (!ri || typeof ri !== 'object') continue;
        const iObj = ri as Record<string, unknown>;
        const itemId = allocSubId(iObj.id, 'bar');
        const value = asFiniteNumber(iObj.value, 0);
        const max = typeof iObj.max === 'number' && Number.isFinite(iObj.max) && iObj.max > 0
          ? iObj.max
          : undefined;
        items.push({
          id: itemId,
          label: asNonEmptyString(iObj.label, itemId),
          value,
          ...(max !== undefined ? { max } : {}),
          ...(asAccent(iObj.color) ? { color: asAccent(iObj.color) } : {}),
          ...(typeof iObj.note === 'string' && iObj.note.trim() ? { note: iObj.note.trim() } : {}),
        });
      }
      if (items.length === 0) return null;
      return { type: 'bars', id, label, items };
    }

    case 'cards': {
      const rawItems = Array.isArray(obj.items) ? obj.items : [];
      const items = [];
      for (const ri of rawItems) {
        if (!ri || typeof ri !== 'object') continue;
        const iObj = ri as Record<string, unknown>;
        const itemId = allocSubId(iObj.id, 'card');
        const title = asNonEmptyString(iObj.title ?? iObj.label, 'Key Point');
        const body = asNonEmptyString(iObj.body ?? iObj.note, '');
        if (!title && !body) continue;
        items.push({
          id: itemId,
          title,
          body,
          ...(asAccent(iObj.accent ?? iObj.color) ? { accent: asAccent(iObj.accent ?? iObj.color) } : {}),
        });
      }
      if (items.length === 0) return null;
      return {
        type: 'cards',
        id,
        label,
        columns: obj.columns === 3 ? 3 : 2,
        items,
      };
    }

    case 'image': {
      const prompt = asNonEmptyString(obj.prompt, label || 'Concept illustration');
      return {
        type: 'image',
        id,
        label,
        prompt,
        ...(typeof obj.dataUrl === 'string' && obj.dataUrl.trim() ? { dataUrl: obj.dataUrl.trim() } : {}),
        ...(typeof obj.caption === 'string' && obj.caption.trim() ? { caption: obj.caption.trim() } : {}),
      };
    }

    default:
      return null;
  }
}

/**
 * Validates and normalizes model output into a safe `StructuredVisualScene`,
 * assigning guaranteed unique non-empty IDs to every step, element, diagram node,
 * bar item, card item, plot curve, and plot marker.
 */
export function normalizeStructuredScene(
  rawOutput: string,
  req: VisualRequest,
  sceneId: string,
): StructuredVisualScene {
  const parsed = parseJsonSafe<Record<string, unknown>>(rawOutput);
  const allocStepId = makeUniqueIdAllocator('step');
  const allocElId = makeUniqueIdAllocator('el');
  const allocSubId = makeUniqueIdAllocator('item');

  const steps: VisualStep[] = [];
  const rawSteps = parsed && Array.isArray(parsed.steps) ? parsed.steps : [];

  for (let i = 0; i < rawSteps.length; i++) {
    const rs = rawSteps[i];
    if (!rs || typeof rs !== 'object') continue;
    const sObj = rs as Record<string, unknown>;
    const stepId = allocStepId(sObj.id, `step-${i + 1}`);
    const stepLabel = asNonEmptyString(sObj.label, `Step ${i + 1}`);
    const rawElements = Array.isArray(sObj.elements) ? sObj.elements : [];

    const elements: VisualElement[] = [];
    for (const re of rawElements) {
      const normalized = normalizeElement(re, allocElId, allocSubId);
      if (normalized) {
        elements.push(normalized);
      }
    }

    if (elements.length > 0) {
      const caption =
        typeof sObj.caption === 'string' && sObj.caption.trim() ? sObj.caption.trim() : undefined;
      steps.push({
        id: stepId,
        label: stepLabel,
        ...(caption ? { caption } : {}),
        syncKeywords: normalizeSyncKeywords(sObj.syncKeywords, [stepLabel, caption ?? '']),
        elements,
      });
    }
  }

  if (steps.length === 0) {
    steps.push({
      id: allocStepId('step-1', 'step'),
      label: 'Overview',
      caption: req.prompt,
      elements: [
        {
          type: 'cards',
          id: allocElId('overview-cards', 'cards'),
          label: req.topic,
          columns: 2,
          items: [
            {
              id: allocSubId('card-topic', 'card'),
              title: req.topic,
              body: req.prompt,
              accent: 'sky',
            },
            {
              id: allocSubId('card-note', 'card'),
              title: 'Interactive Focus',
              body: 'Click any board element or ask a follow-up question to explore deeper.',
              accent: 'amber',
            },
          ],
        },
      ],
    });
  }

  const params = parsed ? normalizeParams(parsed.params) : [];

  return {
    id: sceneId,
    kind: 'structured',
    title: asNonEmptyString(parsed?.title, req.topic),
    ...(typeof parsed?.subtitle === 'string' && parsed.subtitle.trim()
      ? { subtitle: parsed.subtitle.trim() }
      : {}),
    topic: req.topic,
    createdAt: Date.now(),
    source: req.source,
    steps,
    ...(params.length > 0 ? { params } : {}),
  };
}

/**
 * Validates and normalizes model output into a safe `SimulationVisualScene`.
 */
export function normalizeSimulationScene(
  rawOutput: string,
  req: VisualRequest,
  sceneId: string,
): SimulationVisualScene {
  const parsed = parseJsonSafe<Record<string, unknown>>(rawOutput);
  const allocStepId = makeUniqueIdAllocator('step');
  const allocElId = makeUniqueIdAllocator('sim-el');

  const steps: SimulationVisualScene['steps'] = [];
  const rawSteps = parsed && Array.isArray(parsed.steps) ? parsed.steps : [];
  for (let i = 0; i < rawSteps.length; i++) {
    const rs = rawSteps[i];
    if (!rs || typeof rs !== 'object') continue;
    const sObj = rs as Record<string, unknown>;
    const label = asNonEmptyString(sObj.label, `Step ${i + 1}`);
    const caption =
      typeof sObj.caption === 'string' && sObj.caption.trim() ? sObj.caption.trim() : undefined;
    steps.push({
      id: allocStepId(sObj.id, `step-${i + 1}`),
      label,
      ...(caption ? { caption } : {}),
      syncKeywords: normalizeSyncKeywords(sObj.syncKeywords, [label, caption ?? '']),
    });
  }

  if (steps.length === 0) {
    steps.push(
      { id: allocStepId('step-1', 'step'), label: 'Explore' },
      { id: allocStepId('step-2', 'step'), label: 'Interact' },
    );
  }

  const manifestElements: { id: string; label: string }[] = [];
  const rawManifestEls = parsed && Array.isArray(parsed.manifestElements) ? parsed.manifestElements : [];
  for (const rme of rawManifestEls) {
    if (!rme || typeof rme !== 'object') continue;
    const obj = rme as Record<string, unknown>;
    const id = allocElId(obj.id, 'sim-el');
    manifestElements.push({
      id,
      label: asNonEmptyString(obj.label, id),
    });
  }

  if (manifestElements.length === 0) {
    manifestElements.push({ id: allocElId('canvas-stage', 'sim-el'), label: `${req.topic} Canvas` });
  }

  const params = parsed ? normalizeParams(parsed.params) : [];
  let html = parsed && typeof parsed.html === 'string' ? parsed.html.trim() : '';

  if (!html || !html.includes('<')) {
    html = buildFallbackSimulationHtml(req.topic, steps, manifestElements);
  }

  return {
    id: sceneId,
    kind: 'simulation',
    title: asNonEmptyString(parsed?.title, req.topic),
    ...(typeof parsed?.subtitle === 'string' && parsed.subtitle.trim()
      ? { subtitle: parsed.subtitle.trim() }
      : {}),
    topic: req.topic,
    createdAt: Date.now(),
    source: req.source,
    html,
    steps,
    ...(params.length > 0 ? { params } : {}),
    manifestElements,
  };
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildFallbackSimulationHtml(
  topic: string,
  steps: { id: string; label: string; caption?: string }[],
  elements: { id: string; label: string }[],
): string {
  const safeTopic = escapeHtmlText(topic);
  const firstEl = elements[0] ?? { id: 'canvas-stage', label: topic };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; height: 100%; background: #0f172a; color: #e2e8f0; font-family: system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .stage { border: 1px solid #1e293b; border-radius: 12px; padding: 24px; background: #0b1120; max-width: 520px; text-align: center; cursor: pointer; }
  .title { color: #38bdf8; font-size: 18px; font-weight: 600; margin-bottom: 8px; }
  .step { color: #94a3b8; font-size: 14px; }
</style>
</head>
<body>
  <div id="stage" class="stage" data-board-id="${escapeHtmlText(firstEl.id)}">
    <div class="title">${safeTopic}</div>
    <div id="stepLabel" class="step">${escapeHtmlText(steps[0]?.label ?? 'Step 1')}</div>
  </div>
  <script>
    (function () {
      const steps = ${JSON.stringify(steps)};
      let paused = false;
      const api = Object.assign(window.TutorBoard || {}, {
        goToStep(stepId) {
          const s = steps.find((item) => item.id === stepId);
          if (s) document.getElementById('stepLabel').textContent = s.label;
        },
        spotlight(elementId, note) {
          const el = document.getElementById('stage');
          el.style.borderColor = '#f59e0b';
          if (note) document.getElementById('stepLabel').textContent = note;
        },
        setParam() {},
        setPaused(next) { paused = Boolean(next); },
        emitReady() { window.parent.postMessage({ type: 'tutor-board:ready' }, '*'); },
        emitPoint(elementId, elementLabel, note) {
          window.parent.postMessage({ type: 'tutor-board:point', elementId, elementLabel, note }, '*');
        }
      });
      window.TutorBoard = api;
      document.getElementById('stage').addEventListener('click', function () {
        api.emitPoint(${JSON.stringify(firstEl.id)}, ${JSON.stringify(firstEl.label)});
      });
      api.emitReady();
    })();
  </script>
</body>
</html>`;
}

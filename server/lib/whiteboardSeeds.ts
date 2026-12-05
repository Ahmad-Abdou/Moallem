import type {
  VisualRequest,
  WhiteboardLayer,
  WhiteboardVisualScene,
} from '../../src/shared/types';
import { WHITEBOARD_HEIGHT, WHITEBOARD_WIDTH } from './whiteboardNormalizer';

export interface WhiteboardSeedMatch {
  initScene: WhiteboardVisualScene;
  layer1: WhiteboardLayer;
  extraLayers?: WhiteboardLayer[];
  existingIds: Set<string>;
  promptAddendum: string;
  isSelfContained?: boolean;
  companionScene?: WhiteboardVisualScene;
}

export function matchWhiteboardSeed(
  req: VisualRequest,
  sceneId: string,
): WhiteboardSeedMatch | null {
  const fullContext = `${req.topic} ${req.prompt} ${req.contextSummary ?? ''}`;
  const haystack = fullContext.toLowerCase();

  // (0) 2D Rotation & Linearity Proof F(c·v) = c·F(v) (check before generic linear transformation)
  if (
    (/\b(rotation|rotate|rotates)\b/.test(haystack) || /(دوران|تدوير)/.test(haystack)) &&
    /(vector|origin|linear|scaling|matrix|2d|angle|f\s*\(|متجه|نقطة الأصل|تحويل خطي|مصفوفة)/.test(
      haystack,
    )
  ) {
    const isArabic =
      /[\u0600-\u06FF]/.test(fullContext) ||
      /\b(?:(?:in|to)\s+arabic|(?:student\s+)?language:\s*arabic)\b/i.test(fullContext);

    const rotLayer1: WhiteboardLayer = {
      id: 'layer-1',
      label: isArabic ? 'المحاور ونقطة الأصل والشكل A' : 'Axes, Origin O & Shape A',
      speakCue: isArabic
        ? 'نبدأ بمستوى إحداثي، نقطة الأصل O في المركز، والشكل الأصلي A.'
        : 'Start with a coordinate grid, origin O at the center, and original shape A.',
      syncKeywords: [
        'origin',
        'point',
        'vector',
        'shape',
        'grid',
        'اصل',
        'مركز',
        'سهم',
        'متجه',
        'بدايه',
        'شكل',
      ],
      drawDurationMs: 2600,
      commands: [
        {
          op: 'axes',
          id: 'rot-axes',
          x: 250,
          y: 40,
          w: 460,
          h: 460,
          xMin: -6,
          xMax: 6,
          yMin: -6,
          yMax: 6,
          xLabel: 'x',
          yLabel: 'y',
          color: 'slate',
          drawMs: 1100,
        },
        {
          op: 'transform_viz',
          id: 'rot-base',
          axesId: 'rot-axes',
          order: 'rotate_only',
          stage: 'setup',
          shapePoints: [
            [2, 1],
            [5, 1],
            [4, 3],
          ],
          angleParam: 'angle',
          angleDeg: 90,
          color: 'emerald',
          drawMs: 1500,
        },
      ],
    };

    const rotLayer2: WhiteboardLayer = {
      id: 'layer-2',
      label: isArabic ? 'ثبات المسافة d عن نقطة الأصل' : 'Fixed Distance d from Origin O',
      speakCue: isArabic
        ? 'الدوران يثبّت نقطة الأصل ويحافظ على المسافة d نفسها دون تغيير الطول.'
        : 'Rotation fixes origin O and keeps distance d to the endpoint completely unchanged.',
      syncKeywords: [
        'distance',
        'fixed',
        'length',
        'radius',
        'circle',
        'المسافة',
        'الطول',
        'ثابتة',
        'ثابت',
        'المركز',
        'مسافته',
      ],
      drawDurationMs: 2400,
      commands: [
        {
          op: 'transform_viz',
          id: 'rot-orbit',
          axesId: 'rot-axes',
          order: 'rotate_only',
          stage: 'orbit',
          shapePoints: [
            [2, 1],
            [5, 1],
            [4, 3],
          ],
          angleParam: 'angle',
          angleDeg: 90,
          color: 'slate',
          drawMs: 2200,
        },
      ],
    };

    const rotLayer3: WhiteboardLayer = {
      id: 'layer-3',
      label: isArabic ? 'الدوران بزاوية 90° من A إلى A′' : "Rotate 90° from A to A'",
      speakCue: isArabic
        ? 'الدوران بزاوية 90° عكس عقارب الساعة ينقل الشكل من A إلى A′ بنفس المسافة.'
        : "Rotating 90° counterclockwise sweeps shape A to A' along that same circle.",
      syncKeywords: [
        'angle',
        'counterclockwise',
        'direction',
        'ninety',
        'زاوية',
        'اتجاه',
        'يلف',
        'ندور',
        'دورنا',
        'درجة',
        'تسعين',
      ],
      drawDurationMs: 2600,
      commands: [
        {
          op: 'transform_viz',
          id: 'rot-demo',
          axesId: 'rot-axes',
          order: 'rotate_only',
          stage: 'sweep',
          shapePoints: [
            [2, 1],
            [5, 1],
            [4, 3],
          ],
          angleParam: 'angle',
          angleDeg: 90,
          color: 'sky',
          drawMs: 2400,
        },
      ],
    };

    const rotRunCue = isArabic
      ? 'حرّك شريط الزاوية لترى أن الدوران يغيّر الاتجاه فقط ويحافظ على المسافة ونقطة الأصل.'
      : 'Rotation: 90° counterclockwise about origin O.';

    const initScene: WhiteboardVisualScene = {
      id: sceneId,
      kind: 'whiteboard',
      title: isArabic ? 'الدوران في بعدين حول نقطة الأصل' : '2D Rotation about Origin O',
      subtitle: isArabic
        ? 'حرّك شريط الزاوية لترى دوران الشكل من A إلى A′ مع ثبات نقطة الأصل والمسافة'
        : "Drag Angle to rotate shape A to A' while distance from O stays fixed",
      topic: req.topic,
      createdAt: Date.now(),
      source: req.source,
      width: WHITEBOARD_WIDTH,
      height: WHITEBOARD_HEIGHT,
      params: [
        {
          key: 'angle',
          label: isArabic ? 'الزاوية (Angle)' : 'Angle',
          min: 0,
          max: 360,
          step: 5,
          value: 90,
          unit: '°',
        },
      ],
      steps: [
        { id: rotLayer1.id, label: rotLayer1.label, caption: rotLayer1.speakCue },
        { id: rotLayer2.id, label: rotLayer2.label, caption: rotLayer2.speakCue },
        { id: rotLayer3.id, label: rotLayer3.label, caption: rotLayer3.speakCue },
        { id: 'run', label: isArabic ? '▶ تفاعل مع الزاوية' : '▶ Interactive', caption: rotRunCue },
      ],
      layers: [rotLayer1],
      runCommands: [],
      runSpeakCue: rotRunCue,
      runSyncKeywords: isArabic
        ? ['اتجاه', 'طول', 'اصل', 'دوران']
        : ['direction', 'distance', 'origin'],
      isBuilding: true,
      buildProgress: 34,
      buildStatus: rotLayer1.label,
    };

    const proofSpeakCue = isArabic
      ? 'النتيجة واحدة في الحالتين (0, 6) — التكبير ثم التدوير يساوي التدوير ثم التكبير: F(c·v) = c·F(v)'
      : 'Both orders land on the exact same vector (0, 6): F(c·v) = c·F(v).';

    const proofLayer1: WhiteboardLayer = {
      id: 'layer-1',
      label: isArabic ? '1. التكبير أولاً: (2,0) → (6,0)' : '1. Scale First: (2,0) → (6,0)',
      speakCue: isArabic
        ? 'في المسار الأول نضرب v = (2,0) في المعامل c = 3 فيصبح (6,0) على محور x.'
        : 'In path 1, scaling v = (2,0) by c = 3 stretches it to (6,0).',
      syncKeywords: [
        'scale',
        'scaling',
        'multiply',
        'stretch',
        'تكبير',
        'نضرب',
        'ضربنا',
        'كبرنا',
        'ثلاث',
        'ستة',
        'الاول',
      ],
      drawDurationMs: 2600,
      commands: [
        {
          op: 'axes',
          id: 'axes-left',
          x: 100,
          y: 72,
          w: 280,
          h: 280,
          xMin: -7,
          xMax: 7,
          yMin: -7,
          yMax: 7,
          xLabel: 'x',
          yLabel: 'y',
          color: 'slate',
          drawMs: 950,
        },
        {
          op: 'transform_viz',
          id: 'proof-scale-step1',
          axesId: 'axes-left',
          order: 'scale_then_rotate',
          stage: 'step1',
          vector: [2, 0],
          scaleParam: 'scale',
          angleParam: 'angle',
          panelTitle: isArabic ? 'Scaling ثم Rotation' : 'Scale then Rotate',
          showStepEquations: true,
          color: 'slate',
          drawMs: 1650,
        },
      ],
    };

    const proofLayer2: WhiteboardLayer = {
      id: 'layer-2',
      label: isArabic ? '2. ثم الدوران 90° → (0,6)' : '2. Then Rotate 90° → (0,6)',
      speakCue: isArabic
        ? 'بعد التكبير ندوره 90° عكس عقارب الساعة ليصل إلى (0,6) على محور y.'
        : 'Then rotating (6,0) by 90° lands at (0,6).',
      syncKeywords: [
        'after',
        'then',
        'ninety',
        'result',
        'بعدين',
        'نلف',
        'لفيناه',
        'ندوره',
        'صادات',
        'النتيجة',
      ],
      drawDurationMs: 2400,
      commands: [
        {
          op: 'transform_viz',
          id: 'proof-scale-step2',
          axesId: 'axes-left',
          order: 'scale_then_rotate',
          stage: 'step2',
          vector: [2, 0],
          scaleParam: 'scale',
          angleParam: 'angle',
          panelTitle: isArabic ? 'Scaling ثم Rotation' : 'Scale then Rotate',
          showStepEquations: true,
          color: 'emerald',
          drawMs: 2200,
        },
      ],
    };

    const proofLayer3: WhiteboardLayer = {
      id: 'layer-3',
      label: isArabic ? '3. عكس الترتيب: نفس النتيجة (0,6)' : '3. Reverse Order: Same Result (0,6)',
      speakCue: isArabic
        ? 'ولو دورنا (2,0) أولاً إلى (0,2) ثم ضربنا في 3 نصل تماماً لنفس النقطة (0,6).'
        : 'Rotating (2,0) first to (0,2) and then scaling by 3 lands at the exact same (0,6).',
      syncKeywords: [
        'order',
        'same',
        'second',
        'compare',
        'matrix',
        'الترتيب',
        'نفس',
        'لو',
        'الثانية',
        'عكسنا',
        'يتبادلوا',
        'مصفوفة',
        'مصفوفات',
      ],
      drawDurationMs: 3000,
      commands: [
        {
          op: 'axes',
          id: 'axes-right',
          x: 580,
          y: 72,
          w: 280,
          h: 280,
          xMin: -7,
          xMax: 7,
          yMin: -7,
          yMax: 7,
          xLabel: 'x',
          yLabel: 'y',
          color: 'slate',
          drawMs: 850,
        },
        {
          op: 'transform_viz',
          id: 'proof-rotate-scale',
          axesId: 'axes-right',
          order: 'rotate_then_scale',
          stage: 'full',
          vector: [2, 0],
          scaleParam: 'scale',
          angleParam: 'angle',
          panelTitle: isArabic ? 'Rotation ثم Scaling' : 'Rotate then Scale',
          showStepEquations: true,
          color: 'emerald',
          drawMs: 2300,
        },
      ],
    };

    const companionScene: WhiteboardVisualScene = {
      id: `${sceneId}-proof`,
      kind: 'whiteboard',
      title: isArabic
        ? 'إثبات الشرط الأول: F(c·v) = c·F(v)'
        : 'Linearity Comparison: F(c·v) = c·F(v)',
      subtitle: isArabic
        ? 'قارن خطوة بخطوة: نبدأ من v = (2, 0) مع c = 3 والزاوية 90°'
        : 'Compare both orders step-by-step from v = (2, 0)',
      topic: req.topic,
      createdAt: Date.now() + 1,
      source: req.source,
      width: WHITEBOARD_WIDTH,
      height: WHITEBOARD_HEIGHT,
      params: [
        {
          key: 'scale',
          label: isArabic ? 'معامل التكبير (Scale c)' : 'Scale (c)',
          min: -3,
          max: 4,
          step: 1,
          value: 3,
        },
        {
          key: 'angle',
          label: isArabic ? 'الزاوية (Angle)' : 'Angle',
          min: 0,
          max: 360,
          step: 15,
          value: 90,
          unit: '°',
        },
      ],
      steps: [
        { id: proofLayer1.id, label: proofLayer1.label, caption: proofLayer1.speakCue },
        { id: proofLayer2.id, label: proofLayer2.label, caption: proofLayer2.speakCue },
        { id: proofLayer3.id, label: proofLayer3.label, caption: proofLayer3.speakCue },
        { id: 'run', label: isArabic ? '▶ قارن التفاعلين' : '▶ Full Animation', caption: proofSpeakCue },
      ],
      layers: [proofLayer1, proofLayer2, proofLayer3],
      runCommands: [],
      runSpeakCue: proofSpeakCue,
      runSyncKeywords: isArabic
        ? ['نفس', 'الترتيب', 'مصفوفة', 'خطي']
        : ['same', 'equal', 'matrix', 'linear'],
      isBuilding: false,
      buildProgress: 100,
    };

    return {
      initScene,
      layer1: rotLayer1,
      extraLayers: [rotLayer2, rotLayer3],
      existingIds: new Set(['layer-1', 'layer-2', 'layer-3', 'rot-axes', 'rot-base', 'rot-orbit', 'rot-demo']),
      promptAddendum: '',
      isSelfContained: true,
      companionScene,
    };
  }

  // (a) Electric Circuit
  if (
    (/(circuit|battery)/.test(haystack) && /(bulb|switch|current|electron|lamp|wire)/.test(haystack)) ||
    /دائرة كهربائية/.test(haystack)
  ) {
    const layer1: WhiteboardLayer = {
      id: 'layer-1',
      label: 'Power Source & Loop',
      speakCue: 'First, we place a battery on the left and wire a closed loop around the board.',
      syncKeywords: ['battery', 'power', 'source', 'wire', 'loop', 'البطارية', 'الدائرة', 'السلك'],
      drawDurationMs: 2200,
      commands: [
        {
          op: 'shape',
          id: 'batt',
          kind: 'battery',
          x: 180,
          y: 270,
          w: 84,
          h: 110,
          text: 'Battery',
          subtext: 'DC Source',
          intensityParam: 'voltage',
          color: 'emerald',
        },
        {
          op: 'path',
          id: 'wire-loop',
          points: [
            [180, 215],
            [180, 120],
            [760, 120],
            [760, 420],
            [180, 420],
            [180, 325],
          ],
          width: 4,
          color: 'slate',
        },
      ],
    };

    const initScene: WhiteboardVisualScene = {
      id: sceneId,
      kind: 'whiteboard',
      title: req.topic,
      subtitle: 'Click the switch or adjust voltage to see electron flow',
      topic: req.topic,
      createdAt: Date.now(),
      source: req.source,
      width: WHITEBOARD_WIDTH,
      height: WHITEBOARD_HEIGHT,
      params: [
        { key: 'voltage', label: 'Battery Voltage', min: 1, max: 12, step: 1, value: 6, unit: 'V' },
        {
          key: 'switch_closed',
          label: 'Circuit Switch (0=Open, 1=Closed)',
          min: 0,
          max: 1,
          step: 1,
          value: 1,
        },
      ],
      steps: [{ id: layer1.id, label: layer1.label, caption: layer1.speakCue }],
      layers: [layer1],
      runCommands: [],
      isBuilding: true,
      buildProgress: 28,
      buildStatus: `Drawing: ${layer1.label}`,
    };

    return {
      initScene,
      layer1,
      existingIds: new Set(['layer-1', 'batt', 'wire-loop']),
      promptAddendum:
        'SEEDED FOUNDATION: `layer-1` (`batt` battery and `wire-loop` closed wire path) is ALREADY drawn on screen. ' +
        'DO NOT re-emit `layer-1`, `batt`, or `wire-loop`. Start directly from `layer-2` (clickable `switch` at (470,120) with `gateParam:"switch_closed"`, `bulb` at (760,270) with `gateParam:"switch_closed"` and `intensityParam:"voltage"`), and finish with `run` (`flow` on `pathId:"wire-loop"` + `pulse_glow` on the bulb).',
    };
  }

  // (b) Gradient Descent / Loss Curve
  if (/(gradient descent|loss curve|learning rate|انحدار التدرج)/.test(haystack)) {
    const layer1: WhiteboardLayer = {
      id: 'layer-1',
      label: 'Loss Axes & Curve',
      speakCue: 'We start with a bowl-shaped loss curve where the lowest point is zero error.',
      syncKeywords: ['loss', 'curve', 'axes', 'error', 'minimum', 'منحنى', 'الخسارة', 'التدرج'],
      drawDurationMs: 2200,
      commands: [
        {
          op: 'axes',
          id: 'loss-axes',
          x: 110,
          y: 80,
          w: 720,
          h: 380,
          xMin: -4,
          xMax: 4,
          yMin: 0,
          yMax: 16,
          xLabel: 'Weight w',
          yLabel: 'Loss J(w)',
          color: 'slate',
        },
        {
          op: 'curve',
          id: 'loss-curve',
          axesId: 'loss-axes',
          expr: 'x^2',
          width: 3,
          fillUnder: true,
          color: 'sky',
        },
      ],
    };

    const initScene: WhiteboardVisualScene = {
      id: sceneId,
      kind: 'whiteboard',
      title: req.topic,
      subtitle: 'Slide learning rate to see step size down the parabola',
      topic: req.topic,
      createdAt: Date.now(),
      source: req.source,
      width: WHITEBOARD_WIDTH,
      height: WHITEBOARD_HEIGHT,
      params: [{ key: 'lr', label: 'Learning Rate', min: 0.05, max: 0.9, step: 0.05, value: 0.25 }],
      steps: [{ id: layer1.id, label: layer1.label, caption: layer1.speakCue }],
      layers: [layer1],
      runCommands: [],
      isBuilding: true,
      buildProgress: 28,
      buildStatus: `Drawing: ${layer1.label}`,
    };

    return {
      initScene,
      layer1,
      existingIds: new Set(['layer-1', 'loss-axes', 'loss-curve']),
      promptAddendum:
        'SEEDED FOUNDATION: `layer-1` (`loss-axes` and `loss-curve` `x^2`) is ALREADY drawn on screen. ' +
        'DO NOT re-emit `layer-1`, `loss-axes`, or `loss-curve`. Start directly from `layer-2` (tangent, labels, equations, annotations on `axesId:"loss-axes"`), and finish with `run` (`roll_on_curve` on `axesId:"loss-axes"`, `curveExpr:"x^2"`, `paramKey:"lr"`).',
    };
  }

  // (c) Linear Transformation / 2D Vectors
  if (/(linear transformation|matrix transform|basis vector|تحويل خطي)/.test(haystack)) {
    const layer1: WhiteboardLayer = {
      id: 'layer-1',
      label: '2D Coordinate Grid',
      speakCue: 'We start with a 2D coordinate plane to watch how vectors stretch and rotate.',
      syncKeywords: ['axes', 'grid', 'plane', 'vector', 'basis', 'تحويل', 'متجه', 'محاور'],
      drawDurationMs: 2200,
      commands: [
        {
          op: 'axes',
          id: 'grid-axes',
          x: 140,
          y: 70,
          w: 680,
          h: 400,
          xMin: -5,
          xMax: 5,
          yMin: -4,
          yMax: 4,
          xLabel: 'x',
          yLabel: 'y',
          color: 'slate',
        },
      ],
    };

    const initScene: WhiteboardVisualScene = {
      id: sceneId,
      kind: 'whiteboard',
      title: req.topic,
      subtitle: 'Watch basis vectors and transformed shapes on the 2D plane',
      topic: req.topic,
      createdAt: Date.now(),
      source: req.source,
      width: WHITEBOARD_WIDTH,
      height: WHITEBOARD_HEIGHT,
      params: [{ key: 'scale', label: 'Scale Factor', min: 0.5, max: 2.5, step: 0.1, value: 1.5 }],
      steps: [{ id: layer1.id, label: layer1.label, caption: layer1.speakCue }],
      layers: [layer1],
      runCommands: [],
      isBuilding: true,
      buildProgress: 28,
      buildStatus: `Drawing: ${layer1.label}`,
    };

    return {
      initScene,
      layer1,
      existingIds: new Set(['layer-1', 'grid-axes']),
      promptAddendum:
        'SEEDED FOUNDATION: `layer-1` (`grid-axes`) is ALREADY drawn on screen. ' +
        'DO NOT re-emit `layer-1` or `grid-axes`. Start directly from `layer-2` (basis/transformed vectors and shapes on `grid-axes`), and finish with `run` motion.',
    };
  }

  return null;
}

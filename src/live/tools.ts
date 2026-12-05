/**
 * Non-blocking tool declarations exposed to the Gemini Live voice tutor (`gemini-4-live`).
 *
 * Every declaration uses `Behavior.NON_BLOCKING` so the tutor keeps speaking naturally
 * while the Visual Director, Deep Reasoner, or live whiteboard runs asynchronously.
 */
import { Behavior, Type, type FunctionDeclaration } from '@google/genai';

export const LIVE_TUTOR_TOOLS: FunctionDeclaration[] = [
  {
    name: 'create_visual_board',
    description:
      'Start a brand-new animated whiteboard (appended below earlier drawings). It is drawn and checked off-screen first (often 10–30 s), then you explain it part by part as each part appears ([Board walkthrough] prompts). Call it FIRST, before explaining the topic. Never leave the wait silent: say in a few words that you are drawing it, then set the scene for about 15–20 seconds (the problem this solves or why it matters, where the student meets it in real life). Never explain HOW it works before the drawing is on screen: no steps, formulas or examples — those come part by part with the drawing. ONLY call this for a genuinely new topic or when the student asks for a new drawing — NEVER for a follow-up about the current drawing (use set_simulation_param, set_board_step, or add_to_current_board instead).',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: 'Short, clear title for the board, e.g. "How an Electric Circuit Works" or "Gradient Descent".',
        },
        prompt: {
          type: Type.STRING,
          description:
            'Detailed visual brief specifying the EXACT everyday example, real-world objects, and tiny concrete numbers you are speaking aloud (e.g. battery 6V, switch, bulb, or parabola y = x^2 starting at x = 3), plus what moves in the animation.',
        },
        mode: {
          type: Type.STRING,
          enum: ['whiteboard'],
          description:
            'Leave unset. Every board is a whiteboard (piece-by-piece drawing + live animation).',
        },
        beats: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            '2 to 5 concise step labels in the exact order you will explain them. Every board mode reveals its steps in this order as you speak, so always pass them.',
        },
      },
      required: ['topic', 'prompt'],
    },
  },
  {
    name: 'animate_visual',
    description:
      'Create a new live 60fps animated whiteboard drawing showing how something moves, flows, or works in real time (circuits, electrons, waves, physics, biology, engines, sorting), appending below previous drawings. Use ONLY for a new topic or when the student asks to animate a new concept; for tweaking or annotating the current drawing, use set_simulation_param or add_to_current_board.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: 'Short plain-English title, e.g. "How an Electric Circuit Works".',
        },
        prompt: {
          type: Type.STRING,
          description:
            'Clear description of the EXACT everyday example, objects, and tiny numbers you are speaking aloud, plus what should draw piece-by-piece and then move, flow, or glow on the animated whiteboard.',
        },
        beats: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '3 to 4 ordered step labels matching your exact spoken sequence.',
        },
      },
      required: ['topic', 'prompt'],
    },
  },
  {
    name: 'add_to_current_board',
    description:
      'Add a new drawing layer (annotation, tangent line, callout, curve, vector, highlight, solid shapes, or individual PIXELS on a grid) directly onto the CURRENTLY displayed whiteboard drawing when answering a follow-up question, without replacing or clearing the board. To fill / colour / place pixels on a pixel or raster grid (e.g. "fill the pixels inside the triangle"), use op "pixels" with the graph’s axesId and cells in the graph’s own units — you can add up to 80 pixels in one command, so show them instead of saying it cannot be done. After calling this tool, immediately keep speaking a full, continuous explanation in the student’s language—never update the board silently.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        scene_id: {
          type: Type.STRING,
          description: 'Optional scene_id from AllBoards when adding to an earlier board.',
        },
        label: {
          type: Type.STRING,
          description: 'Short label for the added layer, e.g. "Highlight Open Switch" or "Steeper Step Comparison".',
        },
        speak_cue: {
          type: Type.STRING,
          description: 'Simple plain-English sentence explaining why we are adding this piece right now.',
        },
        commands: {
          type: Type.ARRAY,
          description:
            '1 to 4 BoardDrawCommand objects in the 960x540 coordinate space (e.g. annotate, callout, vector, tangent, curve, path, shape, equation, pixels). With axesId, shape and pixels use the graph’s own units instead.',
          items: {
            type: Type.OBJECT,
            properties: {
              op: {
                type: Type.STRING,
                enum: ['annotate', 'callout', 'vector', 'tangent', 'curve', 'path', 'shape', 'equation', 'pixels'],
                description: 'Drawing command type.',
              },
              id: {
                type: Type.STRING,
                description: 'Unique short ID for the added element.',
              },
              label: {
                type: Type.STRING,
                description: 'Human-readable label for hit-testing.',
              },
              color: {
                type: Type.STRING,
                enum: ['sky', 'amber', 'emerald', 'rose', 'slate', 'white'],
              },
              targetId: { type: Type.STRING, description: 'For annotate: existing element ID to circle/box/underline.' },
              style: { type: Type.STRING, enum: ['circle', 'underline', 'box'], description: 'For annotate.' },
              note: { type: Type.STRING, description: 'For annotate: short callout note.' },
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              w: { type: Type.NUMBER },
              h: { type: Type.NUMBER },
              r: { type: Type.NUMBER },
              x1: { type: Type.NUMBER },
              y1: { type: Type.NUMBER },
              x2: { type: Type.NUMBER },
              y2: { type: Type.NUMBER },
              targetX: { type: Type.NUMBER },
              targetY: { type: Type.NUMBER },
              text: { type: Type.STRING },
              kind: { type: Type.STRING },
              axesId: {
                type: Type.STRING,
                description: 'Id of a graph (axes) on the board. For shape/pixels: x, y, w, h and cells are then in that graph’s units (e.g. 0..8 on a pixel grid).',
              },
              filled: { type: Type.BOOLEAN, description: 'For shape: solid fill (a pixel, a coloured cell).' },
              cells: {
                type: Type.ARRAY,
                description: 'For pixels: [[x, y], …] lower-left corner of each pixel in the graph’s units; pixel [3,2] covers x 3..4, y 2..3.',
                items: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              },
              cellSize: { type: Type.NUMBER, description: 'For pixels: pixel size in graph units (default 1).' },
              curveExpr: { type: Type.STRING },
              atX: { type: Type.NUMBER },
              points: {
                type: Type.ARRAY,
                items: {
                  type: Type.ARRAY,
                  items: { type: Type.NUMBER },
                },
              },
            },
            required: ['op', 'id'],
          },
        },
      },
      required: ['label', 'speak_cue', 'commands'],
    },
  },
  {
    name: 'show_example',
    description:
      'Call this EVERY time you give a concrete example (specific numbers, a specific function or formula, a specific piece of code, a specific case worked through) — including in follow-up answers. It does two things: (1) puts the example in the chat as a clearly marked example card, written properly (math as LaTeX, code in a code block, numbered steps), and (2) draws it on the board (added onto the current board, or a new board if it is about something else). Never only SAY an example. Call it right before you start talking through the example, then explain it aloud while it appears.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Short title in the student’s language, e.g. "ميل المماس لـ y = x² عند x = 3".',
        },
        body: {
          type: Type.STRING,
          description:
            'The example written for READING, in the student’s language, as short markdown: math ALWAYS in LaTeX ($y = x^2$ inline, $$y’(3) = 2\\cdot 3 = 6$$ on its own line), code ALWAYS in a ``` fenced block with the language, steps as a numbered list, then one bold line with the result. Never write math in words ("x squared", "إكس تربيع").',
        },
        draw: {
          type: Type.STRING,
          description:
            'What to draw for this example, in English, with the exact numbers: objects, curves, points, lines, labels and what to highlight (e.g. "Parabola y = x^2, point (3, 9), tangent at x = 3 with slope 6 labelled, rise/run triangle 1 → 6").',
        },
        board: {
          type: Type.STRING,
          enum: ['current', 'new', 'none'],
          description:
            '"current" (default): add it onto the board already shown. "new": it is about something not on any board, draw a new board. "none": only for code or text examples that have nothing to draw.',
        },
        scene_id: {
          type: Type.STRING,
          description: 'Optional scene_id from AllBoards when the example belongs on an earlier board.',
        },
      },
      required: ['title', 'body', 'draw'],
    },
  },
  {
    name: 'spotlight_element',
    description:
      'Calmly point the canvas laser spotlight onto an exact element on the board (using an exact element_id from BoardManifest.elements or AllBoards). Hold steady for at least 4–5 seconds per element so the student can read it; NEVER switch rapidly.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        element_id: {
          type: Type.STRING,
          description: 'Exact element ID from `BoardManifest.elements` or `AllBoards`.',
        },
        note: {
          type: Type.STRING,
          description: 'Optional short 2–5 word label in the student’s language.',
        },
        scene_id: {
          type: Type.STRING,
          description: 'Optional scene_id from `AllBoards` to point to an earlier board.',
        },
        style: {
          type: Type.STRING,
          enum: ['ring', 'arrow', 'box'],
          description: 'Highlight style around the element (default "ring").',
        },
      },
      required: ['element_id'],
    },
  },
  {
    name: 'edit_visual_board',
    description:
      'Modify an existing visual board in place with whole-scene causal updates and smooth animations (remove elements, replace objects like bulb -> neon, change colors/sizes/positions/equations, animate rotations or spinning gears, or update dependent circuit/physics behavior). Call immediately whenever the student asks to change or animate how any existing drawing looks or behaves, then explain all dependent consequences aloud!',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        instruction: {
          type: Type.STRING,
          description:
            'Exact description of the visual change or animation requested by the student (e.g. "Double the resistance to 8Ω and update current, electron flow, and bulb glow", "Animate a smooth new rotation to 150 degrees", "Make the gear spin continuously", "Remove the bulb and replace it with a glowing neon tube").',
        },
        scene_id: {
          type: Type.STRING,
          description:
            'Optional target existing board `sceneId` from `AllBoards` (omit to edit the active board, or specify an earlier board’s `sceneId`).',
        },
      },
      required: ['instruction'],
    },
  },
  {
    name: 'animate_student_drawing',
    description:
      "Bring the STUDENT's OWN drawing to life (their shapes S1, S2… in StudentDrawing) as a short live scene: their drawing stays exactly as drawn, its parts move (fly, fall, spin, slither, flap, bob) and effects are added over it (glow like a lit bulb, fire, smoke, sparkles, lightning between two things, laser beam, fireball, electrified, hit, explosion, shatter into pieces, dizzy stars, confetti, screen flash/shake). E.g. \"show me how my rocket flies and explodes\", \"the yellow one strikes the snake with electricity\", \"turn on my lamp\", \"make my ball fall\". ALWAYS use this when the student asks you to do something with what THEY drew — never draw your own substitute object or point at a different element instead.",
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        instruction: {
          type: Type.STRING,
          description:
            'The whole scene in the student’s words, naming each object and which shapes form it if you can tell, what happens in order and the effects (e.g. "The rocket (S1-S4): ignite with a flame, lift off, accelerate up, then explode in the air" or "The yellow creature (S1-S7) charges up glowing and strikes the green snake (S8) with lightning; the snake is electrified and gets dizzy").',
        },
      },
      required: ['instruction'],
    },
  },
  {
    name: 'focus_board',
    description:
      'Smoothly switch focus and scroll back to an earlier board from `AllBoards` when answering a follow-up question about it.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        scene_id: {
          type: Type.STRING,
          description: 'Exact `sceneId` (or title) from `AllBoards`.',
        },
      },
      required: ['scene_id'],
    },
  },
  {
    name: 'set_board_step',
    description:
      'Advance or jump to a specific step/layer (or "run" for full animation) on the currently active visual board. Always pass an exact `step_id` from the latest BoardManifest. After calling this tool, immediately keep speaking a full, continuous explanation in the student’s language—never update the board silently.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        step_id: {
          type: Type.STRING,
          description: 'Exact step ID from `BoardManifest.steps`.',
        },
        scene_id: {
          type: Type.STRING,
          description: 'Optional scene_id from `AllBoards` when targeting an earlier board.',
        },
      },
      required: ['step_id'],
    },
  },
  {
    name: 'set_simulation_param',
    description:
      'Adjust an interactive parameter slider or toggle switch on the active board (for example switch_closed, voltage, learning_rate, temperature) so the student sees the drawing/animation react live while you explain. After calling this tool, immediately keep speaking a full, continuous explanation in the student’s language—never update the board silently.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        param_key: {
          type: Type.STRING,
          description: 'Exact parameter key from `BoardManifest.params`.',
        },
        value: {
          type: Type.NUMBER,
          description: 'New numeric value for the parameter.',
        },
        scene_id: {
          type: Type.STRING,
          description: 'Optional scene_id from `AllBoards` when targeting an earlier board.',
        },
      },
      required: ['param_key', 'value'],
    },
  },
  {
    name: 'consult_deep_reasoner',
    description:
      'Consult the deep reasoning model asynchronously for rigorous multi-step proofs, tricky edge cases, symbolic derivations, or verifying a complex calculation while you keep conversing naturally with the student.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        question: {
          type: Type.STRING,
          description: 'The specific math, code, or conceptual verification question to solve rigorously.',
        },
      },
      required: ['question'],
    },
  },
];

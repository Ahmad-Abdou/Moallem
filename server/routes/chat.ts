import { Router } from 'express';
import {
  CHAT_MODELS,
  type ChatModelId,
  type ChatRequest,
  type ChatStreamEvent,
} from '../../src/shared/types';
import {
  createGenAIClient,
  createRequestAbortGuard,
  hasValidApiKey,
  initSseResponse,
  safeErrorMessage,
  sendSseEvent,
} from '../lib/genai';

export const chatRouter = Router();

type InteractionContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mime_type: string };

type InteractionStepInput =
  | { type: 'user_input'; content: InteractionContentBlock[] }
  | { type: 'model_output'; content: InteractionContentBlock[] };

export interface ParsedBoardCue {
  action: 'spotlight' | 'param' | 'step' | 'focus' | 'edit' | 'student';
  target: string;
  value?: string | number;
  note?: string;
}

const TAG_PREFIXES = ['[VISUAL:', '[BOARD_CUE:'] as const;
type TagPrefix = (typeof TAG_PREFIXES)[number];

export class VisualTagStripper {
  private buffer = '';
  private hasEmittedText = false;
  private stripLeadingBreaks = false;
  private readonly prefixes = TAG_PREFIXES;

  private parseVisualInner(rawInner: string): { topic: string; prompt: string } | null {
    const inner = rawInner.trim();
    if (!inner) return null;
    const pipeIdx = inner.indexOf('|');
    if (pipeIdx !== -1) {
      const topic = inner.slice(0, pipeIdx).trim();
      const prompt = inner.slice(pipeIdx + 1).trim();
      if (topic && prompt) {
        return { topic, prompt };
      }
      if (topic || prompt) {
        const fallback = topic || prompt;
        return { topic: fallback, prompt: fallback };
      }
      return null;
    }
    return { topic: inner, prompt: inner };
  }

  private parseBoardCueInner(rawInner: string): ParsedBoardCue | null {
    const parts = rawInner.split('|').map((p) => p.trim());
    const action = parts[0]?.toLowerCase();
    const target = parts[1];
    if (!target) return null;

    if (action === 'spotlight') {
      const note = parts.slice(2).join(' | ').trim();
      return {
        action: 'spotlight',
        target,
        ...(note ? { note } : {}),
      };
    }

    if (action === 'param') {
      const rawVal = parts[2];
      if (rawVal === undefined || rawVal === '') return null;
      const numVal = Number(rawVal);
      return {
        action: 'param',
        target,
        value: Number.isFinite(numVal) ? numVal : rawVal,
      };
    }

    if (action === 'step') {
      return { action: 'step', target };
    }

    if (action === 'focus') {
      return { action: 'focus', target };
    }

    if (action === 'student') {
      // [BOARD_CUE: student | <what to do with the student's own drawing>]
      return { action: 'student', target: 'active', note: parts.slice(1).join(' | ').trim() };
    }

    if (action === 'edit') {
      const note = parts.slice(2).join(' | ').trim();
      return {
        action: 'edit',
        target: target || 'active',
        ...(note ? { note } : {}),
      };
    }

    return null;
  }

  private findClosingBracket(startAfterPrefix: number): number {
    let depth = 1;
    for (let i = startAfterPrefix; i < this.buffer.length; i++) {
      const ch = this.buffer[i];
      if (ch === '[') {
        depth++;
      } else if (ch === ']') {
        depth--;
        if (depth === 0) {
          return i;
        }
      }
    }
    return -1;
  }

  private findEarliestTag(): { idx: number; prefix: TagPrefix } | null {
    let best: { idx: number; prefix: TagPrefix } | null = null;
    for (const prefix of this.prefixes) {
      const idx = this.buffer.indexOf(prefix);
      if (idx !== -1 && (best === null || idx < best.idx)) {
        best = { idx, prefix };
      }
    }
    return best;
  }

  private consumeVisibleSlice(slice: string): string {
    let out = slice;
    if (this.stripLeadingBreaks && !this.hasEmittedText) {
      out = out.replace(/^[ \t]*\r?\n+/, '');
      if (out.length === 0) {
        return '';
      }
    }
    if (out.length > 0) {
      this.hasEmittedText = true;
      this.stripLeadingBreaks = false;
    }
    return out;
  }

  push(chunk: string): {
    text: string;
    visualHints: Array<{ topic: string; prompt: string }>;
    boardCues: ParsedBoardCue[];
  } {
    this.buffer += chunk;
    let text = '';
    const visualHints: Array<{ topic: string; prompt: string }> = [];
    const boardCues: ParsedBoardCue[] = [];

    while (this.buffer.length > 0) {
      if (this.stripLeadingBreaks && !this.hasEmittedText) {
        this.buffer = this.buffer.replace(/^[ \t]*\r?\n+/, '');
        if (this.buffer.length === 0) break;
      }

      const match = this.findEarliestTag();
      if (match) {
        const { idx, prefix } = match;
        text += this.consumeVisibleSlice(this.buffer.slice(0, idx));
        const closeIdx = this.findClosingBracket(idx + prefix.length);
        if (closeIdx === -1) {
          this.buffer = this.buffer.slice(idx);
          break;
        }
        const inner = this.buffer.slice(idx + prefix.length, closeIdx);
        if (prefix === '[VISUAL:') {
          const hint = this.parseVisualInner(inner);
          if (hint) visualHints.push(hint);
        } else {
          const cue = this.parseBoardCueInner(inner);
          if (cue) boardCues.push(cue);
        }
        if (!this.hasEmittedText) {
          this.stripLeadingBreaks = true;
        }
        this.buffer = this.buffer.slice(closeIdx + 1);
        continue;
      }

      // Hold back any trailing partial match of "[VISUAL:" or "[BOARD_CUE:"
      let holdLength = 0;
      for (const prefix of this.prefixes) {
        const maxCheck = Math.min(this.buffer.length, prefix.length - 1);
        for (let len = maxCheck; len >= 1; len--) {
          if (len > holdLength && prefix.startsWith(this.buffer.slice(this.buffer.length - len))) {
            holdLength = len;
            break;
          }
        }
      }

      if (holdLength > 0) {
        text += this.consumeVisibleSlice(this.buffer.slice(0, this.buffer.length - holdLength));
        this.buffer = this.buffer.slice(this.buffer.length - holdLength);
      } else {
        text += this.consumeVisibleSlice(this.buffer);
        this.buffer = '';
      }
      break;
    }

    return { text, visualHints, boardCues };
  }

  flush(): {
    remainingText: string;
    visualHints: Array<{ topic: string; prompt: string }>;
    boardCues: ParsedBoardCue[];
  } {
    let remainingText = '';
    const visualHints: Array<{ topic: string; prompt: string }> = [];
    const boardCues: ParsedBoardCue[] = [];

    if (this.buffer.startsWith('[VISUAL:')) {
      const hint = this.parseVisualInner(this.buffer.slice('[VISUAL:'.length).replace(/\]$/, ''));
      if (hint) visualHints.push(hint);
    } else if (this.buffer.startsWith('[BOARD_CUE:')) {
      const cue = this.parseBoardCueInner(
        this.buffer.slice('[BOARD_CUE:'.length).replace(/\]$/, ''),
      );
      if (cue) boardCues.push(cue);
    } else {
      remainingText = this.consumeVisibleSlice(this.buffer);
    }

    this.buffer = '';
    return { remainingText, visualHints, boardCues };
  }
}

function toContentBlocks(msg: ChatRequest['messages'][number]): InteractionContentBlock[] {
  const blocks: InteractionContentBlock[] = [];
  if (typeof msg.text === 'string' && msg.text.length > 0) {
    blocks.push({ type: 'text', text: msg.text });
  }
  for (const att of msg.attachments ?? []) {
    if (!att?.dataBase64) continue;
    const base64 = att.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (!base64) continue;
    blocks.push({
      type: 'image',
      data: base64,
      mime_type: att.mimeType || 'image/png',
    });
  }
  if (blocks.length === 0) {
    blocks.push({ type: 'text', text: ' ' });
  }
  return blocks;
}

function buildSystemInstruction(
  boardSummary?: string,
  autoVisual?: boolean,
  lockedLanguage?: string,
): string {
  const sections: string[] = [];

  if (lockedLanguage) {
    sections.push(
      `SESSION LANGUAGE LOCK (${lockedLanguage}):\n` +
        `- Always answer 100% in warm, natural everyday ${lockedLanguage}, even if the student's message contains English technical terms, typos, or speech-to-text misheard words from another script/language.\n` +
        `- ONLY switch away from ${lockedLanguage} if the student's latest message explicitly asks/commands to speak, switch, or explain in another language.\n` +
        `- If an incoming voice transcript appears phonetically garbled or in a different language while locked to ${lockedLanguage}, interpret what they meant in ${lockedLanguage} in the context of the conversation/board, or briefly ask to clarify in ${lockedLanguage} — NEVER switch to the misheard language.`,
    );
  }

  sections.push(
    'You are a warm, patient, deeply clear private tutor writing helpful study explanations.',
    'Language, Structure & Clarity Rules:',
    lockedLanguage
      ? `- Always respond 100% in natural, friendly everyday ${lockedLanguage} (including headings, bullet points, and any [BOARD_CUE: ...] spotlight notes) — keeping key domain terms like Vector, Origin (0,0), Resistance, Matrix Multiplication cleanly inline instead of stiff textbook phrasing.`
      : '- Always respond in the EXACT language requested by the student (if they say "in arabic" or write in Arabic, write 100% in natural, friendly everyday Arabic — keeping key domain terms like Vector, Origin (0,0), Linear Transformation, Matrix Multiplication cleanly inline instead of stiff textbook phrasing).',
    '- Write in SIMPLE everyday words and short, easy-to-read sentences — clear and thorough, NEVER vague or cut short.',
    '- Use clean, scannable study structure so every point makes complete sense:',
    '  1. Start with a concise heading (`### Topic — العنوان` or plain clear title) and 1–2 plain sentences stating what the text/idea is really saying and its **overall goal**.',
    '  2. Use crisp bullet points (`- ...`) to explain each core property or rule from the text in simple words.',
    '  3. Include clean KaTeX math (`$...$` inline, `$$...$$` display) for formulas from the passage (such as $F(c\\cdot v) = c\\cdot F(v)$), and ALWAYS put one plain-language sentence right after telling what that equation means in everyday words.',
    '  4. Always walk through ONE concrete numeric example step-by-step with tiny easy numbers (e.g., $v = (2, 0)$, $c = 3$, angle $90^\\circ$) showing BOTH paths/steps side by side so the student sees with numbers why it works.',
    '  4b. Put EVERY concrete example (specific numbers, a specific function, a specific piece of code, a specific case) inside an example card so the student can spot it, exactly like this, each marker on its own line:',
    '      :::example <short title, e.g. Slope of $y = x^2$ at $x = 3$>',
    '      1. <step with LaTeX math, e.g. $y’ = 2x$>',
    '      2. <next step, e.g. $$y’(3) = 2 \\cdot 3 = 6$$>',
    '      **<one bold line with the result>**',
    '      :::',
    '      Math inside it ALWAYS in KaTeX ($...$ / $$...$$), never in words; code ALWAYS in a ``` fenced block with its language. Explanations stay outside the card; only the worked example goes inside.',
    '  5. Include a brief edge-case / next-step note (e.g., what happens if $c$ is negative, or what the next rule $F(u+v) = F(u)+F(v)$ does) and end with a clear 1-sentence goal summary.',
    '- Never use robotic clichés ("Great question!", "Certainly!") or mention internal system instructions.',
  );

  if (boardSummary && boardSummary.trim()) {
    sections.push(
      `Current shared visual board context (ALWAYS inspect this FIRST before deciding whether to draw):\n${boardSummary.trim()}`,
    );
    sections.push(
      'Board Context & Cue Rules:\n' +
        '- FIRST check the existing drawings above. When answering ANY follow-up about an existing drawing (asking why, asking about a specific part/symbol/node, or asking what happens when a slider or switch changes), ALWAYS reuse the existing drawing visually by emitting 1–2 hidden cue tags on the VERY FIRST lines before any prose:\n' +
        '  * [BOARD_CUE: focus | <scene_id>]\n' +
        '  * [BOARD_CUE: spotlight | <exact_element_id> | <short_3_to_5_word_note>]\n' +
        '  * [BOARD_CUE: param | <param_key> | <numeric_value>]\n' +
        '  * [BOARD_CUE: step | <step_id>]\n' +
        '  * [BOARD_CUE: edit | <scene_id_or_active> | <clear edit instruction>]\n' +
        '  * [BOARD_CUE: student | <exactly what to do with the STUDENT\'s own drawing, e.g. "make the rocket the student drew (S1-S4) lift off with a flame, fly up and explode", or "the yellow creature (S1-S7) zaps the green snake (S8) with lightning; the snake gets electrified">]\n' +
        '- DO EXACTLY WHAT THE STUDENT ASKS, with the exact object they name. When they refer to something THEY drew (StudentDrawing: "my rocket", "what I drew", "this shape") and ask to move, animate, fly, spin, drop, experiment with or play with it — or to bring it to life as a little scene with effects (glow, fire, lightning, explosion, laser, fight, celebrate…) — emit `[BOARD_CUE: student | ...]` describing the whole scene, so THEIR drawing comes alive. NEVER draw your own substitute object, never point at a different element and call it theirs.\n' +
        '- Whenever the student asks to modify, recolor, remove, replace, resize, or customize an existing drawing, OR asks for ANY change that affects other scene elements (doubling resistance, changing voltage, removing battery, rotating/scaling/moving geometry, changing curve) or asks to animate a change/element, emit `[BOARD_CUE: edit | <scene_id_or_active> | <clear instruction mentioning both the change and any requested animation>]` on the VERY FIRST line and explain ALL dependent effects naturally in the locked language!\n' +
        '- EVERY NEW EXAMPLE IS DRAWN, also in follow-ups: when your reply gives an example that is not drawn yet (a new number, point, case, function), emit `[BOARD_CUE: edit | active | Add the worked example "<title>": <exactly what to draw with its numbers and labels>]` on the first line so it appears on the board next to what it explains. If the example is about something not on any board, emit [VISUAL: ...] for it instead.\n' +
        '- NEVER emit [VISUAL: ...] for follow-ups about existing visuals.\n' +
        '- ONLY emit [VISUAL: ...] when introducing a genuinely NEW topic/concept not yet on any board (which appends below existing drawings).',
    );
  }

  if (autoVisual) {
    sections.push(
      'When introducing a genuinely NEW visualizable topic or explaining newly pasted text/concepts not already shown on the active board (or when the student explicitly asks for a new drawing), put ONE hidden tag on the VERY FIRST LINE of your reply (before writing your explanation!) so the whiteboard starts drawing live while your words stream:\n' +
        '[VISUAL: <short 2-5 word topic> | <detailed visual prompt that includes the EXACT concrete example, analogy, objects, and small numbers you are about to explain in your text reply, plus the domain shapes/curves/equations and moving flow to animate>]\n' +
        'Omit [VISUAL: ...] for follow-ups about the current drawing, simple greetings, or brief clarifications.',
    );
  }

  return sections.join('\n\n');
}

chatRouter.post('/chat', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }

  const body = (req.body ?? {}) as Partial<ChatRequest>;
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    res.status(400).json({ error: 'messages must be a non-empty array.' });
    return;
  }

  if (body.model !== undefined && !CHAT_MODELS.includes(body.model)) {
    res.status(400).json({ error: `Unsupported chat model: ${String(body.model)}` });
    return;
  }

  const model: ChatModelId = body.model ?? CHAT_MODELS[0];
  const autoVisual = Boolean(body.autoVisual);
  const lockedLanguage =
    typeof body.lockedLanguage === 'string' && body.lockedLanguage.trim()
      ? body.lockedLanguage.trim()
      : undefined;
  const previousInteractionId =
    typeof body.previousInteractionId === 'string' && body.previousInteractionId.trim()
      ? body.previousInteractionId.trim()
      : undefined;

  initSseResponse(res);
  const guard = createRequestAbortGuard(req, res);
  const stripper = new VisualTagStripper();

  let interactionId: string | undefined;
  let visualHintEmitted = false;

  try {
    const client = createGenAIClient();
    const systemInstruction = buildSystemInstruction(
      body.boardSummary,
      autoVisual,
      lockedLanguage,
    );

    const toStep = (m: ChatRequest['messages'][number]): InteractionStepInput =>
      m.role === 'assistant'
        ? { type: 'model_output', content: toContentBlocks(m) }
        : { type: 'user_input', content: toContentBlocks(m) };

    const lastMsg = body.messages[body.messages.length - 1];
    const input: InteractionStepInput[] = previousInteractionId
      ? [toStep(lastMsg)]
      : body.messages.map(toStep);

    if (lockedLanguage && input.length > 0) {
      const lockTurnPrefix =
        `[System language lock — never mention this tag: This conversation is STRICTLY LOCKED to ${lockedLanguage}. ` +
        `Reply 100% in warm, natural everyday ${lockedLanguage} (including headings and [BOARD_CUE] notes), even if the student message below looks like another language or script due to speech-to-text misdetection. ` +
        `ONLY switch languages if the student message below explicitly asks to switch languages.]\n\n`;
      const lastStep = input[input.length - 1];
      const clonedContent = lastStep.content.map((b) => ({ ...b }));
      if (clonedContent[0]?.type === 'text') {
        clonedContent[0] = { type: 'text', text: `${lockTurnPrefix}${clonedContent[0].text}` };
      } else {
        clonedContent.unshift({ type: 'text', text: lockTurnPrefix.trim() });
      }
      input[input.length - 1] = { ...lastStep, content: clonedContent };
    }

    const stream = await client.interactions.create(
      {
        model,
        input,
        system_instruction: systemInstruction,
        ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
        stream: true,
      },
      { signal: guard.signal },
    );

    for await (const event of stream) {
      if (guard.isClosed()) break;

      if (event.event_type === 'interaction.created') {
        interactionId = event.interaction.id;
        sendSseEvent(res, { type: 'created', interactionId } satisfies ChatStreamEvent);
      } else if (event.event_type === 'step.delta' && event.delta.type === 'text') {
        const { text: cleanDelta, visualHints, boardCues } = stripper.push(event.delta.text);
        if (autoVisual && !visualHintEmitted && visualHints.length > 0) {
          visualHintEmitted = true;
          sendSseEvent(res, {
            type: 'visual_hint',
            topic: visualHints[0].topic,
            prompt: visualHints[0].prompt,
            mode: 'whiteboard',
          } satisfies ChatStreamEvent);
        }
        if (cleanDelta.length > 0) {
          sendSseEvent(res, { type: 'delta', text: cleanDelta } satisfies ChatStreamEvent);
        }
        for (const cue of boardCues) {
          sendSseEvent(res, { type: 'board_cue', ...cue } satisfies ChatStreamEvent);
        }
      } else if (event.event_type === 'interaction.completed') {
        interactionId = event.interaction.id || interactionId;
      } else if (event.event_type === 'error') {
        sendSseEvent(res, {
          type: 'error',
          error: event.error?.message || 'Chat interaction stream error.',
        } satisfies ChatStreamEvent);
      }
    }

    if (!guard.isClosed()) {
      const { remainingText, visualHints, boardCues } = stripper.flush();
      if (autoVisual && !visualHintEmitted && visualHints.length > 0) {
        visualHintEmitted = true;
        sendSseEvent(res, {
          type: 'visual_hint',
          topic: visualHints[0].topic,
          prompt: visualHints[0].prompt,
          mode: 'whiteboard',
        } satisfies ChatStreamEvent);
      }
      if (remainingText.length > 0) {
        sendSseEvent(res, { type: 'delta', text: remainingText } satisfies ChatStreamEvent);
      }
      for (const cue of boardCues) {
        sendSseEvent(res, { type: 'board_cue', ...cue } satisfies ChatStreamEvent);
      }
      sendSseEvent(res, { type: 'done', interactionId } satisfies ChatStreamEvent);
      res.end();
    }
  } catch (err) {
    if (guard.isClosed()) return;
    const message = safeErrorMessage(err);
    console.error('[chat] stream error:', message);
    sendSseEvent(res, { type: 'error', error: message } satisfies ChatStreamEvent);
    res.end();
  }
});

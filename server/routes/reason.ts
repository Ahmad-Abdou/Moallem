import { Router } from 'express';
import type { ReasonRequest, ReasonResponse } from '../../src/shared/types';
import {
  createGenAIClient,
  createRequestAbortGuard,
  extractInteractionText,
  hasValidApiKey,
  parseJsonSafe,
  safeErrorMessage,
} from '../lib/genai';

export const reasonRouter = Router();

const REASON_MODEL = 'gemini-4-neon';

const REASON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['summary', 'steps'],
  properties: {
    summary: { type: 'string', description: 'Clear, direct answer to the student question.' },
    steps: {
      type: 'array',
      description: 'Ordered step-by-step derivation or reasoning chain.',
      items: { type: 'string' },
    },
    equationLatex: {
      type: 'string',
      description: 'Optional key LaTeX equation summarizing the result.',
    },
    recommendedVisualPrompt: {
      type: 'string',
      description: 'Optional prompt for the Visual Director if a board diagram or plot would help.',
    },
  },
};

reasonRouter.post('/reason', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }

  const body = (req.body ?? {}) as Partial<ReasonRequest>;
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (!question) {
    res.status(400).json({ error: 'Missing question.' });
    return;
  }

  const guard = createRequestAbortGuard(req, res);

  try {
    const client = createGenAIClient();
    const contextParts: string[] = [];
    if (typeof body.contextSummary === 'string' && body.contextSummary.trim()) {
      contextParts.push(`Session context:\n${body.contextSummary.trim()}`);
    }
    if (body.boardManifest) {
      contextParts.push(
        `Current board manifest (${body.boardManifest.title}, step ${body.boardManifest.currentStepId}):\n` +
          JSON.stringify(body.boardManifest),
      );
    }

    const input =
      contextParts.length > 0
        ? `${contextParts.join('\n\n')}\n\nStudent question requiring deep reasoning:\n${question}`
        : question;

    const interaction = await client.interactions.create(
      {
        model: REASON_MODEL,
        input,
        system_instruction:
          'You are a crystal-clear private tutor helper supporting a live tutoring session. ' +
          'Write the summary and steps in simple everyday words, short plain sentences, and tiny easy real numbers (no textbook jargon or markdown heading clutter). ' +
          'Only include equationLatex when a math formula is explicitly asked for or strictly essential.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: REASON_SCHEMA,
        },
      },
      { signal: guard.signal },
    );

    if (guard.isClosed()) return;

    const rawText = extractInteractionText(interaction);
    const parsed = parseJsonSafe<Partial<ReasonResponse>>(rawText);

    const summary =
      typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : rawText.trim() || 'Reasoning completed.';

    const steps = Array.isArray(parsed?.steps)
      ? parsed.steps.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];

    const payload: ReasonResponse = {
      summary,
      steps: steps.length > 0 ? steps : [summary],
      ...(typeof parsed?.equationLatex === 'string' && parsed.equationLatex.trim()
        ? { equationLatex: parsed.equationLatex.trim() }
        : {}),
      ...(typeof parsed?.recommendedVisualPrompt === 'string' && parsed.recommendedVisualPrompt.trim()
        ? { recommendedVisualPrompt: parsed.recommendedVisualPrompt.trim() }
        : {}),
    };

    res.json(payload);
  } catch (err) {
    if (guard.isClosed()) return;
    const message = safeErrorMessage(err);
    console.error('[reason] error:', message);
    res.status(500).json({ error: message });
  }
});

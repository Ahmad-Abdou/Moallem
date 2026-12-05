import type { Request, Response } from 'express';
import { GoogleGenAI, type GoogleGenAIInteraction } from '@google/genai';

/**
 * Checks whether a real GEMINI_API_KEY is configured in the environment.
 */
export function hasValidApiKey(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'your-key-here');
}

/**
 * Returns the configured GEMINI_API_KEY or throws if missing/placeholder.
 */
export function getApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'your-key-here') {
    throw new Error('GEMINI_API_KEY is not configured in .env.');
  }
  return key;
}

/**
 * Creates a GoogleGenAI SDK instance. Pass `apiVersion: 'v1beta'` for authTokens.
 */
export function createGenAIClient(apiVersion?: string): GoogleGenAI {
  const apiKey = getApiKey();
  return apiVersion
    ? new GoogleGenAI({ apiKey, httpOptions: { apiVersion } })
    : new GoogleGenAI({ apiKey });
}

/**
 * Initializes Server-Sent Events headers and flushes immediately.
 */
export function initSseResponse(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

/**
 * Writes a single JSON payload as an SSE `data:` frame if the stream is still open.
 */
export function sendSseEvent(res: Response, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

/**
 * Wires an AbortController to response `close` so premature client disconnects
 * cancel upstream requests cleanly without triggering on normal POST body completion.
 */
export function createRequestAbortGuard(_req: Request, res: Response): {
  signal: AbortSignal;
  isClosed: () => boolean;
} {
  const controller = new AbortController();
  let closed = false;

  const onClose = () => {
    // Only abort if the response hasn't cleanly finished writing
    if (!res.writableFinished && !res.writableEnded) {
      closed = true;
      controller.abort();
    }
  };

  res.on('close', onClose);

  return {
    signal: controller.signal,
    isClosed: () => closed || res.writableEnded || res.destroyed,
  };
}

/**
 * Strips leading/trailing markdown code fences (```json ... ``` or ```html ... ```).
 */
export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:[a-zA-Z0-9_-]+)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  if (fenceMatch) {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

/**
 * Safely parses JSON from model output, stripping markdown fences and extracting
 * the outermost JSON object if extra prose surrounds it.
 */
export function parseJsonSafe<T = unknown>(raw: string): T | null {
  const cleaned = stripCodeFences(raw);
  if (!cleaned) return null;

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Extracts concatenated text from a non-streaming Interaction response.
 */
export function extractInteractionText(interaction: GoogleGenAIInteraction): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text;
  }

  const parts: string[] = [];
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (block.type === 'text' && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
    }
  }
  return parts.join('');
}

/**
 * Extracts the first image block (base64 data + mime_type) from an Interaction response.
 */
export function extractInteractionImage(
  interaction: GoogleGenAIInteraction,
): { data: string; mimeType: string } | null {
  if (interaction.output_image?.data) {
    return {
      data: interaction.output_image.data,
      mimeType: interaction.output_image.mime_type || 'image/png',
    };
  }

  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (block.type === 'image' && block.data) {
          return {
            data: block.data,
            mimeType: block.mime_type || 'image/png',
          };
        }
      }
    }
  }

  return null;
}

/**
 * Produces a safe error message for HTTP/SSE responses without exposing keys or tokens.
 */
export function safeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  let sanitized = raw.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]');
  if (apiKey && apiKey.length > 6) {
    sanitized = sanitized.split(apiKey).join('[REDACTED_KEY]');
  }
  return sanitized || 'Unexpected backend error';
}

import { Router } from 'express';
import { IMAGE_MODEL, type ImageRequest, type ImageResponse } from '../../src/shared/types';
import {
  createGenAIClient,
  createRequestAbortGuard,
  extractInteractionImage,
  hasValidApiKey,
  safeErrorMessage,
} from '../lib/genai';

export const imageRouter = Router();

const VALID_ASPECT_RATIOS = new Set([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
]);

imageRouter.post('/image', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }

  const body = (req.body ?? {}) as Partial<ImageRequest>;
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    res.status(400).json({ error: 'Missing image prompt.' });
    return;
  }

  const guard = createRequestAbortGuard(req, res);

  try {
    const client = createGenAIClient();
    const aspectRatio =
      typeof body.aspectRatio === 'string' && VALID_ASPECT_RATIOS.has(body.aspectRatio)
        ? body.aspectRatio
        : undefined;

    const imageFormat = aspectRatio
      ? ({ type: 'image', aspect_ratio: aspectRatio } as const)
      : ({ type: 'image' } as const);

    const interaction = await client.interactions.create(
      {
        model: IMAGE_MODEL,
        input:
          `Create a crisp, educational, dark-slate friendly diagram/illustration suitable for a tutoring whiteboard: ${prompt}`,
        response_format: [imageFormat as { type: 'image' }],
      },
      { signal: guard.signal },
    );

    if (guard.isClosed()) return;

    const extracted = extractInteractionImage(interaction);
    if (!extracted) {
      res.status(502).json({ error: 'Image model returned no image data.' });
      return;
    }

    const dataUrl = extracted.data.startsWith('data:')
      ? extracted.data
      : `data:${extracted.mimeType};base64,${extracted.data}`;

    const payload: ImageResponse = {
      dataUrl,
      mimeType: extracted.mimeType,
    };
    res.json(payload);
  } catch (err) {
    if (guard.isClosed()) return;
    const message = safeErrorMessage(err);
    console.error('[image] error:', message);
    res.status(500).json({ error: message });
  }
});

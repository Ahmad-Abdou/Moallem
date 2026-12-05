import { Router } from 'express';
import {
  CHAT_MODELS,
  IMAGE_MODEL,
  LIVE_MODEL,
  VISUAL_MODEL,
  type HealthResponse,
} from '../../src/shared/types';
import { hasValidApiKey } from '../lib/genai';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  const payload: HealthResponse = {
    ok: true,
    hasKey: hasValidApiKey(),
    models: {
      live: LIVE_MODEL,
      visual: VISUAL_MODEL,
      chat: CHAT_MODELS,
      image: IMAGE_MODEL,
    },
  };
  res.json(payload);
});

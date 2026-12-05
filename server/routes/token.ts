import { Router } from 'express';
import { LIVE_MODEL, type TokenResponse } from '../../src/shared/types';
import { createGenAIClient, hasValidApiKey, safeErrorMessage } from '../lib/genai';

export const tokenRouter = Router();

tokenRouter.post('/token', async (_req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }

  try {
    // v1beta is required by Gemini Developer API for ephemeral authTokens
    const client = createGenAIClient('v1beta');
    const now = Date.now();
    const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

    const authToken = await client.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
      },
    });

    if (!authToken.name) {
      res.status(502).json({ error: 'Ephemeral token creation returned an empty token.' });
      return;
    }

    const payload: TokenResponse = {
      token: authToken.name,
      model: LIVE_MODEL,
      expiresAt: expireTime,
    };
    res.json(payload);
  } catch (err) {
    const message = safeErrorMessage(err);
    console.error('[token] failed to mint ephemeral token:', message);
    res.status(500).json({ error: message });
  }
});

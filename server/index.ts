import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { healthRouter } from './routes/health';
import { tokenRouter } from './routes/token';
import { chatRouter } from './routes/chat';
import { visualRouter } from './routes/visual';
import { reasonRouter } from './routes/reason';
import { imageRouter } from './routes/image';
import { traceRouter } from './routes/trace';
import { sessionsRouter } from './routes/sessions';
import { hasValidApiKey, safeErrorMessage } from './lib/genai';

const PORT = Number(process.env.PORT ?? 8787);

export const app = express();

app.use(express.json({ limit: '15mb' }));

app.use('/api', healthRouter);
app.use('/api', tokenRouter);
app.use('/api', chatRouter);
app.use('/api', visualRouter);
app.use('/api', reasonRouter);
app.use('/api', imageRouter);
app.use('/api', traceRouter);
app.use('/api', sessionsRouter);

// Global JSON / Express error handler (never leaks API keys or tokens)
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;
  if (!res.headersSent) {
    res.status(status).json({ error: safeErrorMessage(err) });
  }
});

app.listen(PORT, () => {
  const keyStatus = hasValidApiKey() ? 'GEMINI_API_KEY configured' : 'GEMINI_API_KEY missing';
  console.log(`[tutor-server] listening on http://localhost:${PORT} (${keyStatus})`);
});

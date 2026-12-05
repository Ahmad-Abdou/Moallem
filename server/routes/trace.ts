import { Router } from 'express';
import { appendFile, mkdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * The page's Sync Trace (voice, board, checks, with timings) plus what the
 * tutor and the student said, mirrored to logs/sync-trace.log so a lesson can
 * be looked at afterwards. Local file only (git-ignored).
 */
export const traceRouter = Router();

const LOG_DIR = path.resolve(process.cwd(), 'logs');
const LOG_FILE = path.join(LOG_DIR, 'sync-trace.log');
/** Past this size the file is moved to sync-trace.log.old and started again. */
const MAX_BYTES = 5 * 1024 * 1024;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}
const oneLine = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

let writing: Promise<void> = Promise.resolve();

traceRouter.post('/trace', (req, res) => {
  const { page, entries } = (req.body ?? {}) as { page?: unknown; entries?: unknown };
  if (typeof page !== 'string' || !Array.isArray(entries)) {
    res.status(400).json({ error: 'Expected { page, entries[] }.' });
    return;
  }
  const lines = entries.slice(0, 500).map((raw) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const t = typeof e.timestamp === 'number' ? e.timestamp : Date.now();
    const detail = e.detail ? ` — ${oneLine(e.detail, 1500)}` : '';
    return `${stamp(t)} [${oneLine(page, 16)}] ${oneLine(e.lane, 10).padEnd(8)} ${oneLine(e.label, 200)}${detail}`;
  });
  writing = writing
    .then(async () => {
      await mkdir(LOG_DIR, { recursive: true });
      const size = await stat(LOG_FILE).then((s) => s.size, () => 0);
      if (size > MAX_BYTES) await rename(LOG_FILE, `${LOG_FILE}.old`).catch(() => undefined);
      await appendFile(LOG_FILE, `${lines.join('\n')}\n`, 'utf8');
    })
    .catch((err) => console.error('[trace] could not write the log:', err));
  res.json({ ok: true });
});

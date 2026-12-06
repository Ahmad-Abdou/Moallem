import { Router } from 'express';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SavedSession, SavedSessionSummary } from '../../src/shared/types';

/**
 * Saved study sessions: each one (chat, boards, the student's drawings) is a
 * JSON file in data/sessions/, named after its topic in the app. Local files
 * only (git-ignored), so a lesson survives a reload and can be picked up later.
 */
export const sessionsRouter = Router();

const SESSIONS_DIR = path.resolve(process.cwd(), 'data', 'sessions');
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const fileFor = (id: string) => path.join(SESSIONS_DIR, `${id}.json`);

function summaryOf(s: SavedSession): SavedSessionSummary {
  return {
    id: s.id,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    boards: s.boards,
    messages: s.messages,
  };
}

function isSavedSession(v: unknown, id: string): v is SavedSession {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<SavedSession>;
  return (
    s.id === id &&
    typeof s.title === 'string' &&
    typeof s.createdAt === 'number' &&
    typeof s.updatedAt === 'number' &&
    typeof s.boards === 'number' &&
    typeof s.messages === 'number' &&
    Array.isArray(s.chat) &&
    Array.isArray(s.scenes)
  );
}

/** One write at a time, so a quick save and a delete never interleave. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

sessionsRouter.get('/sessions', async (_req, res, next) => {
  try {
    const names = await readdir(SESSIONS_DIR).catch(() => [] as string[]);
    const list: SavedSessionSummary[] = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (!ID_RE.test(id)) continue;
      try {
        const parsed: unknown = JSON.parse(await readFile(fileFor(id), 'utf8'));
        if (isSavedSession(parsed, id)) list.push(summaryOf(parsed));
      } catch {
        /* skip a broken file instead of failing the whole list */
      }
    }
    list.sort((a, b) => b.updatedAt - a.updatedAt);
    res.json({ sessions: list });
  } catch (err) {
    next(err);
  }
});

sessionsRouter.get('/sessions/:id', async (req, res, next) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid session id.' });
    return;
  }
  try {
    const raw = await readFile(fileFor(id), 'utf8').catch(() => null);
    if (raw === null) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    res.type('application/json').send(raw);
  } catch (err) {
    next(err);
  }
});

sessionsRouter.put('/sessions/:id', async (req, res, next) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid session id.' });
    return;
  }
  const body: unknown = req.body;
  if (!isSavedSession(body, id)) {
    res.status(400).json({ error: 'Expected a saved session with this id.' });
    return;
  }
  try {
    await serial(async () => {
      await mkdir(SESSIONS_DIR, { recursive: true });
      const tmp = `${fileFor(id)}.tmp`;
      await writeFile(tmp, JSON.stringify(body), 'utf8');
      await rename(tmp, fileFor(id));
    });
    res.json({ ok: true, session: summaryOf(body) });
  } catch (err) {
    next(err);
  }
});

sessionsRouter.delete('/sessions/:id', async (req, res, next) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid session id.' });
    return;
  }
  try {
    await serial(() => unlink(fileFor(id)).catch(() => undefined));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Incremental parser for a streamed chalk-scene JSON object.
 *
 * The director is asked to write the small header first (title, subtitle,
 * durationMs, steps, captions) and the `elements` array LAST, ordered by `start`.
 * That lets the board open with its title and story beats after a few hundred
 * bytes, and then draw each element the moment its JSON object is complete —
 * instead of showing a loader until the whole scene has been generated.
 */
import { parseJsonSafe } from './genai';

const ELEMENTS_KEY_RE = /"elements"\s*:\s*\[/;

export class ChalkStreamParser {
  private text = '';
  private header: Record<string, unknown> | null = null;
  /** Index in `text` right after the `[` of the elements array (-1 until seen). */
  private arrayStart = -1;
  private scanPos = 0;
  private depth = 0;
  private inString = false;
  private escaped = false;
  private objStart = -1;
  private closed = false;
  readonly elements: Record<string, unknown>[] = [];

  /** Feeds more model text. Returns how many new complete elements were parsed. */
  push(chunk: string): number {
    this.text += chunk;
    if (this.arrayStart < 0) {
      const m = ELEMENTS_KEY_RE.exec(this.text);
      if (!m) return 0;
      this.arrayStart = m.index + m[0].length;
      this.scanPos = this.arrayStart;
      this.header = this.parseHeader(this.text.slice(0, m.index));
    }
    return this.scanElements();
  }

  /** Top-level fields written before `elements` (null if unparseable / not yet seen). */
  getHeader(): Record<string, unknown> | null {
    return this.header;
  }

  /** True once the closing `]` of the elements array was read. */
  isElementsClosed(): boolean {
    return this.closed;
  }

  getFullText(): string {
    return this.text;
  }

  private parseHeader(prefix: string): Record<string, unknown> | null {
    const open = prefix.indexOf('{');
    if (open < 0) return null;
    const body = prefix.slice(open).replace(/,\s*$/, '').trimEnd();
    const parsed = parseJsonSafe<unknown>(`${body}}`);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  }

  private scanElements(): number {
    let added = 0;
    const t = this.text;
    for (; this.scanPos < t.length && !this.closed; this.scanPos++) {
      const ch = t[this.scanPos];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (ch === '\\') this.escaped = true;
        else if (ch === '"') this.inString = false;
        continue;
      }
      if (ch === '"') {
        this.inString = true;
      } else if (ch === '{' || ch === '[') {
        if (this.depth === 0 && ch === '{') this.objStart = this.scanPos;
        this.depth += 1;
      } else if (ch === '}' || ch === ']') {
        if (this.depth === 0 && ch === ']') {
          this.closed = true;
          break;
        }
        this.depth -= 1;
        if (this.depth === 0 && ch === '}' && this.objStart >= 0) {
          const obj = parseJsonSafe<unknown>(t.slice(this.objStart, this.scanPos + 1));
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            this.elements.push(obj as Record<string, unknown>);
            added += 1;
          }
          this.objStart = -1;
        }
      }
    }
    return added;
  }
}

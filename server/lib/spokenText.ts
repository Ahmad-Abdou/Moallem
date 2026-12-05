/**
 * Writes what the voice tutor SAID the way a student should READ it: every
 * number as digits, points as (x, y), spoken math as LaTeX. Every other word
 * stays exactly as spoken (no translating, no summarising), and a rewrite that
 * changed real words is refused.
 *
 * The client already shows digits from a rule-based pass while the tutor
 * talks (src/shared/spokenNumbers.ts); this pass handles what rules cannot:
 * "the points four and zero" → (4, 0), "x squared plus one" → x² + 1.
 */
import { VISUAL_MODEL, type SpokenTextRequest } from '../../src/shared/types';
import { isFaithfulRewrite } from '../../src/shared/spokenNumbers';
import { createGenAIClient, extractInteractionText } from './genai';

const SYSTEM = [
  'You get the transcript of what a voice tutor just said to a student. Rewrite ONLY how numbers and math are written, so it reads well in a chat. Every other word stays exactly as it is: same language, same words, same order.',
  '',
  '- Every number as Western digits 0–9: "three" → 3, "twenty-five" → 25, "two point five" → 2.5, "ثلاثة وعشرون" → 23, "صفر" → 0, "مئة وثمانون" → 180.',
  '- A point or coordinates as inline math: "the point four and zero" → "the point $(4, 0)$"; "عند النقاط صفر وصفر، وأربعة وصفر" → "عند النقاط $(0, 0)$، و$(4, 0)$".',
  '- Spoken math as inline LaTeX in $…$: "x squared" → $x^2$, "two times three equals six" → $2 \times 3 = 6$, "إكس تربيع زائد واحد" → $x^2 + 1$, "minus three" → $-3$, "one half of eight" → $\frac{1}{2}$ of 8, "ثلاثة على أربعة" → $\frac{3}{4}$.',
  '- A single plain number in a sentence stays plain digits without $: "3 sides", "3 أضلاع", "180 درجة".',
  '- Words that are not quantities stay words: "this one", "one of them", "كل واحد", "أحد الطلاب", ordinals ("first", "الأول", "الثاني"), "half of the class".',
  '- Do not translate, summarise, correct, explain, add or remove anything else. Keep the punctuation and line breaks.',
  '- If nothing needs changing, return the text unchanged.',
  '',
  'Return only the rewritten text, nothing before or after it.',
].join('\n');

/** Strips a wrapper the model may add (``` fences, quotes). */
function unwrap(s: string): string {
  let out = s.trim();
  const fence = out.match(/^```[a-z]*\n([\s\S]*?)\n```$/i);
  if (fence) out = fence[1].trim();
  if (out.length > 2 && /^["“«].*["”»]$/s.test(out)) out = out.slice(1, -1).trim();
  return out;
}

/** The rewritten text, or null when nothing changed or the rewrite is unsafe. */
export async function writeSpokenText(req: SpokenTextRequest, signal: AbortSignal): Promise<string | null> {
  const text = req.text.trim().slice(0, 4000);
  if (!text) return null;
  const client = createGenAIClient();
  const interaction = await client.interactions.create(
    {
      model: VISUAL_MODEL,
      input: [req.language ? `Language: ${req.language}` : '', `Transcript:\n${text}`].filter(Boolean).join('\n\n'),
      system_instruction: SYSTEM,
      generation_config: { thinking_level: 'minimal' },
    },
    { signal },
  );
  const out = unwrap(extractInteractionText(interaction));
  if (!out || out === text) return null;
  return isFaithfulRewrite(text, out) ? out : null;
}

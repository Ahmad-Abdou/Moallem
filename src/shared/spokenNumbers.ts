/**
 * Spoken numbers → digits, for showing what the voice tutor said.
 *
 * A speech transcript spells every number out ("at the points zero and zero,
 * four and zero", "عند النقاط صفر وصفر، وأربعة وصفر"); a student reads digits
 * far faster. This is rule-based and instant, so it can run on every update of
 * the streaming caption. The finished chat message is polished afterwards by
 * a model (points as (0, 0), spoken math as LaTeX): see polishSpokenText.
 *
 * Words that are often not numbers ("one" in "this one", واحد in "كل واحد",
 * أحد in "أحد الطلاب", ست) become digits only inside a compound number or next
 * to another number or a math word ("one and two", "plus one", "زائد واحد").
 */

type NumClass = 'unit' | 'teen' | 'tens' | 'hundreds' | 'hundredScale' | 'bigScale';

interface NumWord {
  value: number;
  cls: NumClass;
  /** Often not a number ("one", واحد, أحد, ست): needs a number nearby. */
  ambiguous?: boolean;
  /** A scale that is a number only after a count: "hundred", آلاف (three thousand). */
  needsCount?: boolean;
}

// ---------------------------------------------------------------- English ---

const EN_WORDS = new Map<string, NumWord>();
[
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
].forEach((w, i) => EN_WORDS.set(w, { value: i, cls: 'unit', ambiguous: i === 1 }));
[
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
].forEach((w, i) => EN_WORDS.set(w, { value: 10 + i, cls: 'teen' }));
['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].forEach((w, i) =>
  EN_WORDS.set(w, { value: (i + 2) * 10, cls: 'tens' }),
);
EN_WORDS.set('hundred', { value: 100, cls: 'hundredScale', needsCount: true });
EN_WORDS.set('thousand', { value: 1000, cls: 'bigScale', needsCount: true });
EN_WORDS.set('million', { value: 1e6, cls: 'bigScale', needsCount: true });
EN_WORDS.set('billion', { value: 1e9, cls: 'bigScale', needsCount: true });

const EN_MATH = new Set([
  'plus',
  'minus',
  'times',
  'equals',
  'equal',
  'over',
  'divided',
  'multiplied',
  'squared',
  'cubed',
  'power',
  'root',
]);

// ----------------------------------------------------------------- Arabic ---

/** Diacritics and tatweel off, alef forms → ا, ى → ي, ة → ه. */
export function normalizeArabic(word: string): string {
  return word
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

const AR_WORDS = new Map<string, NumWord>();
function ar(forms: string[], word: NumWord) {
  for (const f of forms) AR_WORDS.set(normalizeArabic(f), word);
}
ar(['صفر'], { value: 0, cls: 'unit' });
ar(['واحد', 'واحدة', 'أحد', 'إحدى'], { value: 1, cls: 'unit', ambiguous: true });
ar(['اثنان', 'اثنين', 'اثنتان', 'اثنتين', 'اثنا', 'اثنتا', 'اثني', 'اثنتي'], { value: 2, cls: 'unit' });
ar(['ثلاثة', 'ثلاث'], { value: 3, cls: 'unit' });
ar(['أربعة', 'أربع'], { value: 4, cls: 'unit' });
ar(['خمسة', 'خمس'], { value: 5, cls: 'unit' });
ar(['ستة'], { value: 6, cls: 'unit' });
ar(['ست'], { value: 6, cls: 'unit', ambiguous: true });
ar(['سبعة', 'سبع'], { value: 7, cls: 'unit' });
ar(['ثمانية', 'ثماني', 'ثمان'], { value: 8, cls: 'unit' });
ar(['تسعة', 'تسع'], { value: 9, cls: 'unit' });
ar(['عشرة', 'عشر'], { value: 10, cls: 'teen' });
(
  [
    [20, 'عشرون', 'عشرين'],
    [30, 'ثلاثون', 'ثلاثين'],
    [40, 'أربعون', 'أربعين'],
    [50, 'خمسون', 'خمسين'],
    [60, 'ستون', 'ستين'],
    [70, 'سبعون', 'سبعين'],
    [80, 'ثمانون', 'ثمانين'],
    [90, 'تسعون', 'تسعين'],
  ] as const
).forEach(([v, a, b]) => ar([a, b], { value: v, cls: 'tens' }));
ar(['مئة', 'مائة'], { value: 100, cls: 'hundreds' });
ar(['مئتان', 'مئتين', 'مائتان', 'مائتين'], { value: 200, cls: 'hundreds' });
(
  [
    [3, 'ثلاث'],
    [4, 'أربع'],
    [5, 'خمس'],
    [6, 'ست'],
    [7, 'سبع'],
    [8, 'ثمان'],
    [8, 'ثماني'],
    [9, 'تسع'],
  ] as const
).forEach(([u, stem]) => ar([`${stem}مئة`, `${stem}مائة`], { value: u * 100, cls: 'hundreds' }));
ar(['ألف', 'ألفا'], { value: 1000, cls: 'bigScale' });
ar(['ألفان', 'ألفين'], { value: 2000, cls: 'bigScale' });
ar(['آلاف'], { value: 1000, cls: 'bigScale', needsCount: true });
ar(['مليون'], { value: 1e6, cls: 'bigScale' });
ar(['مليونان', 'مليونين'], { value: 2e6, cls: 'bigScale' });
ar(['ملايين'], { value: 1e6, cls: 'bigScale', needsCount: true });
ar(['مليار'], { value: 1e9, cls: 'bigScale' });

/** "ثلاث مئة": a separate مئة after a unit multiplies it. */
const AR_HUNDRED = normalizeArabic('مئة');
const AR_HUNDRED_ALT = normalizeArabic('مائة');
const AR_TEN_SUFFIX = new Set(['عشر', 'عشره']);
const AR_POINT = normalizeArabic('فاصلة');
const AR_MATH = new Set(
  ['زائد', 'ناقص', 'يساوي', 'تساوي', 'يساويان', 'ضرب', 'مضروب', 'مضروبا', 'مقسوم', 'مقسوما', 'تربيع', 'تكعيب', 'أس', 'جذر'].map(
    normalizeArabic,
  ),
);
/** One-letter prefixes glued to an Arabic number: و (and), ف (so), ب (by), ل (for). */
const AR_PREFIX = /^([وف]?[بل]?)/;

// ---------------------------------------------------------------- Tokens ---

interface Token {
  text: string;
  isWord: boolean;
  /** Number word (after removing an Arabic prefix). */
  num?: NumWord;
  /** Original prefix letters kept in front of the digits ("و" of "وأربعة"). */
  prefix?: string;
  /** Has the Arabic "and" prefix و (it joins numbers: ثلاثة وعشرون). */
  andPrefix?: boolean;
  /** Plain word "and" (English), "point"/فاصلة, a math word. */
  role?: 'and' | 'point' | 'math';
  /** The raw normalized word (Arabic teens check عشر). */
  norm?: string;
}

const WORD_RE = /[\p{L}\p{M}ـ]+|[^\p{L}\p{M}ـ]+/gu;
const ARABIC_RE = /[؀-ۿ]/;

/** Splits the original prefix (with its diacritics) off an Arabic word. */
function splitArabicPrefix(word: string, prefixLetters: number): [string, string] {
  let i = 0;
  let letters = 0;
  while (i < word.length && letters < prefixLetters) {
    i++;
    letters++;
    while (i < word.length && /[ً-ٰٟـ]/.test(word[i])) i++;
  }
  return [word.slice(0, i), word.slice(i)];
}

function classify(raw: string): Token {
  const tok: Token = { text: raw, isWord: true };
  if (ARABIC_RE.test(raw)) {
    const norm = normalizeArabic(raw);
    tok.norm = norm;
    const direct = AR_WORDS.get(norm);
    if (direct) {
      tok.num = direct;
      return tok;
    }
    if (norm === AR_POINT) {
      tok.role = 'point';
      return tok;
    }
    if (AR_MATH.has(norm)) {
      tok.role = 'math';
      return tok;
    }
    const m = norm.match(AR_PREFIX);
    const prefixLen = m ? m[1].length : 0;
    // Try the longest prefix first, then shorter ones (وب → و → none).
    for (let len = prefixLen; len >= 1; len--) {
      const rest = norm.slice(len);
      // Never strip into the article: "الثلاثة" (the three) stays a word.
      if (rest.startsWith('ال') || rest.length < 2) continue;
      const word = AR_WORDS.get(rest);
      if (word) {
        const [prefix] = splitArabicPrefix(raw, len);
        tok.num = word;
        tok.prefix = prefix;
        tok.andPrefix = norm[0] === 'و';
        tok.norm = rest;
        return tok;
      }
    }
    return tok;
  }
  const lower = raw.toLowerCase();
  const en = EN_WORDS.get(lower);
  if (en) {
    tok.num = en;
    tok.norm = lower;
    return tok;
  }
  if (lower === 'and') tok.role = 'and';
  else if (lower === 'point') tok.role = 'point';
  else if (EN_MATH.has(lower)) tok.role = 'math';
  return tok;
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(WORD_RE)) {
    const s = m[0];
    out.push(/[\p{L}\p{M}]/u.test(s) ? classify(s) : { text: s, isWord: false });
  }
  return out;
}

/** Only spaces (or an English hyphen: twenty-three) between two words. */
const isTightGap = (t: Token | undefined) => !!t && !t.isWord && /^[\s-]+$/.test(t.text) && t.text.length <= 3;

// ---------------------------------------------------------------- Parser ---

interface ParsedNumber {
  start: number;
  end: number; // index of the last token used
  digits: string;
  /** Inside a compound or a decimal: an ambiguous word is surely a number. */
  compound: boolean;
}

/**
 * Reads one number starting at token i (a number word). Returns the last
 * token used and its value. Arabic order is units before tens
 * (ثلاثة وعشرون = 3 + 20); English is tens then units (twenty three).
 */
function readInteger(toks: Token[], i: number): { end: number; value: number; parts: number } | null {
  const first = toks[i].num!;
  if (first.needsCount) return null; // "hundred", آلاف: a number only after a count
  let total = 0;
  let current = first.value;
  let last: NumClass = first.cls;
  let lastValue = first.value;
  if (first.cls === 'bigScale') {
    total = first.value;
    current = 0;
  }
  let end = i;
  let parts = 1;

  for (;;) {
    let j = end + 1;
    const gap = toks[j];
    if (!isTightGap(gap)) break;
    j++;
    let viaAnd = false;
    // English "and": "a hundred and five".
    if (toks[j]?.role === 'and' && isTightGap(toks[j + 1])) {
      viaAnd = true;
      j += 2;
    }
    const next = toks[j];
    const n = next?.num;
    if (!next || !n) break;
    const arabicAnd = !!next.andPrefix;
    const joined = viaAnd || arabicAnd;
    // Prefixes other than و never continue a number (بخمسة starts a new one).
    if (next.prefix && !arabicAnd) break;

    let accepted = false;
    if (!joined) {
      // Arabic teens: ثلاثة عشر, أحد عشر, اثنا عشر.
      if (last === 'unit' && lastValue >= 1 && lastValue <= 9 && AR_TEN_SUFFIX.has(next.norm ?? '') && !next.prefix) {
        current += 10;
        last = 'teen';
        lastValue += 10;
        accepted = true;
      } else if (n.cls === 'hundredScale' || ((next.norm === AR_HUNDRED || next.norm === AR_HUNDRED_ALT) && !next.prefix)) {
        // "three hundred", "ثلاث مئة"
        if (current >= 1 && current <= 99 && (last === 'unit' || last === 'teen' || last === 'tens')) {
          current *= 100;
          last = 'hundreds';
          lastValue = current;
          accepted = true;
        }
      } else if (n.cls === 'bigScale') {
        // "two thousand", "ثلاثة آلاف", "مئة ألف"
        const scale = n.value;
        if (current >= 1 && current < 1000 && (n.needsCount || n.value === 1000 || n.value === 1e6 || n.value === 1e9)) {
          if (!n.needsCount && /[؀-ۿ]/.test(next.text) && current >= 3 && current <= 10) {
            // Arabic: 3–10 take the plural (ثلاثة آلاف), not ألف.
            break;
          }
          total += current * scale;
          current = 0;
          last = 'bigScale';
          lastValue = scale;
          accepted = true;
        }
      } else if (last === 'tens' && n.cls === 'unit' && n.value >= 1 && !ARABIC_RE.test(next.text)) {
        // English "twenty three", "twenty-three"
        current += n.value;
        last = 'unit';
        lastValue = n.value;
        accepted = true;
      } else if ((last === 'hundreds' || last === 'hundredScale') && n.value >= 1 && n.value < 100 && !ARABIC_RE.test(next.text)) {
        // English "one hundred five", "one hundred twenty"
        current += n.value;
        last = n.cls;
        lastValue = n.value;
        accepted = true;
      } else if (last === 'bigScale' && n.value >= 1 && n.value < 1000 && !ARABIC_RE.test(next.text)) {
        current = n.value;
        last = n.cls;
        lastValue = n.value;
        accepted = true;
      }
    } else {
      // Joined by "and" / و.
      if (arabicAnd && last === 'unit' && lastValue >= 1 && lastValue <= 9 && n.cls === 'tens') {
        current += n.value; // ثلاثة وعشرون
        last = 'tens';
        lastValue = n.value;
        accepted = true;
      } else if (last === 'hundreds' && n.value >= 1 && n.value < 100) {
        current += n.value; // مئة وخمسة, "one hundred and five"
        last = n.cls;
        lastValue = n.value;
        accepted = true;
      } else if (last === 'bigScale' && n.value >= 1 && n.value < 1000 && n.cls !== 'bigScale') {
        current += n.value; // ألف وتسعمئة, "two thousand and five"
        last = n.cls;
        lastValue = n.value;
        accepted = true;
      }
    }
    if (!accepted) break;
    end = j;
    parts++;
  }
  return { end, value: total + current, parts };
}

function readNumber(toks: Token[], i: number): ParsedNumber | null {
  const int = readInteger(toks, i);
  if (!int) return null;
  let end = int.end;
  let digits = String(int.value);
  let compound = int.parts > 1;
  // Decimal: "two point five", "اثنان فاصلة خمسة وعشرون".
  if (isTightGap(toks[end + 1]) && toks[end + 2]?.role === 'point' && isTightGap(toks[end + 3])) {
    const d0 = end + 4;
    const nextNum = toks[d0]?.num;
    if (nextNum && !toks[d0].prefix && !nextNum.needsCount) {
      const frac = readInteger(toks, d0);
      if (frac) {
        let fracDigits = String(frac.value);
        let fEnd = frac.end;
        // "point two five": single digits one after another.
        if (frac.parts === 1 && nextNum.cls === 'unit') {
          let k = fEnd;
          while (isTightGap(toks[k + 1]) && toks[k + 2]?.num?.cls === 'unit' && !toks[k + 2].prefix) {
            fracDigits += String(toks[k + 2].num!.value);
            k += 2;
          }
          fEnd = k;
        }
        digits = `${digits}.${fracDigits}`;
        end = fEnd;
        compound = true;
      }
    }
  }
  return { start: i, end, digits, compound };
}

/** Is a number or a math word right next to this number (skipping "and", commas)? */
function hasNumericNeighbour(toks: Token[], start: number, end: number, numberAt: Set<number>): boolean {
  const look = (from: number, step: number) => {
    let k = from;
    for (let hops = 0; hops < 5; hops++) {
      k += step;
      const t = toks[k];
      if (!t) return false;
      if (!t.isWord) {
        if (/^[\s,،;؛]+$/.test(t.text)) continue;
        return false;
      }
      if (t.role === 'and') continue;
      return numberAt.has(k) || t.role === 'math';
    }
    return false;
  };
  return look(start, -1) || look(end, 1);
}

/** Number words in the text, as digits; everything else unchanged. */
export function spokenNumbersToDigits(text: string): string {
  if (!text) return text;
  const toks = tokenize(text);
  const found: ParsedNumber[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (!toks[i].num) continue;
    const p = readNumber(toks, i);
    if (!p) continue;
    found.push(p);
    i = p.end;
  }
  if (!found.length) return text;

  // Unambiguous numbers first, so "one and two" sees "two" as a number.
  const isSure = (p: ParsedNumber) => p.compound || !toks[p.start].num!.ambiguous;
  const sureTokens = new Set<number>();
  for (const p of found) if (isSure(p)) for (let k = p.start; k <= p.end; k++) sureTokens.add(k);
  const finalList = found.filter((p) => isSure(p) || hasNumericNeighbour(toks, p.start, p.end, sureTokens));

  let out = '';
  let cursor = 0;
  for (const p of finalList) {
    for (; cursor < p.start; cursor++) out += toks[cursor].text;
    out += (toks[p.start].prefix ?? '') + p.digits;
    cursor = p.end + 1;
  }
  for (; cursor < toks.length; cursor++) out += toks[cursor].text;
  return out;
}

/** Does the text say a number or math aloud (worth writing as digits)? */
export function hasSpokenNumbers(text: string): boolean {
  if (!text) return false;
  return tokenize(text).some((t) => (t.num && !t.num.ambiguous) || t.role === 'math');
}

/**
 * The words of a text that are not numbers, math words or "and", normalized:
 * a rewrite that only writes numbers as digits must keep all of these.
 */
export function contentWords(text: string): string[] {
  return tokenize(text)
    .filter((t) => t.isWord && !t.num && !t.role)
    .map((t) => (ARABIC_RE.test(t.text) ? normalizeArabic(t.text) : t.text.toLowerCase()));
}

/**
 * Is `rewritten` the same speech with only numbers and math rewritten? Used to
 * refuse a model rewrite that translated, summarised or dropped words.
 */
export function isFaithfulRewrite(original: string, rewritten: string): boolean {
  const a = original.trim();
  const b = rewritten.trim();
  if (!a || !b) return false;
  const ratio = b.length / a.length;
  if (ratio < 0.4 || ratio > 1.6) return false;
  const want = contentWords(a);
  if (!want.length) return true;
  const have = new Set(contentWords(b));
  const missing = want.filter((w) => !have.has(w)).length;
  return missing <= Math.max(1, Math.floor(want.length * 0.2));
}

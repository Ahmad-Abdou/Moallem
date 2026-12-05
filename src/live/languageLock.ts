/**
 * Strict conversation language lock engine:
 * - Detects explicit user commands to switch languages (without false-triggering on topic mentions)
 * - Classifies initial language with cumulative word-frequency + unique-only diacritics + confidence tiers
 * - Prevents false Turn-1 voice auto-lock on short/noisy utterances via candidate + teacher confirmation
 * - Guards against ASR/STT script misrecognition when locked
 */
import {
  CONVERSATION_LANGUAGES,
  type ConversationLanguageId,
  type LockedLanguage,
} from '../shared/types';

export type LanguageConfidence = 'high' | 'medium' | 'low';

export interface LanguageClassification {
  language: LockedLanguage | null;
  confidence: LanguageConfidence;
  score: number;
  runnerUpScore: number;
  wordCount: number;
  letterCount: number;
}

export function getLanguageBcp47(lang: string | null | undefined): string | undefined {
  if (!lang) return undefined;
  const entry = CONVERSATION_LANGUAGES.find((l) => l.id === lang);
  return entry?.bcp47;
}

export function isValidConversationLanguage(value: string): value is ConversationLanguageId {
  return CONVERSATION_LANGUAGES.some((l) => l.id === value);
}

const ENGLISH_LANG_ALIAS: Record<string, LockedLanguage> = {
  arabic: 'Arabic',
  english: 'English',
  inglish: 'English',
  french: 'French',
  spanish: 'Spanish',
  german: 'German',
  turkish: 'Turkish',
  italian: 'Italian',
  portuguese: 'Portuguese',
  russian: 'Russian',
  chinese: 'Chinese',
  mandarin: 'Chinese',
  japanese: 'Japanese',
  korean: 'Korean',
  hindi: 'Hindi',
  urdu: 'Urdu',
  persian: 'Persian',
  farsi: 'Persian',
  dutch: 'Dutch',
  polish: 'Polish',
};

const ARABIC_LANG_ALIAS: Record<string, LockedLanguage> = {
  عربي: 'Arabic',
  العربي: 'Arabic',
  العربية: 'Arabic',
  بالعربي: 'Arabic',
  بالعربية: 'Arabic',
  انجليزي: 'English',
  إنجليزي: 'English',
  انكليزي: 'English',
  إنجليزية: 'English',
  بالانجليزي: 'English',
  بالإنجليزية: 'English',
  بالانكليزي: 'English',
  بالإنكليزية: 'English',
  فرنسي: 'French',
  الفرنسي: 'French',
  الفرنسية: 'French',
  بالفرنسي: 'French',
  بالفرنسية: 'French',
  ألماني: 'German',
  الماني: 'German',
  الألمانية: 'German',
  بالألماني: 'German',
  بالالماني: 'German',
  بالألمانية: 'German',
  إسباني: 'Spanish',
  اسباني: 'Spanish',
  الإسبانية: 'Spanish',
  بالإسباني: 'Spanish',
  بالاسباني: 'Spanish',
  بالإسبانية: 'Spanish',
  تركي: 'Turkish',
  التركية: 'Turkish',
  بالتركي: 'Turkish',
  بالتركية: 'Turkish',
  روسي: 'Russian',
  الروسية: 'Russian',
  بالروسي: 'Russian',
  بالروسية: 'Russian',
  صيني: 'Chinese',
  الصينية: 'Chinese',
  بالصيني: 'Chinese',
  بالصينية: 'Chinese',
  ياباني: 'Japanese',
  اليابانية: 'Japanese',
  بالياباني: 'Japanese',
  باليابانية: 'Japanese',
  كوري: 'Korean',
  الكورية: 'Korean',
  بالكوري: 'Korean',
  بالكورية: 'Korean',
  هندي: 'Hindi',
  الهندية: 'Hindi',
  بالهندي: 'Hindi',
  بالهندية: 'Hindi',
  إيطالي: 'Italian',
  ايطالي: 'Italian',
  الإيطالية: 'Italian',
  بالإيطالي: 'Italian',
  بالايطالي: 'Italian',
  بالإيطالية: 'Italian',
  اردو: 'Urdu',
  فارسي: 'Persian',
};

const EN_LANG_NAMES = Object.keys(ENGLISH_LANG_ALIAS).join('|');
const EN_CMD_RE = new RegExp(
  `\\b(?:speak|talk|explain|answer|reply|respond|switch|change|continue|teach|write|translate)\\b(?:\\s+(?:to\\s+me|me|this|it))?.*?\\b(?:in|to|into|using)\\s+(${EN_LANG_NAMES})\\b`,
  'i',
);
const EN_SWITCH_LANG_RE = new RegExp(
  `\\bswitch\\s+(?:the\\s+)?language\\s+to\\s+(${EN_LANG_NAMES})\\b`,
  'i',
);
const EN_USE_LANG_RE = new RegExp(
  `\\buse\\s+(${EN_LANG_NAMES})\\s+(?:now|please|instead|from\\s+now\\s+on)\\b`,
  'i',
);
const EN_END_IN_LANG_RE = new RegExp(
  `\\b(?:in|into)\\s+(${EN_LANG_NAMES})\\s*(?:please|now|only)?[.!?]*$`,
  'i',
);

const AR_DIRECT_PREF_RE =
  /(?:^|\s)(بالعربي|بالعربية|بالانجليزي|بالإنجليزية|بالانكليزي|بالإنكليزية|بالفرنسي|بالفرنسية|بالألماني|بالالماني|بالألمانية|بالإسباني|بالاسباني|بالإسبانية|بالتركي|بالتركية|بالروسي|بالروسية|بالصيني|بالصينية|بالياباني|باليابانية|بالكوري|بالكورية|بالهندي|بالهندية|بالإيطالي|بالايطالي|بالإيطالية)(?=\s|$|[.!?،؟])/;

const AR_VERB_SWITCH_RE =
  /(?:تكلم|اتكلم|تحدث|احكي|إحكي|اشرح|إشرح|جاوب|رد|حول|حوّل|كمل|كمّل)\s+(?:معي\s+|لي\s+)?(?:بـ?|لـ?)?(عربي|العربي|العربية|انجليزي|إنجليزي|انكليزي|إنجليزية|فرنسي|ألماني|الماني|إسباني|اسباني|تركي|روسي|صيني|ياباني|كوري|هندي|إيطالي|اردو|فارسي)/;

const FR_SWITCH_RE =
  /\bparle(?:z)?\s+en\s+(français|francais|anglais|arabe|espagnol|allemand|turc|italien)\b/i;
const ES_SWITCH_RE =
  /\bhabl(?:a|e)\s+en\s+(español|espanol|inglés|ingles|árabe|arabe|francés|frances|alemán|aleman)\b/i;
const DE_SWITCH_RE =
  /\bsprich\s+auf\s+(deutsch|englisch|arabisch|französisch|franzosisch|spanisch)\b/i;
const TR_SWITCH_RE =
  /\b(türkçe|ingilizce|arapça|almanca|fransızca)\s+(?:konuş|anlat|cevapla)\b/i;

const EURO_MAP: Record<string, LockedLanguage> = {
  français: 'French',
  francais: 'French',
  anglais: 'English',
  arabe: 'Arabic',
  espagnol: 'Spanish',
  allemand: 'German',
  turc: 'Turkish',
  italien: 'Italian',
  español: 'Spanish',
  espanol: 'Spanish',
  inglés: 'English',
  ingles: 'English',
  árabe: 'Arabic',
  francés: 'French',
  frances: 'French',
  alemán: 'German',
  aleman: 'German',
  deutsch: 'German',
  englisch: 'English',
  arabisch: 'Arabic',
  französisch: 'French',
  franzosisch: 'French',
  spanisch: 'Spanish',
  türkçe: 'Turkish',
  ingilizce: 'English',
  arapça: 'Arabic',
  almanca: 'German',
  fransızca: 'French',
};

export function detectExplicitLanguageSwitch(text: string): LockedLanguage | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  for (const re of [EN_CMD_RE, EN_SWITCH_LANG_RE, EN_USE_LANG_RE, EN_END_IN_LANG_RE]) {
    const m = trimmed.match(re);
    if (m?.[1]) {
      const mapped = ENGLISH_LANG_ALIAS[m[1].toLowerCase()];
      if (mapped) return mapped;
    }
  }

  const arVerb = trimmed.match(AR_VERB_SWITCH_RE);
  if (arVerb?.[1] && ARABIC_LANG_ALIAS[arVerb[1]]) {
    return ARABIC_LANG_ALIAS[arVerb[1]];
  }
  const arDirect = trimmed.match(AR_DIRECT_PREF_RE);
  if (arDirect?.[1] && ARABIC_LANG_ALIAS[arDirect[1]]) {
    return ARABIC_LANG_ALIAS[arDirect[1]];
  }

  for (const re of [FR_SWITCH_RE, ES_SWITCH_RE, DE_SWITCH_RE, TR_SWITCH_RE]) {
    const m = trimmed.match(re);
    if (m?.[1]) {
      const mapped = EURO_MAP[m[1].toLowerCase()];
      if (mapped) return mapped;
    }
  }

  return null;
}

const LATIN_STOPWORDS: Record<
  'English' | 'French' | 'Spanish' | 'German' | 'Turkish' | 'Italian' | 'Portuguese' | 'Dutch' | 'Polish',
  Set<string>
> = {
  English: new Set([
    'the', 'is', 'are', 'was', 'were', 'what', 'how', 'why', 'when', 'where', 'which', 'who',
    'explain', 'can', 'could', 'would', 'should', 'this', 'that', 'these', 'those', 'with',
    'from', 'for', 'and', 'of', 'it', 'you', 'your', 'my', 'do', 'does', 'did', 'not',
    'about', 'please', 'tell', 'show', 'change', 'make', 'if', 'then', 'than', 'because',
    'will', 'have', 'has', 'had', 'here', 'there', 'they', 'them', 'we', 'our', 'but',
    "don't", "doesn't", "what's", "it's", "can't", "won't", "i'm", "you're", "that's",
  ]),
  French: new Set([
    'bonjour', 'merci', 'pourquoi', 'comment', 'avec', 'dans', 'pour', 'les', 'des', 'une',
    'est', 'sont', 'être', 'avoir', 'nous', 'vous', 'ils', 'elles', 'mais', 'donc', 'alors',
    'ici', 'là', 'toujours', 'jamais', 'explique', 'expliquez', 'pouvez', 'voudrais', 'ceci',
    'cela', 'qui', 'que', 'quoi', 'où', 'quand', 'parce', 'comme', 'très', 'bien', 'tout',
  ]),
  Spanish: new Set([
    'hola', 'gracias', 'cómo', 'qué', 'quién', 'dónde', 'cuándo', 'por', 'para', 'los', 'las',
    'una', 'unos', 'unas', 'este', 'esta', 'esto', 'eso', 'pero', 'porque', 'también', 'muy',
    'más', 'menos', 'aquí', 'allí', 'nosotros', 'ustedes', 'ellos', 'explica', 'puede', 'puedes',
    'quiero', 'tiene', 'tienen', 'hacer', 'sobre', 'entre', 'desde', 'hasta', 'bueno',
  ]),
  German: new Set([
    'hallo', 'danke', 'warum', 'wie', 'was', 'wer', 'wo', 'wann', 'und', 'mit', 'für', 'der',
    'das', 'ein', 'eine', 'einen', 'einem', 'einer', 'ist', 'sind', 'nicht', 'auch', 'aber',
    'oder', 'wenn', 'weil', 'dass', 'ich', 'wir', 'sie', 'ihr', 'erkläre', 'bitte', 'kann',
    'kannst', 'war', 'wird', 'werden', 'hier', 'dort', 'sehr', 'gut', 'mehr', 'über',
  ]),
  Turkish: new Set([
    'nedir', 'nasıl', 'neden', 'merhaba', 'teşekkür', 'evet', 'hayır', 'veya', 'için', 'ile',
    'bir', 'bu', 'şu', 'ama', 'fakat', 'çünkü', 'eğer', 'nasılsın', 'lütfen', 'anlat', 'açıkla',
    'değil', 'olan', 'olarak', 'gibi', 'daha', 'çok', 'kadar', 'sonra', 'önce', 'şimdi',
    'burada', 'nerede', 'kim', 'hangi', 'ben', 'sen', 'biz', 'siz', 'onlar', 'var', 'yok',
  ]),
  Italian: new Set([
    'ciao', 'grazie', 'perché', 'come', 'cosa', 'chi', 'dove', 'quando', 'gli', 'una', 'questo',
    'questa', 'questi', 'quello', 'sono', 'siamo', 'avere', 'essere', 'molto', 'più', 'meno',
    'anche', 'però', 'quindi', 'allora', 'spiega', 'puoi', 'voglio', 'bene', 'tutto', 'sempre',
    'nel', 'nella', 'della', 'dello', 'sul', 'sulla', 'tra', 'fra',
  ]),
  Portuguese: new Set([
    'olá', 'obrigado', 'obrigada', 'como', 'onde', 'quando', 'quem', 'uma', 'uns', 'umas',
    'isso', 'isto', 'aquilo', 'não', 'sim', 'mas', 'porque', 'também', 'muito', 'mais',
    'menos', 'aqui', 'ali', 'você', 'vocês', 'nós', 'eles', 'elas', 'explica', 'pode',
    'quero', 'fazer', 'sobre', 'entre', 'para', 'pelo', 'pela', 'tudo', 'bem',
  ]),
  Dutch: new Set([
    'hallo', 'bedankt', 'waarom', 'hoe', 'wat', 'wie', 'waar', 'wanneer', 'met', 'voor', 'een',
    'het', 'van', 'dat', 'dit', 'zijn', 'hebben', 'niet', 'ook', 'maar', 'omdat', 'als',
    'dan', 'nog', 'wel', 'zeer', 'meer', 'hier', 'daar', 'leg', 'uit', 'kun', 'kunt', 'wilt',
    'onze', 'jullie', 'zij', 'wij', 'ik', 'over',
  ]),
  Polish: new Set([
    'cześć', 'dziękuję', 'dlaczego', 'jak', 'co', 'kto', 'gdzie', 'kiedy', 'jest', 'są',
    'nie', 'tak', 'ale', 'ponieważ', 'żeby', 'bardzo', 'więcej', 'mniej', 'tutaj', 'tam',
    'proszę', 'wyjaśnij', 'możesz', 'chcę', 'zrobić', 'ten', 'ta', 'to', 'te', 'dla',
    'przez', 'przy', 'oraz', 'albo', 'czy', 'już', 'tylko',
  ]),
};

const AMBIGUOUS_LATIN_TOKENS = new Set([
  'in', 'no', 'a', 'die', 'con', 'para', 'per', 'van', 'o', 'i', 'to', 'on', 'is', 'do',
  'me', 'my', 'so', 'we', 'en', 'la', 'le', 'el', 'de', 'un', 'da', 'se', 'si', 'na',
]);

function scoreLatinLanguages(text: string): {
  bestLang: LockedLanguage | null;
  bestScore: number;
  runnerUpScore: number;
  wordCount: number;
  hasNonAsciiDiacritic: boolean;
  foreignHighWeightHits: number;
} {
  const tokens = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  const scores: Record<keyof typeof LATIN_STOPWORDS, number> = {
    English: 0,
    French: 0,
    Spanish: 0,
    German: 0,
    Turkish: 0,
    Italian: 0,
    Portuguese: 0,
    Dutch: 0,
    Polish: 0,
  };

  let foreignHighWeightHits = 0;

  for (const tok of tokens) {
    const isAmbiguous = AMBIGUOUS_LATIN_TOKENS.has(tok);
    for (const lang of Object.keys(LATIN_STOPWORDS) as (keyof typeof LATIN_STOPWORDS)[]) {
      if (LATIN_STOPWORDS[lang].has(tok)) {
        const pts = isAmbiguous ? 0.4 : 2.5;
        scores[lang] += pts;
        if (lang !== 'English' && !isAmbiguous) {
          foreignHighWeightHits++;
        }
      }
    }
  }

  // Unique-only diacritics & contractions
  const spanishUnique = (text.match(/[ñ¿¡]/gi) ?? []).length;
  scores.Spanish += spanishUnique * 4;
  const sharedAcute = (text.match(/[áéíóú]/gi) ?? []).length;
  scores.Spanish += Math.min(1.2, sharedAcute * 0.4);

  const frenchUnique = (text.match(/[œèêëàâùûîï]/gi) ?? []).length;
  scores.French += frenchUnique * 2;
  const frenchApostrophe = (
    text.match(/(?:^|\s)(?:c'est|qu'est|qu'|d'|l'|j'|n'|s'|m'|t')/gi) ?? []
  ).length;
  scores.French += frenchApostrophe * 3;
  scores.French += (text.match(/ç/gi) ?? []).length * 0.8;

  scores.German += (text.match(/ß/g) ?? []).length * 5;
  scores.German += (text.match(/ä/gi) ?? []).length * 2.5;
  const sharedUmlaut = (text.match(/[öü]/gi) ?? []).length;
  scores.German += sharedUmlaut * 0.8;
  scores.Turkish += sharedUmlaut * 0.8;

  scores.Turkish += (text.match(/[ğşıİ]/g) ?? []).length * 4;
  scores.Turkish += (text.match(/ç/gi) ?? []).length * 0.8;

  scores.Portuguese += (text.match(/[ãõ]/gi) ?? []).length * 4;
  scores.Portuguese += (text.match(/[êâôç]/gi) ?? []).length * 0.8;

  scores.Polish += (text.match(/[ąćęłńóśźż]/gi) ?? []).length * 4;

  const sorted = (Object.entries(scores) as [LockedLanguage, number][]).sort(
    (a, b) => b[1] - a[1],
  );
  const [topLang, topScore] = sorted[0];
  const runnerUpScore = sorted[1]?.[1] ?? 0;

  const hasMargin =
    topScore >= 2.5 &&
    (runnerUpScore === 0 || (topScore >= runnerUpScore * 1.35 && topScore - runnerUpScore >= 1.5));

  const hasNonAsciiDiacritic = /[^\x00-\x7F]/.test(text);

  return {
    bestLang: hasMargin ? topLang : null,
    bestScore: topScore,
    runnerUpScore,
    wordCount: tokens.length,
    hasNonAsciiDiacritic,
    foreignHighWeightHits,
  };
}

export function classifyLanguage(text: string): LanguageClassification {
  const explicit = detectExplicitLanguageSwitch(text);
  const tokens = text.trim().match(/[\p{L}']+/gu) ?? [];
  const letters = text.match(/\p{L}/gu) ?? [];

  if (explicit) {
    return {
      language: explicit,
      confidence: 'high',
      score: 100,
      runnerUpScore: 0,
      wordCount: tokens.length,
      letterCount: letters.length,
    };
  }

  if (letters.length < 2) {
    return {
      language: null,
      confidence: 'low',
      score: 0,
      runnerUpScore: 0,
      wordCount: tokens.length,
      letterCount: letters.length,
    };
  }

  const kana = (text.match(/[\u3040-\u30FF]/g) ?? []).length;
  const hangul = (text.match(/[\uAC00-\uD7AF]/g) ?? []).length;
  const cjk = (text.match(/[\u4E00-\u9FFF]/g) ?? []).length;
  const cyrillic = (text.match(/[\u0400-\u04FF]/g) ?? []).length;
  const devanagari = (text.match(/[\u0900-\u097F]/g) ?? []).length;
  const arabicScript = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (text.match(/[a-zA-Z]/g) ?? []).length;

  if (kana >= 2) {
    return {
      language: 'Japanese',
      confidence: kana >= 8 ? 'high' : 'medium',
      score: kana,
      runnerUpScore: 0,
      wordCount: tokens.length,
      letterCount: letters.length,
    };
  }
  if (hangul >= 2) {
    return {
      language: 'Korean',
      confidence: hangul >= 8 ? 'high' : 'medium',
      score: hangul,
      runnerUpScore: 0,
      wordCount: tokens.length,
      letterCount: letters.length,
    };
  }
  if (cjk >= 2 && kana === 0) {
    return {
      language: 'Chinese',
      confidence: cjk >= 8 ? 'high' : 'medium',
      score: cjk,
      runnerUpScore: 0,
      wordCount: tokens.length,
      letterCount: letters.length,
    };
  }
  if (cyrillic >= 3 && cyrillic >= latin * 0.6) {
    return {
      language: 'Russian',
      confidence: cyrillic >= 8 ? 'high' : 'medium',
      score: cyrillic,
      runnerUpScore: 0,
      wordCount: tokens.length,
      letterCount: letters.length,
    };
  }
  if (devanagari >= 3 && devanagari >= latin * 0.6) {
    return {
      language: 'Hindi',
      confidence: devanagari >= 8 ? 'high' : 'medium',
      score: devanagari,
      runnerUpScore: 0,
      wordCount: tokens.length,
      letterCount: letters.length,
    };
  }

  if (arabicScript >= 3) {
    let urduScore = (text.match(/[\u0679\u0688\u0691\u06BA\u06D2\u06C1\u06BE]/g) ?? []).length * 3;
    const urduWords =
      text.match(/(?:^|\s)(?:ہے|ہیں|تھا|تھی|کیا|نہیں|اور|میں|کو|سے|کا|کی|کے|یہ|وہ|آپ|کیسے|کیوں|بتائیں|سمجھائیں)(?=\s|$)/g) ??
      [];
    urduScore += urduWords.length * 2.5;

    let persianScore = (text.match(/[پچژگ]/g) ?? []).length * 2.5;
    persianScore += (text.match(/[\u06CC\u06A9]/g) ?? []).length * 0.5;
    const persianWords =
      text.match(/(?:^|\s)(?:است|هست|نیست|برای|چگونه|چیست|چرا|این|آن|توضیح|لطفا)(?=\s|$)/g) ?? [];
    persianScore += persianWords.length * 2.5;

    let arabicScore = (text.match(/\u0629/g) ?? []).length * 3;
    arabicScore += (text.match(/ال[\u0621-\u064A]{2,}/g) ?? []).length * 1.5;
    const arabicWords =
      text.match(
        /(?:^|\s)(?:في|من|على|إلى|الى|عن|هذا|هذه|هاد|هيك|كيف|ليش|لماذا|شو|ايش|ماذا|اللي|التي|الذي|يعني|اشرح|وضح|مثال|طيب|تمام|مرحبا|أهلا|اهلا|السلام|ممكن|بدي|عايز|اريد|أريد|عندي|هنا|كمان|بس|لأن|عشان|بسبب|إذا|لو|تغير|غير|شيل|حط|بدل|اعمل|سوي|نعم|لا|صح|غلط)(?=\s|$)/g,
      ) ?? [];
    arabicScore += arabicWords.length * 2.5;

    let detected: LockedLanguage = 'Arabic';
    let topScore = arabicScore;
    let runnerUp = Math.max(urduScore, persianScore);

    if (urduScore >= 4 && urduScore > arabicScore + 1.5 && urduScore >= persianScore) {
      detected = 'Urdu';
      topScore = urduScore;
      runnerUp = Math.max(arabicScore, persianScore);
    } else if (persianScore >= 4 && persianScore > arabicScore + 1.5 && persianScore > urduScore) {
      detected = 'Persian';
      topScore = persianScore;
      runnerUp = Math.max(arabicScore, urduScore);
    }

    const arabicWordCount = (text.match(/[\u0600-\u06FF]{2,}/g) ?? []).length;
    const confidence: LanguageConfidence =
      arabicScript >= 10 || arabicWordCount >= 3
        ? 'high'
        : arabicScript >= 4
          ? 'medium'
          : 'low';

    return {
      language: detected,
      confidence,
      score: topScore,
      runnerUpScore: runnerUp,
      wordCount: tokens.length,
      letterCount: letters.length,
    };
  }

  // Latin-script scoring
  const latinRes = scoreLatinLanguages(text);
  if (latinRes.bestLang) {
    const margin = latinRes.bestScore - latinRes.runnerUpScore;
    const confidence: LanguageConfidence =
      latinRes.bestScore >= 6 && latinRes.wordCount >= 4 && margin >= 3
        ? 'high'
        : latinRes.bestScore >= 2.5 && margin >= 1.5
          ? 'medium'
          : 'low';
    return {
      language: latinRes.bestLang,
      confidence,
      score: latinRes.bestScore,
      runnerUpScore: latinRes.runnerUpScore,
      wordCount: latinRes.wordCount,
      letterCount: letters.length,
    };
  }

  const latinWords = text.match(/[a-zA-Z]{2,}/g) ?? [];
  if (
    latinWords.length >= 4 &&
    !latinRes.hasNonAsciiDiacritic &&
    latinRes.foreignHighWeightHits === 0
  ) {
    return {
      language: 'English',
      confidence: latinWords.length >= 6 ? 'medium' : 'low',
      score: latinWords.length,
      runnerUpScore: 0,
      wordCount: latinRes.wordCount,
      letterCount: letters.length,
    };
  }

  return {
    language: null,
    confidence: 'low',
    score: 0,
    runnerUpScore: 0,
    wordCount: latinRes.wordCount,
    letterCount: letters.length,
  };
}

export function detectInitialLanguage(text: string): LockedLanguage | null {
  const res = classifyLanguage(text);
  if (res.confidence === 'high' || res.confidence === 'medium') {
    return res.language;
  }
  return null;
}

const LATIN_LOCKED_LANGS = new Set<LockedLanguage>([
  'English',
  'French',
  'Spanish',
  'German',
  'Turkish',
  'Italian',
  'Portuguese',
  'Dutch',
  'Polish',
]);

const NON_LATIN_SCRIPT_RE: Partial<Record<LockedLanguage, RegExp>> = {
  Russian: /[\u0400-\u04FF]/g,
  Hindi: /[\u0900-\u097F]/g,
  Chinese: /[\u4E00-\u9FFF]/g,
  Japanese: /[\u3040-\u30FF]/g,
  Korean: /[\uAC00-\uD7AF]/g,
  Urdu: /[\u0600-\u06FF]/g,
  Persian: /[\u0600-\u06FF]/g,
};

export function isLikelyAsrLanguageMismatch(
  transcript: string,
  lockedLanguage: LockedLanguage,
): boolean {
  if (detectExplicitLanguageSwitch(transcript)) return false;
  const letters = transcript.match(/\p{L}/gu) ?? [];
  if (letters.length < 3) return false;

  if (lockedLanguage === 'Arabic') {
    if (/[\u0679\u0688\u0691\u06BA\u06D2]/.test(transcript)) return true;
    if (/[پچژگ]/.test(transcript) && !/[\u0621-\u064A]/.test(transcript)) return true;
    if (/[\u0900-\u097F\u0400-\u04FF\u0590-\u05FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0370-\u03FF\u0E00-\u0E7F]/.test(transcript)) {
      return true;
    }
    const arabicCount = (transcript.match(/[\u0600-\u06FF]/g) ?? []).length;
    if (arabicCount >= 2) return false;
    const latinCount = (transcript.match(/[a-zA-Z]/g) ?? []).length;
    return arabicCount === 0 && latinCount >= 4;
  }

  if (LATIN_LOCKED_LANGS.has(lockedLanguage)) {
    const nonLatinCount = (
      transcript.match(
        /[\u0600-\u06FF\u0900-\u097F\u0400-\u04FF\u0590-\u05FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0370-\u03FF\u0E00-\u0E7F]/g,
      ) ?? []
    ).length;
    if (nonLatinCount >= 2) return true;
    const classified = classifyLanguage(transcript);
    if (
      classified.language &&
      classified.language !== lockedLanguage &&
      classified.confidence === 'high'
    ) {
      return true;
    }
    return false;
  }

  const ownScriptRe = NON_LATIN_SCRIPT_RE[lockedLanguage];
  const ownCount = ownScriptRe ? (transcript.match(ownScriptRe) ?? []).length : 0;
  const latinWords = (transcript.match(/[a-zA-Z]{2,}/g) ?? []).length;
  if (ownCount === 0 && latinWords >= 3) return true;

  const allNonLatinCount = (
    transcript.match(
      /[\u0600-\u06FF\u0900-\u097F\u0400-\u04FF\u0590-\u05FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0370-\u03FF\u0E00-\u0E7F]/g,
    ) ?? []
  ).length;
  return allNonLatinCount - ownCount >= 2;
}

export type LanguagePolicyResolution =
  | { kind: 'no_change'; nextLockedLanguage: LockedLanguage | null }
  | { kind: 'initial_lock'; nextLockedLanguage: LockedLanguage }
  | { kind: 'explicit_switch'; nextLockedLanguage: LockedLanguage }
  | { kind: 'asr_mismatch_guarded'; nextLockedLanguage: LockedLanguage }
  | { kind: 'candidate'; candidateLanguage: LockedLanguage; nextLockedLanguage: null };

export function resolveLanguagePolicy(params: {
  text: string;
  currentLocked: LockedLanguage | null;
  preference: ConversationLanguageId;
  source: 'voice_partial' | 'voice_final' | 'text';
  previousCandidate?: LockedLanguage | null;
  /** Language this student used in earlier sessions (Auto mode). */
  prior?: LockedLanguage | null;
}): LanguagePolicyResolution {
  const { text, currentLocked, preference, source, previousCandidate, prior } = params;

  if (source === 'voice_partial') {
    return { kind: 'no_change', nextLockedLanguage: currentLocked };
  }

  const explicit = detectExplicitLanguageSwitch(text);
  if (explicit) {
    if (explicit !== currentLocked) {
      return { kind: 'explicit_switch', nextLockedLanguage: explicit };
    }
    return { kind: 'no_change', nextLockedLanguage: currentLocked };
  }

  if (currentLocked) {
    if (source === 'voice_final' && isLikelyAsrLanguageMismatch(text, currentLocked)) {
      return { kind: 'asr_mismatch_guarded', nextLockedLanguage: currentLocked };
    }
    return { kind: 'no_change', nextLockedLanguage: currentLocked };
  }

  if (preference !== 'auto') {
    return { kind: 'initial_lock', nextLockedLanguage: preference };
  }

  const classified = classifyLanguage(text);
  if (!classified.language) {
    return { kind: 'no_change', nextLockedLanguage: null };
  }

  if (source === 'text') {
    if (classified.confidence === 'high' || classified.confidence === 'medium') {
      return { kind: 'initial_lock', nextLockedLanguage: classified.language };
    }
    return { kind: 'no_change', nextLockedLanguage: null };
  }

  // source === 'voice_final'
  if (classified.confidence === 'high') {
    return { kind: 'initial_lock', nextLockedLanguage: classified.language };
  }
  if (classified.confidence === 'medium') {
    // Agrees with the language this student always uses: no need to wait for a
    // second utterance (speech recognition already ran with that language).
    if (previousCandidate === classified.language || prior === classified.language) {
      return { kind: 'initial_lock', nextLockedLanguage: classified.language };
    }
    return {
      kind: 'candidate',
      candidateLanguage: classified.language,
      nextLockedLanguage: null,
    };
  }

  return { kind: 'no_change', nextLockedLanguage: null };
}

export function confirmVoiceLanguageFromTeacher(params: {
  teacherText: string;
  studentCandidate: LockedLanguage | null;
  currentLocked: LockedLanguage | null;
  preference: ConversationLanguageId;
  hasStudentSpoken: boolean;
}): LockedLanguage | null {
  const { teacherText, studentCandidate, currentLocked, preference, hasStudentSpoken } = params;
  if (preference !== 'auto' || currentLocked || !hasStudentSpoken) {
    return null;
  }
  const classified = classifyLanguage(teacherText);
  if (!classified.language) return null;
  if (classified.confidence === 'high') return classified.language;
  if (classified.confidence === 'medium' && classified.language === studentCandidate) {
    return classified.language;
  }
  return null;
}

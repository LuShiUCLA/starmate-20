import { findContacts } from './contacts.ts';
import type { Locale, Violation } from './types.ts';

const NUMBER_TOKEN_RE = /(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g;

const UNITS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

const TEENS: Readonly<Record<string, number>> = {
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const ALL_NUMBER_WORDS = new Set([
  ...Object.keys(UNITS),
  ...Object.keys(TEENS),
  ...Object.keys(TENS),
  'hundred',
]);

const RESOURCE_TOKEN_RE = /\{\{r:[A-Za-z0-9_-]+\}\}/g;
const TRANSLATION_MARKER_RE = /\[\[(\d+)\]\]/g;
const ANY_DOUBLE_BRACKET_RE = /\[\[[^\]]*\]\]/g;

export function stripResourceTokens(text: string): string {
  return text.replace(RESOURCE_TOKEN_RE, ' ');
}

export function numbersIn(text: string): string[] {
  const results: string[] = [];
  for (const m of text.matchAll(NUMBER_TOKEN_RE)) {
    results.push(m[0].replaceAll(',', ''));
  }
  return results;
}

export function referenceNumbers(english: string): string[] {
  const out = new Set<string>(numbersIn(english));

  // Tokenize words, preserving hyphens inside compound number words such as "twenty-two"
  const rawTokens = english.toLowerCase().match(/[a-z]+(?:-[a-z]+)*/g) ?? [];
  const words: string[] = [];
  for (const tok of rawTokens) {
    if (tok.includes('-')) {
      const parts = tok.split('-');
      if (parts.length === 2 && parts[0] in TENS && parts[1] in UNITS && UNITS[parts[1]] > 0) {
        out.add(String(TENS[parts[0]] + UNITS[parts[1]]));
        out.add(String(TENS[parts[0]]));
        out.add(String(UNITS[parts[1]]));
        words.push(tok);
        continue;
      }
      for (const p of parts) words.push(p);
    } else {
      words.push(tok);
    }
  }

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.includes('-')) continue;

    if (w in UNITS) {
      const unitVal = UNITS[w];
      out.add(String(unitVal));
      if (words[i + 1] === 'hundred' && unitVal > 0) {
        const base = unitVal * 100;
        out.add(String(base));
        const nextIdx = words[i + 2] === 'and' ? i + 3 : i + 2;
        const nextW = words[nextIdx];
        if (nextW) {
          if (nextW.includes('-')) {
            const [t, u] = nextW.split('-');
            if (t in TENS && u in UNITS) {
              out.add(String(base + TENS[t] + UNITS[u]));
            }
          } else if (nextW in TENS) {
            out.add(String(base + TENS[nextW]));
            const afterW = words[nextIdx + 1];
            if (afterW && afterW in UNITS && UNITS[afterW] > 0) {
              out.add(String(base + TENS[nextW] + UNITS[afterW]));
            }
          } else if (nextW in TEENS) {
            out.add(String(base + TEENS[nextW]));
          } else if (nextW in UNITS && UNITS[nextW] > 0) {
            out.add(String(base + UNITS[nextW]));
          }
        }
      }
    } else if (w in TEENS) {
      out.add(String(TEENS[w]));
    } else if (w in TENS) {
      const tensVal = TENS[w];
      out.add(String(tensVal));
      const nextW = words[i + 1];
      if (nextW && nextW in UNITS && UNITS[nextW] > 0) {
        out.add(String(tensVal + UNITS[nextW]));
      }
    } else if (w === 'hundred') {
      out.add('100');
    } else if (w === 'a' && words[i + 1] === 'hundred') {
      out.add('100');
    }
  }

  // Ensure any standalone number word missed by compound checks is present
  for (const w of words) {
    if (!ALL_NUMBER_WORDS.has(w)) continue;
    if (w in UNITS) out.add(String(UNITS[w]));
    if (w in TEENS) out.add(String(TEENS[w]));
    if (w in TENS) out.add(String(TENS[w]));
    if (w === 'hundred') out.add('100');
  }

  return Array.from(out);
}

export interface SentenceSpan {
  text: string;
  start: number;
  end: number;
}

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'st',
  'ave',
  'rd',
  'blvd',
  'ln',
  'ct',
  'pl',
  'sr',
  'jr',
  'inc',
  'ltd',
  'no',
  'vs',
  'etc',
  'jan',
  'feb',
  'mar',
  'apr',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'u.s',
  'n.y',
  'a.m',
  'p.m',
  'e.g',
  'i.e',
  'srta',
  'sra',
  'dra',
  'núm',
  'num',
  'pág',
  'tel',
]);

function isSentenceEndingDot(text: string, idx: number): boolean {
  const prev = idx > 0 ? text[idx - 1] : '';
  const next = idx + 1 < text.length ? text[idx + 1] : '';

  // Decimal numbers (e.g., 3.5)
  if (/\d/.test(prev) && /\d/.test(next)) return false;

  // Part of ellipsis
  if (next === '.' || prev === '.') return false;

  // Inside URL or domain/email (no whitespace or closing quote/paren after dot)
  if (next !== '' && !/[\s"'”’)\]]/.test(next)) return false;

  // Check preceding token for known abbreviations (e.g., "Dr.", "a.m.", "U.S.", "St.")
  let wordStart = idx - 1;
  while (wordStart >= 0 && /[A-Za-zÀ-ÿ.]/.test(text[wordStart])) {
    wordStart--;
  }
  const token = text.slice(wordStart + 1, idx).toLowerCase();
  if (ABBREVIATIONS.has(token)) {
    return false;
  }
  // Single initial like "J." or dotted acronym like "N.Y."
  if (/^[a-z](?:\.[a-z])*$/.test(token) && token.includes('.')) {
    return false;
  }

  return true;
}

export function splitSentences(text: string, _locale: Locale): SentenceSpan[] {
  const spans: SentenceSpan[] = [];
  let segStart = 0;

  const pushSegment = (rawStart: number, rawEnd: number) => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e > s) {
      spans.push({ text: text.slice(s, e), start: s, end: e });
    }
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === '\n') {
      pushSegment(segStart, i);
      segStart = i + 1;
      continue;
    }

    const isCjkEnd = ch === '。' || ch === '！' || ch === '？';
    const isLatinEnd = ch === '!' || ch === '?' || (ch === '.' && isSentenceEndingDot(text, i));

    if (isCjkEnd || isLatinEnd) {
      let endIdx = i + 1;
      // Consume trailing closing quotes/brackets that belong to this sentence
      while (endIdx < text.length && /["'”’」』）)\]]/.test(text[endIdx])) {
        endIdx++;
      }
      pushSegment(segStart, endIdx);
      segStart = endIdx;
      i = endIdx - 1;
    }
  }

  if (segStart < text.length) {
    pushSegment(segStart, text.length);
  }

  return spans;
}

export function citationCoverage(
  text: string,
  citations: readonly { start: number; end: number }[],
  locale: Locale,
): { ok: boolean; uncited: string[] } {
  const sentences = splitSentences(text, locale);
  const uncited: string[] = [];

  for (const s of sentences) {
    if (numbersIn(s.text).length === 0) continue;

    // Allow a citation span that covers the sentence up to optional trailing sentence punctuation
    let effectiveEnd = s.end;
    while (effectiveEnd > s.start && /[.!?。！？"'”’」』）)\]]/.test(text[effectiveEnd - 1])) {
      effectiveEnd--;
    }
    if (effectiveEnd <= s.start) {
      effectiveEnd = s.end;
    }

    const covered = citations.some((c) => c.start <= s.start && c.end >= effectiveEnd);
    if (!covered) {
      uncited.push(s.text);
    }
  }

  return {
    ok: uncited.length === 0,
    uncited,
  };
}

export function checkTranslation(english: string, translated: string): Violation[] {
  const violations: Violation[] = [];

  // 1. Marker integrity: every [[k]] in english must appear exactly once in translated, and no extra [[...]]
  const englishMarkers = Array.from(english.matchAll(TRANSLATION_MARKER_RE), (m) => m[0]);
  const translatedAllBrackets = Array.from(translated.matchAll(ANY_DOUBLE_BRACKET_RE), (m) => m[0]);

  const translatedCounts = new Map<string, number>();
  for (const m of translatedAllBrackets) {
    translatedCounts.set(m, (translatedCounts.get(m) ?? 0) + 1);
  }

  const expectedSet = new Set(englishMarkers);
  for (const marker of expectedSet) {
    const count = translatedCounts.get(marker) ?? 0;
    if (count === 0) {
      violations.push({
        code: 'TRANSLATION_MISSING_MARKER',
        effect: 'remove',
        index: null,
        detail: `Missing contact marker ${marker} in translated text.`,
      });
    } else if (count > 1) {
      violations.push({
        code: 'TRANSLATION_REPEATED_MARKER',
        effect: 'remove',
        index: null,
        detail: `Contact marker ${marker} appeared ${count} times in translated text.`,
      });
    }
  }

  for (const [marker] of translatedCounts) {
    if (!expectedSet.has(marker)) {
      violations.push({
        code: 'TRANSLATION_UNKNOWN_MARKER',
        effect: 'remove',
        index: null,
        detail: `Unexpected marker ${marker} in translated text.`,
      });
    }
  }

  // Strip markers before contact and number checks so [[1]] is not counted as number 1
  const englishClean = english.replace(TRANSLATION_MARKER_RE, ' ');
  const translatedClean = translated.replace(TRANSLATION_MARKER_RE, ' ');

  // 2. No contact details introduced
  const addedContacts = findContacts(translatedClean);
  for (const c of addedContacts) {
    violations.push({
      code: 'TRANSLATION_ADDED_CONTACT',
      effect: 'remove',
      index: null,
      detail: `Translation introduced a ${c.kind}: "${translatedClean.slice(c.start, c.end)}".`,
    });
  }

  // 3. Number checks
  const engDigits = numbersIn(englishClean);
  const engRef = new Set(referenceNumbers(englishClean));
  const transDigits = numbersIn(translatedClean);
  const transDigitSet = new Set(transDigits);

  for (const num of engDigits) {
    if (!transDigitSet.has(num)) {
      violations.push({
        code: 'TRANSLATION_MISSING_NUMBER',
        effect: 'remove',
        index: null,
        detail: `Number "${num}" from English original is missing in translation.`,
      });
    }
  }

  for (const num of transDigits) {
    if (!engRef.has(num)) {
      violations.push({
        code: 'TRANSLATION_ADDED_NUMBER',
        effect: 'remove',
        index: null,
        detail: `Number "${num}" in translation is not stated in English original.`,
      });
    }
  }

  return violations;
}

export type ContactKind = 'phone' | 'email' | 'link' | 'address';

export interface ContactMatch {
  kind: ContactKind;
  start: number;
  end: number;
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

const LINK_RE =
  /(?:https?:\/\/[^\s<>()]+|www\.[^\s<>()]+|\b(?:[A-Za-z0-9-]+\.)+(?:org|gov|com|edu|net|us|nyc|info)(?:\/[^\s<>()]*)?\b)/gi;

const VANITY_PHONE_RE =
  /(?<![A-Za-z0-9])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-](?:[A-Z0-9]+(?:[\s.-][A-Z0-9]+)+)(?:\s*\(\s*(?:\d[\d.-]*\d|\d{4})\s*\))?/g;

const DIGIT_PHONE_RE =
  /(?<![A-Za-z0-9])(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]*\d{3}[\s.-]+\d{4}(?![A-Za-z0-9])/g;

const STREET_TYPES =
  '(?:Street|St\\.?|Avenue|Ave\\.?|Road|Rd\\.?|Boulevard|Blvd\\.?|Drive|Dr\\.?|Place|Pl\\.?|Parkway|Highway|Turnpike|Lane|Court|Plaza|Way)';

const ADDRESS_RE = new RegExp(
  `(?<![A-Za-z0-9])\\d{1,5}(?:-\\d{1,4})?\\s+(?:Broadway\\b|(?:[A-Z0-9][A-Za-z0-9.'’-]*\\s+){1,3}${STREET_TYPES}(?![A-Za-z]))`,
  'g',
);

function hasUppercaseLetter(value: string): boolean {
  return /[A-Z]/.test(value);
}

function addNonOverlapping(target: ContactMatch[], candidate: ContactMatch): void {
  for (const existing of target) {
    if (candidate.start < existing.end && candidate.end > existing.start) {
      return;
    }
  }
  target.push(candidate);
}

export function findContacts(text: string): ContactMatch[] {
  const matches: ContactMatch[] = [];

  for (const m of text.matchAll(EMAIL_RE)) {
    if (m.index !== undefined) {
      addNonOverlapping(matches, { kind: 'email', start: m.index, end: m.index + m[0].length });
    }
  }

  for (const m of text.matchAll(LINK_RE)) {
    if (m.index !== undefined) {
      const value = m[0].replace(/[.,;:!?)]+$/, '');
      if (value.length > 0) {
        addNonOverlapping(matches, { kind: 'link', start: m.index, end: m.index + value.length });
      }
    }
  }

  for (const m of text.matchAll(VANITY_PHONE_RE)) {
    if (m.index !== undefined) {
      const raw = m[0];
      const beforeParen = raw.split('(')[0] ?? raw;
      const groups = beforeParen
        .replace(/^\+?1[\s.-]?/, '')
        .replace(/^\(?\d{3}\)?[\s.-]/, '')
        .split(/[\s.-]+/)
        .filter(Boolean);
      const validGroups = groups.length >= 2 && groups.some((g) => hasUppercaseLetter(g));
      if (validGroups) {
        addNonOverlapping(matches, { kind: 'phone', start: m.index, end: m.index + raw.length });
      }
    }
  }

  for (const m of text.matchAll(DIGIT_PHONE_RE)) {
    if (m.index !== undefined) {
      addNonOverlapping(matches, { kind: 'phone', start: m.index, end: m.index + m[0].length });
    }
  }

  for (const m of text.matchAll(ADDRESS_RE)) {
    if (m.index !== undefined) {
      addNonOverlapping(matches, { kind: 'address', start: m.index, end: m.index + m[0].length });
    }
  }

  matches.sort((a, b) => a.start - b.start);
  return matches;
}

export function maskContacts(text: string): string {
  const matches = findContacts(text);
  if (matches.length === 0) return text;
  let out = '';
  let cursor = 0;
  for (const m of matches) {
    out += text.slice(cursor, m.start) + '[on the card]';
    cursor = m.end;
  }
  out += text.slice(cursor);
  return out;
}

export function maskForTranslation(text: string): { masked: string; originals: string[] } {
  const matches = findContacts(text);
  if (matches.length === 0) {
    return { masked: text, originals: [] };
  }
  let masked = '';
  let cursor = 0;
  const originals: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const original = text.slice(m.start, m.end);
    originals.push(original);
    masked += text.slice(cursor, m.start) + `[[${i + 1}]]`;
    cursor = m.end;
  }
  masked += text.slice(cursor);
  return { masked, originals };
}

export function restoreContacts(translated: string, originals: readonly string[]): string {
  if (originals.length === 0) return translated;
  return translated.replace(/\[\[(\d+)\]\]/g, (full, numStr: string) => {
    const idx = Number(numStr) - 1;
    if (Number.isInteger(idx) && idx >= 0 && idx < originals.length) {
      return originals[idx];
    }
    return full;
  });
}


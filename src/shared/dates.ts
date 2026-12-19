import { findContacts } from './contacts.ts';
import { numbersIn, referenceNumbers } from './numbers.ts';
import type { ModelLiveItem, Violation } from './types.ts';

export interface WallDate {
  year: number;
  month: number;
  day: number;
  iso: string;
}

const NY_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function toNyWallDate(now: Date): WallDate {
  const parts = NY_DATE_FORMATTER.formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? '1970');
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? '1');
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? '1');
  return {
    year,
    month,
    day,
    iso: formatIsoDate(year, month, day),
  };
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function resolveYearlessDate(month: number, day: number, now: Date): string | null {
  const wall = toNyWallDate(now);
  for (let offset = 0; offset <= 8; offset++) {
    const candidateYear = wall.year + offset;
    if (!isValidCalendarDate(candidateYear, month, day)) continue;
    const iso = formatIsoDate(candidateYear, month, day);
    if (iso >= wall.iso) {
      return iso;
    }
  }
  return null;
}

const EN_MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const ES_MONTHS: Readonly<Record<string, number>> = {
  enero: 1,
  ene: 1,
  febrero: 2,
  feb: 2,
  marzo: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  mayo: 5,
  junio: 6,
  jun: 6,
  julio: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  septiembre: 9,
  setiembre: 9,
  sep: 9,
  sept: 9,
  octubre: 10,
  oct: 10,
  noviembre: 11,
  nov: 11,
  diciembre: 12,
  dic: 12,
};

function stripAccentsLower(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
}

const EN_MONTH_PATTERN = Object.keys(EN_MONTHS).join('|');
const ES_MONTH_PATTERN = Object.keys(ES_MONTHS).join('|');

// English: "January 5, 2027", "Jan. 5th", "May 12 2027"
const EN_MDY_RE = new RegExp(
  `\\b(${EN_MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?\\b`,
  'gi',
);
// English: "5 January 2027", "5th of January"
const EN_DMY_RE = new RegExp(
  `\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(${EN_MONTH_PATTERN})\\.?(?:\\s*,?\\s*(\\d{4}))?\\b`,
  'gi',
);
// Spanish: "5 de enero de 2027", "5 de enero del 2027", "5 de enero"
const ES_DMY_RE = new RegExp(
  `\\b(\\d{1,2})\\s+de\\s+(${ES_MONTH_PATTERN})\\.?(?:\\s+(?:de|del)\\s+(\\d{4}))?\\b`,
  'gi',
);
// Spanish: "enero 5, 2027", "enero 5"
const ES_MDY_RE = new RegExp(
  `\\b(${ES_MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:\\s*,?\\s*(?:de\\s+)?(\\d{4}))?\\b`,
  'gi',
);
// Chinese: "2027年1月5日", "1月5日", "1月5號", "1月5号"
const ZH_DATE_RE = /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]/g;
// ISO: "2027-01-05"
const ISO_DATE_RE = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;
// Numeric M/D/YYYY, M/D/YY, M/D, M-D-YYYY (avoiding ten-digit phone sequences)
const NUMERIC_SLASH_DATE_RE = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])/g;
const NUMERIC_DASH_DATE_RE = /(?<![\d-])(\d{1,2})-(\d{1,2})-(\d{4})(?![\d-])/g;

function normalizeTwoDigitYear(rawYear: string): number {
  const n = Number(rawYear);
  if (rawYear.length === 2) {
    return 2000 + n;
  }
  return n;
}

function addResolvedDate(
  target: Set<string>,
  yearRaw: string | undefined,
  month: number,
  day: number,
  now: Date,
): void {
  if (month < 1 || month > 12 || day < 1 || day > 31) return;
  if (yearRaw !== undefined && yearRaw !== '') {
    const year = normalizeTwoDigitYear(yearRaw);
    if (isValidCalendarDate(year, month, day)) {
      target.add(formatIsoDate(year, month, day));
    }
  } else {
    const resolved = resolveYearlessDate(month, day, now);
    if (resolved) target.add(resolved);
  }
}

export function extractDates(text: string, now: Date): string[] {
  const found = new Set<string>();
  const normalized = stripAccentsLower(text);

  for (const m of text.matchAll(ISO_DATE_RE)) {
    addResolvedDate(found, m[1], Number(m[2]), Number(m[3]), now);
  }

  for (const m of normalized.matchAll(EN_MDY_RE)) {
    const month = EN_MONTHS[m[1]];
    if (month) addResolvedDate(found, m[3], month, Number(m[2]), now);
  }

  for (const m of normalized.matchAll(EN_DMY_RE)) {
    const month = EN_MONTHS[m[2]];
    if (month) addResolvedDate(found, m[3], month, Number(m[1]), now);
  }

  for (const m of normalized.matchAll(ES_DMY_RE)) {
    const month = ES_MONTHS[m[2]];
    if (month) addResolvedDate(found, m[3], month, Number(m[1]), now);
  }

  for (const m of normalized.matchAll(ES_MDY_RE)) {
    const month = ES_MONTHS[m[1]];
    if (month) addResolvedDate(found, m[3], month, Number(m[2]), now);
  }

  for (const m of text.matchAll(ZH_DATE_RE)) {
    addResolvedDate(found, m[1], Number(m[2]), Number(m[3]), now);
  }

  for (const m of text.matchAll(NUMERIC_SLASH_DATE_RE)) {
    addResolvedDate(found, m[3], Number(m[1]), Number(m[2]), now);
  }

  for (const m of text.matchAll(NUMERIC_DASH_DATE_RE)) {
    addResolvedDate(found, m[3], Number(m[1]), Number(m[2]), now);
  }

  return Array.from(found);
}

function formatTime24(hour: number, minute: number): string | null {
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function to24Hour(hour: number, meridiem: 'am' | 'pm'): number | null {
  if (hour < 1 || hour > 12) return null;
  if (meridiem === 'am') return hour === 12 ? 0 : hour;
  return hour === 12 ? 12 : hour + 12;
}

// 12-hour range like "2-4 PM", "2:30 - 4:00 p.m.", "9 to 11 AM"
const TIME_12_RANGE_RE =
  /(?<!\d)(\d{1,2})(?::(\d{2}))?\s*(?:-|–|—|to|a|至|到)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)/gi;

// Single 12-hour time like "9 AM", "9:30 a.m.", "2:00pm"
const TIME_12_SINGLE_RE = /(?<!\d)(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)(?![a-z])/gi;

// Spanish descriptive times: "9 de la mañana", "2:30 de la tarde", "8 de la noche"
const TIME_ES_PERIOD_RE =
  /(?<!\d)(\d{1,2})(?::(\d{2}))?\s*(?:h\s*)?de\s+la\s+(manana|tarde|noche|madrugada)\b/gi;

// Chinese period + time: "上午9点30分", "下午2:30", "下午2點半", "晚上7点", "中午12点"
const TIME_ZH_PERIOD_RE =
  /(上午|早上|清晨|凌晨|中午|下午|傍晚|晚上)\s*(\d{1,2})(?:(?::|：|点|點|时|時)\s*(\d{1,2})?\s*(?:分)?|(?:点|點|时|時)\s*(半))?/g;

// Chinese 24-hour / explicit clock: "14点30分", "9点半", "14時00分"
const TIME_ZH_CLOCK_RE = /(?<!\d)(\d{1,2})\s*(?:点|點|时|時)\s*(?:(\d{1,2})\s*分?|(半))?/g;

// Explicit 24-hour HH:MM (only when not directly followed by am/pm)
const TIME_24_RE = /(?<!\d)(\d{1,2}):(\d{2})(?!\d|\s*(?:a\.?\s*m\.?|p\.?\s*m\.?))/gi;

export function extractTimes(text: string): string[] {
  const found = new Set<string>();
  const normalized = stripAccentsLower(text);

  if (/\bnoon\b|\bmediodia\b|中午\s*12/.test(normalized) || /正午/.test(text)) {
    found.add('12:00');
  }
  if (/\bmidnight\b|\bmedianoche\b|午夜/.test(normalized)) {
    found.add('00:00');
  }

  for (const m of normalized.matchAll(TIME_12_RANGE_RE)) {
    const meridiem: 'am' | 'pm' = m[5].startsWith('p') ? 'pm' : 'am';
    const h1Raw = Number(m[1]);
    const min1 = m[2] ? Number(m[2]) : 0;
    const h2Raw = Number(m[3]);
    const min2 = m[4] ? Number(m[4]) : 0;

    const h2 = to24Hour(h2Raw, meridiem);
    if (h2 !== null) {
      const t2 = formatTime24(h2, min2);
      if (t2) found.add(t2);
    }

    // For ranges like "10 - 2 PM" or "2 - 4 PM", handle start meridiem cleanly
    let startMeridiem = meridiem;
    if (meridiem === 'pm' && h1Raw > h2Raw && h1Raw !== 12) {
      startMeridiem = 'am';
    }
    const h1 = to24Hour(h1Raw, startMeridiem);
    if (h1 !== null) {
      const t1 = formatTime24(h1, min1);
      if (t1) found.add(t1);
    }
  }

  for (const m of normalized.matchAll(TIME_12_SINGLE_RE)) {
    const meridiem: 'am' | 'pm' = m[3].startsWith('p') ? 'pm' : 'am';
    const h = to24Hour(Number(m[1]), meridiem);
    const min = m[2] ? Number(m[2]) : 0;
    if (h !== null) {
      const formatted = formatTime24(h, min);
      if (formatted) found.add(formatted);
    }
  }

  for (const m of normalized.matchAll(TIME_ES_PERIOD_RE)) {
    const rawH = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    const period = m[3];
    const meridiem: 'am' | 'pm' = period === 'tarde' || period === 'noche' ? 'pm' : 'am';
    const h = rawH <= 12 ? to24Hour(rawH, meridiem) : rawH;
    if (h !== null) {
      const formatted = formatTime24(h, min);
      if (formatted) found.add(formatted);
    }
  }

  for (const m of text.matchAll(TIME_ZH_PERIOD_RE)) {
    const period = m[1];
    const rawH = Number(m[2]);
    const min = m[4] === '半' ? 30 : m[3] ? Number(m[3]) : 0;
    const isPm = period === '下午' || period === '傍晚' || period === '晚上' || (period === '中午' && rawH <= 12);
    let h: number | null;
    if (period === '中午' && rawH === 12) {
      h = 12;
    } else if (rawH <= 12) {
      h = to24Hour(rawH, isPm ? 'pm' : 'am');
    } else {
      h = rawH;
    }
    if (h !== null) {
      const formatted = formatTime24(h, min);
      if (formatted) found.add(formatted);
    }
  }

  for (const m of text.matchAll(TIME_ZH_CLOCK_RE)) {
    const rawH = Number(m[1]);
    const min = m[3] === '半' ? 30 : m[2] ? Number(m[2]) : 0;
    const formatted = formatTime24(rawH, min);
    if (formatted) found.add(formatted);
  }

  for (const m of normalized.matchAll(TIME_24_RE)) {
    const rawH = Number(m[1]);
    const min = Number(m[2]);
    const formatted = formatTime24(rawH, min);
    if (formatted) found.add(formatted);
  }

  return Array.from(found);
}

const WEEKDAY_RE =
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon\.|tue\.|tues\.|wed\.|thu\.|thur\.|thurs\.|fri\.|sat\.|sun\.|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b|星期[一二三四五六日天]|周[一二三四五六日天]|週[一二三四五六日天]|礼拜[一二三四五六日天]|禮拜[一二三四五六日天]/i;

const SCHEDULE_REF_NOW = new Date('2026-12-15T12:00:00Z');

export function findSchedule(text: string): boolean {
  const normalized = stripAccentsLower(text);
  if (WEEKDAY_RE.test(normalized)) return true;
  if (extractDates(text, SCHEDULE_REF_NOW).length > 0) return true;
  if (extractTimes(text).length > 0) return true;
  return false;
}

function normalizeForQuoteMatch(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function addDateNumberForms(allowed: Set<string>, isoDate: string): void {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return;
  const [, yyyy, mm, dd] = match;
  allowed.add(yyyy);
  allowed.add(yyyy.slice(2));
  allowed.add(mm);
  allowed.add(String(Number(mm)));
  allowed.add(dd);
  allowed.add(String(Number(dd)));
}

function addTimeNumberForms(allowed: Set<string>, hhmm: string): void {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return;
  const hour24 = Number(match[1]);
  const minute = Number(match[2]);
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;

  allowed.add(match[1]);
  allowed.add(String(hour24));
  allowed.add(String(hour12));
  allowed.add(String(hour12).padStart(2, '0'));
  allowed.add(match[2]);
  allowed.add(String(minute));
}

export function verifyLiveItem(
  item: ModelLiveItem,
  pageText: string,
  now: Date,
): Violation[] {
  const violations: Violation[] = [];
  const normQuote = normalizeForQuoteMatch(item.quote);
  const normPage = normalizeForQuoteMatch(pageText);

  if (normQuote.length === 0) {
    violations.push({
      code: 'LIVE_EMPTY_QUOTE',
      effect: 'remove',
      index: null,
      detail: 'Live item quote is empty.',
    });
    return violations;
  }

  if (item.quote.length > 300) {
    violations.push({
      code: 'LIVE_QUOTE_TOO_LONG',
      effect: 'remove',
      index: null,
      detail: `Live item quote exceeds 300 characters (${item.quote.length}).`,
    });
  }

  if (!normPage.includes(normQuote)) {
    violations.push({
      code: 'LIVE_QUOTE_NOT_ON_PAGE',
      effect: 'remove',
      index: null,
      detail: 'Live item quote was not found on the fetched page.',
    });
  }

  const wallNow = toNyWallDate(now);
  const allowedNumbers = new Set<string>(referenceNumbers(item.quote));

  if (item.date !== '') {
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.date);
    if (
      !dateMatch ||
      !isValidCalendarDate(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3]))
    ) {
      violations.push({
        code: 'LIVE_INVALID_DATE',
        effect: 'remove',
        index: null,
        detail: `Invalid date format or calendar date: "${item.date}".`,
      });
    } else {
      if (item.date < wallNow.iso) {
        violations.push({
          code: 'LIVE_PAST_DATE',
          effect: 'remove',
          index: null,
          detail: `Date "${item.date}" is in the past (today in America/New_York is ${wallNow.iso}).`,
        });
      }
      const quoteDates = extractDates(item.quote, now);
      if (!quoteDates.includes(item.date)) {
        violations.push({
          code: 'LIVE_DATE_NOT_IN_QUOTE',
          effect: 'remove',
          index: null,
          detail: `Date "${item.date}" was not found in the quote (found: ${quoteDates.join(', ') || 'none'}).`,
        });
      } else {
        addDateNumberForms(allowedNumbers, item.date);
      }
    }
  }

  const quoteTimes = extractTimes(item.quote);

  if (item.start !== '') {
    const startMatch = /^(\d{2}):(\d{2})$/.exec(item.start);
    const validStart =
      startMatch !== null && Number(startMatch[1]) <= 23 && Number(startMatch[2]) <= 59;
    if (!validStart || !quoteTimes.includes(item.start)) {
      violations.push({
        code: 'LIVE_START_NOT_IN_QUOTE',
        effect: 'remove',
        index: null,
        detail: `Start time "${item.start}" was not found in the quote (found: ${quoteTimes.join(', ') || 'none'}).`,
      });
    } else {
      addTimeNumberForms(allowedNumbers, item.start);
    }
  }

  if (item.end !== '') {
    const endMatch = /^(\d{2}):(\d{2})$/.exec(item.end);
    const validEnd = endMatch !== null && Number(endMatch[1]) <= 23 && Number(endMatch[2]) <= 59;
    if (!validEnd || !quoteTimes.includes(item.end)) {
      violations.push({
        code: 'LIVE_END_NOT_IN_QUOTE',
        effect: 'remove',
        index: null,
        detail: `End time "${item.end}" was not found in the quote (found: ${quoteTimes.join(', ') || 'none'}).`,
      });
    } else {
      addTimeNumberForms(allowedNumbers, item.end);
    }
  }

  if (item.place !== '') {
    const normPlace = normalizeForQuoteMatch(item.place);
    if (!normQuote.includes(normPlace)) {
      violations.push({
        code: 'LIVE_PLACE_NOT_IN_QUOTE',
        effect: 'remove',
        index: null,
        detail: `Place "${item.place}" is not a substring of the quote.`,
      });
    }
  }

  // Every contact detail in item.text must appear byte-identical in item.quote
  const contacts = findContacts(item.text);
  for (const c of contacts) {
    const raw = item.text.slice(c.start, c.end);
    if (!item.quote.includes(raw)) {
      violations.push({
        code: 'LIVE_CONTACT_NOT_IN_QUOTE',
        effect: 'remove',
        index: null,
        detail: `Contact detail (${c.kind}) "${raw}" in item text does not appear byte-identical in the quote.`,
      });
    }
  }

  // Every number in item.text must be in referenceNumbers(quote) or in verified date/time forms
  const textNumbers = numbersIn(item.text);
  for (const n of textNumbers) {
    if (!allowedNumbers.has(n)) {
      violations.push({
        code: 'LIVE_NUMBER_NOT_IN_QUOTE',
        effect: 'remove',
        index: null,
        detail: `Number "${n}" in item text is not supported by the quote.`,
      });
    }
  }

  return violations;
}

import { resolveSourceRef } from './kbUtils';
import { buildStepTitle } from './plan';
import {
  CalendarItem,
  CalendarRepeat,
  KnowledgeBase,
  LiveResult,
  Locale,
  Plan,
  PlanStep,
  Resource,
  SourceRef,
  TranslatedEntry,
  VerifiedLiveItem,
} from './types';

export const CALENDAR_TIME_ZONE = 'America/New_York';
export const DEFAULT_DURATION_MIN = 60;
export const MIN_DURATION_MIN = 15;
export const MAX_DURATION_MIN = 480;
export const MAX_USER_NOTE_LENGTH = 200;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  const m = ((month - 1) % 12) + 1;
  if (m === 2) return isLeapYear(year) ? 29 : 28;
  if (m === 4 || m === 6 || m === 9 || m === 11) return 30;
  return 31;
}

export function parseYmd(ymd: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseHm(hm: string): { hour: number; minute: number } | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hm);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export function formatHm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// Pure Gregorian day-of-week (0 = Sunday .. 6 = Saturday), timezone-independent
export function dayOfWeekYmd(ymd: string): number {
  const parts = parseYmd(ymd);
  if (!parts) return 0;
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const y = parts.month < 3 ? parts.year - 1 : parts.year;
  return (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + t[parts.month - 1] + parts.day) % 7;
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const parts = parseYmd(ymd);
  if (!parts) return ymd;
  let { year, month, day } = parts;
  let remaining = Math.trunc(deltaDays);

  while (remaining > 0) {
    const dim = daysInMonth(year, month);
    const space = dim - day;
    if (remaining <= space) {
      day += remaining;
      remaining = 0;
    } else {
      remaining -= space + 1;
      day = 1;
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
  }

  while (remaining < 0) {
    if (-remaining < day) {
      day += remaining;
      remaining = 0;
    } else {
      remaining += day;
      month -= 1;
      if (month < 1) {
        month = 12;
        year -= 1;
      }
      day = daysInMonth(year, month);
    }
  }

  return formatYmd(year, month, day);
}

export function addMonthsYmd(ymd: string, deltaMonths: number): string {
  const parts = parseYmd(ymd);
  if (!parts) return ymd;
  const totalMonths = parts.year * 12 + (parts.month - 1) + Math.trunc(deltaMonths);
  const year = Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12 + 1;
  const day = Math.min(parts.day, daysInMonth(year, month));
  return formatYmd(year, month, day);
}

export function diffMinutesWallTime(start: string, end: string): number {
  const s = parseHm(start);
  const e = parseHm(end);
  if (!s || !e) return DEFAULT_DURATION_MIN;
  const diff = e.hour * 60 + e.minute - (s.hour * 60 + s.minute);
  if (diff <= 0) return DEFAULT_DURATION_MIN;
  return Math.max(MIN_DURATION_MIN, Math.min(MAX_DURATION_MIN, diff));
}

export function addMinutesWallTime(
  date: string,
  start: string,
  durationMin: number,
): { date: string; time: string } {
  const s = parseHm(start);
  if (!s) return { date, time: start };
  const totalMin = s.hour * 60 + s.minute + Math.trunc(durationMin);
  const dayOffset = Math.floor(totalMin / 1440);
  const modMin = ((totalMin % 1440) + 1440) % 1440;
  const hour = Math.floor(modMin / 60);
  const minute = modMin % 60;
  return {
    date: dayOffset === 0 ? date : addDaysYmd(date, dayOffset),
    time: formatHm(hour, minute),
  };
}

export function computeItemEndWallTime(item: CalendarItem): { date: string; time: string } | null {
  if (item.start === null) return null;
  if (item.source.kind === 'official_event' && item.source.end) {
    const s = parseHm(item.start);
    const e = parseHm(item.source.end);
    if (s && e) {
      const sMin = s.hour * 60 + s.minute;
      const eMin = e.hour * 60 + e.minute;
      const endDate = eMin > sMin ? item.date : addDaysYmd(item.date, 1);
      return { date: endDate, time: item.source.end };
    }
  }
  return addMinutesWallTime(item.date, item.start, item.durationMin);
}

export function todayNyYmd(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CALENDAR_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function formatNyDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return iso.slice(0, 10);
  }
  return todayNyYmd(dt);
}

export function formatNyReadParts(iso: string): { date: string; time: string } {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
  const date = todayNyYmd(dt);
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: CALENDAR_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(dt);
  return { date, time };
}

// Pure deterministic 64-bit hex hash (dual FNV-1a) for stable official_event IDs
function fnv1aHex(input: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function makePlanStepCalendarId(planId: string, stepKey: string): string {
  return `ci_${planId}_${stepKey}`;
}

export function makeOfficialEventCalendarId(
  resourceId: string,
  date: string,
  start: string | null,
  quote: string,
): string {
  const normalizedQuote = quote.trim().replace(/\s+/g, ' ');
  const key = `${resourceId}\u001f${date}\u001f${start ?? ''}\u001f${normalizedQuote}`;
  const h1 = fnv1aHex(key, 0x811c9dc5);
  const h2 = fnv1aHex(`${key}\u001f2`, 0x84222325);
  return `ci_ev_${h1}${h2}`;
}

export function makeUserCalendarId(kind: 'resource' | 'manual', now: Date, salt: string): string {
  const cleanSalt = salt.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'item';
  return `ci_${kind === 'resource' ? 'res' : 'man'}_${now.getTime()}_${cleanSalt}`;
}

export function suggestDateForPlanStep(plan: Plan, step: PlanStep, now: Date): string | null {
  if (plan.request.horizon === 'to_age_26') {
    return null;
  }

  const createdYmd = formatNyDate(plan.createdAt);
  const todayYmd = todayNyYmd(now);
  const slotIndex = Math.max(1, Math.trunc(step.slot));

  let candidate: string;
  if (plan.request.horizon === '4_weeks') {
    candidate = addDaysYmd(createdYmd, (slotIndex - 1) * 7);
  } else {
    candidate = addMonthsYmd(createdYmd, slotIndex - 1);
  }

  return candidate < todayYmd ? todayYmd : candidate;
}

export function createOfficialEventCalendarItem(
  result: Extract<LiveResult, { kind: 'found' }>,
  liveItem: VerifiedLiveItem,
  now: Date,
): CalendarItem | null {
  if (liveItem.kind !== 'event' || !liveItem.date || !parseYmd(liveItem.date)) {
    return null;
  }
  const durationMin =
    liveItem.start && liveItem.end
      ? diffMinutesWallTime(liveItem.start, liveItem.end)
      : DEFAULT_DURATION_MIN;

  return {
    id: makeOfficialEventCalendarId(result.resourceId, liveItem.date, liveItem.start, liveItem.quote),
    source: {
      kind: 'official_event',
      resourceId: result.resourceId,
      url: result.url,
      quote: liveItem.quote,
      readAt: result.readAt,
      title: liveItem.text,
      end: liveItem.end,
      place: liveItem.place,
    },
    date: liveItem.date,
    start: liveItem.start,
    durationMin,
    repeat: { kind: 'none' },
    status: 'confirm_needed',
    userNote: '',
    updatedAt: now.toISOString(),
  };
}

export function createPlanStepCalendarItem(params: {
  plan: Plan;
  step: PlanStep;
  date: string;
  start: string | null;
  durationMin: number;
  repeat: CalendarRepeat;
  userNote?: string;
  now: Date;
}): CalendarItem {
  const clampedDuration = Math.max(
    MIN_DURATION_MIN,
    Math.min(MAX_DURATION_MIN, Math.trunc(params.durationMin)),
  );
  return {
    id: makePlanStepCalendarId(params.plan.id, params.step.key),
    source: {
      kind: 'plan_step',
      planId: params.plan.id,
      stepKey: params.step.key,
      ref: params.step.ref,
      stepType: params.step.stepType,
    },
    date: params.date,
    start: params.start,
    durationMin: clampedDuration,
    repeat: params.repeat,
    status: 'confirm_needed',
    userNote: (params.userNote ?? '').slice(0, MAX_USER_NOTE_LENGTH),
    updatedAt: params.now.toISOString(),
  };
}

export function createResourceCalendarItem(params: {
  resourceId: string;
  date: string;
  start: string | null;
  durationMin: number;
  repeat: CalendarRepeat;
  userNote?: string;
  now: Date;
  id?: string;
}): CalendarItem {
  const clampedDuration = Math.max(
    MIN_DURATION_MIN,
    Math.min(MAX_DURATION_MIN, Math.trunc(params.durationMin)),
  );
  return {
    id: params.id ?? makeUserCalendarId('resource', params.now, params.resourceId),
    source: {
      kind: 'resource',
      resourceId: params.resourceId,
    },
    date: params.date,
    start: params.start,
    durationMin: clampedDuration,
    repeat: params.repeat,
    status: 'confirm_needed',
    userNote: (params.userNote ?? '').slice(0, MAX_USER_NOTE_LENGTH),
    updatedAt: params.now.toISOString(),
  };
}

export function createManualCalendarItem(params: {
  title: string;
  date: string;
  start: string | null;
  durationMin: number;
  repeat: CalendarRepeat;
  userNote?: string;
  now: Date;
  id?: string;
}): CalendarItem {
  const clampedDuration = Math.max(
    MIN_DURATION_MIN,
    Math.min(MAX_DURATION_MIN, Math.trunc(params.durationMin)),
  );
  return {
    id: params.id ?? makeUserCalendarId('manual', params.now, fnv1aHex(params.title, 0x811c9dc5)),
    source: {
      kind: 'manual',
      title: params.title.trim().slice(0, 200),
    },
    date: params.date,
    start: params.start,
    durationMin: clampedDuration,
    repeat: params.repeat,
    status: 'confirm_needed',
    userNote: (params.userNote ?? '').slice(0, MAX_USER_NOTE_LENGTH),
    updatedAt: params.now.toISOString(),
  };
}

export function sortCalendarItems(items: readonly CalendarItem[]): CalendarItem[] {
  return [...items].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const aStart = a.start ?? '';
    const bStart = b.start ?? '';
    if (aStart !== bStart) return aStart < bStart ? -1 : 1;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
  });
}

export function upsertCalendarItem(
  items: readonly CalendarItem[],
  next: CalendarItem,
): CalendarItem[] {
  const exists = items.some((i) => i.id === next.id);
  const updated = exists
    ? items.map((i) => (i.id === next.id ? next : i))
    : [...items, next];
  return sortCalendarItems(updated);
}

export function deleteCalendarItem(
  items: readonly CalendarItem[],
  id: string,
): CalendarItem[] {
  return items.filter((i) => i.id !== id);
}

export function singleLocationAddress(resource: Resource | null): string | null {
  if (!resource) return null;
  const withAddress = resource.locations.filter(
    (loc) => typeof loc.address === 'string' && loc.address.trim().length > 0,
  );
  if (withAddress.length !== 1) return null;
  return withAddress[0].address;
}

export interface ResolvedCalendarDisplay {
  title: string;
  titleLang: string;
  resource: Resource | null;
  sourceRef: SourceRef | null;
  phone: string | null;
  resourceUrl: string | null;
  location: string | null;
  dateProvenance: 'official' | 'user';
}

export function resolveCalendarItem(
  item: CalendarItem,
  kb: KnowledgeBase,
  locale: Locale,
  plans?: readonly Plan[],
  translatedEntry?: TranslatedEntry | null,
): ResolvedCalendarDisplay {
  const src = item.source;

  if (src.kind === 'official_event') {
    const resource = kb.resources.find((r) => r.id === src.resourceId) ?? null;
    const place = src.place && src.place.trim().length > 0 ? src.place : null;
    return {
      title: src.title,
      titleLang: locale,
      resource,
      sourceRef: resource ? `r:${resource.id}` : null,
      phone: resource?.phone?.display ?? null,
      resourceUrl: resource?.url ?? null,
      location: place,
      dateProvenance: 'official',
    };
  }

  if (src.kind === 'resource') {
    const resource = kb.resources.find((r) => r.id === src.resourceId) ?? null;
    return {
      title: resource ? resource.name : src.resourceId,
      titleLang: 'en',
      resource,
      sourceRef: resource ? `r:${resource.id}` : null,
      phone: resource?.phone?.display ?? null,
      resourceUrl: resource?.url ?? null,
      location: singleLocationAddress(resource),
      dateProvenance: 'user',
    };
  }

  if (src.kind === 'plan_step') {
    const matchedPlan = plans?.find((p) => p.id === src.planId) ?? null;
    const matchedStep = matchedPlan?.steps.find((s) => s.key === src.stepKey) ?? null;
    const ref = matchedStep?.ref ?? src.ref ?? null;
    const stepType = matchedStep?.stepType ?? src.stepType ?? null;

    if (ref && stepType) {
      const syntheticStep: PlanStep = matchedStep ?? {
        key: src.stepKey,
        pillar: 'foundation',
        slot: 1,
        ref,
        stepType,
        note: null,
        done: false,
      };
      const built = buildStepTitle(syntheticStep, kb, locale, translatedEntry ?? null, false);
      const resolved = resolveSourceRef(ref, kb);
      const resource = resolved?.kind === 'resource' ? resolved.entry : null;
      return {
        title: built.fullTitle,
        titleLang: built.entryLang,
        resource,
        sourceRef: ref,
        phone: resource?.phone?.display ?? null,
        resourceUrl: resource?.url ?? null,
        location: singleLocationAddress(resource),
        dateProvenance: 'user',
      };
    }

    return {
      title: src.stepKey,
      titleLang: locale,
      resource: null,
      sourceRef: null,
      phone: null,
      resourceUrl: null,
      location: null,
      dateProvenance: 'user',
    };
  }

  return {
    title: src.title,
    titleLang: locale,
    resource: null,
    sourceRef: null,
    phone: null,
    resourceUrl: null,
    location: null,
    dateProvenance: 'user',
  };
}

export interface OfficialEventFieldChange {
  field: 'date' | 'start' | 'end' | 'place';
  before: string | null;
  after: string | null;
}

export type OfficialEventRefreshOutcome =
  | { kind: 'unchanged'; readAt: string; matchedItem: VerifiedLiveItem; url: string }
  | {
      kind: 'changed';
      readAt: string;
      candidate: VerifiedLiveItem;
      url: string;
      changes: OfficialEventFieldChange[];
    }
  | { kind: 'removed'; readAt: string }
  | { kind: 'unreadable' };

function normalizeTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2),
  );
}

function overlapScore(a: string, b: string): number {
  const setA = normalizeTokens(a);
  const setB = normalizeTokens(b);
  let count = 0;
  for (const token of setA) {
    if (setB.has(token)) count += 1;
  }
  return count;
}

export function compareOfficialEventRefresh(
  item: CalendarItem,
  liveResults: readonly LiveResult[],
): OfficialEventRefreshOutcome {
  const src = item.source;
  if (src.kind !== 'official_event') {
    return { kind: 'unreadable' };
  }

  const matchingResourceResults = liveResults.filter(
    (r) => r.resourceId === src.resourceId,
  );
  const relevant = matchingResourceResults.length > 0 ? matchingResourceResults : liveResults;
  if (relevant.length === 0) {
    return { kind: 'unreadable' };
  }

  const foundResults = relevant.filter(
    (r): r is Extract<LiveResult, { kind: 'found' }> => r.kind === 'found',
  );
  const nothingResults = relevant.filter(
    (r): r is Extract<LiveResult, { kind: 'nothing_found' }> => r.kind === 'nothing_found',
  );

  if (foundResults.length === 0 && nothingResults.length === 0) {
    return { kind: 'unreadable' };
  }

  const candidates: { liveItem: VerifiedLiveItem; url: string; readAt: string }[] = [];
  for (const res of foundResults) {
    for (const liveItem of res.items) {
      if (liveItem.kind === 'event' && liveItem.date) {
        candidates.push({ liveItem, url: res.url, readAt: res.readAt });
      }
    }
  }

  const latestReadAt =
    foundResults[0]?.readAt ?? nothingResults[0]?.readAt ?? src.readAt;

  if (candidates.length === 0) {
    return { kind: 'removed', readAt: latestReadAt };
  }

  // 1. Exact match on date, start, end, and place
  const exact = candidates.find(
    (c) =>
      c.liveItem.date === item.date &&
      (c.liveItem.start ?? null) === item.start &&
      (c.liveItem.end ?? null) === src.end &&
      (c.liveItem.place ?? null) === src.place,
  );
  if (exact) {
    return {
      kind: 'unchanged',
      readAt: exact.readAt,
      matchedItem: exact.liveItem,
      url: exact.url,
    };
  }

  // 2. Closest candidate event (by text/quote similarity, then same URL)
  let best = candidates[0];
  let bestScore = -1;
  for (const cand of candidates) {
    let score =
      overlapScore(src.title, cand.liveItem.text) * 2 +
      overlapScore(src.quote, cand.liveItem.quote);
    if (cand.url === src.url) score += 1;
    if (cand.liveItem.place && src.place && cand.liveItem.place === src.place) {
      score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  const changes: OfficialEventFieldChange[] = [];
  if (best.liveItem.date !== item.date) {
    changes.push({ field: 'date', before: item.date, after: best.liveItem.date });
  }
  if ((best.liveItem.start ?? null) !== item.start) {
    changes.push({ field: 'start', before: item.start, after: best.liveItem.start ?? null });
  }
  if ((best.liveItem.end ?? null) !== src.end) {
    changes.push({ field: 'end', before: src.end, after: best.liveItem.end ?? null });
  }
  if ((best.liveItem.place ?? null) !== src.place) {
    changes.push({ field: 'place', before: src.place, after: best.liveItem.place ?? null });
  }

  return {
    kind: 'changed',
    readAt: best.readAt,
    candidate: best.liveItem,
    url: best.url,
    changes,
  };
}

export function updateOfficialEventReadAt(
  item: CalendarItem,
  readAt: string,
  now: Date,
): CalendarItem {
  if (item.source.kind !== 'official_event') return item;
  return {
    ...item,
    source: {
      ...item.source,
      readAt,
    },
    updatedAt: now.toISOString(),
  };
}

export function applyOfficialEventRefresh(
  item: CalendarItem,
  candidate: VerifiedLiveItem,
  readAt: string,
  url: string,
  now: Date,
): CalendarItem {
  if (item.source.kind !== 'official_event' || !candidate.date) return item;
  const durationMin =
    candidate.start && candidate.end
      ? diffMinutesWallTime(candidate.start, candidate.end)
      : DEFAULT_DURATION_MIN;

  return {
    ...item,
    date: candidate.date,
    start: candidate.start,
    durationMin,
    source: {
      ...item.source,
      url,
      quote: candidate.quote,
      readAt,
      title: candidate.text,
      end: candidate.end,
      place: candidate.place,
    },
    updatedAt: now.toISOString(),
  };
}

export interface CalendarOccurrence {
  item: CalendarItem;
  occurrenceDate: string;
  occurrenceIndex: number;
  isRepeatInstance: boolean;
}

export function expandItemOccurrencesInMonth(
  item: CalendarItem,
  year: number,
  month: number,
): CalendarOccurrence[] {
  const monthPrefix = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-`;
  const results: CalendarOccurrence[] = [];

  if (item.repeat.kind === 'none') {
    if (item.date.startsWith(monthPrefix)) {
      results.push({
        item,
        occurrenceDate: item.date,
        occurrenceIndex: 0,
        isRepeatInstance: false,
      });
    }
    return results;
  }

  for (let i = 0; i < item.repeat.count; i += 1) {
    const occDate =
      item.repeat.kind === 'weekly'
        ? addDaysYmd(item.date, i * 7)
        : addMonthsYmd(item.date, i);
    if (occDate.startsWith(monthPrefix)) {
      results.push({
        item,
        occurrenceDate: occDate,
        occurrenceIndex: i,
        isRepeatInstance: i > 0,
      });
    }
  }

  return results;
}

export function expandCalendarItemsForMonth(
  items: readonly CalendarItem[],
  year: number,
  month: number,
): CalendarOccurrence[] {
  const all: CalendarOccurrence[] = [];
  for (const item of items) {
    all.push(...expandItemOccurrencesInMonth(item, year, month));
  }
  return all.sort((a, b) => {
    if (a.occurrenceDate !== b.occurrenceDate) {
      return a.occurrenceDate < b.occurrenceDate ? -1 : 1;
    }
    const aStart = a.item.start ?? '';
    const bStart = b.item.start ?? '';
    if (aStart !== bStart) return aStart < bStart ? -1 : 1;
    return a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0;
  });
}

export interface MonthGridCell {
  ymd: string;
  day: number;
  inMonth: boolean;
}

export function getMonthGrid(year: number, month: number): MonthGridCell[] {
  const firstYmd = formatYmd(year, month, 1);
  const startDow = dayOfWeekYmd(firstYmd);
  const dim = daysInMonth(year, month);
  const totalCells = startDow + dim <= 35 ? 35 : 42;
  const gridStart = addDaysYmd(firstYmd, -startDow);

  const cells: MonthGridCell[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const ymd = addDaysYmd(gridStart, i);
    const parsed = parseYmd(ymd);
    cells.push({
      ymd,
      day: parsed ? parsed.day : 1,
      inMonth: parsed ? parsed.year === year && parsed.month === month : false,
    });
  }
  return cells;
}

export function formatTime12h(hm: string, locale: Locale): string {
  const parsed = parseHm(hm);
  if (!parsed) return hm;
  // Construct an arbitrary UTC date solely to format hour/minute with timeZone='UTC' so local TZ never shifts wall time
  const dummy = new Date(Date.UTC(2026, 0, 1, parsed.hour, parsed.minute));
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      hour: 'numeric',
      minute: '2-digit',
    }).format(dummy);
  } catch {
    return hm;
  }
}

export function formatYmdHeading(ymd: string, locale: Locale): string {
  const parsed = parseYmd(ymd);
  if (!parsed) return ymd;
  const dummy = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0));
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(dummy);
  } catch {
    return ymd;
  }
}

export function formatMonthYearHeading(year: number, month: number, locale: Locale): string {
  const dummy = new Date(Date.UTC(year, month - 1, 15, 12, 0));
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      month: 'long',
      year: 'numeric',
    }).format(dummy);
  } catch {
    return `${year}-${String(month).padStart(2, '0')}`;
  }
}

export function getWeekdayShortNames(locale: Locale): string[] {
  // 2026-01-04 is a Sunday
  const names: string[] = [];
  for (let dow = 0; dow < 7; dow += 1) {
    const dummy = new Date(Date.UTC(2026, 0, 4 + dow, 12, 0));
    try {
      names.push(
        new Intl.DateTimeFormat(locale, {
          timeZone: 'UTC',
          weekday: 'short',
        }).format(dummy),
      );
    } catch {
      names.push(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dow]);
    }
  }
  return names;
}

import {
  addDaysYmd,
  CALENDAR_TIME_ZONE,
  computeItemEndWallTime,
  formatNyDate,
  formatNyReadParts,
  resolveCalendarItem,
  ResolvedCalendarDisplay,
  sortCalendarItems,
} from './calendar';
import { t } from '../i18n';
import { CalendarItem, KnowledgeBase, Locale, pickFixed, Plan } from './types';

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).length;
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function unescapeIcsText(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) {
      const next = value[i + 1];
      if (next === 'n' || next === 'N') {
        out += '\n';
        i += 1;
        continue;
      }
      if (next === '\\' || next === ';' || next === ',') {
        out += next;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export function foldIcsLine(line: string): string {
  if (utf8ByteLength(line) <= 75) {
    return line;
  }

  const segments: string[] = [];
  let current = '';
  let currentBytes = 0;
  let maxBytes = 75;

  for (const cp of line) {
    const cpBytes = utf8ByteLength(cp);
    if (currentBytes + cpBytes > maxBytes && current.length > 0) {
      segments.push(current);
      current = ` ${cp}`;
      currentBytes = 1 + cpBytes;
      maxBytes = 75;
    } else {
      current += cp;
      currentBytes += cpBytes;
    }
  }
  if (current.length > 0) {
    segments.push(current);
  }
  return segments.join('\r\n');
}

export function unfoldIcs(ics: string): string {
  return ics.replace(/\r\n[ \t]/g, '');
}

export function formatUtcDtstamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return '19700101T000000Z';
  }
  const yyyy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const mi = String(dt.getUTCMinutes()).padStart(2, '0');
  const ss = String(dt.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}T${hh}${mi}${ss}Z`;
}

function compactYmd(ymd: string): string {
  return ymd.replace(/-/g, '');
}

function compactHm(hm: string): string {
  return hm.replace(/:/g, '');
}

export function buildCalendarDescription(
  item: CalendarItem,
  resolved: ResolvedCalendarDisplay,
  kb: KnowledgeBase,
  locale: Locale,
): string {
  const lines: string[] = [];

  if (item.status === 'confirm_needed') {
    if (item.source.kind === 'official_event') {
      lines.push(
        pickFixed(kb, 'date_from_official', locale, {
          date: formatNyDate(item.source.readAt),
        }),
      );
    } else {
      lines.push(pickFixed(kb, 'confirm_label', locale));
    }
  } else if (item.source.kind !== 'official_event') {
    lines.push(
      `${t(locale, 'calendar.source_manual')} — ${pickFixed(kb, 'status_confirmed', locale)}`,
    );
  }

  if (item.source.kind === 'official_event') {
    lines.push(item.source.url);
    lines.push(pickFixed(kb, 'live_read_at', locale, formatNyReadParts(item.source.readAt)));
    lines.push(`${pickFixed(kb, 'live_quote_label', locale)}: ${item.source.quote}`);
  }

  if (resolved.phone) {
    lines.push(resolved.phone);
  }
  if (resolved.resourceUrl) {
    lines.push(resolved.resourceUrl);
  }

  const trimmedNote = item.userNote.trim();
  if (trimmedNote.length > 0) {
    lines.push(trimmedNote);
  }

  return lines.join('\n');
}

const VTIMEZONE_AMERICA_NEW_YORK: readonly string[] = [
  'BEGIN:VTIMEZONE',
  `TZID:${CALENDAR_TIME_ZONE}`,
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:-0500',
  'TZOFFSETTO:-0400',
  'TZNAME:EDT',
  'DTSTART:20070311T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:-0400',
  'TZOFFSETTO:-0500',
  'TZNAME:EST',
  'DTSTART:20071104T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

export function toIcs(
  items: readonly CalendarItem[],
  kb: KnowledgeBase,
  locale: Locale,
  plans?: readonly Plan[],
): string {
  const sorted = sortCalendarItems(items);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//StarMate//Plan Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...VTIMEZONE_AMERICA_NEW_YORK,
  ];

  for (const item of sorted) {
    const resolved = resolveCalendarItem(item, kb, locale, plans);
    const description = buildCalendarDescription(item, resolved, kb, locale);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${item.id}@starmate`);
    lines.push(`DTSTAMP:${formatUtcDtstamp(item.updatedAt)}`);

    if (item.start !== null) {
      const endWall = computeItemEndWallTime(item)!;
      lines.push(
        `DTSTART;TZID=${CALENDAR_TIME_ZONE}:${compactYmd(item.date)}T${compactHm(item.start)}00`,
      );
      lines.push(
        `DTEND;TZID=${CALENDAR_TIME_ZONE}:${compactYmd(endWall.date)}T${compactHm(endWall.time)}00`,
      );
    } else {
      const nextDay = addDaysYmd(item.date, 1);
      lines.push(`DTSTART;VALUE=DATE:${compactYmd(item.date)}`);
      lines.push(`DTEND;VALUE=DATE:${compactYmd(nextDay)}`);
    }

    if (item.repeat.kind === 'weekly') {
      lines.push(`RRULE:FREQ=WEEKLY;COUNT=${item.repeat.count}`);
    } else if (item.repeat.kind === 'monthly') {
      lines.push(`RRULE:FREQ=MONTHLY;COUNT=${item.repeat.count}`);
    }

    lines.push(`STATUS:${item.status === 'confirmed' ? 'CONFIRMED' : 'TENTATIVE'}`);
    lines.push(`SUMMARY:${escapeIcsText(resolved.title)}`);
    if (description.length > 0) {
      lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
    }
    if (resolved.location) {
      lines.push(`LOCATION:${escapeIcsText(resolved.location)}`);
    }
    if (item.source.kind === 'official_event') {
      lines.push(`URL:${item.source.url}`);
    }

    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

export function googleCalendarLink(
  item: CalendarItem,
  kb: KnowledgeBase,
  locale: Locale,
  plans?: readonly Plan[],
): string {
  const resolved = resolveCalendarItem(item, kb, locale, plans);
  const description = buildCalendarDescription(item, resolved, kb, locale);

  let dates: string;
  if (item.start !== null) {
    const endWall = computeItemEndWallTime(item)!;
    dates = `${compactYmd(item.date)}T${compactHm(item.start)}00/${compactYmd(endWall.date)}T${compactHm(endWall.time)}00`;
  } else {
    const nextDay = addDaysYmd(item.date, 1);
    dates = `${compactYmd(item.date)}/${compactYmd(nextDay)}`;
  }

  const params = new URLSearchParams();
  params.set('action', 'TEMPLATE');
  params.set('text', resolved.title);
  params.set('dates', dates);
  params.set('ctz', CALENDAR_TIME_ZONE);
  params.set('details', description);
  if (resolved.location) {
    params.set('location', resolved.location);
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

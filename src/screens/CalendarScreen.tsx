import React, { useEffect, useMemo, useState } from 'react';
import { useCalendar } from '../client/CalendarContext';
import { GOOGLE_CALENDAR_LINK } from '../client/config';
import { useTranslations } from '../client/TranslationContext';
import { CalendarItemEditor } from '../components/calendar/CalendarItemEditor';
import { SourceBadge } from '../components/cards/SourceBadge';
import {
  CalendarIcon,
  CheckCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  ClockIcon,
  CompassIcon,
  DownloadIcon,
  ExternalLinkIcon,
  GridIcon,
  ListIcon,
  MapIcon,
  MapPinIcon,
  PlusIcon,
  PrinterIcon,
  RepeatIcon,
} from '../components/Icons';
import { StarCharacter } from '../components/StarCharacter';
import { t } from '../i18n';
import {
  CalendarOccurrence,
  computeItemEndWallTime,
  expandCalendarItemsForMonth,
  formatMonthYearHeading,
  formatNyDate,
  formatTime12h,
  formatYmdHeading,
  getMonthGrid,
  getWeekdayShortNames,
  parseYmd,
  resolveCalendarItem,
  todayNyYmd,
} from '../shared/calendar';
import { googleCalendarLink, toIcs } from '../shared/ics';
import { detectTextLang } from '../shared/kbUtils';
import { buildShowOnMapHref, firstMappedLocationIndex } from '../shared/map';
import { translationRefForPlanStep } from '../shared/plan';
import {
  CalendarItem,
  KnowledgeBase,
  Locale,
  pickFixed,
  Plan,
  Role,
} from '../shared/types';

export interface CalendarScreenProps {
  kb: KnowledgeBase;
  locale: Locale;
  role: Role;
  plans: readonly Plan[];
  initialItemId?: string | null;
  initialYear?: number;
  initialMonth?: number;
  initialViewMode?: CalendarViewMode;
}

type CalendarViewMode = 'agenda' | 'month';

function triggerIcsDownload(content: string, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function defaultViewMode(): CalendarViewMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'agenda';
  }
  return window.matchMedia('(max-width: 639px)').matches ? 'agenda' : 'month';
}

export const CalendarScreen: React.FC<CalendarScreenProps> = ({
  kb,
  locale,
  role,
  plans,
  initialItemId = null,
  initialYear,
  initialMonth,
  initialViewMode,
}) => {
  const { items, upsertItem, deleteItem, openAddManual } = useCalendar();
  const { getTranslation } = useTranslations();

  const todayYmd = useMemo(() => todayNyYmd(new Date()), []);
  const todayParts = useMemo(
    () => parseYmd(todayYmd) ?? { year: 2026, month: 12, day: 16 },
    [todayYmd],
  );

  const [viewMode, setViewMode] = useState<CalendarViewMode>(
    () => initialViewMode ?? defaultViewMode(),
  );
  const [viewYear, setViewYear] = useState<number>(initialYear ?? todayParts.year);
  const [viewMonth, setViewMonth] = useState<number>(initialMonth ?? todayParts.month);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(initialItemId);
  const [exportConfirmed, setExportConfirmed] = useState(false);
  const consumedInitialItemRef = React.useRef<string | null>(null);
  const selectedDayRef = React.useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!selectedDay || viewMode !== 'month') return;
    const frame = window.requestAnimationFrame(() => {
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      selectedDayRef.current?.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'nearest',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedDay, viewMode]);

  const handleCloseEditor = () => {
    setEditingId(null);
    if (
      typeof window !== 'undefined' &&
      window.location.hash.startsWith('#/calendar?')
    ) {
      window.history.replaceState(null, '', '#/calendar');
    }
  };

  // Sync deep-linked ?item=<id> once per item ID (e.g. clicking an existing plan step or official event)
  useEffect(() => {
    if (!initialItemId) {
      consumedInitialItemRef.current = null;
      return;
    }
    if (consumedInitialItemRef.current === initialItemId) return;
    const found = items.find((i) => i.id === initialItemId);
    if (found) {
      consumedInitialItemRef.current = initialItemId;
      setEditingId(found.id);
      const parsed = parseYmd(found.date);
      if (parsed) {
        setViewYear(parsed.year);
        setViewMonth(parsed.month);
      }
    }
  }, [initialItemId, items]);

  // Close editor on Escape
  useEffect(() => {
    if (!editingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleCloseEditor();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingId]);

  const editingItem = useMemo(
    () => (editingId ? items.find((i) => i.id === editingId) ?? null : null),
    [editingId, items],
  );

  const monthHeading = useMemo(
    () => formatMonthYearHeading(viewYear, viewMonth, locale),
    [viewYear, viewMonth, locale],
  );

  const weekdayNames = useMemo(() => getWeekdayShortNames(locale), [locale]);
  const monthGrid = useMemo(() => getMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const monthOccurrences = useMemo(
    () => expandCalendarItemsForMonth(items, viewYear, viewMonth),
    [items, viewYear, viewMonth],
  );

  const occurrencesByDate = useMemo(() => {
    const map = new Map<string, CalendarOccurrence[]>();
    for (const occ of monthOccurrences) {
      const list = map.get(occ.occurrenceDate) ?? [];
      list.push(occ);
      map.set(occ.occurrenceDate, list);
    }
    return map;
  }, [monthOccurrences]);

  const agendaDayGroups = useMemo(() => {
    return Array.from(occurrencesByDate.entries()).sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
    );
  }, [occurrencesByDate]);

  const handlePrevMonth = () => {
    setSelectedDay(null);
    setExportConfirmed(false);
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    setSelectedDay(null);
    setExportConfirmed(false);
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleToday = () => {
    setViewYear(todayParts.year);
    setViewMonth(todayParts.month);
    setSelectedDay(todayYmd);
    setExportConfirmed(false);
  };

  const handleDownloadAll = () => {
    const ics = toIcs(items, kb, locale, plans);
    triggerIcsDownload(ics, 'starmate-calendar.ics');
    setExportConfirmed(true);
  };

  const handleDownloadOne = (item: CalendarItem) => {
    const ics = toIcs([item], kb, locale, plans);
    const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    triggerIcsDownload(ics, `starmate-${safeId}.ics`);
  };

  const resolveDisplayForItem = (item: CalendarItem) => {
    let translatedEntry = null;
    if (locale !== 'en' && item.source.kind === 'plan_step' && item.source.ref) {
      if (!item.source.ref.startsWith('r:')) {
        translatedEntry = getTranslation(translationRefForPlanStep(item.source.ref), locale);
      }
    }
    return resolveCalendarItem(item, kb, locale, plans, translatedEntry);
  };

  const formatTimeLabel = (item: CalendarItem): string => {
    if (item.start === null) {
      return t(locale, 'calendar.all_day');
    }
    const endWall = computeItemEndWallTime(item);
    const startFmt = formatTime12h(item.start, locale);
    if (endWall) {
      return `${startFmt} – ${formatTime12h(endWall.time, locale)}`;
    }
    return startFmt;
  };

  const monthCountLabel =
    monthOccurrences.length === 1
      ? t(locale, 'calendar.item_count_one')
      : t(locale, 'calendar.item_count_many', { count: monthOccurrences.length });

  const renderAgendaCard = (occ: CalendarOccurrence) => {
    const { item } = occ;
    const resolved = resolveDisplayForItem(item);
    const isConfirmed = item.status === 'confirmed';
    const isOfficial = item.source.kind === 'official_event';
    const googleHref = GOOGLE_CALENDAR_LINK
      ? googleCalendarLink(item, kb, locale, plans)
      : null;
    const mappedLocIdx = resolved.resource
      ? firstMappedLocationIndex(resolved.resource)
      : null;

    return (
      <article
        key={`${item.id}-${occ.occurrenceDate}`}
        data-calendar-item={item.id}
        data-calendar-kind={item.source.kind}
        data-calendar-status={item.status}
        data-calendar-provenance={resolved.dateProvenance}
        className="sm-card p-4 sm:p-5"
      >
        {/* Top row: time + repeat + status chip (icon + KB text, never color alone) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
            <span className="sm-chip inline-flex items-center gap-1.5 bg-[var(--color-starmate-bubble)] px-3 py-1 text-xs font-semibold text-[var(--color-ink)]">
              <ClockIcon size={14} className="text-[var(--color-primary)]" />
              <span>{formatTimeLabel(item)}</span>
            </span>

            {item.repeat.kind !== 'none' && (
              <span className="sm-chip inline-flex items-center gap-1 border border-[var(--color-border)] bg-[var(--color-page)] px-2.5 py-0.5 text-xs font-medium text-[var(--color-muted)]">
                <RepeatIcon size={13} />
                <span>
                  {item.repeat.kind === 'weekly'
                    ? t(locale, 'calendar.repeat_summary_weekly', { count: item.repeat.count })
                    : t(locale, 'calendar.repeat_summary_monthly', { count: item.repeat.count })}
                </span>
              </span>
            )}
          </div>

          <span
            data-status-badge={item.status}
            className={`sm-chip inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold ${
              isConfirmed
                ? 'bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
                : 'bg-[var(--color-confirm-needed-bg)] text-[var(--color-confirm-needed-text)]'
            }`}
          >
            {isConfirmed ? <CheckCircleIcon size={15} /> : <ClockIcon size={15} />}
            <span>
              {pickFixed(
                kb,
                isConfirmed ? 'status_confirmed' : 'status_confirm_needed',
                locale,
              )}
            </span>
          </span>
        </div>

        {/* Title (button to open editor cleanly) */}
        <h3 className="mt-2.5 mb-0 text-base font-bold leading-snug text-[var(--color-ink)] sm:text-lg">
          <button
            type="button"
            onClick={() => setEditingId(item.id)}
            data-testid={`calendar-open-item-${item.id}`}
            lang={resolved.titleLang}
            className="min-h-[44px] w-full cursor-pointer rounded-lg border-0 bg-transparent p-0 text-left text-inherit hover:text-[var(--color-primary)] hover:underline"
          >
            {resolved.title}
          </button>
        </h3>

        {resolved.location && (
          <p className="mt-1.5 mb-0 flex items-start gap-1.5 text-sm text-[var(--color-muted)]">
            <MapPinIcon size={15} className="mt-0.5 shrink-0 text-[var(--color-primary)]" />
            <span>{resolved.location}</span>
          </p>
        )}

        {item.userNote.trim().length > 0 && (
          <p className="sm-prose mt-2 mb-0 rounded-xl bg-[var(--color-page)] px-3 py-2 text-sm text-[var(--color-ink)]">
            {item.userNote}
          </p>
        )}

        {/* Provenance line (Rule Zero Z6, CAL-08) */}
        <div
          data-calendar-provenance={isOfficial ? 'official' : 'user'}
          className="mt-2.5 text-xs text-[var(--color-muted)]"
        >
          {isOfficial && item.source.kind === 'official_event' ? (
            <div className="space-y-1.5">
              <p className="sm-prose m-0">
                {pickFixed(kb, 'date_from_official', locale, {
                  date: formatNyDate(item.source.readAt),
                })}
              </p>
              <details className="rounded-lg border border-[var(--color-border)]/60 bg-[var(--color-page)] px-2.5 py-1.5">
                <summary className="cursor-pointer font-semibold text-[var(--color-primary)]">
                  {pickFixed(kb, 'live_quote_label', locale)}
                </summary>
                <blockquote
                  lang={detectTextLang(item.source.quote, locale)}
                  className="mt-1.5 mb-0 border-l-2 border-[var(--color-primary)] pl-2.5 text-xs text-[var(--color-ink)]"
                >
                  {item.source.quote}
                </blockquote>
              </details>
              <SourceBadge
                kb={kb}
                locale={locale}
                variant="official_live"
                urls={[item.source.url]}
                role={role}
              />
            </div>
          ) : (
            <p className="sm-prose m-0">
              {pickFixed(kb, 'confirm_label', locale)}
            </p>
          )}
        </div>

        {/* Item actions */}
        <div className="no-print mt-3.5 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setEditingId(item.id)}
            data-testid={`calendar-edit-btn-${item.id}`}
            className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold"
          >
            <span>{t(locale, 'calendar.edit_item')}</span>
          </button>

          <button
            type="button"
            onClick={() => handleDownloadOne(item)}
            className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium"
          >
            <DownloadIcon size={15} />
            <span>{t(locale, 'calendar.download_one')}</span>
          </button>

          {resolved.resource && mappedLocIdx !== null && (
            <a
              href={buildShowOnMapHref(resolved.resource.id, mappedLocIdx)}
              data-calendar-show-map={item.id}
              className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
            >
              <MapIcon size={15} />
              <span>{t(locale, 'places.show_on_map')}</span>
            </a>
          )}

          {googleHref && (
            <a
              href={googleHref}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`calendar-google-link-${item.id}`}
              className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
            >
              <span>{t(locale, 'calendar.google_add')}</span>
              <ExternalLinkIcon size={13} />
            </a>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6" data-testid="calendar-screen">
      {/* Screen header */}
      <header className="no-print flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <h1 className="m-0 text-2xl font-extrabold tracking-tight text-[var(--color-ink)] sm:text-3xl">
            {t(locale, 'calendar.title')}
          </h1>
          <p className="sm-prose m-0 text-base text-[var(--color-muted)]">
            {t(locale, 'calendar.subtitle')}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => openAddManual(selectedDay ?? todayYmd)}
            data-testid="calendar-add-own-btn"
            className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
          >
            <PlusIcon size={17} />
            <span>{t(locale, 'calendar.add_own')}</span>
          </button>

          {items.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleDownloadAll}
                data-testid="calendar-download-all-btn"
                className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
              >
                <DownloadIcon size={16} />
                <span>{t(locale, 'calendar.download_all')}</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                data-testid="calendar-print-month-btn"
                className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
              >
                <PrinterIcon size={16} />
                <span>{t(locale, 'calendar.print_month')}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Download confirmation banner with StarCharacter done expression (D5) */}
      {exportConfirmed && (
        <div
          role="status"
          data-testid="calendar-download-confirmed"
          className="no-print flex items-center gap-3 rounded-2xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-4 py-3 text-sm font-semibold text-[var(--color-confirmed-text)]"
        >
          <StarCharacter expression="done" size={34} className="shrink-0" />
          <span>{t(locale, 'calendar.download_ready')}</span>
        </div>
      )}

      {/* Month bar & Agenda/Month switcher */}
      <section
        aria-label={monthHeading}
        className="no-print sm-card flex flex-col gap-3.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-start">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label={t(locale, 'calendar.prev_month')}
              data-testid="calendar-prev-month"
              className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center justify-center rounded-xl px-2.5 py-2"
            >
              <ChevronLeftIcon size={18} />
            </button>

            <button
              type="button"
              onClick={handleToday}
              data-testid="calendar-today-btn"
              className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3.5 py-2 text-sm font-semibold"
            >
              {t(locale, 'calendar.today')}
            </button>

            <button
              type="button"
              onClick={handleNextMonth}
              aria-label={t(locale, 'calendar.next_month')}
              data-testid="calendar-next-month"
              className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center justify-center rounded-xl px-2.5 py-2"
            >
              <ChevronRightIcon size={18} />
            </button>
          </div>

          <div className="min-w-0">
            <h2
              data-testid="calendar-month-heading"
              className="m-0 text-lg font-bold text-[var(--color-ink)] sm:text-xl"
            >
              {monthHeading}
            </h2>
            <p className="m-0 text-xs text-[var(--color-muted)]">
              {monthCountLabel}
              {items.length > 0 && ` · ${t(locale, 'calendar.total_items', { count: items.length })}`}
            </p>
          </div>
        </div>

        {/* Agenda / Month switch */}
        <div
          role="group"
          aria-label={t(locale, 'calendar.title')}
          className="grid w-full grid-cols-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-0.5 sm:inline-flex sm:w-auto"
        >
          <button
            type="button"
            onClick={() => setViewMode('agenda')}
            aria-pressed={viewMode === 'agenda'}
            data-testid="calendar-switch-agenda"
            className={`sm-transition inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold ${
              viewMode === 'agenda'
                ? 'bg-[var(--color-primary)] text-[var(--color-card)]'
                : 'bg-transparent text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
            }`}
          >
            <ListIcon size={16} />
            <span>{t(locale, 'calendar.view_agenda')}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('month')}
            aria-pressed={viewMode === 'month'}
            data-testid="calendar-switch-month"
            className={`sm-transition inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold ${
              viewMode === 'month'
                ? 'bg-[var(--color-primary)] text-[var(--color-card)]'
                : 'bg-transparent text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
            }`}
          >
            <GridIcon size={16} />
            <span>{t(locale, 'calendar.view_month')}</span>
          </button>
        </div>
      </section>

      {/* Global empty state when user has 0 items */}
      {items.length === 0 ? (
        <section
          data-testid="calendar-empty-state"
          className="no-print sm-card mx-auto max-w-2xl p-6 text-center sm:p-8"
        >
          <div className="flex justify-center">
            <StarCharacter expression="hello" size={64} />
          </div>
          <h2 className="mt-4 mb-0 text-xl font-bold text-[var(--color-ink)]">
            {t(locale, 'calendar.empty_title')}
          </h2>
          <p className="sm-prose mx-auto mt-2 mb-0 text-base text-[var(--color-muted)]">
            {t(locale, 'calendar.empty_message')}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => openAddManual(todayYmd)}
              className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold"
            >
              <PlusIcon size={17} />
              <span>{t(locale, 'calendar.add_own')}</span>
            </button>
            <a
              href="#/plan"
              className="sm-btn-secondary sm-transition inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold no-underline"
            >
              <ClipboardListIcon size={16} />
              <span>{t(locale, 'calendar.go_to_plan')}</span>
            </a>
            <a
              href="#/places"
              className="sm-btn-secondary sm-transition inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold no-underline"
            >
              <CompassIcon size={16} />
              <span>{t(locale, 'calendar.go_to_places')}</span>
            </a>
          </div>
        </section>
      ) : viewMode === 'agenda' ? (
        /* AGENDA VIEW */
        <section className="no-print space-y-5" data-testid="calendar-agenda-view">
          {agendaDayGroups.length === 0 ? (
            <div className="sm-card p-6 text-center">
              <div className="flex justify-center">
                <StarCharacter expression="hello" size={50} />
              </div>
              <h3 className="mt-3 mb-0 text-lg font-bold text-[var(--color-ink)]">
                {t(locale, 'calendar.empty_month_title', { month: monthHeading })}
              </h3>
              <p className="sm-prose mx-auto mt-1.5 mb-0 text-sm text-[var(--color-muted)]">
                {t(locale, 'calendar.empty_month_message')}
              </p>
            </div>
          ) : (
            agendaDayGroups.map(([ymd, dayOccs]) => {
              const isToday = ymd === todayYmd;
              return (
                <section
                  key={ymd}
                  aria-label={t(locale, 'calendar.day_items_label', { date: ymd })}
                  className="space-y-3"
                >
                  <div className="flex items-center gap-2.5 border-b border-[var(--color-border)] pb-1.5">
                    <h3 className="m-0 text-base font-bold text-[var(--color-ink)] sm:text-lg">
                      {formatYmdHeading(ymd, locale)}
                    </h3>
                    {isToday && (
                      <span className="sm-chip bg-[var(--color-primary)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-card)]">
                        {t(locale, 'calendar.today')}
                      </span>
                    )}
                  </div>
                  <div className="space-y-3">{dayOccs.map(renderAgendaCard)}</div>
                </section>
              );
            })
          )}
        </section>
      ) : (
        /* MONTH GRID VIEW */
        <section className="no-print space-y-5" data-testid="calendar-month-view">
          <div className="sm-card overflow-hidden">
            <div className="grid grid-cols-7 border-b border-[var(--color-border)] bg-[var(--color-page)]">
              {weekdayNames.map((dayName, idx) => (
                <div
                  key={`${dayName}-${idx}`}
                  className="px-1.5 py-2.5 text-center text-xs font-bold text-[var(--color-muted)] sm:px-3 sm:text-sm"
                >
                  {dayName}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {monthGrid.map((cell) => {
                const dayOccs = occurrencesByDate.get(cell.ymd) ?? [];
                const isToday = cell.ymd === todayYmd;
                const isSelected = cell.ymd === selectedDay;

                return (
                  <div
                    key={cell.ymd}
                    data-calendar-cell={cell.ymd}
                    className={`min-h-[80px] border-r border-b border-[var(--color-border)] p-1.5 sm:min-h-[112px] sm:p-2 ${
                      cell.inMonth
                        ? isSelected
                          ? 'bg-[var(--color-starmate-bubble)]'
                          : 'bg-[var(--color-card)]'
                        : 'bg-[var(--color-page)] opacity-60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedDay(cell.ymd)}
                        aria-label={t(locale, 'calendar.day_items_label', { date: cell.ymd })}
                        className={`inline-flex h-8 min-w-[32px] cursor-pointer items-center justify-center rounded-full border-0 text-xs font-bold sm:text-sm ${
                          isToday
                            ? 'bg-[var(--color-primary)] text-[var(--color-card)]'
                            : 'bg-transparent text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
                        }`}
                      >
                        {cell.day}
                      </button>
                    </div>

                    {dayOccs.length > 0 && (() => {
                      const confirmedCount = dayOccs.filter((o) => o.item.status === 'confirmed').length;
                      const pendingCount = dayOccs.length - confirmedCount;
                      const allConfirmed = pendingCount === 0;
                      const compactLabel = `${t(locale, 'calendar.day_items_label', { date: cell.ymd })} (${dayOccs.length})`;

                      return (
                        <>
                          {/* Narrow cells (< 768px): status icon + count only; full title stays in the day panel */}
                          <div className="mt-1 md:hidden" data-month-cell-compact={cell.ymd}>
                            <button
                              type="button"
                              onClick={() => setSelectedDay(cell.ymd)}
                              aria-label={compactLabel}
                              className={`sm-transition flex min-h-[36px] w-full cursor-pointer flex-wrap items-center justify-center gap-1 rounded-lg border px-1 py-1 text-xs font-bold tabular-nums ${
                                allConfirmed
                                  ? 'border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
                                  : 'border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] text-[var(--color-confirm-needed-text)]'
                              }`}
                            >
                              {confirmedCount > 0 && pendingCount > 0 ? (
                                <>
                                  <span className="inline-flex items-center gap-0.5 text-[var(--color-confirmed-text)]">
                                    <CheckCircleIcon size={12} />
                                    <span>{confirmedCount}</span>
                                  </span>
                                  <span className="inline-flex items-center gap-0.5 text-[var(--color-confirm-needed-text)]">
                                    <ClockIcon size={12} />
                                    <span>{pendingCount}</span>
                                  </span>
                                </>
                              ) : (
                                <>
                                  {allConfirmed ? (
                                    <CheckCircleIcon size={12} />
                                  ) : (
                                    <ClockIcon size={12} />
                                  )}
                                  <span>{dayOccs.length}</span>
                                </>
                              )}
                            </button>
                          </div>

                          {/* Wide cells (>= 768px): full title chips, never breaking inside a word */}
                          <ul className="mt-1 mb-0 hidden list-none space-y-1 p-0 md:block">
                            {dayOccs.slice(0, 3).map((occ) => {
                              const resolved = resolveDisplayForItem(occ.item);
                              const isConfirmed = occ.item.status === 'confirmed';
                              const fullSummary = occ.item.start
                                ? `${formatTimeLabel(occ.item)} — ${resolved.title}`
                                : resolved.title;
                              return (
                                <li key={`${occ.item.id}-${occ.occurrenceDate}`}>
                                  <button
                                    type="button"
                                    onClick={() => setEditingId(occ.item.id)}
                                    title={fullSummary}
                                    aria-label={fullSummary}
                                    data-month-cell-event={occ.item.id}
                                    className={`sm-transition flex min-h-[36px] w-full cursor-pointer items-start gap-1 rounded-lg border px-1.5 py-1 text-left text-xs font-semibold ${
                                      isConfirmed
                                        ? 'border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
                                        : 'border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] text-[var(--color-confirm-needed-text)]'
                                    }`}
                                  >
                                    <span className="mt-0.5 shrink-0">
                                      {isConfirmed ? (
                                        <CheckCircleIcon size={12} />
                                      ) : (
                                        <ClockIcon size={12} />
                                      )}
                                    </span>
                                    <span
                                      lang={resolved.titleLang}
                                      className="min-w-0 flex-1 overflow-hidden line-clamp-2 break-normal [overflow-wrap:normal] leading-tight"
                                    >
                                      {resolved.title}
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                            {dayOccs.length > 3 && (
                              <li>
                                <button
                                  type="button"
                                  onClick={() => setSelectedDay(cell.ymd)}
                                  className="min-h-[32px] w-full cursor-pointer border-0 bg-transparent px-1 py-0.5 text-left text-xs font-semibold text-[var(--color-primary)] underline"
                                >
                                  +{dayOccs.length - 3}
                                </button>
                              </li>
                            )}
                          </ul>
                        </>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Selected day detail list below the Month grid */}
          {selectedDay && (occurrencesByDate.get(selectedDay)?.length ?? 0) > 0 && (
            <section
              ref={selectedDayRef}
              aria-label={t(locale, 'calendar.day_items_label', { date: selectedDay })}
              data-testid="calendar-selected-day-panel"
              className="scroll-mt-4 space-y-3"
            >
              <h3 className="m-0 text-lg font-bold text-[var(--color-ink)]">
                {formatYmdHeading(selectedDay, locale)}
              </h3>
              <div className="space-y-3">
                {(occurrencesByDate.get(selectedDay) ?? []).map(renderAgendaCard)}
              </div>
            </section>
          )}
        </section>
      )}

      {/* Editor modal overlay */}
      {editingItem && (
        <div
          className="no-print fixed inset-0 z-50 flex items-end justify-center bg-[var(--color-ink)]/50 p-0 sm:items-center sm:p-4"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseEditor();
          }}
        >
          <CalendarItemEditor
            item={editingItem}
            kb={kb}
            locale={locale}
            role={role}
            plans={plans}
            onUpdate={(next) => upsertItem(next)}
            onDelete={(id) => {
              deleteItem(id);
              handleCloseEditor();
            }}
            onClose={handleCloseEditor}
            onDownloadIcs={handleDownloadOne}
          />
        </div>
      )}

      {/* Printable month layout (Stage 6 #5) */}
      <section className="print-only space-y-4" aria-label={t(locale, 'calendar.print_title')}>
        <header className="border-b border-[var(--color-border)] pb-3">
          <h1 className="m-0 text-xl font-bold text-[var(--color-ink)]">
            {t(locale, 'calendar.print_title')} — {monthHeading}
          </h1>
          <p className="mt-1 mb-0 text-sm text-[var(--color-muted)]">
            {t(locale, 'places.handout_prepared', { date: todayYmd })} ·{' '}
            {t(locale, 'places.handout_kb_version')}: {kb.meta.version}
          </p>
        </header>

        {monthOccurrences.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">
            {t(locale, 'calendar.empty_month_title', { month: monthHeading })}
          </p>
        ) : (
          <ul className="m-0 list-none space-y-2 p-0">
            {monthOccurrences.map((occ) => {
              const resolved = resolveDisplayForItem(occ.item);
              const isConfirmed = occ.item.status === 'confirmed';
              return (
                <li
                  key={`print-${occ.item.id}-${occ.occurrenceDate}`}
                  className="rounded-lg border border-[var(--color-border)] p-2.5 text-xs text-[var(--color-ink)]"
                >
                  <div className="font-bold">
                    {occ.occurrenceDate} · {formatTimeLabel(occ.item)} — {resolved.title}
                  </div>
                  <div className="mt-0.5 text-[var(--color-muted)]">
                    {pickFixed(
                      kb,
                      isConfirmed ? 'status_confirmed' : 'status_confirm_needed',
                      locale,
                    )}
                    {resolved.location ? ` · ${resolved.location}` : ''}
                  </div>
                  {(resolved.phone || resolved.resourceUrl) && (
                    <div className="mt-0.5 text-[var(--color-muted)]">
                      {[resolved.phone, resolved.resourceUrl].filter(Boolean).join(' · ')}
                    </div>
                  )}
                  <div className="mt-0.5 text-[var(--color-muted)]">
                    {occ.item.source.kind === 'official_event'
                      ? `${pickFixed(kb, 'date_from_official', locale, {
                          date: formatNyDate(occ.item.source.readAt),
                        })} (${occ.item.source.url})`
                      : pickFixed(kb, 'confirm_label', locale)}
                  </div>
                  {occ.item.userNote.trim().length > 0 && (
                    <div className="mt-0.5 text-[var(--color-ink)]">{occ.item.userNote}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <footer className="border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-muted)]">
          {pickFixed(kb, 'handout_disclaimer', locale, { date: todayYmd })}
        </footer>
      </section>
    </div>
  );
};

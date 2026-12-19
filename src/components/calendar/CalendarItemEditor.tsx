import React, { useEffect, useId, useRef, useState } from 'react';
import { GOOGLE_CALENDAR_LINK } from '../../client/config';
import { t } from '../../i18n';
import {
  applyOfficialEventRefresh,
  compareOfficialEventRefresh,
  formatNyDate,
  formatNyReadParts,
  formatTime12h,
  MAX_USER_NOTE_LENGTH,
  OfficialEventFieldChange,
  OfficialEventRefreshOutcome,
  resolveCalendarItem,
  updateOfficialEventReadAt,
} from '../../shared/calendar';
import { googleCalendarLink } from '../../shared/ics';
import { detectTextLang } from '../../shared/kbUtils';
import { buildShowOnMapHref, firstMappedLocationIndex } from '../../shared/map';
import {
  CalendarItem,
  CalendarRepeat,
  CalendarStatus,
  KnowledgeBase,
  LiveResponseSchema,
  LiveResult,
  Locale,
  pickFixed,
  Plan,
  Role,
} from '../../shared/types';
import { ResourceCard } from '../cards/ResourceCard';
import { SourceBadge } from '../cards/SourceBadge';
import {
  AlertTriangleIcon,
  CalendarIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardListIcon,
  ClockIcon,
  DownloadIcon,
  ExternalLinkIcon,
  LockIcon,
  MapIcon,
  MapPinIcon,
  RefreshIcon,
  TrashIcon,
  XIcon,
} from '../Icons';
import { StarCharacter } from '../StarCharacter';
import { formatDurationLabel } from './AddToCalendarModal';

export type LiveRefreshFetcher = (
  resourceId: string,
  question: string,
  locale: Locale,
  signal?: AbortSignal,
) => Promise<LiveResult[]>;

export interface CalendarItemEditorProps {
  item: CalendarItem;
  kb: KnowledgeBase;
  locale: Locale;
  role: Role;
  plans?: readonly Plan[];
  onUpdate: (next: CalendarItem) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  onDownloadIcs: (item: CalendarItem) => void;
  liveRefreshFetcher?: LiveRefreshFetcher;
}

const DURATION_OPTIONS: readonly number[] = [15, 30, 45, 60, 90, 120, 180, 240, 480];

async function defaultLiveRefreshFetcher(
  resourceId: string,
  question: string,
  locale: Locale,
  signal?: AbortSignal,
): Promise<LiveResult[]> {
  const resp = await fetch('/api/live', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resourceId, question, locale }),
    signal,
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  const raw: unknown = await resp.json();
  const parsed = LiveResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Invalid live response');
  }
  return parsed.data.results;
}

export const CalendarItemEditor: React.FC<CalendarItemEditorProps> = ({
  item,
  kb,
  locale,
  role,
  plans,
  onUpdate,
  onDelete,
  onClose,
  onDownloadIcs,
  liveRefreshFetcher = defaultLiveRefreshFetcher,
}) => {
  const titleId = useId();
  const inputTitleId = useId();
  const inputDateId = useId();
  const inputStartId = useId();
  const inputDurationId = useId();
  const inputRepeatId = useId();
  const inputRepeatCountId = useId();
  const inputNoteId = useId();

  const isOfficial = item.source.kind === 'official_event';
  const resolved = resolveCalendarItem(item, kb, locale, plans);

  const [status, setStatus] = useState<CalendarStatus>(item.status);
  const [userNote, setUserNote] = useState(item.userNote);
  const [manualTitle, setManualTitle] = useState(
    item.source.kind === 'manual' ? item.source.title : '',
  );
  const [date, setDate] = useState(item.date);
  const [allDay, setAllDay] = useState(item.start === null);
  const [start, setStart] = useState(item.start ?? '');
  const [durationMin, setDurationMin] = useState<number>(item.durationMin);
  const [repeatKind, setRepeatKind] = useState<'none' | 'weekly' | 'monthly'>(item.repeat.kind);
  const [repeatCount, setRepeatCount] = useState<number>(
    item.repeat.kind === 'none' ? 4 : item.repeat.count,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showResourceCard, setShowResourceCard] = useState(false);
  const [downloadConfirmed, setDownloadConfirmed] = useState(false);

  const [refreshing, setRefreshing] = useState(false);
  const [refreshOutcome, setRefreshOutcome] = useState<OfficialEventRefreshOutcome | null>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setStatus(item.status);
    setUserNote(item.userNote);
    setManualTitle(item.source.kind === 'manual' ? item.source.title : '');
    setDate(item.date);
    setAllDay(item.start === null);
    setStart(item.start ?? '');
    setDurationMin(item.durationMin);
    setRepeatKind(item.repeat.kind);
    setRepeatCount(item.repeat.kind === 'none' ? 4 : item.repeat.count);
    setErrorMsg(null);
    setConfirmDelete(false);
    setDownloadConfirmed(false);
  }, [item]);

  useEffect(() => {
    return () => {
      refreshAbortRef.current?.abort();
    };
  }, []);

  const buildDraftItem = (): CalendarItem | null => {
    if (isOfficial) {
      return {
        ...item,
        status,
        userNote: userNote.slice(0, MAX_USER_NOTE_LENGTH),
        updatedAt: new Date().toISOString(),
      };
    }

    if (item.source.kind === 'manual' && manualTitle.trim().length === 0) {
      setErrorMsg(t(locale, 'calendar.missing_title'));
      return null;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setErrorMsg(t(locale, 'calendar.missing_date'));
      return null;
    }

    const parsedStart = !allDay && /^\d{2}:\d{2}$/.test(start) ? start : null;
    const clampedCount = Math.max(2, Math.min(52, Math.trunc(repeatCount) || 2));
    const nextRepeat: CalendarRepeat =
      repeatKind === 'none'
        ? { kind: 'none' }
        : { kind: repeatKind, count: clampedCount };

    const nextSource =
      item.source.kind === 'manual'
        ? { kind: 'manual' as const, title: manualTitle.trim().slice(0, 200) }
        : item.source;

    return {
      ...item,
      source: nextSource,
      date,
      start: parsedStart,
      durationMin,
      repeat: nextRepeat,
      status,
      userNote: userNote.slice(0, MAX_USER_NOTE_LENGTH),
      updatedAt: new Date().toISOString(),
    };
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const next = buildDraftItem();
    if (!next) return;
    onUpdate(next);
    onClose();
  };

  const handleStatusToggle = (nextStatus: CalendarStatus) => {
    setStatus(nextStatus);
  };

  const handleRefreshOfficial = async () => {
    if (item.source.kind !== 'official_event' || refreshing) return;
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;

    setRefreshing(true);
    setRefreshOutcome(null);

    try {
      const results = await liveRefreshFetcher(
        item.source.resourceId,
        'Upcoming dates',
        locale,
        controller.signal,
      );
      const outcome = compareOfficialEventRefresh(item, results);
      setRefreshOutcome(outcome);
      if (outcome.kind === 'unchanged') {
        onUpdate(updateOfficialEventReadAt(item, outcome.readAt, new Date()));
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setRefreshOutcome({ kind: 'unreadable' });
    } finally {
      if (refreshAbortRef.current === controller) {
        refreshAbortRef.current = null;
        setRefreshing(false);
      }
    }
  };

  const formatChangeField = (field: OfficialEventFieldChange['field']): string => {
    if (field === 'date') return t(locale, 'calendar.refresh_field_date');
    if (field === 'start') return t(locale, 'calendar.refresh_field_start');
    if (field === 'end') return t(locale, 'calendar.refresh_field_end');
    return t(locale, 'calendar.refresh_field_place');
  };

  const formatChangeVal = (
    field: OfficialEventFieldChange['field'],
    val: string | null,
  ): string => {
    if (!val) return t(locale, 'calendar.refresh_none');
    if (field === 'start' || field === 'end') return formatTime12h(val, locale);
    return val;
  };

  const googleHref = GOOGLE_CALENDAR_LINK
    ? googleCalendarLink(item, kb, locale, plans)
    : null;

  const officialSource = item.source.kind === 'official_event' ? item.source : null;
  const readParts = officialSource ? formatNyReadParts(officialSource.readAt) : null;

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="calendar-item-editor"
      data-item-kind={item.source.kind}
      className="sm-card max-h-[92vh] w-full max-w-xl overflow-y-auto p-5 sm:p-6"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--color-muted)]">
            <CalendarIcon size={15} className="text-[var(--color-primary)]" />
            <span>
              {item.source.kind === 'official_event'
                ? t(locale, 'calendar.source_official')
                : item.source.kind === 'plan_step'
                  ? t(locale, 'calendar.source_plan')
                  : item.source.kind === 'resource'
                    ? t(locale, 'calendar.source_resource')
                    : t(locale, 'calendar.source_manual')}
            </span>
          </div>
          <h2
            id={titleId}
            lang={resolved.titleLang}
            className="m-0 text-xl font-bold leading-snug text-[var(--color-ink)]"
          >
            {resolved.title}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t(locale, 'calendar.close_editor')}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-xl border border-transparent bg-transparent text-[var(--color-muted)] hover:border-[var(--color-border)] hover:text-[var(--color-ink)]"
        >
          <XIcon size={18} />
        </button>
      </div>

      {/* Date provenance notice (CAL-08) */}
      <div
        data-calendar-provenance={resolved.dateProvenance}
        className="mt-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3.5 text-sm text-[var(--color-ink)]"
      >
        {officialSource && readParts ? (
          <div className="space-y-2.5">
            <p className="sm-prose m-0 text-sm font-medium text-[var(--color-ink)]">
              {pickFixed(kb, 'date_from_official', locale, {
                date: formatNyDate(officialSource.readAt),
              })}
            </p>
            <p className="m-0 text-xs text-[var(--color-muted)]">
              {pickFixed(kb, 'live_read_at', locale, readParts)}
            </p>
            <details className="group rounded-xl border border-[var(--color-border)] bg-[var(--color-card)]">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-[var(--color-primary)]">
                <span>{pickFixed(kb, 'live_quote_label', locale)}</span>
                <ChevronDownIcon
                  size={15}
                  className="shrink-0 transition-transform group-open:rotate-180"
                />
              </summary>
              <blockquote
                lang={detectTextLang(officialSource.quote, locale)}
                className="m-0 border-t border-[var(--color-border)] px-3 py-2 text-xs text-[var(--color-ink)]"
              >
                <p className="m-0 border-l-4 border-[var(--color-primary)] pl-2.5">
                  {officialSource.quote}
                </p>
              </blockquote>
            </details>
            <SourceBadge
              kb={kb}
              locale={locale}
              variant="official_live"
              urls={[officialSource.url]}
              role={role}
            />
          </div>
        ) : (
          <p className="sm-prose m-0 text-sm text-[var(--color-ink)]">
            {pickFixed(kb, 'confirm_label', locale)}
          </p>
        )}
      </div>

      <form onSubmit={handleSave} className="mt-4 space-y-4" noValidate>
        {/* Status toggle: distinct icon + KB words, never color alone */}
        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 block text-sm font-semibold text-[var(--color-ink)]">
            {t(locale, 'calendar.field_status')}
          </legend>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => handleStatusToggle('confirm_needed')}
              aria-pressed={status === 'confirm_needed'}
              data-testid="calendar-status-confirm-needed"
              className={`sm-transition flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-sm font-semibold ${
                status === 'confirm_needed'
                  ? 'border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] text-[var(--color-confirm-needed-text)]'
                  : 'border-[var(--color-border)] bg-[var(--color-card)] text-[var(--color-ink)] hover:bg-[var(--color-page)]'
              }`}
            >
              <ClockIcon size={18} className="shrink-0" />
              <span>{pickFixed(kb, 'status_confirm_needed', locale)}</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusToggle('confirmed')}
              aria-pressed={status === 'confirmed'}
              data-testid="calendar-status-confirmed"
              className={`sm-transition flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-sm font-semibold ${
                status === 'confirmed'
                  ? 'border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
                  : 'border-[var(--color-border)] bg-[var(--color-card)] text-[var(--color-ink)] hover:bg-[var(--color-page)]'
              }`}
            >
              <CheckCircleIcon size={18} className="shrink-0" />
              <span>{pickFixed(kb, 'status_confirmed', locale)}</span>
            </button>
          </div>
        </fieldset>

        {/* Official event locked fields (CAL-09) + Refresh flow (CAL-13) */}
        {officialSource ? (
          <div className="space-y-3" data-official-locked="true">
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] p-3.5">
              <div className="flex items-start gap-2 text-xs font-medium text-[var(--color-ink)]">
                <LockIcon size={15} className="mt-0.5 shrink-0 text-[var(--color-primary)]" />
                <p className="m-0">{t(locale, 'calendar.official_locked_notice')}</p>
              </div>
              <dl className="mt-3 mb-0 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-semibold text-[var(--color-muted)]">
                    {t(locale, 'calendar.refresh_field_date')}
                  </dt>
                  <dd
                    data-testid="official-locked-date"
                    className="m-0 font-bold text-[var(--color-ink)]"
                  >
                    {item.date}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-[var(--color-muted)]">
                    {t(locale, 'calendar.refresh_field_start')}
                  </dt>
                  <dd
                    data-testid="official-locked-time"
                    className="m-0 font-bold text-[var(--color-ink)]"
                  >
                    {item.start
                      ? officialSource.end
                        ? `${formatTime12h(item.start, locale)} – ${formatTime12h(officialSource.end, locale)}`
                        : formatTime12h(item.start, locale)
                      : t(locale, 'calendar.all_day')}
                  </dd>
                </div>
                {officialSource.place && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-semibold text-[var(--color-muted)]">
                      {t(locale, 'calendar.refresh_field_place')}
                    </dt>
                    <dd
                      data-testid="official-locked-place"
                      className="m-0 flex items-center gap-1.5 font-bold text-[var(--color-ink)]"
                    >
                      <MapPinIcon size={15} className="shrink-0 text-[var(--color-primary)]" />
                      <span>{officialSource.place}</span>
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {/* Refresh from the official page */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleRefreshOfficial()}
                disabled={refreshing}
                data-testid="calendar-refresh-official"
                className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60"
              >
                <RefreshIcon size={16} />
                <span>
                  {refreshing
                    ? t(locale, 'calendar.refreshing_official')
                    : t(locale, 'calendar.refresh_official')}
                </span>
              </button>

              <a
                href={officialSource.url}
                target="_blank"
                rel="noopener noreferrer"
                className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
              >
                <span>{t(locale, 'calendar.open_official_page')}</span>
                <ExternalLinkIcon size={14} />
              </a>
            </div>

            {refreshing && (
              <div
                role="status"
                className="flex items-center gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3"
              >
                <StarCharacter expression="thinking" size={32} className="shrink-0" />
                <span className="text-sm font-medium text-[var(--color-ink)]">
                  {t(locale, 'calendar.refreshing_official')}
                </span>
              </div>
            )}

            {refreshOutcome?.kind === 'unchanged' && (
              <div
                role="status"
                data-testid="refresh-outcome-unchanged"
                className="flex items-center gap-2.5 rounded-xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-confirmed-text)]"
              >
                <CheckCircleIcon size={18} className="shrink-0" />
                <span>{t(locale, 'calendar.refresh_unchanged')}</span>
              </div>
            )}

            {refreshOutcome?.kind === 'unreadable' && (
              <div
                role="alert"
                data-testid="refresh-outcome-unreadable"
                className="rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2.5 text-sm text-[var(--color-confirm-needed-text)]"
              >
                {t(locale, 'calendar.refresh_unreadable')}
              </div>
            )}

            {refreshOutcome?.kind === 'changed' && (
              <div
                role="alert"
                data-testid="refresh-outcome-changed"
                className="space-y-3 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] p-4 text-sm text-[var(--color-confirm-needed-text)]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangleIcon size={18} className="mt-0.5 shrink-0" />
                  <p className="m-0 font-semibold">
                    {pickFixed(kb, 'live_event_changed', locale)}
                  </p>
                </div>

                <ul className="m-0 list-none space-y-1.5 p-0 text-xs text-[var(--color-ink)]">
                  {refreshOutcome.changes.map((chg) => (
                    <li
                      key={chg.field}
                      className="rounded-lg border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-2"
                    >
                      <span className="font-bold">{formatChangeField(chg.field)}: </span>
                      <span>
                        {t(locale, 'calendar.refresh_was')}: {formatChangeVal(chg.field, chg.before)}
                      </span>
                      {' → '}
                      <span className="font-semibold text-[var(--color-primary)]">
                        {t(locale, 'calendar.refresh_now')}: {formatChangeVal(chg.field, chg.after)}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    data-testid="refresh-confirm-update"
                    onClick={() => {
                      const updated = applyOfficialEventRefresh(
                        item,
                        refreshOutcome.candidate,
                        refreshOutcome.readAt,
                        refreshOutcome.url,
                        new Date(),
                      );
                      onUpdate(updated);
                      setRefreshOutcome(null);
                    }}
                    className="sm-btn-primary sm-transition cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    {t(locale, 'calendar.refresh_update_button')}
                  </button>
                  <button
                    type="button"
                    data-testid="refresh-keep-saved"
                    onClick={() => setRefreshOutcome(null)}
                    className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    {t(locale, 'calendar.refresh_keep_button')}
                  </button>
                </div>
              </div>
            )}

            {refreshOutcome?.kind === 'removed' && (
              <div
                role="alert"
                data-testid="refresh-outcome-removed"
                className="space-y-3 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] p-4 text-sm text-[var(--color-confirm-needed-text)]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangleIcon size={18} className="mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <p className="m-0 font-semibold">
                      {pickFixed(kb, 'live_event_changed', locale)}
                    </p>
                    <p className="m-0 text-xs">{t(locale, 'calendar.refresh_removed')}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setRefreshOutcome(null)}
                    className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    {t(locale, 'calendar.refresh_keep_button')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDelete(item.id);
                      onClose();
                    }}
                    className="sm-btn-crisis sm-transition cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    {t(locale, 'calendar.refresh_remove_button')}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* User-dated editable fields */
          <div className="space-y-4">
            {item.source.kind === 'manual' && (
              <div className="space-y-1.5">
                <label
                  htmlFor={inputTitleId}
                  className="block text-sm font-semibold text-[var(--color-ink)]"
                >
                  {t(locale, 'calendar.field_title')}
                </label>
                <input
                  id={inputTitleId}
                  type="text"
                  maxLength={200}
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  data-testid="calendar-editor-title"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-base text-[var(--color-ink)]"
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor={inputDateId}
                  className="block text-sm font-semibold text-[var(--color-ink)]"
                >
                  {t(locale, 'calendar.field_date')}
                </label>
                <input
                  id={inputDateId}
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  data-testid="calendar-editor-date"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-base text-[var(--color-ink)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={inputStartId}
                  className="block text-sm font-semibold text-[var(--color-ink)]"
                >
                  {t(locale, 'calendar.field_start')}
                </label>
                <input
                  id={inputStartId}
                  type="time"
                  value={allDay ? '' : start}
                  disabled={allDay}
                  onChange={(e) => setStart(e.target.value)}
                  data-testid="calendar-editor-start"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-base text-[var(--color-ink)] disabled:bg-[var(--color-page)] disabled:opacity-60"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="relative inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3.5 py-2 text-sm font-semibold text-[var(--color-ink)] focus-within:ring-2 focus-within:ring-[var(--color-primary)]">
                <input
                  type="checkbox"
                  checked={allDay}
                  onChange={(e) => setAllDay(e.target.checked)}
                  data-testid="calendar-editor-allday"
                  className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
                />
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-flex h-5 w-5 items-center justify-center rounded-md border ${
                    allDay
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-card)]'
                      : 'border-[var(--color-border)] bg-[var(--color-card)] text-transparent'
                  }`}
                >
                  <CheckIcon size={14} />
                </span>
                <span className="pointer-events-none">{t(locale, 'calendar.field_all_day')}</span>
              </label>

              {!allDay && (
                <div className="min-w-[160px] flex-1 space-y-1">
                  <label
                    htmlFor={inputDurationId}
                    className="block text-xs font-semibold text-[var(--color-muted)]"
                  >
                    {t(locale, 'calendar.field_duration')}
                  </label>
                  <select
                    id={inputDurationId}
                    value={durationMin}
                    onChange={(e) => setDurationMin(Number(e.target.value))}
                    data-testid="calendar-editor-duration"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-2 text-sm font-medium text-[var(--color-ink)]"
                  >
                    {DURATION_OPTIONS.map((min) => (
                      <option key={min} value={min}>
                        {formatDurationLabel(min, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor={inputRepeatId}
                  className="block text-sm font-semibold text-[var(--color-ink)]"
                >
                  {t(locale, 'calendar.field_repeat')}
                </label>
                <select
                  id={inputRepeatId}
                  value={repeatKind}
                  onChange={(e) =>
                    setRepeatKind(e.target.value as 'none' | 'weekly' | 'monthly')
                  }
                  data-testid="calendar-editor-repeat"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-2 text-sm font-medium text-[var(--color-ink)]"
                >
                  <option value="none">{t(locale, 'calendar.repeat_none')}</option>
                  <option value="weekly">{t(locale, 'calendar.repeat_weekly')}</option>
                  <option value="monthly">{t(locale, 'calendar.repeat_monthly')}</option>
                </select>
              </div>

              {repeatKind !== 'none' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor={inputRepeatCountId}
                    className="block text-sm font-semibold text-[var(--color-ink)]"
                  >
                    {t(locale, 'calendar.field_repeat_count')}
                  </label>
                  <input
                    id={inputRepeatCountId}
                    type="number"
                    min={2}
                    max={52}
                    value={repeatCount}
                    onChange={(e) => setRepeatCount(Number(e.target.value))}
                    data-testid="calendar-editor-repeat-count"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-base text-[var(--color-ink)]"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* User note (editable for all kinds) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={inputNoteId}
              className="block text-sm font-semibold text-[var(--color-ink)]"
            >
              {t(locale, 'calendar.field_note')}
            </label>
            <span className="text-xs text-[var(--color-muted)]">
              {t(locale, 'plan.interests_count', {
                count: userNote.length,
                max: MAX_USER_NOTE_LENGTH,
              })}
            </span>
          </div>
          <textarea
            id={inputNoteId}
            rows={2}
            maxLength={MAX_USER_NOTE_LENGTH}
            value={userNote}
            onChange={(e) => setUserNote(e.target.value)}
            placeholder={t(locale, 'calendar.field_note_placeholder')}
            data-testid="calendar-editor-note"
            className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
          />
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--color-crisis-button)] bg-[var(--color-crisis-bg)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-crisis-text)]"
          >
            {errorMsg}
          </div>
        )}

        {/* Links to source card or plan */}
        {(resolved.resource || item.source.kind === 'plan_step') && (
          <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--color-border)] pt-3">
            {item.source.kind === 'plan_step' && (
              <a
                href="#/plan"
                className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
              >
                <ClipboardListIcon size={16} />
                <span>{t(locale, 'calendar.open_plan')}</span>
              </a>
            )}
            {resolved.resource && (
              <button
                type="button"
                onClick={() => setShowResourceCard((prev) => !prev)}
                aria-expanded={showResourceCard}
                className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium"
              >
                <span>{t(locale, 'calendar.open_source_card')}</span>
                <ChevronDownIcon
                  size={15}
                  className={`sm-transition ${showResourceCard ? 'rotate-180' : ''}`}
                />
              </button>
            )}
            {resolved.resource && firstMappedLocationIndex(resolved.resource) !== null && (
              <a
                href={buildShowOnMapHref(
                  resolved.resource.id,
                  firstMappedLocationIndex(resolved.resource) ?? 0,
                )}
                data-editor-show-map={item.id}
                className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
              >
                <MapIcon size={16} />
                <span>{t(locale, 'places.show_on_map')}</span>
              </a>
            )}
          </div>
        )}

        {showResourceCard && resolved.resource && (
          <div className="pt-1">
            <ResourceCard
              resource={resolved.resource}
              kb={kb}
              locale={locale}
              role={role}
            />
          </div>
        )}

        {/* Single-item export actions */}
        <div className="space-y-2.5 border-t border-[var(--color-border)] pt-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                const draft = buildDraftItem() ?? item;
                onDownloadIcs(draft);
                setDownloadConfirmed(true);
              }}
              data-testid="calendar-editor-download-ics"
              className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold"
            >
              <DownloadIcon size={16} />
              <span>{t(locale, 'calendar.download_one')}</span>
            </button>

            {googleHref && (
              <a
                href={googleHref}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="calendar-editor-google-link"
                className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold no-underline"
              >
                <CalendarIcon size={16} />
                <span>{t(locale, 'calendar.google_add')}</span>
                <ExternalLinkIcon size={13} />
              </a>
            )}
          </div>

          {downloadConfirmed && (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-3 py-2 text-xs font-semibold text-[var(--color-confirmed-text)]"
            >
              <StarCharacter expression="done" size={26} className="shrink-0" />
              <span>{t(locale, 'calendar.download_ready')}</span>
            </div>
          )}
        </div>

        {/* Save & Delete footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-4">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              data-testid="calendar-editor-delete"
              className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold text-[var(--color-crisis-text)]"
            >
              <TrashIcon size={16} />
              <span>{t(locale, 'calendar.delete_item')}</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--color-crisis-button)] bg-[var(--color-crisis-bg)] px-3 py-2 text-xs text-[var(--color-crisis-text)]">
              <span className="font-semibold">{t(locale, 'calendar.delete_confirm')}</span>
              <button
                type="button"
                data-testid="calendar-editor-delete-yes"
                onClick={() => {
                  onDelete(item.id);
                  onClose();
                }}
                className="sm-btn-crisis cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                {t(locale, 'calendar.delete_yes')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="sm-btn-secondary cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                {t(locale, 'calendar.delete_cancel')}
              </button>
            </div>
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold"
            >
              {t(locale, 'calendar.close_editor')}
            </button>
            <button
              type="submit"
              data-testid="calendar-editor-save"
              className="sm-btn-primary sm-transition cursor-pointer rounded-xl px-5 py-2 text-sm font-semibold"
            >
              {t(locale, 'calendar.save_changes')}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
};

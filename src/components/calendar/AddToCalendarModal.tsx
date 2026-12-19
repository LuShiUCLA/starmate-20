import React, { useEffect, useId, useState } from 'react';
import { AddModalRequest } from '../../client/CalendarContext';
import { useTranslations } from '../../client/TranslationContext';
import { t } from '../../i18n';
import {
  createManualCalendarItem,
  createPlanStepCalendarItem,
  createResourceCalendarItem,
  DEFAULT_DURATION_MIN,
  MAX_USER_NOTE_LENGTH,
  suggestDateForPlanStep,
  todayNyYmd,
} from '../../shared/calendar';
import { buildStepTitle, translationRefForPlanStep } from '../../shared/plan';
import {
  CalendarItem,
  CalendarRepeat,
  KnowledgeBase,
  Locale,
  pickFixed,
} from '../../shared/types';
import { CalendarIcon, CheckIcon, XIcon } from '../Icons';
import { StarCharacter } from '../StarCharacter';

export interface AddToCalendarModalProps {
  request: AddModalRequest;
  kb: KnowledgeBase;
  locale: Locale;
  onSave: (item: CalendarItem) => void;
  onOpenOnCalendar: (id: string) => void;
  onClose: () => void;
}

const DURATION_OPTIONS: readonly number[] = [15, 30, 45, 60, 90, 120, 180, 240, 480];

export function formatDurationLabel(min: number, locale: Locale): string {
  if (min === 60) return t(locale, 'calendar.duration_hours_one');
  if (min === 90) return t(locale, 'calendar.duration_hour_half');
  if (min % 60 === 0) return t(locale, 'calendar.duration_hours', { hours: min / 60 });
  return t(locale, 'calendar.duration_minutes', { min });
}

export const AddToCalendarModal: React.FC<AddToCalendarModalProps> = ({
  request,
  kb,
  locale,
  onSave,
  onOpenOnCalendar,
  onClose,
}) => {
  const { getTranslation } = useTranslations();
  const titleId = useId();
  const inputTitleId = useId();
  const inputDateId = useId();
  const inputStartId = useId();
  const inputDurationId = useId();
  const inputRepeatId = useId();
  const inputRepeatCountId = useId();
  const inputNoteId = useId();

  const initialSuggestedDate = (() => {
    const now = new Date();
    if (request.kind === 'plan_step') {
      return suggestDateForPlanStep(request.plan, request.step, now) ?? '';
    }
    if (request.kind === 'manual') {
      return request.defaultDate ?? todayNyYmd(now);
    }
    return todayNyYmd(now);
  })();

  const hasPlanSuggestedDate =
    request.kind === 'plan_step' && initialSuggestedDate.length > 0;

  const [manualTitle, setManualTitle] = useState(
    request.kind === 'manual' ? (request.defaultTitle ?? '') : '',
  );
  const [date, setDate] = useState(initialSuggestedDate);
  const [allDay, setAllDay] = useState(true);
  const [start, setStart] = useState('');
  const [durationMin, setDurationMin] = useState<number>(DEFAULT_DURATION_MIN);
  const [repeatKind, setRepeatKind] = useState<'none' | 'weekly' | 'monthly'>('none');
  const [repeatCount, setRepeatCount] = useState<number>(4);
  const [userNote, setUserNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedItem, setSavedItem] = useState<CalendarItem | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const contextLabel = (() => {
    if (request.kind === 'resource') {
      return { text: request.resource.name, lang: 'en' };
    }
    if (request.kind === 'plan_step') {
      const baseRef = translationRefForPlanStep(request.step.ref);
      const tr = locale !== 'en' && !request.step.ref.startsWith('r:')
        ? getTranslation(baseRef, locale)
        : null;
      const parts = buildStepTitle(request.step, kb, locale, tr, false);
      return { text: parts.fullTitle, lang: parts.entryLang };
    }
    return null;
  })();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (request.kind === 'manual' && manualTitle.trim().length === 0) {
      setErrorMsg(t(locale, 'calendar.missing_title'));
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setErrorMsg(t(locale, 'calendar.missing_date'));
      return;
    }

    const parsedStart = !allDay && /^\d{2}:\d{2}$/.test(start) ? start : null;
    const clampedCount = Math.max(2, Math.min(52, Math.trunc(repeatCount) || 2));
    const repeat: CalendarRepeat =
      repeatKind === 'none'
        ? { kind: 'none' }
        : { kind: repeatKind, count: clampedCount };

    const now = new Date();
    let created: CalendarItem;

    if (request.kind === 'plan_step') {
      created = createPlanStepCalendarItem({
        plan: request.plan,
        step: request.step,
        date,
        start: parsedStart,
        durationMin,
        repeat,
        userNote,
        now,
      });
    } else if (request.kind === 'resource') {
      created = createResourceCalendarItem({
        resourceId: request.resource.id,
        date,
        start: parsedStart,
        durationMin,
        repeat,
        userNote,
        now,
      });
    } else {
      created = createManualCalendarItem({
        title: manualTitle,
        date,
        start: parsedStart,
        durationMin,
        repeat,
        userNote,
        now,
      });
    }

    onSave(created);
    setSavedItem(created);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end justify-center bg-[var(--color-ink)]/50 p-0 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="add-calendar-modal"
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[var(--color-border)] bg-[var(--color-card)] p-5 sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarIcon size={22} className="shrink-0 text-[var(--color-primary)]" />
            <h2 id={titleId} className="m-0 text-xl font-bold text-[var(--color-ink)]">
              {request.kind === 'manual'
                ? t(locale, 'calendar.add_own')
                : t(locale, 'calendar.add_to_calendar')}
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

        {savedItem ? (
          <div className="mt-5 space-y-4 text-center" data-testid="add-calendar-saved">
            <div className="flex justify-center">
              <StarCharacter expression="done" size={56} />
            </div>
            <p className="m-0 text-lg font-bold text-[var(--color-ink)]">
              {t(locale, 'calendar.added_confirmation')}
            </p>
            <p className="sm-prose mx-auto m-0 text-sm text-[var(--color-muted)]">
              {pickFixed(kb, 'confirm_label', locale)}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  const id = savedItem.id;
                  onClose();
                  onOpenOnCalendar(id);
                }}
                data-testid="add-calendar-go-btn"
                className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold"
              >
                <CalendarIcon size={16} />
                <span>{t(locale, 'calendar.view_calendar')}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-4 py-2.5 text-sm font-semibold"
              >
                {t(locale, 'calendar.close_editor')}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
            {contextLabel && (
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] px-3.5 py-2.5">
                <p
                  lang={contextLabel.lang}
                  className="m-0 text-sm font-bold text-[var(--color-ink)]"
                >
                  {contextLabel.text}
                </p>
                <p className="mt-1 mb-0 text-xs text-[var(--color-muted)]">
                  {hasPlanSuggestedDate
                    ? t(locale, 'calendar.suggested_date_hint')
                    : t(locale, 'calendar.no_date_hint')}
                </p>
              </div>
            )}

            {request.kind === 'manual' && (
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
                  placeholder={t(locale, 'calendar.field_title_placeholder')}
                  data-testid="calendar-modal-title"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-base text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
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
                  data-testid="calendar-modal-date"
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
                  data-testid="calendar-modal-start"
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
                  data-testid="calendar-modal-allday"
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
                    data-testid="calendar-modal-duration"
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
                  data-testid="calendar-modal-repeat"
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
                    data-testid="calendar-modal-repeat-count"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-base text-[var(--color-ink)]"
                  />
                </div>
              )}
            </div>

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
                data-testid="calendar-modal-note"
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
              />
            </div>

            <p className="m-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2 text-xs font-medium text-[var(--color-confirm-needed-text)]">
              {pickFixed(kb, 'confirm_label', locale)}
            </p>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--color-crisis-button)] bg-[var(--color-crisis-bg)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-crisis-text)]"
              >
                {errorMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold"
              >
                {t(locale, 'chat.cancel')}
              </button>
              <button
                type="submit"
                data-testid="calendar-modal-save"
                className="sm-btn-primary sm-transition cursor-pointer rounded-xl px-5 py-2 text-sm font-semibold"
              >
                {t(locale, 'calendar.save_item')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

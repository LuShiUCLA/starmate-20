import React, { useEffect, useRef, useState } from 'react';
import { useCalendar } from '../../client/CalendarContext';
import { useTranslations } from '../../client/TranslationContext';
import { t } from '../../i18n';
import {
  collectSourceUrls,
  earliestCheckedDate,
  resolveSourceRef,
} from '../../shared/kbUtils';
import { buildShowOnMapHref, firstMappedLocationIndex } from '../../shared/map';
import { buildStepTitle, translationRefForPlanStep } from '../../shared/plan';
import {
  KnowledgeBase,
  LiveResponseSchema,
  LiveResult,
  Locale,
  pick,
  Pillar,
  Plan,
  PlanStep,
  Role,
} from '../../shared/types';
import { FallbackOriginalTag } from '../cards/CardTranslationBar';
import { GlossaryChip } from '../cards/GlossaryChip';
import { GuideCard } from '../cards/GuideCard';
import { MilestoneCard } from '../cards/MilestoneCard';
import { PracticeCard } from '../cards/PracticeCard';
import { ResourceCard } from '../cards/ResourceCard';
import { RuleCard } from '../cards/RuleCard';
import { SourceBadge } from '../cards/SourceBadge';
import {
  BookOpenIcon,
  BriefcaseIcon,
  CalendarClockIcon,
  CalendarIcon,
  CalendarPlusIcon,
  CheckIcon,
  ChevronDownIcon,
  LayersIcon,
  MapIcon,
  SunIcon,
} from '../Icons';
import { LiveResultView } from '../renderers/LiveResultView';
import { ModelText } from '../renderers/ModelText';
import { StarCharacter } from '../StarCharacter';

export interface PlanStepCardProps {
  step: PlanStep;
  plan?: Plan;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
  onToggleDone?: (stepKey: string) => void;
  readOnly?: boolean;
}

export function PillarIcon({
  pillar,
  size = 16,
  className = '',
}: {
  pillar: Pillar;
  size?: number;
  className?: string;
}) {
  if (pillar === 'training') return <BookOpenIcon size={size} className={className} />;
  if (pillar === 'recreation') return <SunIcon size={size} className={className} />;
  if (pillar === 'career') return <BriefcaseIcon size={size} className={className} />;
  return <LayersIcon size={size} className={className} />;
}

export const PlanStepCard: React.FC<PlanStepCardProps> = ({
  step,
  plan,
  kb,
  locale,
  role = 'caregiver',
  onToggleDone,
  readOnly = false,
}) => {
  const { findPlanStepItem, openAddPlanStep } = useCalendar();
  const existingCalendarItem = plan ? findPlanStepItem(plan.id, step.key) : undefined;
  const resolved = resolveSourceRef(step.ref, kb);
  const { getTranslation } = useTranslations();
  const baseTranslationRef = translationRefForPlanStep(step.ref);
  const translatedEntry =
    locale !== 'en' && resolved?.kind !== 'resource'
      ? getTranslation(baseTranslationRef, locale)
      : null;

  const [showOriginal, setShowOriginal] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveResults, setLiveResults] = useState<LiveResult[] | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setShowOriginal(false);
  }, [locale, step.ref]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const titleParts = buildStepTitle(step, kb, locale, translatedEntry, showOriginal);
  const pillarObj = kb.pillars.find((p) => p.id === step.pillar);
  const pillarLabel = pillarObj ? pick(pillarObj.label, locale) : step.pillar;

  const hasReadableLivePage =
    resolved?.kind === 'resource' && resolved.entry.live_pages.some((p) => p.readable);
  const mappedLocationIndex =
    resolved?.kind === 'resource' ? firstMappedLocationIndex(resolved.entry) : null;

  const isPractice = resolved?.kind === 'practice';
  const checkedOn = isPractice ? undefined : earliestCheckedDate([step.ref], kb);
  const urls = isPractice ? [] : collectSourceUrls([step.ref], kb);

  const handleCheckDates = async () => {
    if (resolved?.kind !== 'resource' || liveLoading) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLiveLoading(true);
    setLiveError(null);

    try {
      const resp = await fetch('/api/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceId: resolved.entry.id,
          question: 'Upcoming dates',
          locale,
        }),
        signal: controller.signal,
      });

      if (resp.status === 429) {
        setLiveError(t(locale, 'live.rate_limited'));
        return;
      }

      if (!resp.ok) {
        setLiveError(t(locale, 'plan.step_dates_error'));
        return;
      }

      const raw: unknown = await resp.json();
      const parsed = LiveResponseSchema.safeParse(raw);
      if (!parsed.success) {
        setLiveError(t(locale, 'plan.step_dates_error'));
        return;
      }

      setLiveResults(parsed.data.results);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setLiveError(t(locale, 'plan.step_dates_error'));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLiveLoading(false);
      }
    }
  };

  return (
    <article
      data-card-sourced="true"
      data-plan-step="true"
      data-step-key={step.key}
      data-step-ref={step.ref}
      data-step-pillar={step.pillar}
      data-step-done={step.done ? 'true' : 'false'}
      className={`sm-card p-4 sm:p-5 ${
        step.done ? 'bg-[var(--color-page)]' : 'bg-[var(--color-card)]'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--color-muted)]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
              <PillarIcon pillar={step.pillar} size={15} className="text-[var(--color-primary)]" />
              <span>{pillarLabel}</span>
            </span>
          </div>

          <h4
            data-plan-step-title="true"
            data-step-ref={step.ref}
            data-step-type={step.stepType}
            data-step-kind={resolved?.kind ?? 'unknown'}
            className={`m-0 text-base font-bold leading-snug text-[var(--color-ink)] ${
              step.done ? 'line-through opacity-75' : ''
            }`}
          >
            <span>{titleParts.stepTypeLabel}: </span>
            <span lang={titleParts.entryLang}>{titleParts.entryTitle}</span>
          </h4>

          {locale !== 'en' && resolved?.kind !== 'resource' && (titleParts.isTranslated || showOriginal) && (
            <div>
              <button
                type="button"
                onClick={() => setShowOriginal((prev) => !prev)}
                className="min-h-[44px] cursor-pointer rounded-lg border-0 bg-transparent px-1 py-1 text-xs font-semibold text-[var(--color-primary)] underline underline-offset-2 hover:text-[var(--color-primary-pressed)]"
              >
                {showOriginal
                  ? t(locale, 'card.show_translation')
                  : t(locale, 'card.show_english_original')}
              </button>
            </div>
          )}

          {locale !== 'en' && titleParts.isFallback && !showOriginal && (
            <FallbackOriginalTag kb={kb} locale={locale} />
          )}

          {step.note && (
            <div className="pt-1">
              <ModelText value={step.note} kb={kb} locale={locale} role={role} />
            </div>
          )}
        </div>

        {!readOnly && onToggleDone && (
          <div className="shrink-0">
            <label className="relative inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-sm font-semibold text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)] focus-within:ring-2 focus-within:ring-[var(--color-primary)] focus-within:ring-offset-1">
              <input
                type="checkbox"
                checked={step.done}
                onChange={() => onToggleDone(step.key)}
                className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
                data-testid={`step-done-${step.key}`}
              />
              <span
                aria-hidden="true"
                className={`pointer-events-none inline-flex h-5 w-5 items-center justify-center rounded-md border ${
                  step.done
                    ? 'border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
                    : 'border-[var(--color-border)] bg-[var(--color-card)] text-transparent'
                }`}
              >
                <CheckIcon size={14} />
              </span>
              <span className="pointer-events-none">{t(locale, 'plan.step_done_label')}</span>
            </label>
          </div>
        )}
      </div>

      {/* Action row: Details + optional Check upcoming dates */}
      {!readOnly && (
        <div className="no-print mt-3.5 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setDetailsOpen((prev) => !prev)}
            aria-expanded={detailsOpen}
            data-testid={`step-details-toggle-${step.key}`}
            className="sm-btn-secondary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium"
          >
            <span>
              {detailsOpen
                ? t(locale, 'plan.step_details_hide')
                : t(locale, 'plan.step_details_show')}
            </span>
            <ChevronDownIcon
              size={15}
              className={`sm-transition ${detailsOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {hasReadableLivePage && (
            <button
              type="button"
              onClick={() => void handleCheckDates()}
              disabled={liveLoading}
              data-testid={`step-check-dates-${step.key}`}
              className="sm-btn-secondary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium disabled:opacity-60"
            >
              <CalendarClockIcon size={16} />
              <span>
                {liveLoading
                  ? t(locale, 'plan.step_checking_dates')
                  : t(locale, 'plan.step_check_dates')}
              </span>
            </button>
          )}
          {plan && (
            <button
              type="button"
              onClick={() => openAddPlanStep(plan, step)}
              data-testid={`step-add-calendar-${step.key}`}
              className={`sm-transition inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold ${
                existingCalendarItem
                  ? 'border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
                  : 'sm-btn-secondary'
              }`}
            >
              {existingCalendarItem ? (
                <CalendarIcon size={16} />
              ) : (
                <CalendarPlusIcon size={16} />
              )}
              <span>
                {existingCalendarItem
                  ? t(locale, 'calendar.open_on_calendar')
                  : t(locale, 'calendar.add_to_calendar')}
              </span>
            </button>
          )}
          {resolved?.kind === 'resource' && mappedLocationIndex !== null && (
            <a
              href={buildShowOnMapHref(resolved.entry.id, mappedLocationIndex)}
              data-step-show-map={step.key}
              className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
            >
              <MapIcon size={16} />
              <span>{t(locale, 'places.show_on_map')}</span>
            </a>
          )}
        </div>
      )}

      {/* Live upcoming dates result area */}
      {liveLoading && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] p-3">
          <StarCharacter expression="thinking" size={32} />
          <p className="m-0 text-sm font-medium text-[var(--color-ink)]">
            {t(locale, 'plan.step_checking_dates')}
          </p>
        </div>
      )}

      {liveError && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2.5 text-sm text-[var(--color-confirm-needed-text)]"
        >
          {liveError}
        </div>
      )}

      {liveResults && liveResults.length > 0 && (
        <div className="mt-3 space-y-3" data-testid={`step-live-results-${step.key}`}>
          {liveResults.map((res, idx) => (
            <LiveResultView
              key={`${res.url}-${idx}`}
              result={res}
              kb={kb}
              locale={locale}
              role={role}
            />
          ))}
        </div>
      )}

      {/* Expandable full KB details card */}
      {detailsOpen && resolved && (
        <div className="mt-4 border-t border-[var(--color-border)] pt-4" data-testid={`step-details-${step.key}`}>
          {resolved.kind === 'resource' && (
            <ResourceCard resource={resolved.entry} kb={kb} locale={locale} role={role} />
          )}
          {resolved.kind === 'milestone' && (
            <MilestoneCard milestone={resolved.entry} kb={kb} locale={locale} role={role} />
          )}
          {resolved.kind === 'guide' && (
            <GuideCard guide={resolved.entry} kb={kb} locale={locale} role={role} />
          )}
          {resolved.kind === 'practice' && (
            <PracticeCard practice={resolved.entry} kb={kb} locale={locale} />
          )}
          {resolved.kind === 'rule' && (
            <RuleCard rule={resolved.entry} kb={kb} locale={locale} role={role} />
          )}
          {resolved.kind === 'glossary' && (
            <GlossaryChip entry={resolved.entry} kb={kb} locale={locale} role={role} defaultOpen />
          )}
        </div>
      )}

      <SourceBadge
        kb={kb}
        locale={locale}
        variant={isPractice ? 'practice' : 'checked'}
        checkedOn={checkedOn}
        urls={urls}
        role={role}
      />
    </article>
  );
};

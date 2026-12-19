import React, { useEffect, useId, useRef, useState } from 'react';
import { useCalendar } from '../../client/CalendarContext';
import { useCardTranslation } from '../../client/TranslationContext';
import { t } from '../../i18n';
import { formatPhoneHref } from '../../shared/kbUtils';
import {
  buildShowOnMapHref,
  firstMappedLocationIndex,
  formatMiles,
  isMappedLocation,
} from '../../shared/map';
import {
  directionsLink,
  KnowledgeBase,
  LiveResponseSchema,
  LiveResult,
  Locale,
  pick,
  pickFixed,
  Resource,
  Role,
} from '../../shared/types';
import {
  AlertTriangleIcon,
  CalendarPlusIcon,
  DirectionsIcon,
  ExternalLinkIcon,
  GlobeIcon,
  InfoIcon,
  MailIcon,
  MapIcon,
  MapPinIcon,
  MessageIcon,
  PhoneIcon,
  RefreshIcon,
  XIcon,
} from '../Icons';
import { LiveResultView } from '../renderers/LiveResultView';
import { StarCharacter } from '../StarCharacter';
import { CardTranslationBar, FallbackOriginalTag } from './CardTranslationBar';
import { SourceBadge } from './SourceBadge';

interface ResourceCardProps {
  resource: Resource;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
  distanceKm?: number | null;
  isSelectedOnMap?: boolean;
  hideShowOnMap?: boolean;
  onSelectOnMap?: (resourceId: string, locationIndex: number) => void;
}

export const ResourceCard: React.FC<ResourceCardProps> = ({
  resource,
  kb,
  locale,
  role = 'caregiver',
  distanceKm = null,
  isSelectedOnMap = false,
  hideShowOnMap = false,
  onSelectOnMap,
}) => {
  const isPro = role === 'professional';
  const ref = `r:${resource.id}`;
  const firstMappedIdx = firstMappedLocationIndex(resource);
  const { openAddResource } = useCalendar();
  const { hasTranslation, loading, showOriginal, toggleOriginal, resolveField } =
    useCardTranslation(ref, locale);

  const hasReadableLivePage = resource.live_pages.some((p) => p.readable);
  const liveInputId = useId();
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveQuestion, setLiveQuestion] = useState('');
  const [liveLastQuestion, setLiveLastQuestion] = useState('');
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveResults, setLiveResults] = useState<LiveResult[] | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const liveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      liveAbortRef.current?.abort();
    };
  }, []);

  const runLiveCheck = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || liveLoading) return;
    liveAbortRef.current?.abort();
    const controller = new AbortController();
    liveAbortRef.current = controller;

    setLiveLastQuestion(trimmed);
    setLiveLoading(true);
    setLiveError(null);

    try {
      const resp = await fetch('/api/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceId: resource.id,
          question: trimmed,
          locale,
        }),
        signal: controller.signal,
      });

      if (resp.status === 429) {
        setLiveError(t(locale, 'live.rate_limited'));
        return;
      }

      if (!resp.ok) {
        setLiveError(t(locale, 'live.error_message'));
        return;
      }

      const raw: unknown = await resp.json();
      const parsed = LiveResponseSchema.safeParse(raw);
      if (!parsed.success) {
        setLiveError(t(locale, 'live.error_message'));
        return;
      }
      setLiveResults(parsed.data.results);
      setLiveAnnouncement(t(locale, 'live.results_ready_sr'));
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return;
      }
      setLiveError(t(locale, 'live.error_message'));
    } finally {
      if (liveAbortRef.current === controller) {
        liveAbortRef.current = null;
        setLiveLoading(false);
      }
    }
  };

  const handleCancelLive = () => {
    liveAbortRef.current?.abort();
    liveAbortRef.current = null;
    setLiveLoading(false);
  };

  const liveChips = [
    t(locale, 'live.chip_dates'),
    t(locale, 'live.chip_hours'),
    t(locale, 'live.chip_signup'),
  ];

  const kindObj = kb.kinds.find((k) => k.id === resource.kind);
  const kindLabel = kindObj ? pick(kindObj.label, locale) : resource.kind;

  const areaLabels = resource.areas.map((areaId) => {
    if (areaId === 'nys') return pickFixed(kb, 'coverage_statewide', locale);
    if (areaId === 'us') return pickFixed(kb, 'coverage_national', locale);
    const a = kb.areas.find((x) => x.id === areaId);
    if (a) return pick(a.label, locale);
    const c = kb.coverage.find((x) => x.id === areaId);
    if (c) return pick(c.label, locale);
    return areaId;
  });

  const topicLabels = resource.topics.map((topicId) => {
    const found = kb.topics.find((x) => x.id === topicId);
    return found ? pick(found.label, locale) : topicId;
  });

  const sourceUrls = [resource.url, ...resource.sources];

  const whatField = resolveField('what', resource.what);
  const whoField = resource.who ? resolveField('who', resource.who) : null;
  const howField = resource.how_to_start
    ? resolveField('how_to_start', resource.how_to_start)
    : null;
  const costField = resource.cost ? resolveField('cost', resource.cost) : null;
  const phoneNoteField = resource.phone_note
    ? resolveField('phone_note', resource.phone_note)
    : null;

  return (
    <article
      data-card="resource"
      data-ref={ref}
      data-resource-id={resource.id}
      data-selected-on-map={isSelectedOnMap ? 'true' : undefined}
      className={`sm-card ${isPro ? 'p-4' : 'p-5 sm:p-6'} ${
        isSelectedOnMap
          ? 'ring-2 ring-[var(--color-primary)] border-[var(--color-primary)] bg-[var(--color-card)]'
          : ''
      }`}
    >
      {/* Top metadata row: kind + area tags + optional distance/unmapped indicator */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="sm-chip bg-[var(--color-starmate-bubble)] px-3 py-0.5 font-medium text-[var(--color-ink)]">
          {kindLabel}
        </span>
        {distanceKm !== null && (
          <span
            data-distance-miles={formatMiles(distanceKm)}
            className="sm-chip bg-[var(--color-confirmed-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-confirmed-text)]"
          >
            {t(locale, 'places.distance_miles', { miles: formatMiles(distanceKm) })}
          </span>
        )}
        {isSelectedOnMap && (
          <span className="sm-chip bg-[var(--color-primary)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-card)]">
            {t(locale, 'places.map_selected_label')}
          </span>
        )}
        {areaLabels.length > 0 && (
          <span className="text-[var(--color-muted)]">{areaLabels.join(' · ')}</span>
        )}
      </div>

      {/* Name & Org (always original KB text, never translated per F15/Z7) */}
      <h3 lang="en" className="mt-2 text-xl font-bold leading-snug text-[var(--color-ink)]">
        {resource.name}
      </h3>
      {resource.org && resource.org !== resource.name && (
        <p lang="en" className="mt-0.5 text-sm font-medium text-[var(--color-muted)]">
          {resource.org}
        </p>
      )}

      {/* Caution notice from KB */}
      {resource.caution && (
        <div
          role="note"
          className="mt-3 flex items-start gap-2.5 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2.5 text-sm text-[var(--color-confirm-needed-text)]"
        >
          <AlertTriangleIcon size={18} className="mt-0.5 shrink-0" />
          <p className="m-0 font-medium">{pickFixed(kb, resource.caution, locale)}</p>
        </div>
      )}

      {/* Partly checked notice */}
      {resource.check === 'partial' && (
        <div
          role="note"
          className="mt-3 flex items-start gap-2.5 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2.5 text-sm text-[var(--color-confirm-needed-text)]"
        >
          <InfoIcon size={18} className="mt-0.5 shrink-0" />
          <p className="m-0">{pickFixed(kb, 'partly_checked', locale)}</p>
        </div>
      )}

      {/* Area not stated notice */}
      {resource.areas.length === 0 && (
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          {pickFixed(kb, 'area_not_stated', locale)}
        </p>
      )}

      {/* Translation status & English original toggle (F15) */}
      <CardTranslationBar
        kb={kb}
        locale={locale}
        hasTranslation={hasTranslation}
        loading={loading}
        showOriginal={showOriginal}
        onToggleOriginal={toggleOriginal}
      />

      {/* Descriptions (translated when verified, English original otherwise) */}
      <div className={`${isPro ? 'mt-3 space-y-2' : 'mt-4 space-y-3'} sm-prose`}>
        <p lang={whatField.lang} className="m-0 text-base text-[var(--color-ink)]">
          {whatField.text}
          {whatField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
        </p>

        {whoField && (
          <div className="text-sm sm:text-base">
            <span className="font-semibold text-[var(--color-ink)]">{t(locale, 'card.who')}: </span>
            <span lang={whoField.lang} className="text-[var(--color-ink)]">
              {whoField.text}
            </span>
            {whoField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
          </div>
        )}

        {howField && (
          <div className="text-sm sm:text-base">
            <span className="font-semibold text-[var(--color-ink)]">
              {t(locale, 'card.how_to_start')}:{' '}
            </span>
            <span lang={howField.lang} className="text-[var(--color-ink)]">
              {howField.text}
            </span>
            {howField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
          </div>
        )}

        {costField && (
          <div className="text-sm sm:text-base">
            <span className="font-semibold text-[var(--color-ink)]">
              {t(locale, 'card.cost')}:{' '}
            </span>
            <span lang={costField.lang} className="text-[var(--color-ink)]">
              {costField.text}
            </span>
            {costField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
          </div>
        )}

        {resource.languages.length > 0 && (
          <div className="text-sm">
            <span className="font-semibold text-[var(--color-ink)]">
              {pickFixed(kb, 'languages_label', locale)}:{' '}
            </span>
            <span lang="en" className="text-[var(--color-muted)]">
              {resource.languages.join(', ')}
            </span>
          </div>
        )}
      </div>

      {/* Contact actions (always verbatim KB data, never translated) */}
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        {resource.phone && (
          <a
            href={formatPhoneHref(resource.phone)}
            className="sm-btn-primary sm-transition inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold no-underline"
          >
            {resource.phone.kind === 'text' ? <MessageIcon size={17} /> : <PhoneIcon size={17} />}
            <span>
              {resource.phone.kind === 'text' ? t(locale, 'card.text') : t(locale, 'card.call')}{' '}
              {resource.phone.display}
            </span>
          </a>
        )}

        {resource.email && (
          <a
            href={`mailto:${resource.email}`}
            className="sm-btn-secondary sm-transition inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
          >
            <MailIcon size={17} />
            <span className="break-all">{resource.email}</span>
          </a>
        )}

        {resource.url && (
          <a
            href={resource.url}
            target="_blank"
            rel="noopener noreferrer"
            className="sm-btn-secondary sm-transition inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
          >
            <GlobeIcon size={17} />
            <span>{t(locale, 'card.website')}</span>
            <ExternalLinkIcon size={14} />
            <span className="sm-sr-only">({t(locale, 'card.new_tab_hint')})</span>
          </a>
        )}

        {hasReadableLivePage && (
          <button
            type="button"
            data-live-check-button={resource.id}
            aria-expanded={liveOpen}
            onClick={() => setLiveOpen((v) => !v)}
            className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold"
          >
            <RefreshIcon size={16} />
            <span>{t(locale, 'live.check_button')}</span>
          </button>
        )}

        <button
          type="button"
          data-add-calendar-resource={resource.id}
          onClick={() => openAddResource(resource)}
          className="no-print sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold"
        >
          <CalendarPlusIcon size={16} />
          <span>{t(locale, 'calendar.add_to_calendar')}</span>
        </button>

        {!hideShowOnMap && firstMappedIdx !== null && (
          onSelectOnMap ? (
            <button
              type="button"
              data-show-on-map={resource.id}
              onClick={() => onSelectOnMap(resource.id, firstMappedIdx)}
              className="no-print sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold"
            >
              <MapIcon size={16} />
              <span>{t(locale, 'places.show_on_map')}</span>
            </button>
          ) : (
            <a
              href={buildShowOnMapHref(resource.id, firstMappedIdx)}
              data-show-on-map={resource.id}
              className="no-print sm-btn-secondary sm-transition inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold no-underline"
            >
              <MapIcon size={16} />
              <span>{t(locale, 'places.show_on_map')}</span>
            </a>
          )
        )}
      </div>

      {/* Inline live official page check panel (Stage 4) */}
      {hasReadableLivePage && liveOpen && (
        <div
          data-live-check-panel={resource.id}
          className="mt-4 rounded-2xl border border-[var(--color-border)] bg-[var(--color-page)] p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="m-0 text-sm font-semibold text-[var(--color-ink)]">
              {t(locale, 'live.ask_prompt')}
            </p>
            <button
              type="button"
              onClick={() => {
                handleCancelLive();
                setLiveOpen(false);
              }}
              aria-label={t(locale, 'live.close_panel')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-xl border border-transparent bg-transparent text-[var(--color-muted)] hover:border-[var(--color-border)] hover:text-[var(--color-ink)]"
            >
              <XIcon size={16} />
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-2">
            {liveChips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={liveLoading}
                onClick={() => {
                  setLiveQuestion(chip);
                  void runLiveCheck(chip);
                }}
                className="sm-btn-secondary sm-transition cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-medium disabled:opacity-60"
              >
                {chip}
              </button>
            ))}
          </div>

          <form
            className="mt-3 flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void runLiveCheck(liveQuestion);
            }}
          >
            <label htmlFor={liveInputId} className="sm-sr-only">
              {t(locale, 'live.custom_label')}
            </label>
            <input
              id={liveInputId}
              type="text"
              value={liveQuestion}
              onChange={(e) => setLiveQuestion(e.target.value)}
              placeholder={t(locale, 'live.custom_placeholder')}
              disabled={liveLoading}
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
            />
            <button
              type="submit"
              disabled={liveLoading || liveQuestion.trim().length === 0}
              className="sm-btn-primary sm-transition cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60"
            >
              {t(locale, 'live.submit_button')}
            </button>
          </form>

          {liveLoading && (
            <div
              role="status"
              className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2.5"
            >
              <div className="flex items-center gap-2.5">
                <StarCharacter expression="thinking" size={32} className="shrink-0" />
                <span className="text-sm font-medium text-[var(--color-ink)]">
                  {pickFixed(kb, 'live_reading', locale)}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCancelLive}
                className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold"
              >
                {t(locale, 'chat.cancel')}
              </button>
            </div>
          )}

          {liveError && !liveLoading && (
            <div
              role="alert"
              className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2.5 text-sm text-[var(--color-confirm-needed-text)]"
            >
              <span>{liveError}</span>
              {liveLastQuestion && (
                <button
                  type="button"
                  onClick={() => void runLiveCheck(liveLastQuestion)}
                  className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold"
                >
                  {t(locale, 'error.retry')}
                </button>
              )}
            </div>
          )}

          {liveResults && !liveLoading && (
            <div className="mt-3 space-y-3">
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
        </div>
      )}

      {phoneNoteField && (
        <p lang={phoneNoteField.lang} className="mt-2 text-sm text-[var(--color-muted)]">
          {phoneNoteField.text}
          {phoneNoteField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
        </p>
      )}

      {/* Locations (or explicit No street address listed fixed text when unmapped) */}
      {resource.locations.length > 0 ? (
        <div className="mt-4 border-t border-[var(--color-border)] pt-3">
          <h4 className="m-0 flex items-center gap-1.5 text-sm font-semibold text-[var(--color-ink)]">
            <MapPinIcon size={16} />
            <span>{t(locale, 'card.locations')}</span>
          </h4>
          {firstMappedIdx === null && (
            <p
              data-no-address="true"
              className="mt-1.5 mb-0 text-sm text-[var(--color-muted)]"
            >
              {pickFixed(kb, 'no_address', locale)}
            </p>
          )}
          <ul className="mt-2 space-y-2.5 pl-0 list-none">
            {resource.locations.map((loc, idx) => {
              const dirUrl = directionsLink(loc);
              const mapped = isMappedLocation(loc);
              return (
                <li
                  key={`${loc.label}-${idx}`}
                  className="rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3 text-sm"
                >
                  <div className="font-semibold text-[var(--color-ink)]" lang="en">
                    {loc.label}
                  </div>
                  {loc.address ? (
                    <div className="mt-1 text-[var(--color-ink)]" lang="en">
                      {loc.address}
                    </div>
                  ) : (
                    <div
                      data-no-address="true"
                      className="mt-1 text-xs text-[var(--color-muted)]"
                    >
                      {pickFixed(kb, 'no_address', locale)}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {dirUrl && (
                      <a
                        href={dirUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium no-underline"
                      >
                        <DirectionsIcon size={16} />
                        <span>{t(locale, 'card.directions')}</span>
                        <ExternalLinkIcon size={13} />
                      </a>
                    )}
                    {!hideShowOnMap && mapped && resource.locations.length > 1 && (
                      onSelectOnMap ? (
                        <button
                          type="button"
                          onClick={() => onSelectOnMap(resource.id, idx)}
                          className="no-print sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium"
                        >
                          <MapIcon size={15} />
                          <span>{t(locale, 'places.show_on_map')}</span>
                        </button>
                      ) : (
                        <a
                          href={buildShowOnMapHref(resource.id, idx)}
                          className="no-print sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium no-underline"
                        >
                          <MapIcon size={15} />
                          <span>{t(locale, 'places.show_on_map')}</span>
                        </a>
                      )
                    )}
                    {loc.phone && (
                      <a
                        href={formatPhoneHref(loc.phone)}
                        className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium no-underline"
                      >
                        {loc.phone.kind === 'text' ? (
                          <MessageIcon size={16} />
                        ) : (
                          <PhoneIcon size={16} />
                        )}
                        <span>
                          {loc.phone.kind === 'text'
                            ? t(locale, 'card.text')
                            : t(locale, 'card.call')}{' '}
                          {loc.phone.display}
                        </span>
                      </a>
                    )}
                    {loc.email && (
                      <a
                        href={`mailto:${loc.email}`}
                        className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium no-underline"
                      >
                        <MailIcon size={16} />
                        <span className="break-all">{loc.email}</span>
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p
          data-no-address="true"
          className="mt-3 mb-0 flex items-center gap-1.5 text-sm text-[var(--color-muted)]"
        >
          <MapPinIcon size={15} className="shrink-0" />
          <span>{pickFixed(kb, 'no_address', locale)}</span>
        </p>
      )}

      {/* Professional view topic tags */}
      {isPro && topicLabels.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-[var(--color-muted)]">
            {t(locale, 'card.topics')}:
          </span>
          {topicLabels.map((label, i) => (
            <span
              key={`${label}-${i}`}
              className="sm-chip border border-[var(--color-border)] bg-[var(--color-page)] px-2.5 py-0.5 text-[var(--color-ink)]"
            >
              {label}
            </span>
          ))}
        </div>
      )}

      {/* Call before you go note */}
      <p className="mt-3 mb-0 text-xs text-[var(--color-muted)]">
        {pickFixed(kb, 'call_before_you_go', locale)}
      </p>

      {/* Source badge */}
      <SourceBadge
        kb={kb}
        locale={locale}
        checkedOn={resource.checked_on}
        urls={sourceUrls}
        role={role}
      />

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sm-sr-only"
      >
        {liveAnnouncement}
      </div>
    </article>
  );
};

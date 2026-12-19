import React, { useEffect, useId, useRef, useState } from 'react';
import { useCalendar } from '../../client/CalendarContext';
import { useCardTranslation } from '../../client/TranslationContext';
import { t } from '../../i18n';
import { formatPhoneHref } from '../../shared/kbUtils';
import { MappedPin } from '../../shared/map';
import {
  directionsLink,
  KnowledgeBase,
  LiveResponseSchema,
  LiveResult,
  Locale,
  pick,
  pickFixed,
  Role,
} from '../../shared/types';
import { CardTranslationBar, FallbackOriginalTag } from '../cards/CardTranslationBar';
import { SourceBadge } from '../cards/SourceBadge';
import {
  CalendarPlusIcon,
  DirectionsIcon,
  ExternalLinkIcon,
  GlobeIcon,
  MailIcon,
  MapPinIcon,
  MessageIcon,
  PhoneIcon,
  RefreshIcon,
  XIcon,
} from '../Icons';
import { LiveResultView } from '../renderers/LiveResultView';
import { StarCharacter } from '../StarCharacter';

export interface MapPinPopupCardProps {
  pin: MappedPin;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
  onClose?: () => void;
}

/**
 * Compact checked resource card shown when a pin is clicked on the map (Stage 7 #2, MAP-08).
 * Name and every contact detail come verbatim from the KB; descriptions use F15-verified translations.
 */
export const MapPinPopupCard: React.FC<MapPinPopupCardProps> = ({
  pin,
  kb,
  locale,
  role = 'caregiver',
  onClose,
}) => {
  const { resource, location } = pin;
  const ref = `r:${resource.id}`;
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
    setLiveOpen(false);
    setLiveQuestion('');
    setLiveLastQuestion('');
    setLiveLoading(false);
    setLiveError(null);
    setLiveResults(null);
    return () => {
      liveAbortRef.current?.abort();
    };
  }, [pin.pinId]);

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
      if ((err as { name?: string })?.name === 'AbortError') return;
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

  const pillarObj = kb.pillars.find((p) => p.id === pin.primaryPillar);
  const pillarLabel = pillarObj ? pick(pillarObj.label, locale) : pin.primaryPillar;
  const whatField = resolveField('what', resource.what);
  const dirUrl = directionsLink(location);
  const sourceUrls = [resource.url, ...resource.sources];

  const primaryPhone = location.phone ?? resource.phone;
  const secondaryPhone =
    location.phone && resource.phone && location.phone.dial !== resource.phone.dial
      ? resource.phone
      : null;
  const primaryEmail = location.email ?? resource.email;
  const secondaryEmail =
    location.email && resource.email && location.email !== resource.email
      ? resource.email
      : null;

  const liveChips = [
    t(locale, 'live.chip_dates'),
    t(locale, 'live.chip_hours'),
    t(locale, 'live.chip_signup'),
  ];

  return (
    <article
      data-card="map-pin-popup"
      data-pin-id={pin.pinId}
      data-ref={ref}
      className="sm-card border-2 border-[var(--color-primary)] p-4 sm:p-5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="sm-chip inline-block bg-[var(--color-starmate-bubble)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-ink)]">
            {pillarLabel}
          </span>
          <h3 lang="en" className="mt-1.5 mb-0 text-lg font-bold leading-snug text-[var(--color-ink)]">
            {resource.name}
          </h3>
          {resource.org && resource.org !== resource.name && (
            <p lang="en" className="mt-0.5 mb-0 text-xs font-medium text-[var(--color-muted)]">
              {resource.org}
            </p>
          )}
          {role === 'professional' && resource.topics.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1" data-professional-topics="true">
              {resource.topics.map((topicId) => {
                const topic = kb.topics.find((tp) => tp.id === topicId);
                return (
                  <span
                    key={topicId}
                    className="sm-chip border border-[var(--color-border)] bg-[var(--color-page)] px-2 py-0.5 text-xs font-medium text-[var(--color-muted)]"
                  >
                    {topic ? pick(topic.label, locale) : topicId}
                  </span>
                );
              })}
            </div>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, 'places.map_close_popup')}
            data-testid="map-popup-close"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-xl border border-transparent bg-transparent text-[var(--color-muted)] hover:border-[var(--color-border)] hover:text-[var(--color-ink)]"
          >
            <XIcon size={18} />
          </button>
        )}
      </div>

      {/* Pin location label & street address verbatim from KB */}
      <div className="mt-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3 py-2 text-sm">
        <div className="flex items-start gap-1.5 font-semibold text-[var(--color-ink)]" lang="en">
          <MapPinIcon size={15} className="mt-0.5 shrink-0 text-[var(--color-primary)]" />
          <span>{location.label}</span>
        </div>
        {location.address && (
          <p className="mt-1 mb-0 pl-5 text-sm text-[var(--color-ink)]" lang="en">
            {location.address}
          </p>
        )}
      </div>

      <CardTranslationBar
        kb={kb}
        locale={locale}
        hasTranslation={hasTranslation}
        loading={loading}
        showOriginal={showOriginal}
        onToggleOriginal={toggleOriginal}
      />

      <p lang={whatField.lang} className="sm-prose mt-2.5 mb-0 text-sm text-[var(--color-ink)]">
        {whatField.text}
        {whatField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
      </p>

      {/* Primary actions: Call, Website, Directions, Check official page now, Add to calendar */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {primaryPhone && (
          <a
            href={formatPhoneHref(primaryPhone)}
            className="sm-btn-primary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold no-underline"
          >
            {primaryPhone.kind === 'text' ? <MessageIcon size={16} /> : <PhoneIcon size={16} />}
            <span>
              {primaryPhone.kind === 'text' ? t(locale, 'card.text') : t(locale, 'card.call')}{' '}
              {primaryPhone.display}
            </span>
          </a>
        )}
        {secondaryPhone && (
          <a
            href={formatPhoneHref(secondaryPhone)}
            className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium no-underline"
          >
            {secondaryPhone.kind === 'text' ? <MessageIcon size={15} /> : <PhoneIcon size={15} />}
            <span>{secondaryPhone.display}</span>
          </a>
        )}
        {primaryEmail && (
          <a
            href={`mailto:${primaryEmail}`}
            className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium no-underline"
          >
            <MailIcon size={15} />
            <span className="break-all">{primaryEmail}</span>
          </a>
        )}
        {secondaryEmail && (
          <a
            href={`mailto:${secondaryEmail}`}
            className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium no-underline"
          >
            <MailIcon size={15} />
            <span className="break-all">{secondaryEmail}</span>
          </a>
        )}
        {resource.url && (
          <a
            href={resource.url}
            target="_blank"
            rel="noopener noreferrer"
            className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium no-underline"
          >
            <GlobeIcon size={15} />
            <span>{t(locale, 'card.website')}</span>
            <ExternalLinkIcon size={13} />
          </a>
        )}
        {dirUrl && (
          <a
            href={dirUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium no-underline"
          >
            <DirectionsIcon size={15} />
            <span>{t(locale, 'card.directions')}</span>
            <ExternalLinkIcon size={13} />
          </a>
        )}
        {hasReadableLivePage && (
          <button
            type="button"
            aria-expanded={liveOpen}
            onClick={() => setLiveOpen((v) => !v)}
            className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold"
          >
            <RefreshIcon size={15} />
            <span>{t(locale, 'live.check_button')}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => openAddResource(resource)}
          className="no-print sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold"
        >
          <CalendarPlusIcon size={15} />
          <span>{t(locale, 'calendar.add_to_calendar')}</span>
        </button>
      </div>

      {hasReadableLivePage && liveOpen && (
        <div className="mt-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3.5">
          <div className="flex flex-wrap gap-1.5">
            {liveChips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={liveLoading}
                onClick={() => {
                  setLiveQuestion(chip);
                  void runLiveCheck(chip);
                }}
                className="sm-btn-secondary sm-transition cursor-pointer rounded-full px-3 py-1 text-xs font-medium disabled:opacity-60"
              >
                {chip}
              </button>
            ))}
          </div>
          <form
            className="mt-2.5 flex flex-wrap items-center gap-2"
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
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-sm text-[var(--color-ink)]"
            />
            <button
              type="submit"
              disabled={liveLoading || liveQuestion.trim().length === 0}
              className="sm-btn-primary sm-transition cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-60"
            >
              {t(locale, 'live.submit_button')}
            </button>
          </form>

          {liveLoading && (
            <div
              role="status"
              className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <StarCharacter expression="thinking" size={28} className="shrink-0" />
                <span className="text-xs font-medium text-[var(--color-ink)]">
                  {pickFixed(kb, 'live_reading', locale)}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCancelLive}
                className="sm-btn-secondary cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold"
              >
                {t(locale, 'chat.cancel')}
              </button>
            </div>
          )}

          {liveError && !liveLoading && (
            <div
              role="alert"
              className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3 py-2 text-xs text-[var(--color-confirm-needed-text)]"
            >
              <span>{liveError}</span>
              {liveLastQuestion && (
                <button
                  type="button"
                  onClick={() => void runLiveCheck(liveLastQuestion)}
                  className="sm-btn-secondary cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold"
                >
                  {t(locale, 'error.retry')}
                </button>
              )}
            </div>
          )}

          {liveResults && !liveLoading && (
            <div className="mt-2.5 space-y-2.5">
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

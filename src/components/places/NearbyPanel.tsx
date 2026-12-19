import React, { useId, useRef, useState } from 'react';
import { t } from '../../i18n';
import { buildNearbyFallbackQuery, GeoPoint } from '../../shared/map';
import {
  AreaId,
  KnowledgeBase,
  Locale,
  mapsQueryLink,
  NearbyResult,
  NearbyResultSchema,
  pick,
  pickFixed,
  Role,
} from '../../shared/types';
import { ExternalLinkIcon, LocateIcon, MapPinIcon, SearchIcon } from '../Icons';
import { WebBlock } from '../renderers/WebBlock';
import { StarCharacter } from '../StarCharacter';

export interface NearbyPanelProps {
  kb: KnowledgeBase;
  locale: Locale;
  role: Role;
  activeArea: AreaId | null;
}

/**
 * Google Maps nearby lane panel on #/places (Stage 7 #9-#11).
 * Never caches or persists results in localStorage.
 * User coordinates are requested and sent ONLY after displaying nearby_location_notice
 * and receiving an explicit tap from the user (NEARBY-06).
 */
export const NearbyPanel: React.FC<NearbyPanelProps> = ({
  kb,
  locale,
  role,
  activeArea,
}) => {
  const inputId = useId();
  const [question, setQuestion] = useState('');
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [showLocationNotice, setShowLocationNotice] = useState(false);
  const [userCoords, setUserCoords] = useState<GeoPoint | null>(null);
  const [locationNoticeMsg, setLocationNoticeMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rateLimitQueryLink, setRateLimitQueryLink] = useState<string | null>(null);
  const [result, setResult] = useState<NearbyResult | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const areaObj = activeArea ? kb.areas.find((a) => a.id === activeArea) : undefined;
  const areaDisplayLabel = areaObj ? pick(areaObj.label, locale) : null;

  const runNearbySearch = async (params: {
    categoryId?: string | null;
    customQuestion?: string | null;
    overrideCoords?: GeoPoint | null;
  }) => {
    const catId = params.categoryId ?? null;
    const customQ = (params.customQuestion ?? '').trim();
    if (!catId && !customQ) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const fallbackQueryLink = mapsQueryLink(
      buildNearbyFallbackQuery(kb, {
        categoryId: catId,
        question: customQ || null,
        area: activeArea,
      }),
    );

    setLoading(true);
    setErrorMsg(null);
    setRateLimitQueryLink(null);
    setActiveCategoryId(catId);
    setLiveAnnouncement('');

    const coords = params.overrideCoords !== undefined ? params.overrideCoords : userCoords;

    try {
      const payload: Record<string, unknown> = {
        locale,
        area: activeArea,
      };
      if (catId) {
        payload.categoryId = catId;
      } else {
        payload.question = customQ;
      }
      if (coords) {
        payload.useUserLocation = true;
        payload.lat = coords.lat;
        payload.lng = coords.lng;
      } else {
        payload.useUserLocation = false;
      }

      const resp = await fetch('/api/nearby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (resp.status === 429) {
        setResult(null);
        setErrorMsg(t(locale, 'nearby.rate_limited'));
        setRateLimitQueryLink(fallbackQueryLink);
        return;
      }
      if (!resp.ok) {
        setResult({ kind: 'unavailable', locale, queryLink: fallbackQueryLink });
        setLiveAnnouncement(t(locale, 'nearby.results_ready_sr'));
        return;
      }

      const raw: unknown = await resp.json();
      const parsed = NearbyResultSchema.safeParse(raw);
      if (!parsed.success) {
        setResult({ kind: 'unavailable', locale, queryLink: fallbackQueryLink });
        setLiveAnnouncement(t(locale, 'nearby.results_ready_sr'));
        return;
      }
      const nextResult: NearbyResult =
        parsed.data.kind === 'unavailable' && !parsed.data.queryLink
          ? { ...parsed.data, queryLink: fallbackQueryLink }
          : parsed.data;
      setResult(nextResult);
      setLiveAnnouncement(t(locale, 'nearby.results_ready_sr'));
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setResult({ kind: 'unavailable', locale, queryLink: fallbackQueryLink });
      setLiveAnnouncement(t(locale, 'nearby.results_ready_sr'));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  };

  const handleConfirmUseLocation = () => {
    setLocationNoticeMsg(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setShowLocationNotice(false);
      setLocationNoticeMsg(t(locale, 'nearby.location_denied'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const pt: GeoPoint = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setUserCoords(pt);
        setShowLocationNotice(false);
      },
      () => {
        setUserCoords(null);
        setShowLocationNotice(false);
        setLocationNoticeMsg(t(locale, 'nearby.location_denied'));
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  };

  return (
    <section
      aria-labelledby="nearby-maps-heading"
      data-testid="nearby-maps-panel"
      className="no-print rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-card)] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="sm-chip inline-flex items-center gap-1.5 border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3 py-0.5 text-xs font-semibold text-[var(--color-confirm-needed-text)]">
            <MapPinIcon size={14} />
            <span>{pickFixed(kb, 'badge_maps', locale)}</span>
          </span>
          <h2
            id="nearby-maps-heading"
            className="mt-2 mb-0 text-xl font-bold text-[var(--color-ink)]"
          >
            {t(locale, 'nearby.heading')}
          </h2>
          <p className="sm-prose mt-1 mb-0 text-sm text-[var(--color-muted)]">
            {t(locale, 'nearby.subheading')}
          </p>
          {locale !== 'en' && (
            <p className="mt-1.5 mb-0 text-xs font-medium text-[var(--color-confirm-needed-text)]">
              {pickFixed(kb, 'maps_english_notice', locale)}
            </p>
          )}
        </div>

        {/* Location center indicator + explicit opt-in notice button */}
        <div className="flex flex-wrap items-center gap-2">
          {userCoords ? (
            <>
              <span
                data-testid="nearby-using-user-location"
                className="sm-chip bg-[var(--color-confirmed-bg)] px-3 py-1 text-xs font-semibold text-[var(--color-confirmed-text)]"
              >
                {t(locale, 'nearby.using_my_location')}
              </span>
              <button
                type="button"
                onClick={() => setUserCoords(null)}
                className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold"
              >
                {t(locale, 'nearby.switch_to_area')}
              </button>
            </>
          ) : (
            <>
              <span className="text-xs font-medium text-[var(--color-muted)]">
                {areaDisplayLabel
                  ? t(locale, 'nearby.using_area_center', { area: areaDisplayLabel })
                  : t(locale, 'nearby.using_ny_center')}
              </span>
              <button
                type="button"
                data-testid="nearby-use-location-btn"
                onClick={() => {
                  setLocationNoticeMsg(null);
                  setShowLocationNotice(true);
                }}
                className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
              >
                <LocateIcon size={15} />
                <span>{t(locale, 'nearby.use_my_location')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Explicit privacy notice before requesting user geolocation for Google Maps (NEARBY-06) */}
      {showLocationNotice && (
        <div
          role="dialog"
          aria-label={t(locale, 'nearby.use_my_location')}
          data-testid="nearby-location-notice-box"
          className="mt-4 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] p-4"
        >
          <p className="sm-prose m-0 text-sm font-medium text-[var(--color-confirm-needed-text)]">
            {pickFixed(kb, 'nearby_location_notice', locale)}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="nearby-confirm-location-btn"
              onClick={handleConfirmUseLocation}
              className="sm-btn-primary sm-transition cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold"
            >
              {t(locale, 'nearby.location_confirm_button')}
            </button>
            <button
              type="button"
              onClick={() => setShowLocationNotice(false)}
              className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold"
            >
              {t(locale, 'nearby.location_cancel_button')}
            </button>
          </div>
        </div>
      )}

      {locationNoticeMsg && (
        <p role="status" className="mt-3 mb-0 text-sm text-[var(--color-muted)]">
          {locationNoticeMsg}
        </p>
      )}

      {/* KB nearby_categories chips */}
      <div className="mt-4">
        <p className="m-0 mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
          {t(locale, 'nearby.categories_label')}
        </p>
        <div className="flex flex-wrap gap-2">
          {kb.nearby_categories.map((cat) => {
            const isActive = activeCategoryId === cat.id && loading;
            return (
              <button
                key={cat.id}
                type="button"
                data-nearby-category={cat.id}
                disabled={loading}
                onClick={() => {
                  setQuestion('');
                  void runNearbySearch({ categoryId: cat.id });
                }}
                className={`sm-transition cursor-pointer rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-60 ${
                  activeCategoryId === cat.id
                    ? 'sm-btn-primary'
                    : 'sm-btn-secondary'
                }`}
              >
                {isActive ? `${pick(cat.label, locale)}…` : pick(cat.label, locale)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom nearby question */}
      <form
        className="mt-4 flex flex-wrap items-end gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          void runNearbySearch({ categoryId: null, customQuestion: question });
        }}
      >
        <div className="min-w-[220px] flex-1">
          <label
            htmlFor={inputId}
            className="mb-1 block text-xs font-semibold text-[var(--color-muted)]"
          >
            {t(locale, 'nearby.custom_label')}
          </label>
          <input
            id={inputId}
            type="text"
            maxLength={1500}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={t(locale, 'nearby.custom_placeholder')}
            disabled={loading}
            data-testid="nearby-custom-input"
            className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3.5 py-2 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
          />
        </div>
        <button
          type="submit"
          disabled={loading || question.trim().length === 0}
          data-testid="nearby-submit-btn"
          className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60"
        >
          <SearchIcon size={16} />
          <span>{t(locale, 'nearby.search_button')}</span>
        </button>
      </form>

      {loading && (
        <div
          role="status"
          className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-4 py-3"
        >
          <div className="flex items-center gap-2.5">
            <StarCharacter expression="thinking" size={32} className="shrink-0" />
            <span className="text-sm font-medium text-[var(--color-ink)]">
              {t(locale, 'nearby.searching')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              abortRef.current = null;
              setLoading(false);
            }}
            className="sm-btn-secondary cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold"
          >
            {t(locale, 'chat.cancel')}
          </button>
        </div>
      )}

      {errorMsg && !loading && (
        <div
          role="alert"
          className="mt-4 space-y-2.5 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-4 py-3 text-sm text-[var(--color-confirm-needed-text)]"
        >
          <p className="m-0">{errorMsg}</p>
          {rateLimitQueryLink && (
            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href={rateLimitQueryLink}
                target="_blank"
                rel="noopener noreferrer"
                data-nearby-query-link="true"
                className="sm-btn-secondary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium no-underline"
              >
                <MapPinIcon size={16} />
                <span>{t(locale, 'renderer.open_google_maps')}</span>
                <ExternalLinkIcon size={14} />
              </a>
              <span
                translate="no"
                data-maps-attribution="true"
                className="text-xs font-semibold text-[var(--color-muted)]"
              >
                Google Maps
              </span>
            </div>
          )}
        </div>
      )}

      {result && !loading && (
        <div className="mt-4" data-testid="nearby-result-container">
          <WebBlock result={result} lane="maps" kb={kb} locale={locale} role={role} />
        </div>
      )}

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sm-sr-only"
        data-testid="nearby-live-region"
      >
        {liveAnnouncement}
      </div>
    </section>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from '../client/TranslationContext';
import { GlossaryChip, ResourceCard } from '../components/cards';
import {
  BookOpenIcon,
  ChevronDownIcon,
  InfoIcon,
  ListIcon,
  LocateIcon,
  MapIcon,
  PrinterIcon,
  SearchIcon,
  XIcon,
} from '../components/Icons';
import { NearbyPanel } from '../components/places/NearbyPanel';
import { PlacesMap } from '../components/places/PlacesMap';
import { StarCharacter } from '../components/StarCharacter';
import { t } from '../i18n';
import { filterResources, PlaceFilters } from '../shared/kbUtils';
import {
  collectMappedPins,
  firstMappedLocationIndex,
  GeoPoint,
  makePinId,
  MappedPin,
  sortResourcesByDistance,
} from '../shared/map';
import {
  AreaId,
  KnowledgeBase,
  Locale,
  pick,
  pickFixed,
  Pillar,
  Resource,
  Role,
} from '../shared/types';

const ObservableResourceCard: React.FC<{
  resource: Resource;
  kb: KnowledgeBase;
  locale: Locale;
  role: Role;
  distanceKm?: number | null;
  isSelectedOnMap?: boolean;
  onSelectOnMap?: (resourceId: string, locationIndex: number) => void;
  cardRef?: (el: HTMLDivElement | null) => void;
}> = ({
  resource,
  kb,
  locale,
  role,
  distanceKm = null,
  isSelectedOnMap = false,
  onSelectOnMap,
  cardRef,
}) => {
  const { queueTranslation } = useTranslations();
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (locale === 'en') return;
    const node = hostRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            queueTranslation(`r:${resource.id}`, locale);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '200px 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [locale, queueTranslation, resource.id]);

  return (
    <div
      ref={(el) => {
        hostRef.current = el;
        cardRef?.(el);
      }}
      id={`place-card-${resource.id}`}
    >
      <ResourceCard
        resource={resource}
        kb={kb}
        locale={locale}
        role={role}
        distanceKm={distanceKm}
        isSelectedOnMap={isSelectedOnMap}
        onSelectOnMap={onSelectOnMap}
      />
    </div>
  );
};

export interface PlacesScreenProps {
  kb: KnowledgeBase;
  locale: Locale;
  role: Role;
  focusResourceId?: string | null;
  focusLocationIndex?: number | null;
  filterResourceIds?: readonly string[] | null;
  profileArea?: AreaId | null;
  nearbyEnabled?: boolean;
}

export const PlacesScreen: React.FC<PlacesScreenProps> = ({
  kb,
  locale,
  role,
  focusResourceId = null,
  focusLocationIndex = null,
  filterResourceIds = null,
  profileArea = null,
  nearbyEnabled = true,
}) => {
  const [filters, setFilters] = useState<PlaceFilters>({
    area: '',
    topic: '',
    pillar: '',
    search: '',
  });
  const [mobileView, setMobileView] = useState<'list' | 'map'>(() =>
    focusResourceId ? 'map' : 'list',
  );
  const [selectedPinId, setSelectedPinId] = useState<string | null>(() => {
    if (!focusResourceId) return null;
    const res = kb.resources.find((r) => r.id === focusResourceId);
    if (!res) return null;
    const locIdx =
      focusLocationIndex !== null &&
      res.locations[focusLocationIndex] &&
      typeof res.locations[focusLocationIndex].lat === 'number' &&
      typeof res.locations[focusLocationIndex].lng === 'number'
        ? focusLocationIndex
        : firstMappedLocationIndex(res);
    return locIdx !== null ? makePinId(res.id, locIdx) : null;
  });
  const [userOrigin, setUserOrigin] = useState<GeoPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [nearMeNotice, setNearMeNotice] = useState<string | null>(null);
  const [handoutNotice, setHandoutNotice] = useState(false);
  const [activeResourceIds, setActiveResourceIds] = useState<readonly string[] | null>(
    filterResourceIds ?? null,
  );

  const cardNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const isPro = role === 'professional';

  // Sync ?resources= filter when arriving from chat "map" offer
  useEffect(() => {
    setActiveResourceIds(filterResourceIds ?? null);
    if (filterResourceIds && filterResourceIds.length > 0) {
      setFilters({ area: '', topic: '', pillar: '', search: '' });
    }
  }, [filterResourceIds]);

  // Sync ?focus=<resourceId>&loc=<idx> when arriving from "Show on map"
  useEffect(() => {
    if (!focusResourceId) return;
    const res = kb.resources.find((r) => r.id === focusResourceId);
    if (!res) return;
    const locIdx =
      focusLocationIndex !== null &&
      res.locations[focusLocationIndex] &&
      typeof res.locations[focusLocationIndex].lat === 'number' &&
      typeof res.locations[focusLocationIndex].lng === 'number'
        ? focusLocationIndex
        : firstMappedLocationIndex(res);

    if (locIdx !== null) {
      // Ensure filters don't hide the focused resource
      setFilters({ area: '', topic: '', pillar: '', search: '' });
      setActiveResourceIds(null);
      setSelectedPinId(makePinId(res.id, locIdx));
      setMobileView('map');
    }
  }, [focusResourceId, focusLocationIndex, kb.resources]);

  const baseFiltered = useMemo(() => {
    const byFilters = filterResources(kb.resources, filters, kb);
    if (!activeResourceIds || activeResourceIds.length === 0) {
      return byFilters;
    }
    const idSet = new Set(activeResourceIds);
    return byFilters.filter((r) => idSet.has(r.id));
  }, [kb, filters, activeResourceIds]);

  const orderedEntries = useMemo(() => {
    if (userOrigin) {
      return sortResourcesByDistance(baseFiltered, userOrigin);
    }
    return baseFiltered.map((resource) => ({
      resource,
      distanceKm: null as number | null,
      nearestLocationIndex: firstMappedLocationIndex(resource),
    }));
  }, [baseFiltered, userOrigin]);

  const matchingResources = useMemo(
    () => orderedEntries.map((entry) => entry.resource),
    [orderedEntries],
  );

  // Map and list always share the exact same filtered set (Stage 7 #3, MAP-02)
  const pins = useMemo(() => collectMappedPins(matchingResources), [matchingResources]);

  // Clear selected pin if it is no longer in the filtered set
  useEffect(() => {
    if (selectedPinId && !pins.some((p) => p.pinId === selectedPinId)) {
      setSelectedPinId(null);
    }
  }, [pins, selectedPinId]);

  const selectedResourceId = useMemo(() => {
    if (!selectedPinId) return null;
    const found = pins.find((p) => p.pinId === selectedPinId);
    return found ? found.resource.id : null;
  }, [pins, selectedPinId]);

  const handleSelectPinFromMap = useCallback((pin: MappedPin | null) => {
    setSelectedPinId(pin ? pin.pinId : null);
    if (pin) {
      const node = cardNodeMapRef.current.get(pin.resource.id);
      if (node && typeof node.scrollIntoView === 'function') {
        const reduced =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        node.scrollIntoView({
          behavior: reduced ? 'auto' : 'smooth',
          block: 'nearest',
        });
      }
    }
  }, []);

  const handleSelectResourceOnMap = useCallback((resourceId: string, locationIndex: number) => {
    setSelectedPinId(makePinId(resourceId, locationIndex));
    setMobileView('map');
  }, []);

  const handleNearMe = () => {
    setNearMeNotice(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setNearMeNotice(t(locale, 'places.near_me_unavailable'));
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserOrigin({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setLocating(false);
        setNearMeNotice(null);
      },
      (err) => {
        setLocating(false);
        if (err && err.code === 1) {
          setNearMeNotice(t(locale, 'places.near_me_denied'));
        } else {
          setNearMeNotice(t(locale, 'places.near_me_unavailable'));
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  };

  const hasActiveFilters = Boolean(
    filters.area ||
      filters.topic ||
      filters.pillar ||
      filters.search.trim() ||
      (activeResourceIds && activeResourceIds.length > 0),
  );

  const clearFilters = () => {
    setFilters({ area: '', topic: '', pillar: '', search: '' });
    setActiveResourceIds(null);
    if (typeof window !== 'undefined' && window.location.hash.includes('?')) {
      window.location.hash = '#/places';
    }
  };

  const todayStr = new Date().toISOString().slice(0, 10);

  const handlePrintHandout = () => {
    setHandoutNotice(true);
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const matchLabel =
    matchingResources.length === 1
      ? t(locale, 'places.match_count_one')
      : t(locale, 'places.match_count_many', { count: matchingResources.length });

  const effectiveAreaForNearby: AreaId | null =
    (filters.area || null) ?? profileArea ?? null;

  return (
    <div className="space-y-6" data-testid="places-screen">
      {/* Print-only handout header (Professional view, I11) */}
      <div className="print-only border-b border-[var(--color-border)] pb-4 mb-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="m-0 text-2xl font-bold text-[var(--color-ink)]">
              {t(locale, 'places.handout_title')}
            </h1>
            <p className="mt-1 mb-0 text-sm text-[var(--color-muted)]">
              {t(locale, 'places.handout_prepared', { date: todayStr })} ·{' '}
              {t(locale, 'places.handout_kb_version')}: {kb.meta.version}
            </p>
          </div>
          <div className="text-lg font-bold text-[var(--color-ink)]">StarMate 星伴</div>
        </div>
        <p className="mt-3 mb-0 text-sm text-[var(--color-ink)]">
          {pickFixed(kb, 'handout_disclaimer', locale, { date: todayStr })}
        </p>
      </div>

      {/* Screen page header */}
      <div className="no-print flex flex-wrap items-start justify-between gap-4">
        <div className="sm-prose">
          <h1 className="m-0 text-2xl font-extrabold tracking-tight text-[var(--color-ink)] sm:text-3xl">
            {t(locale, 'places.title')}
          </h1>
          <p className="mt-2 mb-0 text-base text-[var(--color-muted)]">
            {t(locale, 'places.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            aria-live="polite"
            className="sm-chip inline-flex min-h-[44px] items-center bg-[var(--color-confirmed-bg)] px-4 py-2 text-sm font-semibold text-[var(--color-confirmed-text)]"
          >
            {matchLabel}
          </div>

          {isPro && (
            <button
              type="button"
              onClick={handlePrintHandout}
              className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
            >
              <PrinterIcon size={18} />
              <span>{t(locale, 'places.handout_button')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Quiet smile handout confirmation (D5) */}
      {isPro && handoutNotice && (
        <div
          role="status"
          className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-4 py-3 text-sm text-[var(--color-confirmed-text)]"
        >
          <div className="flex items-center gap-2.5">
            <StarCharacter expression="done" size={30} />
            <span className="font-medium">{t(locale, 'places.handout_ready')}</span>
          </div>
          <button
            type="button"
            onClick={() => setHandoutNotice(false)}
            className="sm-btn-secondary cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold"
          >
            {t(locale, 'storage.dismiss')}
          </button>
        </div>
      )}

      {/* Optional banner when filtered to resources from a chat reply */}
      {activeResourceIds && activeResourceIds.length > 0 && (
        <div
          role="status"
          data-testid="places-reply-filter-banner"
          className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-primary)] bg-[var(--color-starmate-bubble)] px-4 py-3 text-sm text-[var(--color-ink)]"
        >
          <span className="font-medium">{t(locale, 'places.map_resources_filter_notice')}</span>
          <button
            type="button"
            onClick={clearFilters}
            className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold"
          >
            {t(locale, 'places.map_show_all_places')}
          </button>
        </div>
      )}

      {/* Filter, search, and Near me controls */}
      <section
        aria-label={t(locale, 'places.title')}
        className="no-print sm-card p-4 sm:p-5"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {/* Name search */}
          <div>
            <label
              htmlFor="places-search"
              className="mb-1.5 block text-sm font-semibold text-[var(--color-ink)]"
            >
              {t(locale, 'places.search_label')}
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-muted)]">
                <SearchIcon size={18} />
              </span>
              <input
                id="places-search"
                type="search"
                value={filters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                placeholder={t(locale, 'places.search_placeholder')}
                className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] py-2 pl-10 pr-3 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
              />
            </div>
          </div>

          {/* Area filter */}
          <div>
            <label
              htmlFor="places-area"
              className="mb-1.5 block text-sm font-semibold text-[var(--color-ink)]"
            >
              {t(locale, 'places.filter_area')}
            </label>
            <select
              id="places-area"
              value={filters.area}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, area: e.target.value as AreaId | '' }))
              }
              className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3 py-2 text-sm text-[var(--color-ink)]"
            >
              <option value="">{t(locale, 'places.filter_area_all')}</option>
              {kb.areas.map((area) => (
                <option key={area.id} value={area.id}>
                  {pick(area.label, locale)}
                </option>
              ))}
            </select>
          </div>

          {/* Topic filter */}
          <div>
            <label
              htmlFor="places-topic"
              className="mb-1.5 block text-sm font-semibold text-[var(--color-ink)]"
            >
              {t(locale, 'places.filter_topic')}
            </label>
            <select
              id="places-topic"
              value={filters.topic}
              onChange={(e) => setFilters((prev) => ({ ...prev, topic: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3 py-2 text-sm text-[var(--color-ink)]"
            >
              <option value="">{t(locale, 'places.filter_topic_all')}</option>
              {kb.topics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {pick(topic.label, locale)}
                </option>
              ))}
            </select>
          </div>

          {/* Pillar filter */}
          <div>
            <label
              htmlFor="places-pillar"
              className="mb-1.5 block text-sm font-semibold text-[var(--color-ink)]"
            >
              {t(locale, 'places.filter_pillar')}
            </label>
            <select
              id="places-pillar"
              value={filters.pillar}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, pillar: e.target.value as Pillar | '' }))
              }
              className="min-h-[44px] w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3 py-2 text-sm text-[var(--color-ink)]"
            >
              <option value="">{t(locale, 'places.filter_pillar_all')}</option>
              {kb.pillars.map((pillar) => (
                <option key={pillar.id} value={pillar.id}>
                  {pick(pillar.label, locale)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Near me button (computes distance solely in browser, MAP-04 & MAP-07) */}
            <button
              type="button"
              data-testid="places-near-me-btn"
              disabled={locating}
              onClick={handleNearMe}
              className={`sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60 ${
                userOrigin ? 'sm-btn-primary' : 'sm-btn-secondary'
              }`}
            >
              <LocateIcon size={16} />
              <span>
                {locating
                  ? t(locale, 'places.near_me_locating')
                  : userOrigin
                    ? t(locale, 'places.near_me_active')
                    : t(locale, 'places.near_me')}
              </span>
            </button>

            {userOrigin && (
              <button
                type="button"
                data-testid="places-near-me-clear"
                onClick={() => setUserOrigin(null)}
                className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
              >
                <XIcon size={14} />
                <span>{t(locale, 'places.near_me_clear')}</span>
              </button>
            )}

            <span className="text-sm text-[var(--color-muted)]">
              {matchLabel} ({t(locale, 'places.total_note', { total: kb.resources.length })})
            </span>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm font-semibold"
            >
              <XIcon size={15} />
              <span>{t(locale, 'places.clear_filters')}</span>
            </button>
          )}
        </div>

        {/* Calm one-line Near me fallback notice when geolocation is refused or unavailable */}
        {nearMeNotice && (
          <div
            role="status"
            data-testid="places-near-me-notice"
            className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2.5 text-sm text-[var(--color-confirm-needed-text)]"
          >
            <div className="flex items-start gap-2">
              <InfoIcon size={17} className="mt-0.5 shrink-0" />
              <span>{nearMeNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setNearMeNotice(null)}
              aria-label={t(locale, 'storage.dismiss')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-current hover:underline"
            >
              <XIcon size={16} />
            </button>
          </div>
        )}
      </section>

      {/* Phone/tablet List / Map switch (<lg:) */}
      <div
        role="tablist"
        aria-label={t(locale, 'places.title')}
        className="no-print flex items-center gap-2 rounded-2xl border border-[var(--color-border)] bg-[var(--color-card)] p-1.5 lg:hidden"
        data-testid="places-mobile-switch"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'list'}
          data-testid="places-view-list-btn"
          onClick={() => setMobileView('list')}
          className={`sm-transition flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ${
            mobileView === 'list'
              ? 'bg-[var(--color-primary)] text-[var(--color-card)]'
              : 'bg-transparent text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
          }`}
        >
          <ListIcon size={17} />
          <span>{t(locale, 'places.view_list')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'map'}
          data-testid="places-view-map-btn"
          onClick={() => setMobileView('map')}
          className={`sm-transition flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ${
            mobileView === 'map'
              ? 'bg-[var(--color-primary)] text-[var(--color-card)]'
              : 'bg-transparent text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
          }`}
        >
          <MapIcon size={17} />
          <span>
            {t(locale, 'places.view_map')} ({pins.length})
          </span>
        </button>
      </div>

      {/* Collapsible glossary tray (D7: glossary chips explain abbreviations in place) */}
      <details className="no-print group sm-card px-4 py-3 sm:px-5">
        <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-[var(--color-ink)]">
          <span className="inline-flex items-center gap-2">
            <BookOpenIcon size={18} />
            <span>{t(locale, 'places.glossary_toggle')}</span>
            <span className="sm-chip bg-[var(--color-starmate-bubble)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-primary)]">
              {kb.glossary.length}
            </span>
          </span>
          <ChevronDownIcon
            size={18}
            className="sm-transition group-open:rotate-180 text-[var(--color-muted)]"
          />
        </summary>
        <p className="mt-2 mb-3 text-sm text-[var(--color-muted)]">
          {t(locale, 'places.glossary_intro')}
        </p>
        <div className="flex flex-wrap gap-2 pb-1">
          {kb.glossary.map((entry) => (
            <GlossaryChip key={entry.term} entry={entry} kb={kb} locale={locale} role={role} />
          ))}
        </div>
      </details>

      {/* Main split workspace: Map beside List on wide screens (lg:), List/Map toggle on phones */}
      {matchingResources.length === 0 ? (
        <div className="sm-card flex flex-col items-center px-6 py-12 text-center">
          <StarCharacter expression="hello" size={60} />
          <h2 className="mt-4 mb-0 text-xl font-bold text-[var(--color-ink)]">
            {t(locale, 'places.empty_title')}
          </h2>
          <p className="sm-prose mt-2 mb-0 text-base text-[var(--color-muted)]">
            {t(locale, 'places.empty_message')}
          </p>
          <button
            type="button"
            onClick={clearFilters}
            className="sm-btn-primary sm-transition mt-5 cursor-pointer rounded-xl px-5 py-2.5 text-sm font-semibold"
          >
            {t(locale, 'places.clear_filters')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Interactive Map column (sticky right on desktop, toggled on phone) */}
          <div
            className={`no-print lg:order-2 lg:col-span-5 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:pr-1 ${
              mobileView === 'map' ? 'block' : 'hidden lg:block'
            }`}
          >
            <PlacesMap
              pins={pins}
              selectedPinId={selectedPinId}
              onSelectPin={handleSelectPinFromMap}
              userOrigin={userOrigin}
              kb={kb}
              locale={locale}
              role={role}
              visible={mobileView === 'map'}
              skipListTargetId="places-list"
            />
          </div>

          {/* Checked Resource List column */}
          <div
            id="places-list"
            className={`lg:order-1 lg:col-span-7 ${
              mobileView === 'list' ? 'block' : 'hidden lg:block'
            }`}
          >
            <div className="grid grid-cols-1 gap-4">
              {orderedEntries.map((entry) => (
                <ObservableResourceCard
                  key={entry.resource.id}
                  resource={entry.resource}
                  kb={kb}
                  locale={locale}
                  role={role}
                  distanceKm={entry.distanceKm}
                  isSelectedOnMap={selectedResourceId === entry.resource.id}
                  onSelectOnMap={handleSelectResourceOnMap}
                  cardRef={(el) => {
                    if (el) {
                      cardNodeMapRef.current.set(entry.resource.id, el);
                    } else {
                      cardNodeMapRef.current.delete(entry.resource.id);
                    }
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Separate Google Maps nearby lane (rendered ONLY when NEARBY_ENABLED is true) */}
      {nearbyEnabled && (
        <NearbyPanel
          kb={kb}
          locale={locale}
          role={role}
          activeArea={effectiveAreaForNearby}
        />
      )}
    </div>
  );
};

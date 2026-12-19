import type * as LeafletNS from 'leaflet';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  OSM_ATTRIBUTION_TEXT,
  OSM_COPYRIGHT_URL,
  OSM_TILE_URL,
} from '../../client/config';
import { t } from '../../i18n';
import { GeoPoint, MappedPin } from '../../shared/map';
import { KnowledgeBase, Locale, pick, Pillar, Role } from '../../shared/types';
import { InfoIcon } from '../Icons';
import { MapPinPopupCard } from './MapPinPopupCard';

export interface PlacesMapProps {
  pins: readonly MappedPin[];
  selectedPinId: string | null;
  onSelectPin: (pin: MappedPin | null) => void;
  userOrigin?: GeoPoint | null;
  kb: KnowledgeBase;
  locale: Locale;
  role: Role;
  visible?: boolean;
  skipListTargetId?: string;
}

interface PillarVisual {
  pillar: Pillar;
  letter: string;
  shape: 'circle' | 'square' | 'diamond' | 'shield';
  fill: string;
}

/**
 * Distinct shape + letter + palette token per pillar so pins never rely on color alone.
 * All colors are drawn strictly from the I2 palette tokens.
 */
export const PILLAR_PIN_VISUALS: Readonly<Record<Pillar, PillarVisual>> = {
  training: {
    pillar: 'training',
    letter: 'T',
    shape: 'circle',
    fill: '#2F5DA8',
  },
  recreation: {
    pillar: 'recreation',
    letter: 'R',
    shape: 'square',
    fill: '#14503D',
  },
  career: {
    pillar: 'career',
    letter: 'C',
    shape: 'diamond',
    fill: '#6B4E00',
  },
  foundation: {
    pillar: 'foundation',
    letter: 'F',
    shape: 'shield',
    fill: '#1F2A44',
  },
};

export function renderPillarPinSvgMarkup(
  pillar: Pillar,
  selected: boolean,
  size = 34,
): string {
  const visual = PILLAR_PIN_VISUALS[pillar];
  const halo = selected
    ? `<circle cx="20" cy="20" r="18" fill="none" stroke="#FFC83D" stroke-width="3.5" />`
    : '';
  let shapeMarkup = '';
  if (visual.shape === 'circle') {
    shapeMarkup = `<circle cx="20" cy="20" r="13.5" fill="${visual.fill}" stroke="#FFFFFF" stroke-width="2.4" />`;
  } else if (visual.shape === 'square') {
    shapeMarkup = `<rect x="7" y="7" width="26" height="26" rx="6" fill="${visual.fill}" stroke="#FFFFFF" stroke-width="2.4" />`;
  } else if (visual.shape === 'diamond') {
    shapeMarkup = `<polygon points="20,4.5 35.5,20 20,35.5 4.5,20" fill="${visual.fill}" stroke="#FFFFFF" stroke-width="2.4" stroke-linejoin="round" />`;
  } else {
    shapeMarkup = `<path d="M20 5 L33 10.5 V20.5 C33 27.2 27.5 32.5 20 35.5 C12.5 32.5 7 27.2 7 20.5 V10.5 Z" fill="${visual.fill}" stroke="#FFFFFF" stroke-width="2.4" stroke-linejoin="round" />`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">${halo}${shapeMarkup}<text x="20" y="25" text-anchor="middle" fill="#FFFFFF" font-family="system-ui, sans-serif" font-size="14" font-weight="700">${visual.letter}</text></svg>`;
}

function createLeafletPinIcon(
  L: typeof LeafletNS,
  pillar: Pillar,
  selected: boolean,
): LeafletNS.DivIcon {
  const size = selected ? 40 : 34;
  return L.divIcon({
    className: 'sm-leaflet-pin-icon',
    html: renderPillarPinSvgMarkup(pillar, selected, size),
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const DEFAULT_CENTER: [number, number] = [40.75, -73.92];
const DEFAULT_ZOOM = 10;

export const PlacesMap: React.FC<PlacesMapProps> = ({
  pins,
  selectedPinId,
  onSelectPin,
  userOrigin = null,
  kb,
  locale,
  role,
  visible = true,
  skipListTargetId = 'places-list',
}) => {
  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<typeof LeafletNS | null>(null);
  const mapRef = useRef<LeafletNS.Map | null>(null);
  const markersLayerRef = useRef<LeafletNS.LayerGroup | null>(null);
  const originMarkerRef = useRef<LeafletNS.CircleMarker | null>(null);
  const lastPinSignatureRef = useRef<string>('');
  const [mapReady, setMapReady] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [wheelZoomEnabled, setWheelZoomEnabled] = useState(false);

  const selectedPin = useMemo(
    () => (selectedPinId ? pins.find((p) => p.pinId === selectedPinId) ?? null : null),
    [pins, selectedPinId],
  );

  // Initialize Leaflet map once on mount (browser only; keeps SSR / Node tests safe)
  useEffect(() => {
    const container = mapHostRef.current;
    if (!container || mapRef.current) return;

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;

    void import('leaflet').then((mod) => {
      if (cancelled || !mapHostRef.current || mapRef.current) return;
      const L = (mod.default ?? mod) as typeof LeafletNS;
      leafletRef.current = L;

      const map = L.map(mapHostRef.current, {
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        zoomControl: true,
        attributionControl: false,
        scrollWheelZoom: false,
        zoomAnimation: false,
      });

      map.on('click', () => {
        map.scrollWheelZoom.enable();
        setWheelZoomEnabled(true);
      });

      map.on('mouseout', () => {
        map.scrollWheelZoom.disable();
        setWheelZoomEnabled(false);
      });

      const tiles = L.tileLayer(OSM_TILE_URL, {
        maxZoom: 19,
      });

      tiles.on('tileload', () => {
        setTileError(false);
      });

      tiles.on('tileerror', () => {
        setTileError(true);
      });

      tiles.addTo(map);
      const layerGroup = L.layerGroup().addTo(map);

      mapRef.current = map;
      markersLayerRef.current = layerGroup;

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          map.invalidateSize({ animate: false });
        });
        resizeObserver.observe(mapHostRef.current);
      }

      setMapReady(true);
    });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (mapRef.current) {
        mapRef.current.stop();
        mapRef.current.remove();
        mapRef.current = null;
      }
      markersLayerRef.current = null;
      originMarkerRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Re-measure Leaflet when switching from List to Map on small screens or pins return
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !visible) return;
    const timer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [mapReady, visible, pins.length]);

  // Sync markers with the exact filtered pin list
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!L || !map || !layer || !mapReady) return;

    layer.clearLayers();

    for (const pin of pins) {
      const isSelected = pin.pinId === selectedPinId;
      const marker = L.marker([pin.location.lat, pin.location.lng], {
        icon: createLeafletPinIcon(L, pin.primaryPillar, isSelected),
        title: `${pin.resource.name} — ${pin.location.label}`,
        alt: `${pin.resource.name} (${pin.location.label})`,
        zIndexOffset: isSelected ? 1000 : 0,
        keyboard: true,
      });

      marker.on('click', () => {
        onSelectPin(pin);
      });

      marker.addTo(layer);
    }

    // Fit map bounds only when the filtered pin set itself changes
    const signature = pins.map((p) => p.pinId).join('|');
    if (signature !== lastPinSignatureRef.current) {
      lastPinSignatureRef.current = signature;
      if (pins.length === 1) {
        map.setView([pins[0].location.lat, pins[0].location.lng], 13, {
          animate: !prefersReducedMotion(),
        });
      } else if (pins.length > 1) {
        const bounds = L.latLngBounds(
          pins.map((p) => [p.location.lat, p.location.lng] as [number, number]),
        );
        map.fitBounds(bounds, {
          padding: [36, 36],
          maxZoom: 13,
          animate: !prefersReducedMotion(),
        });
      }
    }
  }, [mapReady, pins, selectedPinId, onSelectPin]);

  // Center map smoothly and bring the pin detail card into view when a specific pin is selected
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !selectedPin) return;
    const targetZoom = Math.max(map.getZoom(), 13);
    map.setView([selectedPin.location.lat, selectedPin.location.lng], targetZoom, {
      animate: !prefersReducedMotion(),
    });
  }, [mapReady, selectedPin]);

  useEffect(() => {
    if (!selectedPin) return;
    const frame = window.requestAnimationFrame(() => {
      popupRef.current?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'nearest',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedPin?.pinId]);

  // Optional subtle browser-only user location dot (never sent to server)
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map || !mapReady) return;
    if (originMarkerRef.current) {
      originMarkerRef.current.remove();
      originMarkerRef.current = null;
    }
    if (userOrigin) {
      const marker = L.circleMarker([userOrigin.lat, userOrigin.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#2F5DA8',
        fillOpacity: 1,
      });
      marker.addTo(map);
      originMarkerRef.current = marker;
    }
  }, [mapReady, userOrigin]);

  const pinCountLabel =
    pins.length === 1
      ? t(locale, 'places.map_pins_shown_one')
      : t(locale, 'places.map_pins_shown_many', { count: pins.length });

  return (
    <div className="space-y-3" data-testid="places-map-panel">
      {/* Keyboard & screen-reader skip link that passes the map straight to the list */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-[var(--color-muted)]" data-testid="map-pin-count">
          {pinCountLabel}
        </span>
        <a
          href={`#${skipListTargetId}`}
          data-testid="map-skip-to-list"
          className="font-semibold text-[var(--color-primary)] underline underline-offset-2 hover:text-[var(--color-primary-pressed)]"
        >
          {t(locale, 'places.map_skip_to_list')}
        </a>
      </div>

      {/* Pillar pin legend: shape + letter + label */}
      <div
        aria-label={t(locale, 'places.map_legend_label')}
        className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-2 text-xs text-[var(--color-ink)]"
      >
        {(['training', 'recreation', 'career', 'foundation'] as Pillar[]).map((pillar) => {
          const pObj = kb.pillars.find((p) => p.id === pillar);
          const label = pObj ? pick(pObj.label, locale) : pillar;
          const visual = PILLAR_PIN_VISUALS[pillar];
          return (
            <span key={pillar} className="inline-flex items-center gap-1.5 font-medium">
              <svg
                width="20"
                height="20"
                viewBox="0 0 40 40"
                aria-hidden="true"
                className="shrink-0"
              >
                {visual.shape === 'circle' && (
                  <circle cx="20" cy="20" r="13.5" fill={visual.fill} stroke="#FFFFFF" strokeWidth="2.4" />
                )}
                {visual.shape === 'square' && (
                  <rect x="7" y="7" width="26" height="26" rx="6" fill={visual.fill} stroke="#FFFFFF" strokeWidth="2.4" />
                )}
                {visual.shape === 'diamond' && (
                  <polygon
                    points="20,4.5 35.5,20 20,35.5 4.5,20"
                    fill={visual.fill}
                    stroke="#FFFFFF"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                  />
                )}
                {visual.shape === 'shield' && (
                  <path
                    d="M20 5 L33 10.5 V20.5 C33 27.2 27.5 32.5 20 35.5 C12.5 32.5 7 27.2 7 20.5 V10.5 Z"
                    fill={visual.fill}
                    stroke="#FFFFFF"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                  />
                )}
                <text
                  x="20"
                  y="25"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontFamily="system-ui, sans-serif"
                  fontSize="14"
                  fontWeight="700"
                >
                  {visual.letter}
                </text>
              </svg>
              <span>{label}</span>
            </span>
          );
        })}
      </div>

      {/* Tile error calm one-line fallback notice (MAP-05) */}
      {tileError && (
        <div
          role="status"
          data-testid="map-tile-error-notice"
          className="flex items-start gap-2 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-confirm-needed-text)]"
        >
          <InfoIcon size={17} className="mt-0.5 shrink-0" />
          <span>{t(locale, 'places.map_tiles_unavailable')}</span>
        </div>
      )}

      {/* Map canvas */}
      <section
        role="region"
        aria-label={t(locale, 'places.map_region_label')}
        data-testid="places-map-region"
        data-wheel-zoom-active={wheelZoomEnabled ? 'true' : 'false'}
        className="sm-map-container overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-card)]"
      >
        <div className="relative">
          <div
            ref={mapHostRef}
            data-testid="leaflet-map-canvas"
            className={
              pins.length === 0
                ? 'hidden'
                : 'h-[320px] w-full sm:h-[360px] lg:h-[390px]'
            }
          />
          {pins.length === 0 && (
            <div className="flex min-h-[260px] flex-col items-center justify-center bg-[var(--color-starmate-bubble)] px-6 py-10 text-center">
              <p className="sm-prose m-0 text-sm font-medium text-[var(--color-ink)]">
                {t(locale, 'places.map_no_pins')}
              </p>
            </div>
          )}
        </div>

        {/* Always-visible OpenStreetMap attribution footer at every viewport size (MAP-06) */}
        <div
          data-testid="osm-attribution-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs text-[var(--color-muted)]"
        >
          <a
            href={OSM_COPYRIGHT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--color-primary)] underline underline-offset-2"
          >
            {OSM_ATTRIBUTION_TEXT}
          </a>
          <span className="text-[var(--color-muted)]">
            {t(locale, 'places.map_wheel_hint')}
          </span>
        </div>
      </section>

      {/* Compact checked card popup for the active pin (MAP-08) */}
      {selectedPin && (
        <div ref={popupRef} data-testid="map-active-popup" className="scroll-mt-4">
          <MapPinPopupCard
            pin={selectedPin}
            kb={kb}
            locale={locale}
            role={role}
            onClose={() => onSelectPin(null)}
          />
        </div>
      )}
    </div>
  );
};

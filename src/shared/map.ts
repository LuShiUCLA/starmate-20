import { servesArea } from './kbUtils.ts';
import {
  type AreaId,
  type KnowledgeBase,
  type Pillar,
  type Resource,
  type ResourceLocation,
} from './types.ts';

export const EARTH_RADIUS_KM = 6371.0088;
export const KM_TO_MILES = 0.621371192237334;

export interface GeoPoint {
  lat: number;
  lng: number;
}

/**
 * Great-circle distance in kilometers using the haversine formula
 * with mean Earth radius 6371.0088 km (Section F11 / MAP-01).
 */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const clamped = Math.min(1, Math.max(0, h));
  const c = 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
  return EARTH_RADIUS_KM * c;
}

export function kmToMiles(km: number): number {
  return km * KM_TO_MILES;
}

export function formatMiles(km: number): string {
  const miles = kmToMiles(km);
  if (miles < 0.1) return '0.1';
  if (miles < 10) return miles.toFixed(1);
  return String(Math.round(miles));
}

export interface MappedResourceLocation extends ResourceLocation {
  lat: number;
  lng: number;
}

export interface MappedPin {
  pinId: string;
  resource: Resource;
  locationIndex: number;
  location: MappedResourceLocation;
  primaryPillar: Pillar;
}

export function makePinId(resourceId: string, locationIndex: number): string {
  return `${resourceId}#${locationIndex}`;
}

export function isMappedLocation(
  loc: ResourceLocation,
): loc is MappedResourceLocation {
  return (
    typeof loc.lat === 'number' &&
    Number.isFinite(loc.lat) &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lng)
  );
}

export function hasMappedLocation(resource: Resource): boolean {
  return resource.locations.some(isMappedLocation);
}

export function firstMappedLocationIndex(resource: Resource): number | null {
  const idx = resource.locations.findIndex(isMappedLocation);
  return idx >= 0 ? idx : null;
}

export function primaryPillarForResource(resource: Resource): Pillar {
  if (resource.pillars.includes('training')) return 'training';
  if (resource.pillars.includes('recreation')) return 'recreation';
  if (resource.pillars.includes('career')) return 'career';
  return resource.pillars[0] ?? 'foundation';
}

/**
 * Collects one map pin per mapped KB location (lat !== null && lng !== null).
 * Coordinates come solely from the knowledge base; never geocoded at runtime.
 */
export function collectMappedPins(resources: readonly Resource[]): MappedPin[] {
  const pins: MappedPin[] = [];
  for (const resource of resources) {
    const primaryPillar = primaryPillarForResource(resource);
    resource.locations.forEach((loc, idx) => {
      if (isMappedLocation(loc)) {
        pins.push({
          pinId: makePinId(resource.id, idx),
          resource,
          locationIndex: idx,
          location: loc,
          primaryPillar,
        });
      }
    });
  }
  return pins;
}

/**
 * Computes the arithmetic mean of mapped KB coordinates in the chosen area
 * (or all mapped KB coordinates if no area is chosen or the area has no local pins).
 */
export function computeAreaCenter(
  kb: KnowledgeBase,
  area: AreaId | null,
): GeoPoint {
  const allPoints: GeoPoint[] = [];
  const exactAreaPoints: GeoPoint[] = [];
  const servedAreaPoints: GeoPoint[] = [];

  for (const resource of kb.resources) {
    const exactArea = area ? resource.areas.includes(area) : false;
    const serves = area ? servesArea(resource, area, kb) : false;
    for (const loc of resource.locations) {
      if (!isMappedLocation(loc)) continue;
      const pt = { lat: loc.lat, lng: loc.lng };
      allPoints.push(pt);
      if (area) {
        if (exactArea) {
          exactAreaPoints.push(pt);
        }
        if (serves) {
          servedAreaPoints.push(pt);
        }
      }
    }
  }

  const chosen =
    exactAreaPoints.length > 0
      ? exactAreaPoints
      : servedAreaPoints.length > 0
        ? servedAreaPoints
        : allPoints;

  if (chosen.length === 0) {
    // Greater NY fallback (only reachable on an empty synthetic KB)
    return { lat: 40.7128, lng: -74.006 };
  }

  let sumLat = 0;
  let sumLng = 0;
  for (const pt of chosen) {
    sumLat += pt.lat;
    sumLng += pt.lng;
  }
  return {
    lat: sumLat / chosen.length,
    lng: sumLng / chosen.length,
  };
}

export interface ResourceWithDistance {
  resource: Resource;
  distanceKm: number | null;
  nearestLocationIndex: number | null;
}

/**
 * Sorts resources by nearest mapped location to `origin` in the browser.
 * Unmapped resources remain in the list at the end in their original order.
 */
export function sortResourcesByDistance(
  resources: readonly Resource[],
  origin: GeoPoint,
): ResourceWithDistance[] {
  const enriched: Array<ResourceWithDistance & { originalIndex: number }> = resources.map(
    (resource, originalIndex) => {
      let bestDist: number | null = null;
      let bestIdx: number | null = null;
      resource.locations.forEach((loc, idx) => {
        if (!isMappedLocation(loc)) return;
        const d = distanceKm(origin, { lat: loc.lat, lng: loc.lng });
        if (bestDist === null || d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      });
      return {
        resource,
        distanceKm: bestDist,
        nearestLocationIndex: bestIdx,
        originalIndex,
      };
    },
  );

  enriched.sort((a, b) => {
    if (a.distanceKm !== null && b.distanceKm !== null) {
      if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
      return a.originalIndex - b.originalIndex;
    }
    if (a.distanceKm !== null) return -1;
    if (b.distanceKm !== null) return 1;
    return a.originalIndex - b.originalIndex;
  });

  return enriched.map(({ resource, distanceKm: d, nearestLocationIndex }) => ({
    resource,
    distanceKm: d,
    nearestLocationIndex,
  }));
}

export function buildShowOnMapHref(
  resourceId: string,
  locationIndex?: number,
): string {
  const params = new URLSearchParams();
  params.set('focus', resourceId);
  if (typeof locationIndex === 'number' && Number.isInteger(locationIndex) && locationIndex >= 0) {
    params.set('loc', String(locationIndex));
  }
  return `#/places?${params.toString()}`;
}

export function buildMapResourcesHref(resourceIds: readonly string[]): string {
  const unique = Array.from(new Set(resourceIds.filter((id) => id.trim().length > 0)));
  if (unique.length === 0) return '#/places';
  const params = new URLSearchParams();
  params.set('resources', unique.join(','));
  return `#/places?${params.toString()}`;
}

export interface PlacesHashParams {
  focus: string | null;
  loc: number | null;
  resources: string[] | null;
}

export function parsePlacesHashParams(queryPart?: string): PlacesHashParams {
  if (!queryPart) {
    return { focus: null, loc: null, resources: null };
  }
  const qIdx = queryPart.indexOf('?');
  const cleaned = qIdx >= 0 ? queryPart.slice(qIdx + 1) : queryPart;
  const params = new URLSearchParams(cleaned);
  const focus = params.get('focus')?.trim() || null;
  const rawLoc = params.get('loc');
  const parsedLoc =
    rawLoc !== null && /^\d+$/.test(rawLoc) ? Number.parseInt(rawLoc, 10) : null;
  const rawResources = params.get('resources');
  const resources = rawResources
    ? rawResources
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    : null;
  return {
    focus,
    loc: parsedLoc,
    resources: resources && resources.length > 0 ? resources : null,
  };
}

/**
 * Builds the English fallback query string for Google Maps search link when
 * a nearby result is withheld (category English label + area English label,
 * or the user's question when no category is chosen).
 */
export function buildNearbyFallbackQuery(
  kb: KnowledgeBase,
  params: {
    categoryId?: string | null;
    question?: string | null;
    area?: AreaId | null;
  },
): string {
  const areaObj = params.area
    ? kb.areas.find((a) => a.id === params.area)
    : undefined;
  const areaEn = areaObj ? areaObj.label.en : 'New York';

  if (params.categoryId) {
    const cat = kb.nearby_categories.find((c) => c.id === params.categoryId);
    if (cat) {
      return `${cat.label.en} near ${areaEn}, NY`;
    }
  }

  const trimmedQuestion = params.question?.trim() ?? '';
  if (trimmedQuestion.length > 0) {
    return areaObj ? `${trimmedQuestion} ${areaEn} NY` : trimmedQuestion;
  }

  return `community resources near ${areaEn}, NY`;
}

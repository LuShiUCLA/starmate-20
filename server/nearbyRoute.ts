import { NEARBY_ENABLED } from './config.ts';
import { callNearbyInteraction } from './gemini.ts';
import { NEARBY_MAPS_INSTRUCTIONS } from './prompts.ts';
import { utf8ByteOffsetToCharIndex } from './searchRoute.ts';
import { buildNearbyFallbackQuery, computeAreaCenter } from '../src/shared/map.ts';
import { citationCoverage } from '../src/shared/numbers.ts';
import {
  type KnowledgeBase,
  type Locale,
  mapsQueryLink,
  type NearbyPlace,
  type NearbyRequestBody,
  type NearbyResult,
} from '../src/shared/types.ts';

/**
 * Stateless Google Maps nearby route handler (Section F5, F11, Z5, Stage 7 #9-#11).
 * Per Grounding with Google Maps terms:
 * - Never caches or stores any Google Maps result on the server.
 * - Never fetches or scrapes any cited URL.
 * - Never edits, shortens, translates, reorders, or merges returned answer text.
 */

export type NearbyModelCaller = (params: {
  systemInstruction: string;
  input: string;
  latitude: number;
  longitude: number;
}) => Promise<unknown>;

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatNearbyInput(
  kb: KnowledgeBase,
  body: NearbyRequestBody,
): { input: string; fallbackQuery: string } {
  const fallbackQuery = buildNearbyFallbackQuery(kb, {
    categoryId: body.categoryId,
    question: body.question,
    area: body.area,
  });

  const areaObj = body.area ? kb.areas.find((a) => a.id === body.area) : undefined;
  const areaLine = areaObj
    ? `Area in Greater New York: ${areaObj.label.en}, NY`
    : 'Region: Greater New York, NY';

  if (body.categoryId) {
    const cat = kb.nearby_categories.find((c) => c.id === body.categoryId);
    if (cat) {
      return {
        input: `${areaLine}\nFind nearby places matching: ${cat.label.en}\nAnswer in English.`,
        fallbackQuery,
      };
    }
  }

  const question = (body.question ?? '').trim();
  return {
    input: `${areaLine}\nUser request: ${question}\nAnswer in English.`,
    fallbackQuery,
  };
}

interface RawPlaceAnnotation {
  type?: string;
  start_index?: number;
  end_index?: number;
  name?: string;
  place_id?: string;
  url?: string;
}

interface RawContentPart {
  type?: string;
  text?: string;
  annotations?: RawPlaceAnnotation[];
}

interface RawMapsPlace {
  name?: string;
  place_id?: string;
  url?: string;
}

interface RawInteractionStep {
  type?: string;
  content?: RawContentPart[];
  result?: unknown;
}

interface RawNearbyInteraction {
  output_text?: string;
  steps?: RawInteractionStep[];
}

/**
 * Extracts exact text and place_citation spans from an Interactions API response
 * with the google_maps tool enabled. Leaves answer text completely unedited.
 */
export function extractNearbyInteraction(rawInteraction: unknown): {
  text: string;
  places: NearbyPlace[];
} {
  const interaction = (rawInteraction ?? {}) as RawNearbyInteraction;
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];

  const placeById = new Map<string, RawMapsPlace>();
  const placeByName = new Map<string, RawMapsPlace>();

  for (const step of steps) {
    if (step.type === 'google_maps_result' && step.result !== undefined) {
      const resultItems = Array.isArray(step.result) ? step.result : [step.result];
      for (const item of resultItems) {
        if (!item || typeof item !== 'object') continue;
        const placesList = (item as { places?: unknown }).places;
        if (!Array.isArray(placesList)) continue;
        for (const p of placesList) {
          if (!p || typeof p !== 'object') continue;
          const place = p as RawMapsPlace;
          if (typeof place.place_id === 'string' && place.place_id.trim()) {
            placeById.set(place.place_id.trim(), place);
          }
          if (typeof place.name === 'string' && place.name.trim()) {
            placeByName.set(place.name.trim().toLowerCase(), place);
          }
        }
      }
    }
  }

  let text = '';
  const places: NearbyPlace[] = [];

  for (const step of steps) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part.type === 'text' && typeof part.text === 'string') {
          const baseCharOffset = text.length;
          const partText = part.text;
          text += partText;

          if (Array.isArray(part.annotations)) {
            for (const anno of part.annotations) {
              if (anno.type !== 'place_citation') continue;

              const lookupById =
                typeof anno.place_id === 'string'
                  ? placeById.get(anno.place_id.trim())
                  : undefined;
              const lookupByName =
                typeof anno.name === 'string'
                  ? placeByName.get(anno.name.trim().toLowerCase())
                  : undefined;
              const matched = lookupById ?? lookupByName;

              const resolvedUrl =
                (typeof anno.url === 'string' && anno.url.trim()) ||
                (typeof matched?.url === 'string' && matched.url.trim()) ||
                '';
              const resolvedName =
                (typeof anno.name === 'string' && anno.name.trim()) ||
                (typeof matched?.name === 'string' && matched.name.trim()) ||
                '';

              if (!resolvedUrl || !isSafeHttpUrl(resolvedUrl) || !resolvedName) {
                continue;
              }

              const rawStart = typeof anno.start_index === 'number' ? anno.start_index : 0;
              const rawEnd =
                typeof anno.end_index === 'number'
                  ? anno.end_index
                  : Buffer.byteLength(partText, 'utf8');

              const localStart = utf8ByteOffsetToCharIndex(partText, rawStart);
              const localEnd = utf8ByteOffsetToCharIndex(partText, rawEnd);

              if (localEnd > localStart) {
                places.push({
                  start: baseCharOffset + localStart,
                  end: baseCharOffset + localEnd,
                  name: resolvedName,
                  url: resolvedUrl,
                });
              }
            }
          }
        }
      }
    }
  }

  if (text.length === 0 && typeof interaction.output_text === 'string') {
    text = interaction.output_text;
  }

  return { text, places };
}

/**
 * Decides between "shown" and "withheld" per Rule Zero Z5 and Stage 7 #9.
 * Runs citationCoverage on the English answer with its place citations.
 */
export function runNearbyPipeline(
  rawInteraction: unknown,
  locale: Locale,
  fallbackQueryLink: string,
  now: Date = new Date(),
): NearbyResult {
  const readAt = now.toISOString();
  const { text, places } = extractNearbyInteraction(rawInteraction);

  const hasText = text.trim().length > 0;
  const hasPlaces = places.length > 0;

  if (hasText && hasPlaces) {
    // Google Maps tool answers in English
    const coverage = citationCoverage(text, places, 'en');
    if (coverage.ok) {
      return {
        kind: 'shown',
        locale,
        text,
        places,
        readAt,
      };
    }
  }

  return {
    kind: 'withheld',
    locale,
    queryLink: fallbackQueryLink,
    readAt,
  };
}

export interface HandleNearbyDeps {
  modelCaller?: NearbyModelCaller;
  now?: Date;
  maxRetries?: number;
  nearbyEnabled?: boolean;
  throwOnModelError?: boolean;
}

export async function handleNearbyRequest(
  body: NearbyRequestBody,
  kb: KnowledgeBase,
  deps: HandleNearbyDeps = {},
): Promise<NearbyResult> {
  const enabled = deps.nearbyEnabled ?? NEARBY_ENABLED;
  if (!enabled) {
    return {
      kind: 'unavailable',
      locale: body.locale,
    };
  }

  const now = deps.now ?? new Date();
  const useCoords =
    body.useUserLocation === true &&
    typeof body.lat === 'number' &&
    Number.isFinite(body.lat) &&
    typeof body.lng === 'number' &&
    Number.isFinite(body.lng);

  const center = useCoords
    ? { lat: body.lat as number, lng: body.lng as number }
    : computeAreaCenter(kb, body.area ?? null);

  const { input, fallbackQuery } = formatNearbyInput(kb, body);
  const fallbackQueryLink = mapsQueryLink(fallbackQuery);

  const modelCaller: NearbyModelCaller =
    deps.modelCaller ??
    ((params) =>
      callNearbyInteraction({
        systemInstruction: params.systemInstruction,
        input: params.input,
        latitude: params.latitude,
        longitude: params.longitude,
        maxRetries: deps.maxRetries,
      }));

  try {
    const rawInteraction = await modelCaller({
      systemInstruction: NEARBY_MAPS_INSTRUCTIONS,
      input,
      latitude: center.lat,
      longitude: center.lng,
    });
    return runNearbyPipeline(rawInteraction, body.locale, fallbackQueryLink, now);
  } catch (err) {
    if (deps.throwOnModelError) {
      throw err;
    }
    return {
      kind: 'unavailable',
      locale: body.locale,
      queryLink: fallbackQueryLink,
    };
  }
}

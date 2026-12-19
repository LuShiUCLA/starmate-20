import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { loadKbFromDisk } from '../server/kb';
import {
  extractNearbyInteraction,
  formatNearbyInput,
  handleNearbyRequest,
  runNearbyPipeline,
} from '../server/nearbyRoute';
import {
  buildMapResourcesHref,
  buildNearbyFallbackQuery,
  buildShowOnMapHref,
  collectMappedPins,
  computeAreaCenter,
  distanceKm,
  formatMiles,
  kmToMiles,
  parsePlacesHashParams,
  sortResourcesByDistance,
} from '../src/shared/map';
import {
  checkMap01,
  checkMap02,
  checkMap03,
  checkMap04,
  checkMap05,
  checkMap06,
  checkMap07,
  checkMap08,
  checkMap09,
  checkNearby02,
  checkNearby03,
  checkNearby04,
  checkNearby05,
  checkNearby06,
  checkNearby07,
  runAllBuildChecks,
} from './buildChecks';

const loaded = loadKbFromDisk();
const kb = loaded.kb;

describe('Stage 7 — Map math, deep links, metadata, and Google Maps nearby lane', () => {
  it('metadata.json restores geolocation permission for Stage 7 (Dec 15, 2026 decision)', () => {
    const meta = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'metadata.json'), 'utf8'),
    ) as { requestFramePermissions?: string[] };
    expect(meta.requestFramePermissions).toContain('geolocation');
  });

  it('distanceKm, kmToMiles, formatMiles, and computeAreaCenter behave accurately', () => {
    // Same point is 0 km
    expect(distanceKm({ lat: 40.75, lng: -73.98 }, { lat: 40.75, lng: -73.98 })).toBeCloseTo(0, 6);
    expect(kmToMiles(1.609344)).toBeCloseTo(1, 5);
    expect(formatMiles(0.05)).toBe('0.1');
    expect(formatMiles(3.7)).toBe('2.3');
    expect(formatMiles(23.5)).toBe('15');

    // Area centers fall inside Greater NY bounds
    for (const area of kb.areas) {
      const center = computeAreaCenter(kb, area.id);
      expect(center.lat).toBeGreaterThan(40.4);
      expect(center.lat).toBeLessThan(41.5);
      expect(center.lng).toBeGreaterThan(-74.4);
      expect(center.lng).toBeLessThan(-71.8);
    }
  });

  it('sortResourcesByDistance places closest mapped resources first and keeps unmapped resources after them', () => {
    const origin = { lat: 40.758, lng: -73.9855 }; // Midtown Manhattan
    const sorted = sortResourcesByDistance(kb.resources, origin);
    expect(sorted.length).toBe(kb.resources.length);

    let seenNull = false;
    let prevDist = -1;
    for (const entry of sorted) {
      if (entry.distanceKm === null) {
        seenNull = true;
      } else {
        expect(seenNull).toBe(false);
        expect(entry.distanceKm).toBeGreaterThanOrEqual(prevDist);
        prevDist = entry.distanceKm;
      }
    }
  });

  it('buildShowOnMapHref, buildMapResourcesHref, and parsePlacesHashParams round-trip cleanly', () => {
    const focusHref = buildShowOnMapHref('acces-vr-office-manhattan', 0);
    expect(focusHref).toBe('#/places?focus=acces-vr-office-manhattan&loc=0');
    const parsedFocus = parsePlacesHashParams(focusHref);
    expect(parsedFocus.focus).toBe('acces-vr-office-manhattan');
    expect(parsedFocus.loc).toBe(0);
    expect(parsedFocus.resources).toBeNull();

    const resourcesHref = buildMapResourcesHref(['acces-vr-office-manhattan', 'qsac']);
    const parsedResources = parsePlacesHashParams(resourcesHref);
    expect(parsedResources.focus).toBeNull();
    expect(parsedResources.resources).toEqual(['acces-vr-office-manhattan', 'qsac']);
  });

  it('extractNearbyInteraction resolves UTF-8 byte offsets, looks up place_id URLs, and drops non-http URLs', () => {
    const prefix = 'Café & Library — ';
    const sentence = `${prefix}Queens Central Library has quiet reading rooms.`;
    const startBytes = Buffer.byteLength(prefix, 'utf8');
    const endBytes = Buffer.byteLength(sentence, 'utf8');

    const extracted = extractNearbyInteraction({
      steps: [
        {
          type: 'google_maps_result',
          result: {
            places: [
              {
                name: 'Queens Central Library',
                place_id: 'place_qcl',
                url: 'https://maps.google.com/?cid=999111',
              },
              {
                name: 'Unsafe Place',
                place_id: 'place_bad',
                url: 'javascript:alert(1)',
              },
            ],
          },
        },
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: sentence,
              annotations: [
                {
                  type: 'place_citation',
                  start_index: startBytes,
                  end_index: endBytes,
                  place_id: 'place_qcl',
                },
                {
                  type: 'place_citation',
                  start_index: 0,
                  end_index: startBytes,
                  place_id: 'place_bad',
                },
              ],
            },
          ],
        },
      ],
    });

    expect(extracted.text).toBe(sentence);
    expect(extracted.places).toHaveLength(1);
    expect(extracted.places[0].name).toBe('Queens Central Library');
    expect(extracted.places[0].url).toBe('https://maps.google.com/?cid=999111');
    expect(sentence.slice(extracted.places[0].start, extracted.places[0].end)).toBe(
      'Queens Central Library has quiet reading rooms.',
    );
  });

  it('formatNearbyInput and runNearbyPipeline keep English prompts and pass cited answers', () => {
    const formatted = formatNearbyInput(kb, {
      categoryId: 'library',
      area: 'brooklyn',
      locale: 'es',
      useUserLocation: false,
    });
    expect(formatted.input).toContain('Brooklyn');
    expect(formatted.input).toContain('Answer in English.');
    expect(formatted.fallbackQuery).toBe(
      buildNearbyFallbackQuery(kb, { categoryId: 'library', area: 'brooklyn' }),
    );

    const text = 'Brooklyn Public Library Central Branch is open in Brooklyn.';
    const shown = runNearbyPipeline(
      {
        steps: [
          {
            type: 'model_output',
            content: [
              {
                type: 'text',
                text,
                annotations: [
                  {
                    type: 'place_citation',
                    start_index: 0,
                    end_index: Buffer.byteLength(text, 'utf8'),
                    name: 'Brooklyn Public Library Central Branch',
                    url: 'https://maps.google.com/?cid=123456',
                  },
                ],
              },
            ],
          },
        ],
      },
      'es',
      'https://www.google.com/maps/search/?api=1&query=Public%20library%20Brooklyn%20NY',
    );
    expect(shown.kind).toBe('shown');
    if (shown.kind === 'shown') {
      expect(shown.text).toBe(text);
      expect(shown.places).toHaveLength(1);
    }
  });

  it('handleNearbyRequest returns unavailable cleanly if the model throws (when throwOnModelError is false)', async () => {
    const res = await handleNearbyRequest(
      { categoryId: 'park', area: 'bronx', locale: 'en', useUserLocation: false },
      kb,
      {
        modelCaller: async () => {
          throw new Error('simulated failure');
        },
      },
    );
    expect(res.kind).toBe('unavailable');
  });

  it('MAP-01 through MAP-09 all pass', () => {
    const checks = [
      checkMap01(kb),
      checkMap02(kb),
      checkMap03(kb),
      checkMap04(kb),
      checkMap05(kb),
      checkMap06(kb),
      checkMap07(),
      checkMap08(kb),
      checkMap09(kb),
    ];
    for (const row of checks) {
      expect(row.status, `${row.id}: ${row.detail}`).toBe('PASS');
    }
  });

  it('NEARBY-02 through NEARBY-07 all pass', async () => {
    const checks = [
      checkNearby02(kb),
      checkNearby03(kb),
      checkNearby04(kb),
      await checkNearby05(kb),
      await checkNearby06(kb),
      await checkNearby07(kb),
    ];
    for (const row of checks) {
      expect(row.status, `${row.id}: ${row.detail}`).toBe('PASS');
    }
  });

  it('collectMappedPins matches meta.counts.mapped_locations', () => {
    const pins = collectMappedPins(kb.resources);
    expect(pins.length).toBe(kb.meta.counts.mapped_locations);
  });

  it(
    'runAllBuildChecks refreshes .selfcheck-build-results.json with all Stage 1-7 build checks',
    async () => {
      const results = await runAllBuildChecks(loaded);
      expect(results.rows.length).toBeGreaterThanOrEqual(74);

      const failed = results.rows.filter((r) => r.status === 'FAIL');
      const summaryLines = results.rows.map((r) => `  ${r.id}: ${r.status} — ${r.detail}`);
      console.log(
        `[Stage 7 Build Checks] Total=${results.rows.length}, Pass=${results.rows.filter((r) => r.status === 'PASS').length}, Fail=${failed.length}, NotRun=${results.rows.filter((r) => r.status === 'NOT RUN').length}\n${summaryLines.join('\n')}`,
      );
      expect(
        failed,
        `Failed checks: ${failed.map((r) => `${r.id}: ${r.detail}`).join(' | ')}`,
      ).toHaveLength(0);

      const nearby01 = results.rows.find((r) => r.id === 'NEARBY-01');
      expect(nearby01).toBeDefined();
      expect(['PASS', 'NOT RUN']).toContain(nearby01?.status);
    },
    120_000,
  );
});

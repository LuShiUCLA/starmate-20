import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loadKbFromDisk } from '../server/kb';
import { handleNearbyRequest } from '../server/nearbyRoute';
import { CalendarProvider } from '../src/client/CalendarContext';
import { TranslationProvider } from '../src/client/TranslationContext';
import { SourceBadge } from '../src/components/cards/SourceBadge';
import { WebBlock } from '../src/components/renderers/WebBlock';
import { I18N_BUNDLE, t } from '../src/i18n';
import { CalendarScreen } from '../src/screens/CalendarScreen';
import { createManualCalendarItem } from '../src/shared/calendar';
import { runInstantChecks } from '../src/shared/checks';
import { detectTextLang, formatSourceUrlLabels } from '../src/shared/kbUtils';
import { buildNearbyFallbackQuery } from '../src/shared/map';
import { LOCALES, mapsQueryLink, pickFixed } from '../src/shared/types';
import {
  checkA11y02,
  checkA11y03,
  checkA11y04,
  checkA11y05,
  checkA11y06,
  checkA11y07,
  checkPipe06,
  checkPriv01,
  checkPriv02,
  checkPriv03,
  checkPriv04,
  checkRender02,
  checkRender03,
  runAllBuildChecks,
} from './buildChecks';

const loaded = loadKbFromDisk();
const kb = loaded.kb;

describe('Stage 8 — Polish, Access, and the Professional View', () => {
  it('All 24 Instant checks (including I18N-01, I18N-02, I18N-03, and A11Y-01) pass', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
    const cssVars: Record<string, string> = {};
    const re = /(--color-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css)) !== null) {
      cssVars[m[1]] = m[2];
    }
    const rows = runInstantChecks(kb, kb, I18N_BUNDLE, cssVars);
    expect(rows).toHaveLength(24);
    for (const row of rows) {
      expect(row.status, `${row.id}: ${row.detail}`).toBe('PASS');
    }
  });

  it('A11Y-02, A11Y-03, A11Y-04, A11Y-05, A11Y-06, and A11Y-07 all pass', () => {
    const rows = [
      checkA11y02(kb),
      checkA11y03(),
      checkA11y04(kb),
      checkA11y05(),
      checkA11y06(),
      checkA11y07(kb),
    ];
    for (const row of rows) {
      expect(row.status, `${row.id}: ${row.detail}`).toBe('PASS');
    }
  });

  it('PRIV-01, PRIV-02, PRIV-03, and PRIV-04 all pass', () => {
    const rows = [
      checkPriv01(kb),
      checkPriv02(),
      checkPriv03(),
      checkPriv04(kb, loaded),
    ];
    for (const row of rows) {
      expect(row.status, `${row.id}: ${row.detail}`).toBe('PASS');
    }
  });

  it('PIPE-06 passes with Gemini API unreachable', async () => {
    const row = await checkPipe06(kb);
    expect(row.status, `${row.id}: ${row.detail}`).toBe('PASS');
  });

  it('RENDER-02 (including PrintableHandout) and RENDER-03 pass', () => {
    const r2 = checkRender02(kb);
    expect(r2.status, `${r2.id}: ${r2.detail}`).toBe('PASS');
    const r3 = checkRender03(kb);
    expect(r3.status, `${r3.id}: ${r3.detail}`).toBe('PASS');
  });

  it('User Fix #1: Header is non-sticky and compact across widths', () => {
    const layoutSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/Layout.tsx'), 'utf8');
    const headerTag = layoutSrc.match(/<header[\s\S]*?>/)?.[0] ?? '';
    expect(headerTag.length).toBeGreaterThan(0);
    expect(/\bsticky\b/.test(headerTag)).toBe(false);
  });

  it('User Fix #2 & #3: Map disables wheel zoom until clicked and scrolls pin popup into view', () => {
    const mapSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/places/PlacesMap.tsx'),
      'utf8',
    );
    expect(mapSrc).toContain('scrollWheelZoom: false');
    expect(mapSrc).toContain('scrollWheelZoom.enable()');
    expect(mapSrc).toContain('scrollWheelZoom.disable()');
    expect(mapSrc).toContain('zoomControl: true');
    expect(mapSrc).toContain('scrollIntoView');
  });

  it('User Fix #4: Google Maps unavailable uses Google Maps wording and Open in Google Maps link (never web_unavailable)', async () => {
    const cat = kb.nearby_categories[0];
    const expectedQuery = buildNearbyFallbackQuery(kb, { categoryId: cat.id, area: 'queens' });
    const expectedLink = mapsQueryLink(expectedQuery);

    const res = await handleNearbyRequest(
      {
        categoryId: cat.id,
        area: 'queens',
        locale: 'en',
        useUserLocation: false,
      },
      kb,
      {
        modelCaller: async () => {
          throw new Error('429 RESOURCE_EXHAUSTED');
        },
      },
    );
    expect(res.kind).toBe('unavailable');
    if (res.kind === 'unavailable') {
      expect(res.queryLink).toBe(expectedLink);
    }

    for (const locale of LOCALES) {
      const html = renderToStaticMarkup(
        React.createElement(
          CalendarProvider,
          {
            items: [],
            kb,
            locale,
            onUpsertItem: () => undefined,
            onDeleteItem: () => undefined,
          },
          React.createElement(WebBlock, {
            result: { kind: 'unavailable', locale, queryLink: expectedLink },
            lane: 'maps',
            kb,
            locale,
          }),
        ),
      );
      expect(html, `Locale ${locale}: missing nearby.unavailable text`).toContain(
        t(locale, 'nearby.unavailable'),
      );
      expect(html, `Locale ${locale}: missing Open in Google Maps link`).toContain(
        t(locale, 'renderer.open_google_maps'),
      );
      expect(html, `Locale ${locale}: missing query link attribute`).toContain(
        'data-nearby-query-link="true"',
      );
      expect(html, `Locale ${locale}: must not show web_unavailable wording`).not.toContain(
        pickFixed(kb, 'web_unavailable', locale),
      );
    }
  });

  it('User Fix #5: Calendar month grid shows item title cleanly without clipped start-time prefix', () => {
    const timedItem = createManualCalendarItem({
      title: 'Call ACCES-VR office',
      date: '2026-12-18',
      start: '10:00',
      durationMin: 60,
      repeat: { kind: 'none' },
      now: new Date('2026-12-16T12:00:00Z'),
    });

    const html = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: loaded.sha256 },
        React.createElement(
          CalendarProvider,
          {
            items: [timedItem],
            kb,
            locale: 'en',
            onUpsertItem: () => undefined,
            onDeleteItem: () => undefined,
          },
          React.createElement(CalendarScreen, {
            kb,
            locale: 'en',
            role: 'caregiver',
            plans: [],
            initialYear: 2026,
            initialMonth: 12,
            initialViewMode: 'month',
          }),
        ),
      ),
    );

    const btnMatch = html.match(/<button[^>]*data-month-cell-event="[^"]+"[^>]*>[\s\S]*?<\/button>/);
    expect(btnMatch).not.toBeNull();
    const buttonHtml = btnMatch![0];
    expect(buttonHtml).toContain('Call ACCES-VR office');
    expect(buttonHtml).not.toContain('>10:00 Call ACCES-VR office<');
    expect(buttonHtml).toContain('line-clamp-2');
  });

  it('User Fix #6: Duplicate-host source links are distinguished in SourceBadge', () => {
    const dupUrls = [
      'https://www.acces.nysed.gov/vr/apply-vocational-rehabilitation-services',
      'https://www.acces.nysed.gov/vr/district-offices',
    ];
    const labels = formatSourceUrlLabels(dupUrls);
    expect(labels).toHaveLength(2);
    expect(labels[0]).not.toBe(labels[1]);
    expect(labels[0].startsWith('acces.nysed.gov/')).toBe(true);
    expect(labels[1].startsWith('acces.nysed.gov/')).toBe(true);

    const uniqueUrls = [
      'https://www.acces.nysed.gov/vr',
      'https://opwdd.ny.gov/get-started',
    ];
    expect(formatSourceUrlLabels(uniqueUrls)).toEqual(['acces.nysed.gov', 'opwdd.ny.gov']);

    const badgeHtml = renderToStaticMarkup(
      React.createElement(SourceBadge, {
        kb,
        locale: 'en',
        checkedOn: kb.meta.checked_on,
        urls: dupUrls,
        role: 'caregiver',
      }),
    );
    expect(badgeHtml).toContain(labels[0]);
    expect(badgeHtml).toContain(labels[1]);
  });

  it('detectTextLang tags mixed-language quotes accurately', () => {
    expect(detectTextLang('Open Tuesday 10am to 4pm', 'es')).toBe('en');
    expect(detectTextLang('Horario de atención todos los martes', 'en')).toBe('es');
    expect(detectTextLang('每週二上午十點開放', 'en')).toBe('zh');
    expect(detectTextLang('每週二上午十點開放', 'zh-Hant')).toBe('zh-Hant');
  });

  it(
    'runAllBuildChecks refreshes .selfcheck-build-results.json with all 86 Stage 1-8 build checks',
    async () => {
      const results = await runAllBuildChecks(loaded);
      expect(results.rows).toHaveLength(86);

      const failed = results.rows.filter((r) => r.status === 'FAIL');
      const notRun = results.rows.filter((r) => r.status === 'NOT RUN');
      const allowedNotRun = new Set(['TRANS-01', 'LIVE-06', 'NEARBY-01']);

      console.log(
        `[Stage 8 Build Checks] Total=${results.rows.length}, Pass=${results.rows.filter((r) => r.status === 'PASS').length}, Fail=${failed.length}, NotRun=${notRun.length}`,
      );

      expect(
        failed,
        `Failed checks: ${failed.map((r) => `${r.id}: ${r.detail}`).join(' | ')}`,
      ).toHaveLength(0);

      for (const row of notRun) {
        expect(
          allowedNotRun.has(row.id),
          `Unexpected NOT RUN row ${row.id}: ${row.detail}`,
        ).toBe(true);
      }
    },
    120_000,
  );
});

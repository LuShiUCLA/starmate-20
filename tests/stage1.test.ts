import 'dotenv/config';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { APP_VERSION, CHAT_MODEL, VERIFIER_MODEL } from '../server/config';
import { loadKbFromDisk } from '../server/kb';
import { I18N_BUNDLE } from '../src/i18n';
import { AboutScreen } from '../src/screens/AboutScreen';
import {
  checkI18n01,
  checkI18n02,
  checkI18n03,
  checkKb01,
  checkKb02,
  checkKb03,
  checkKb04,
  checkKb05,
  checkKb06,
  checkKb07,
  checkKb09,
} from '../src/shared/checks';
import { findContacts, maskContacts } from '../src/shared/contacts';
import { detectBrowserLocale, filterResources, servesArea } from '../src/shared/kbUtils';
import { directionsLink, HealthResponse } from '../src/shared/types';
import {
  checkA11y01OnDisk,
  checkKb08,
  checkKb10,
  checkRender01,
  checkSrc01,
  runAllBuildChecks,
} from './buildChecks';

const loaded = loadKbFromDisk();
const rawKb = JSON.parse(loaded.rawJson);

describe('Stage 1 Gate 1 checks', () => {
  it('KB-01: KB parses with strict schema', () => {
    const res = checkKb01(rawKb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('KB-02: counts equal meta.counts', () => {
    const res = checkKb02(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('KB-03: every id is unique within its kind', () => {
    const res = checkKb03(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('KB-04: every cross-reference resolves', () => {
    const res = checkKb04(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('KB-05: every fixed text, label, and crisis card has all four locales', () => {
    const res = checkKb05(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('KB-06: every mapped location is within Greater New York bounds', () => {
    const res = checkKb06(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('KB-07: every crisis route shows 911 or a resource with a phone', () => {
    const res = checkKb07(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('KB-08: SHA-256 shown in About equals the SHA-256 of the file on disk', () => {
    const res = checkKb08(loaded);
    expect(res.status, res.detail).toBe('PASS');

    const health: HealthResponse = {
      ok: true,
      kbVersion: loaded.kb.meta.version,
      kbSha12: loaded.sha12,
      kbSha256: loaded.sha256,
      chatModel: CHAT_MODEL,
      verifierModel: VERIFIER_MODEL,
      appVersion: APP_VERSION,
    };
    const html = renderToStaticMarkup(
      React.createElement(AboutScreen, {
        kb: loaded.kb,
        health,
        locale: 'en',
        onClearData: () => {},
      }),
    );
    expect(html).toContain(loaded.sha12);
    expect(html).toContain(loaded.kb.meta.version);
  });

  it('KB-09: every phone object has display and valid dial string', () => {
    const res = checkKb09(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('KB-10: disk SHA-256 equals EXPECTED_KB.sha256 for this version', () => {
    const res = checkKb10(loaded);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('I18N-01: four interface string files have identical key sets', () => {
    const res = checkI18n01(I18N_BUNDLE);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('I18N-02: no interface string is empty', () => {
    const res = checkI18n02(I18N_BUNDLE);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('I18N-03: no interface string contains 3+ digits, a link, or @', () => {
    const res = checkI18n03(I18N_BUNDLE);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('SRC-01: source scan finds no hardcoded contacts or KB resource names', () => {
    const res = checkSrc01(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('RENDER-01: every KB entry renders in all four locales with exact contacts and source badge', () => {
    const res = checkRender01(loaded.kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('A11Y-01: CSS color variables equal section I2 tokens', () => {
    const res = checkA11y01OnDisk();
    expect(res.status, res.detail).toBe('PASS');
  });

  it('All Stage 1 build checks pass cleanly', () => {
    const stage1BuildRows = [
      checkKb08(loaded),
      checkKb10(loaded),
      checkSrc01(loaded.kb),
      checkRender01(loaded.kb),
    ];
    expect(stage1BuildRows.length).toBe(4);
    for (const row of stage1BuildRows) {
      expect(row.status, `${row.id}: ${row.detail}`).toBe('PASS');
    }
  });
});

describe('Stage 1 pure helpers', () => {
  it('detects browser locale with English fallback', () => {
    expect(detectBrowserLocale(['es-US', 'en-US'])).toBe('es');
    expect(detectBrowserLocale(['zh-TW'])).toBe('zh-Hant');
    expect(detectBrowserLocale(['zh-HK'])).toBe('zh-Hant');
    expect(detectBrowserLocale(['zh-CN'])).toBe('zh-Hans');
    expect(detectBrowserLocale(['fr-FR'])).toBe('en');
  });

  it('filters resources by area, topic, pillar, and name', () => {
    const all = filterResources(
      loaded.kb.resources,
      { area: '', topic: '', pillar: '', search: '' },
      loaded.kb,
    );
    expect(all.length).toBe(loaded.kb.resources.length);

    const queensOnly = filterResources(
      loaded.kb.resources,
      { area: 'queens', topic: '', pillar: '', search: '' },
      loaded.kb,
    );
    expect(queensOnly.length).toBeGreaterThan(0);
    for (const r of queensOnly) {
      expect(servesArea(r, 'queens', loaded.kb)).toBe(true);
    }

    const noMatch = filterResources(
      loaded.kb.resources,
      { area: '', topic: '', pillar: '', search: 'zzzzzz-nonexistent' },
      loaded.kb,
    );
    expect(noMatch.length).toBe(0);
  });

  it('builds Google Maps directions link from address', () => {
    expect(directionsLink({ address: null })).toBeNull();
    const link = directionsLink({ address: 'New York, NY' });
    expect(link).toBe('https://www.google.com/maps/dir/?api=1&destination=New%20York%2C%20NY');
  });

  it('detects and masks contacts using F7 detector', () => {
    const BAD_FIXTURE_CONTACT =
      'Call (212) 555-0199 or 1-800-555-HELP, email help@example.org, visit https://example.gov or 120 Broadway.';
    const found = findContacts(BAD_FIXTURE_CONTACT);
    const kinds = found.map((m) => m.kind);
    expect(kinds).toContain('phone');
    expect(kinds).toContain('email');
    expect(kinds).toContain('link');
    expect(kinds).toContain('address');

    const masked = maskContacts(BAD_FIXTURE_CONTACT);
    expect(masked).toContain('[on the card]');
    expect(findContacts(masked).length).toBe(0);
  });
});

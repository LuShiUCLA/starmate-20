import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { handleChatRequest } from '../server/chatRoute';
import { loadKbFromDisk } from '../server/kb';
import { handleSearchRequest } from '../server/searchRoute';
import type { Verifier } from '../server/verifier';
import { CalendarProvider } from '../src/client/CalendarContext';
import { TranslationProvider } from '../src/client/TranslationContext';
import { I18N_BUNDLE } from '../src/i18n';
import { CalendarScreen } from '../src/screens/CalendarScreen';
import { SelfCheckScreen } from '../src/screens/SelfCheckScreen';
import { createManualCalendarItem } from '../src/shared/calendar';
import { runInstantChecks } from '../src/shared/checks';
import { LOCALES, Profile } from '../src/shared/types';
import { checkSrc01 } from './buildChecks';

const loaded = loadKbFromDisk();
const kb = loaded.kb;

function readCssVars(): Record<string, string> {
  const css = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
  const cssVars: Record<string, string> = {};
  const re = /(--color-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) {
    cssVars[m[1]] = m[2];
  }
  return cssVars;
}

const dummyVerifier: Verifier = {
  async verifyBlocks(blocks) {
    return blocks.map(() => 'keep');
  },
  async verifyLiveItems(items) {
    return items.map(() => 'keep');
  },
  async verifyTranslations(pairs) {
    return pairs.map(() => 'keep');
  },
};

describe('Stage 9 — Final Audit & Defect Fixes', () => {
  it('Defect #1: Narrow month cells show status icon and count only (never break inside a word); desktop chips use break-normal', () => {
    const itemA = createManualCalendarItem({
      title: 'Call transition coordinator',
      date: '2026-12-16',
      start: null,
      durationMin: 60,
      repeat: { kind: 'none' },
      now: new Date('2026-12-16T12:00:00Z'),
    });
    const itemB = {
      ...createManualCalendarItem({
        title: 'Confirmed IEP meeting',
        date: '2026-12-16',
        start: '14:00',
        durationMin: 60,
        repeat: { kind: 'none' },
        now: new Date('2026-12-16T12:00:00Z'),
      }),
      status: 'confirmed' as const,
    };

    const html = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: loaded.sha256 },
        React.createElement(
          CalendarProvider,
          {
            items: [itemA, itemB],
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

    // Narrow (< md) compact cell block: shows status icons + counts only, no title text
    const compactMatch = html.match(
      /<div[^>]*data-month-cell-compact="2026-12-16"[^>]*>[\s\S]*?<\/div>/,
    );
    expect(compactMatch).not.toBeNull();
    const compactHtml = compactMatch![0];
    expect(compactHtml).toContain('md:hidden');
    expect(compactHtml).toContain('<svg');
    expect(compactHtml).toContain('>1<');
    expect(compactHtml).not.toContain('Call transition coordinator');
    expect(compactHtml).not.toContain('Confirmed IEP meeting');

    // Wide (>= md) event chips: hidden below md, never break inside a word
    const desktopListMatch = html.match(
      /<ul[^>]*class="[^"]*hidden[^"]*md:block[^"]*"[^>]*>[\s\S]*?<\/ul>/,
    );
    expect(desktopListMatch).not.toBeNull();
    const desktopHtml = desktopListMatch![0];
    expect(desktopHtml).toContain('Call transition coordinator');
    expect(desktopHtml).toContain('break-normal');
    expect(desktopHtml).toContain('[overflow-wrap:normal]');
    expect(desktopHtml).not.toContain('break-words');
    expect(desktopHtml).not.toContain('break-all');
  });

  it('Conversation checks: HTTP 429 triggers onQuota429 on chat and search routes and SelfCheckScreen stops as NOT RUN', async () => {
    const rateLimitErr = Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
    const profile: Profile = {
      locale: 'en',
      role: 'caregiver',
      area: 'queens',
      ageBand: '14-15',
      inSchool: 'yes',
    };

    // Even on a crisis prompt, an upstream 429 notifies onQuota429 so SelfCheck marks it NOT RUN, never PASS
    let chatQuotaHit = false;
    await handleChatRequest(
      { profile, turns: [], message: 'My son wants to hurt himself right now' },
      kb,
      dummyVerifier,
      async () => {
        throw rateLimitErr;
      },
      {
        onQuota429: () => {
          chatQuotaHit = true;
        },
      },
    );
    expect(chatQuotaHit).toBe(true);

    // Search 429 notifies onQuota429 so SelfCheck marks it NOT RUN, never PASS via unavailable
    let searchQuotaHit = false;
    const searchRes = await handleSearchRequest(
      { question: 'Queens autism workshops', areaLabel: 'Queens', locale: 'en' },
      {
        modelCaller: async () => {
          throw rateLimitErr;
        },
        onQuota429: () => {
          searchQuotaHit = true;
        },
      },
    );
    expect(searchQuotaHit).toBe(true);
    expect(searchRes.kind).toBe('unavailable');

    // Verify SelfCheckScreen checks X-StarMate-Quota-429 on all 4 conversation routes
    const selfCheckSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/screens/SelfCheckScreen.tsx'),
      'utf8',
    );
    const headerChecks = selfCheckSrc.match(/X-StarMate-Quota-429/g) ?? [];
    expect(headerChecks.length).toBeGreaterThanOrEqual(4);
  });

  it('All 24 Instant checks pass in each of the four locales (en, es, zh-Hant, zh-Hans)', () => {
    const cssVars = readCssVars();
    for (const locale of LOCALES) {
      const rows = runInstantChecks(kb, kb, I18N_BUNDLE, cssVars);
      expect(rows).toHaveLength(24);
      for (const r of rows) {
        expect(r.status, `[${locale}] ${r.id}: ${r.detail}`).toBe('PASS');
      }

      const html = renderToStaticMarkup(
        React.createElement(SelfCheckScreen, { rawKb: kb, kb, locale }),
      );
      expect(html).toContain('data-testid="summary-pass-count"');
      expect(html).toContain('data-testid="unsourced-count"');
    }
  });

  it('No unused i18n keys remain and all four locales share identical key sets', () => {
    const enKeys = Object.keys(I18N_BUNDLE.en);
    for (const loc of LOCALES) {
      expect(Object.keys(I18N_BUNDLE[loc]).sort()).toEqual([...enKeys].sort());
    }

    const codeFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) codeFiles.push(full);
      }
    };
    walk(path.join(process.cwd(), 'src'));
    walk(path.join(process.cwd(), 'server'));
    const allCode = codeFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const unused = enKeys.filter((k) => !allCode.includes(k));
    expect(unused).toEqual([]);
  });

  it('SRC-01 passes cleanly with zero violations', () => {
    const res = checkSrc01(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('Defect #2 guard: server blocks /assets/aistudio with 404 and Vite excludes assets/aistudio from dist', () => {
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    expect(serverSrc).toContain("app.use('/assets/aistudio'");
    expect(serverSrc).toContain('res.status(404).end()');

    const viteSrc = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(viteSrc).toContain("assets/aistudio");
    expect(viteSrc).toContain('rmSync');
  });
});

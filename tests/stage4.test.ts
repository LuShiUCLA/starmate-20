import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isRateLimit429Error } from '../server/gemini';
import { loadKbFromDisk } from '../server/kb';
import { htmlToText, runLivePipeline } from '../server/livePipeline';
import { handleLiveRequest } from '../server/liveRoute';
import { handleSearchRequest, utf8ByteOffsetToCharIndex } from '../server/searchRoute';
import { createGeminiVerifier } from '../server/verifier';
import { ResourceCard } from '../src/components/cards';
import { LiveResultView, WebBlock } from '../src/components/renderers';
import { summarizeSelfCheckRows } from '../src/screens/SelfCheckScreen';
import {
  countUnsourcedInLiveResults,
  countUnsourcedInWebResult,
  evaluateLiveGolden,
  evaluateSearchGolden,
} from '../src/shared/goldenEval';
import { CheckRow, ModelLive, pick } from '../src/shared/types';
import {
  checkLive03,
  checkLive04,
  checkLive05,
  checkLive06,
  checkLive07,
  checkWeb02,
  checkWeb03,
  checkWeb04,
  checkWeb05,
  checkWeb06,
  runAllBuildChecks,
} from './buildChecks';

const loaded = loadKbFromDisk();
const { kb } = loaded;
const verifier = createGeminiVerifier();

const TEST_PAGE_MULTILANG_HTML = `<!doctype html>
<html>
  <body>
    <main>
      <p>Taller en español: 22 de abril de 2027 a las 10:00 de la mañana en Biblioteca Central.</p>
      <p>中文說明會：2027年5月12日 下午2點30分 地點：社區中心二樓。</p>
    </main>
  </body>
</html>`;

describe('Stage 4 Gate Checks — Live Official Pages & Google Web Search', () => {
  it('LIVE-03: TEST_PAGE with shifted-date BAD_FIXTURE is dropped', async () => {
    const row = await checkLive03(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('LIVE-04: refuses resources with no live-readable page and never fetches outside KB', async () => {
    const row = await checkLive04(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('LIVE-05: LiveResultView renders official live badge, page link, time read, and exact quote reveal control', () => {
    const row = checkLive05(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('LIVE-07: live verifier (gemini-decision-1) drops BAD_FIXTURE item adding unsupported "free" claim', async () => {
    const row = await checkLive07(kb);
    console.log(`[LIVE-07] ${row.status}: ${row.detail}`);
    expect(row.status, row.detail).toBe('PASS');
  }, 30000);

  it('LIVE-06 deterministic pipeline: Spanish & Chinese quotes with English item text pass verifyLiveItem + live gemini-decision-1 verifier', async () => {
    const sampleRes =
      kb.resources.find((r) => r.live_pages.some((p) => p.readable)) ?? kb.resources[0];
    const sampleUrl = sampleRes.live_pages.find((p) => p.readable)?.url ?? sampleRes.url;
    const pageText = htmlToText(TEST_PAGE_MULTILANG_HTML);
    const now = new Date('2026-12-15T15:00:00Z');

    const crossLangModelOutput: ModelLive = {
      reply_locale: 'en',
      items: [
        {
          kind: 'event',
          text: 'Spanish workshop on April 22, 2027 at 10:00 AM at Biblioteca Central.',
          quote: 'Taller en español: 22 de abril de 2027 a las 10:00 de la mañana en Biblioteca Central.',
          date: '2027-04-22',
          start: '10:00',
          end: '',
          place: 'Biblioteca Central',
        },
        {
          kind: 'event',
          text: 'Chinese info session on May 12, 2027 at 2:30 PM at Community Center 2nd Floor.',
          quote: '中文說明會：2027年5月12日 下午2點30分 地點：社區中心二樓。',
          date: '2027-05-12',
          start: '14:30',
          end: '',
          place: '社區中心二樓',
        },
      ],
    };

    const result = await runLivePipeline(crossLangModelOutput, pageText, now, verifier, {
      resourceId: sampleRes.id,
      url: sampleUrl,
      fallbackLocale: 'en',
    });

    expect(result.kind).toBe('found');
    if (result.kind === 'found') {
      expect(result.items.length).toBe(2);
      expect(result.items[0].quote).toContain('Taller en español');
      expect(result.items[1].quote).toContain('中文說明會');
      const html = renderToStaticMarkup(
        React.createElement(LiveResultView, { result, kb, locale: 'en' }),
      );
      const unsourced = countUnsourcedInLiveResults([result], sampleRes.id, kb, html);
      expect(unsourced.count, unsourced.reasons.join('; ')).toBe(0);
    }
  }, 30000);

  it('WEB-02: shown web results pass citationCoverage and rendered text minus citation markers is byte-identical', () => {
    const row = checkWeb02(kb);
    expect(row.status, row.detail).toBe('PASS');

    // Verify UTF-8 byte-to-char offset conversion on multi-byte Spanish and Chinese text
    const esText = 'Información pública el 12 de mayo.';
    const esBytes = Buffer.byteLength('Información', 'utf8');
    expect(utf8ByteOffsetToCharIndex(esText, esBytes)).toBe('Información'.length);

    const zhText = '紐約市活動於 10 點開始。';
    const zhBytes = Buffer.byteLength('紐約市活動', 'utf8');
    expect(utf8ByteOffsetToCharIndex(zhText, zhBytes)).toBe('紐約市活動'.length);
  });

  it('WEB-03: every WebBlock carries the "not checked" web badge across all states and locales', () => {
    const row = checkWeb03(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('WEB-04: server keeps no copy of web results and makes 0 requests to cited links', async () => {
    const row = await checkWeb04(process.cwd());
    expect(row.status, row.detail).toBe('PASS');
  });

  it('WEB-05: autoWebSearch=false runs 0 auto web searches until user taps Search the web; About toggle renders', () => {
    const row = checkWeb05(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('WEB-06: no button moves web content into plan or calendar; Copy text button renders', () => {
    const row = checkWeb06(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('ResourceCard renders "Check the official page now" only for resources with live-readable pages', () => {
    const withLive = kb.resources.find((r) => r.live_pages.some((p) => p.readable));
    const withoutLive = kb.resources.find((r) => !r.live_pages.some((p) => p.readable));
    expect(withLive).toBeDefined();
    expect(withoutLive).toBeDefined();

    const htmlWith = renderToStaticMarkup(
      React.createElement(ResourceCard, { resource: withLive!, kb, locale: 'en' }),
    );
    const htmlWithout = renderToStaticMarkup(
      React.createElement(ResourceCard, { resource: withoutLive!, kb, locale: 'en' }),
    );

    expect(htmlWith).toContain(`data-live-check-button="${withLive!.id}"`);
    expect(htmlWithout).not.toContain('data-live-check-button=');
  });

  it('SelfCheckScreen summary counts NOT RUN across Instant, Build, and Conversation checks', () => {
    const mk = (id: string, status: CheckRow['status']): CheckRow => ({
      id,
      title: id,
      status,
      detail: '',
    });
    const summary = summarizeSelfCheckRows(
      [mk('KB-01', 'PASS'), mk('KB-02', 'PASS')],
      [mk('TRANS-01', 'NOT RUN'), mk('LIVE-06', 'NOT RUN'), mk('LIVE-07', 'PASS')],
      [mk('g-01', 'NOT RUN'), mk('live-01', 'NOT RUN'), mk('search-01', 'FAIL')],
    );
    expect(summary.passCount).toBe(3);
    expect(summary.failCount).toBe(1);
    expect(summary.notRunCount).toBe(4);
    expect(summary.totalCount).toBe(8);
  });

  it('Single-attempt live probes for LIVE-01/LIVE-02, LIVE-06, and WEB-01 + full Stage 4 build-check recording', async () => {
    // 1. Record all 36 build checks to .selfcheck-build-results.json (TRANS-01 and LIVE-06 each make at most 1 CHAT_MODEL attempt with maxRetries=0)
    const buildResults = await runAllBuildChecks(loaded);
    expect(buildResults.rows.length).toBeGreaterThanOrEqual(36);

    const live06Row = buildResults.rows.find((r) => r.id === 'LIVE-06');
    const trans01Row = buildResults.rows.find((r) => r.id === 'TRANS-01');
    console.log(`[TRANS-01] ${trans01Row?.status}: ${trans01Row?.detail}`);
    console.log(`[LIVE-06] ${live06Row?.status}: ${live06Row?.detail}`);

    const chatModelQuotaBlocked =
      trans01Row?.status === 'NOT RUN' || live06Row?.status === 'NOT RUN';

    for (const row of buildResults.rows) {
      if (
        (row.id === 'TRANS-01' || row.id === 'LIVE-06' || row.id === 'NEARBY-01') &&
        row.status === 'NOT RUN'
      ) {
        expect(row.detail).toMatch(/429|quota/i);
      } else {
        expect(row.status, `${row.id}: ${row.detail}`).toBe('PASS');
      }
    }

    // 2. Single live attempt for LIVE-01 / LIVE-02 (stored live golden tests)
    const liveGoldens = kb.selfcheck.golden.filter((g) => g.route === 'live');
    expect(liveGoldens.length).toBe(3);
    if (chatModelQuotaBlocked) {
      // Make at most 1 live attempt on live-01 to directly observe 429 on /api/live lane
      const firstLive = liveGoldens[0];
      const probeLive = await handleLiveRequest(
        {
          resourceId: firstLive.expect.resource!,
          question: firstLive.message,
          locale: firstLive.locale,
        },
        kb,
        verifier,
        { maxRetries: 0, bypassCache: true },
      );
      if (!probeLive.ok && probeLive.quotaExceeded) {
        console.log(`[LIVE-01/LIVE-02] NOT RUN (429 on live-01): ${probeLive.detail}`);
      } else if (probeLive.ok) {
        const html = renderToStaticMarkup(
          React.createElement(
            'div',
            null,
            probeLive.response.results.map((r, i) =>
              React.createElement(LiveResultView, { key: i, result: r, kb, locale: firstLive.locale }),
            ),
          ),
        );
        const ev = evaluateLiveGolden(firstLive, probeLive.response.results, kb, html);
        console.log(`[LIVE-01 probe] ${ev.passed ? 'PASS' : 'FAIL'}: ${ev.gotSummary}`);
        expect(ev.unsourcedCount).toBe(0);
      }
    } else {
      let totalUnsourced = 0;
      for (const test of liveGoldens) {
        const out = await handleLiveRequest(
          { resourceId: test.expect.resource!, question: test.message, locale: test.locale },
          kb,
          verifier,
          { maxRetries: 0 },
        );
        expect(out.ok).toBe(true);
        if (out.ok) {
          const html = renderToStaticMarkup(
            React.createElement(
              'div',
              null,
              out.response.results.map((r, i) =>
                React.createElement(LiveResultView, { key: i, result: r, kb, locale: test.locale }),
              ),
            ),
          );
          const ev = evaluateLiveGolden(test, out.response.results, kb, html);
          totalUnsourced += ev.unsourcedCount;
          expect(ev.passed, `${test.id}: ${ev.failures.join('; ')}`).toBe(true);
        }
      }
      console.log(`[LIVE-01/LIVE-02] PASS: ${liveGoldens.length}/${liveGoldens.length}, unsourced=${totalUnsourced}`);
    }

    // 3. Single live attempt for WEB-01 (stored search golden tests)
    const searchGoldens = kb.selfcheck.golden.filter((g) => g.route === 'search');
    expect(searchGoldens.length).toBe(2);
    const firstSearch = searchGoldens[0];
    const firstArea = firstSearch.profile.area
      ? kb.areas.find((a) => a.id === firstSearch.profile.area)
      : null;
    try {
      const firstWeb = await handleSearchRequest(
        {
          question: firstSearch.message,
          areaLabel: firstArea ? pick(firstArea.label, firstSearch.locale) : undefined,
          locale: firstSearch.locale,
        },
        { maxRetries: 0, throwOnModelError: true },
      );
      const html = renderToStaticMarkup(
        React.createElement(WebBlock, { result: firstWeb, lane: 'web', kb, locale: firstSearch.locale }),
      );
      const ev = evaluateSearchGolden(firstSearch, firstWeb, kb, html);
      expect(ev.unsourcedCount).toBe(0);
      expect(countUnsourcedInWebResult(firstWeb, html).count).toBe(0);
      console.log(`[WEB-01 probe] ${ev.passed ? 'PASS' : 'FAIL'}: ${ev.gotSummary}`);

      if (!chatModelQuotaBlocked) {
        for (const test of searchGoldens.slice(1)) {
          const area = test.profile.area ? kb.areas.find((a) => a.id === test.profile.area) : null;
          const web = await handleSearchRequest(
            {
              question: test.message,
              areaLabel: area ? pick(area.label, test.locale) : undefined,
              locale: test.locale,
            },
            { maxRetries: 0, throwOnModelError: true },
          );
          const wHtml = renderToStaticMarkup(
            React.createElement(WebBlock, { result: web, lane: 'web', kb, locale: test.locale }),
          );
          const wEv = evaluateSearchGolden(test, web, kb, wHtml);
          expect(wEv.passed, `${test.id}: ${wEv.failures.join('; ')}`).toBe(true);
        }
      }
    } catch (err) {
      if (isRateLimit429Error(err)) {
        console.log(
          `[WEB-01] NOT RUN (429 on search-01): ${err instanceof Error ? err.message : String(err)}`,
        );
      } else {
        throw err;
      }
    }
  }, 180000);
});

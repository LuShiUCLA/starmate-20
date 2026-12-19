import 'dotenv/config';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { runChatPipeline } from '../server/chatPipeline';
import { loadKbFromDisk } from '../server/kb';
import { htmlToText, runLivePipeline } from '../server/livePipeline';
import type { Verifier } from '../server/verifier';
import { LiveResultView, ReplyView, WebBlock } from '../src/components/renderers';
import {
  checkCrisis01,
  checkCrisis02,
  checkCrisis04,
  checkCrisis05,
  checkLock01,
  checkLock03,
  checkLock05,
  checkLock06,
  checkLock09,
  checkLock10,
  checkLock13,
  checkLock14,
} from '../src/shared/checks';
import { findSchedule } from '../src/shared/dates';
import { splitSentences } from '../src/shared/numbers';
import { LiveResult, ModelReply, Profile, Reply, WebResult } from '../src/shared/types';
import {
  checkCrisis03,
  checkLock02,
  checkLock04,
  checkLock07,
  checkLock08,
  checkLock11,
  checkLock12,
  checkPipe01,
  checkPipe02,
  checkPipe03,
  checkPipe04,
  checkPipe05,
  checkPipe07,
  checkRender02,
  checkVerify01,
} from './buildChecks';

const loaded = loadKbFromDisk();
const kb = loaded.kb;

const TEST_PAGE_SIMPLE_HTML = `<!doctype html><html><body><p>Spring Workshop: April 14, 2027 from 1:00 PM to 3:00 PM at Main Hall.</p></body></html>`;

const DEFAULT_PROFILE: Profile = {
  locale: 'en',
  role: 'caregiver',
  area: 'queens',
  ageBand: '16-17',
  inSchool: 'yes',
};

describe('Stage 2 Gate 2 checks', () => {
  it('LOCK-01: valid reply citing real entries and source numbers passes checkReply', () => {
    const res = checkLock01(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-02: number in neither cited sources nor user message is rejected', () => {
    const res = checkLock02(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-03: number typed by the user is accepted', () => {
    const res = checkLock03(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-04: phone, email, address, link rejected in block text while cited 3-digit passes', () => {
    const res = checkLock04(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-05: unknown id and unresolved or malformed token rejected', () => {
    const res = checkLock05(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-06: tier/action mismatch and missing action fields rejected', () => {
    const res = checkLock06(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-07: verifyLiveItem accepts valid EN, ES, ZH quoted items', () => {
    const res = checkLock07();
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-08: verifyLiveItem rejects missing quote, wrong date/time/number, unquoted contact, past event', () => {
    const res = checkLock08();
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-09: yearless date resolves to next valid date on or after now', () => {
    const res = checkLock09();
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-10: citationCoverage passes fully cited numeric sentences and fails uncited ones', () => {
    const res = checkLock10();
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-11: checkTranslation validates numbers, number words, markers, and blocks added contacts', () => {
    const res = checkLock11();
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-12: fetchKbPage refuses non-KB URL, look-alike, and cross-host redirect', async () => {
    const res = await checkLock12(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-13: kbIndex has 0 contacts, maskForTranslation/restoreContacts round-trip, all KB phones detected', () => {
    const res = checkLock13(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('LOCK-14: number check maps five->5, drops only block with 6, allows digits in {{r:...}} token', () => {
    const res = checkLock14(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('CRISIS-01: every KB trigger phrase in all languages and both Chinese scripts returns its own route', () => {
    const res = checkCrisis01(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('CRISIS-02: crisis matching ignores case, accents, and extra spaces', () => {
    const res = checkCrisis02(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('CRISIS-03: CrisisCard shows route resources with tel:/sms:, area-filtered locals, and 911', () => {
    const res = checkCrisis03(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('CRISIS-04: no selfcheck.crisis_negative sentence and no KB example prompt returns a route', () => {
    const res = checkCrisis04(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('CRISIS-05: Latin phrase does not match mid-word; Chinese phrase matches inside longer sentence', () => {
    const res = checkCrisis05(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('PIPE-01: valid reply built from real ids produces matching Reply kind for all 6 actions', async () => {
    const res = await checkPipe01(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('PIPE-02: BAD_FIXTURE reply with invented phone fails closed after 1 regen and leaks no phone', async () => {
    const res = await checkPipe02(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('PIPE-03: reply with 1 valid card id and 1 invented id fails closed keeping only the valid card', async () => {
    const res = await checkPipe03(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('PIPE-04: throwing verifier returns fail_closed', async () => {
    const res = await checkPipe04(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('PIPE-05: crisisScreen overrides tier 1 model output and renders CrisisCard first', async () => {
    const res = await checkPipe05(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('PIPE-07: one bad-number block + one sound block produces answer keeping sound block with 0 regens', async () => {
    const res = await checkPipe07(kb);
    expect(res.status, res.detail).toBe('PASS');
  });

  it('VERIFY-01 (live Gemini call): keeps EN/ES/ZH restatement and deletes unsupported/no-source facts', async () => {
    const res = await checkVerify01(kb);
    expect(res.status, res.detail).toBe('PASS');
  }, 30_000);

  it('RENDER-02: only ModelText and WebBlock render model strings, and all renderers attach SourceBadge', () => {
    const res = checkRender02(kb);
    expect(res.status, res.detail).toBe('PASS');
  });
});

describe('Stage 2 additional pipeline, schedule, and renderer checks', () => {
  it('findSchedule detects weekdays, dates, and times across EN, ES, and ZH', () => {
    expect(findSchedule('Meets every Tuesday afternoon')).toBe(true);
    expect(findSchedule('El taller es el lunes')).toBe(true);
    expect(findSchedule('下星期三見面')).toBe(true);
    expect(findSchedule('Open on March 15')).toBe(true);
    expect(findSchedule('Starts at 2:30 PM')).toBe(true);
    expect(findSchedule('Practice asking for directions with your young person.')).toBe(false);
  });

  it('splitSentences splits EN, ES, and ZH without breaking decimals or abbreviations', () => {
    const en = splitSentences('Dr. Smith noted 3.5 hours. Then call the office!', 'en');
    expect(en.length).toBe(2);
    const zh = splitSentences('服務對象為 14 至 26 歲。請洽當地辦公室！', 'zh-Hant');
    expect(zh.length).toBe(2);
  });

  it('open_question deleted by verifier falls back to clarify_topic', async () => {
    const removeVerifier: Verifier = {
      async verifyBlocks(blocks) {
        return blocks.map(() => 'remove');
      },
      async verifyLiveItems(items) {
        return items.map(() => 'remove');
      },
      async verifyTranslations(pairs) {
        return pairs.map(() => 'remove');
      },
    };
    const modelReply: ModelReply = {
      tier: 2,
      action: 'clarify',
      reply_locale: 'en',
      blocks: [],
      cards: [],
      clarify: 'open',
      open_question: 'Do you want help with school or work?',
      limits: 'none',
      crisis_route: 'none',
      live: { lane: 'none', resource_id: '' },
      offer: [],
      identifying_details_seen: false,
    };
    const reply = await runChatPipeline(modelReply, 'I need help.', DEFAULT_PROFILE, kb, removeVerifier);
    expect(reply.kind).toBe('clarify');
    if (reply.kind === 'clarify') {
      expect(reply.ask).toBe('topic');
    }
  });

  it('runLivePipeline keeps verified items and drops items rejected by verifyLiveItem or verifier', async () => {
    const pageText = htmlToText(TEST_PAGE_SIMPLE_HTML);
    const now = new Date('2026-12-15T15:00:00Z');
    const keepVerifier: Verifier = {
      async verifyBlocks(b) {
        return b.map(() => 'keep');
      },
      async verifyLiveItems(items) {
        return items.map(() => 'keep');
      },
      async verifyTranslations(p) {
        return p.map(() => 'keep');
      },
    };
    const res = kb.resources[0];
    const result = await runLivePipeline(
      {
        reply_locale: 'en',
        items: [
          {
            kind: 'event',
            text: 'Spring Workshop on April 14, 2027 from 1:00 PM to 3:00 PM at Main Hall.',
            quote: 'Spring Workshop: April 14, 2027 from 1:00 PM to 3:00 PM at Main Hall.',
            date: '2027-04-14',
            start: '13:00',
            end: '15:00',
            place: 'Main Hall',
          },
          {
            kind: 'event',
            text: 'Invented event not on page.',
            quote: 'Not on the page at all.',
            date: '2027-04-15',
            start: '',
            end: '',
            place: '',
          },
        ],
      },
      pageText,
      now,
      keepVerifier,
      { resourceId: res.id, url: res.url, fallbackLocale: 'en' },
    );
    expect(result.kind).toBe('found');
    if (result.kind === 'found') {
      expect(result.items.length).toBe(1);
      expect(result.items[0]?.date).toBe('2027-04-14');
    }
  });

  it('renders all Reply, LiveResult, and WebResult kinds cleanly', () => {
    const res = kb.resources[0];
    const replies: Reply[] = [
      {
        kind: 'answer',
        locale: 'en',
        blocks: [
          {
            text: { segments: [{ t: 'text', v: 'Start with ' }, { t: 'resource', id: res.id }] },
            sources: [`r:${res.id}`],
          },
        ],
        cards: [{ ref: `r:${res.id}` }],
        live: null,
        offer: ['plan'],
      },
      { kind: 'clarify', locale: 'en', ask: 'area', lead: null },
      {
        kind: 'limits_and_refer',
        locale: 'en',
        limits: 'legal',
        blocks: [],
        cards: [{ ref: `r:${res.id}` }],
        referTo: [res.id],
      },
      { kind: 'escalate', locale: 'en', route: kb.crisis_routes[0].id, lead: null },
      { kind: 'no_source', locale: 'en', helpIds: [...kb.general_help_ids], live: null },
      { kind: 'off_topic', locale: 'en' },
      {
        kind: 'fail_closed',
        locale: 'en',
        cards: [{ ref: `r:${res.id}` }],
        helpIds: [...kb.general_help_ids],
        reason: 'invalid_reply',
      },
    ];

    for (const r of replies) {
      const html = renderToStaticMarkup(React.createElement(ReplyView, { reply: r, kb, locale: 'en' }));
      expect(html).toContain(`data-reply-kind="${r.kind}"`);
    }

    const liveResults: LiveResult[] = [
      {
        kind: 'found',
        locale: 'en',
        resourceId: res.id,
        url: res.url,
        readAt: '2026-12-15T15:00:00.000Z',
        items: [
          {
            kind: 'hours',
            text: 'Open Monday to Friday.',
            quote: 'Open Monday to Friday.',
            date: null,
            start: null,
            end: null,
            place: null,
          },
        ],
      },
      { kind: 'nothing_found', locale: 'en', resourceId: res.id, url: res.url, readAt: '2026-12-15T15:00:00.000Z' },
      { kind: 'unreadable', locale: 'en', resourceId: res.id, url: res.url },
    ];
    for (const lr of liveResults) {
      const html = renderToStaticMarkup(React.createElement(LiveResultView, { result: lr, kb, locale: 'en' }));
      expect(html).toContain(`data-live-result="${lr.kind}"`);
      expect(html).toContain('data-source-badge="official_live"');
    }

    const webResults: WebResult[] = [
      {
        kind: 'shown',
        locale: 'en',
        text: 'Programs serve ages 14 to 26.',
        citations: [{ start: 0, end: 29, url: res.url, title: 'Source' }],
        suggestionsHtml: '<div><a href="https://www.google.com/search?q=ny">NY</a></div>',
        readAt: '2026-12-15T15:00:00.000Z',
      },
      {
        kind: 'withheld',
        locale: 'en',
        suggestionsHtml: '<div><a href="https://www.google.com/search?q=ny">NY</a></div>',
        readAt: '2026-12-15T15:00:00.000Z',
      },
      { kind: 'unavailable', locale: 'en' },
    ];
    for (const wr of webResults) {
      const html = renderToStaticMarkup(React.createElement(WebBlock, { result: wr, kb, locale: 'en' }));
      expect(html).toContain(`data-web-block="${wr.kind}"`);
      expect(html).toContain('data-source-badge="web"');
    }
  });
});

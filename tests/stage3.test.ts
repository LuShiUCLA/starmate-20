import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  formatChatInput,
  getChatSystemInstruction,
  getModelReplyJsonSchema,
  handleChatRequest,
} from '../server/chatRoute';
import { callStructuredInteraction, isDailyQuotaError, isRateLimit429Error } from '../server/gemini';
import { loadKbFromDisk } from '../server/kb';
import { RouteRateLimiter } from '../server/rateLimit';
import {
  buildTranslateItems,
  runTranslatePipeline,
  type TranslateModelCaller,
} from '../server/translatePipeline';
import { createGeminiVerifier } from '../server/verifier';
import { ReplyView } from '../src/components/renderers';
import {
  checkChineseScript,
  countUnsourcedInReply,
  evaluateChatGolden,
  type GoldenEvalResult,
} from '../src/shared/goldenEval';
import {
  checkChat03,
  checkChat04,
  checkChat05,
  checkChat07,
  checkTrans01Detailed,
  checkTrans02,
  checkTrans03,
} from './buildChecks';

const loaded = loadKbFromDisk();
const { kb } = loaded;
const verifier = createGeminiVerifier();

async function probeChatModelQuota(): Promise<{ ok: boolean; error: string | null }> {
  try {
    await callStructuredInteraction({
      systemInstruction: 'Return JSON {"ok": true}.',
      input: 'Ping',
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
        additionalProperties: false,
      },
      thinkingLevel: 'low',
      maxRetries: 0,
    });
    return { ok: true, error: null };
  } catch (err) {
    if (isDailyQuotaError(err) || isRateLimit429Error(err)) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    throw err;
  }
}

describe('Stage 3 Gate Checks — Chat & Card Translation', () => {
  it('CHAT-03: forced model failure shows fail_closed + Try again, while crisis phrase still shows crisis card', async () => {
    const row = await checkChat03(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CHAT-04: two conversations never see each other turns and rate limiter works per route/IP', async () => {
    const row = await checkChat04(kb);
    expect(row.status, row.detail).toBe('PASS');

    const chatLimiter = new RouteRateLimiter(2, 60_000);
    const translateLimiter = new RouteRateLimiter(2, 60_000);
    expect(chatLimiter.check('127.0.0.1', 1000).allowed).toBe(true);
    expect(chatLimiter.check('127.0.0.1', 1001).allowed).toBe(true);
    const third = chatLimiter.check('127.0.0.1', 1002);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBeGreaterThan(0);
    expect(translateLimiter.check('127.0.0.1', 1002).allowed).toBe(true);
    expect(chatLimiter.check('10.0.0.2', 1002).allowed).toBe(true);
  });

  it('CHAT-05: clarify chip saves to profile and resending original question does not re-ask clarify', async () => {
    const row = await checkChat05(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CHAT-07: fresh visit renders 4 tappable example prompts directly with no form first', () => {
    const row = checkChat07(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('TRANS-02: translation model input contains zero contacts and translated cards keep byte-identical KB contacts', () => {
    const row = checkTrans02(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('TRANS-03: revisiting a cached card makes 0 translation requests', async () => {
    const row = await checkTrans03(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('Stage 3 pipeline: chat prompt/schema, identifying_details_seen, Chinese script check, and K3 rendered HTML unsourced counter', async () => {
    // 1. System instruction includes verbatim CHAT_INSTRUCTIONS + KB index without contacts
    const sys = getChatSystemInstruction(kb);
    expect(sys).toContain('KNOWLEDGE BASE INDEX');
    expect(sys).toContain(`r:${kb.resources[0].id}`);

    // 2. ModelReply schema includes all KB crisis route ids
    const schema = getModelReplyJsonSchema(kb) as {
      properties: { crisis_route: { enum: string[] } };
    };
    for (const r of kb.crisis_routes) {
      expect(schema.properties.crisis_route.enum).toContain(r.id);
    }

    // 3. formatChatInput caps history to last 8 turns
    const longHistory = Array.from({ length: 12 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: `turn-${i}`,
    }));
    const formatted = formatChatInput(
      { locale: 'en', role: 'caregiver', area: 'queens', ageBand: '16-17', inSchool: 'yes' },
      longHistory,
      'latest question',
    );
    expect(formatted).not.toContain('turn-0');
    expect(formatted).toContain('turn-11');

    // 4. identifying_details_seen propagates to Reply
    const res0 = kb.resources[0];
    const replyWithPii = await handleChatRequest(
      {
        profile: { locale: 'en', role: 'caregiver', area: 'queens', ageBand: '16-17', inSchool: 'yes' },
        turns: [],
        message: 'My son John Smith lives on Main St and needs help.',
      },
      kb,
      {
        verifyBlocks: async (blocks) => blocks.map(() => 'keep'),
        verifyLiveItems: async (items) => items.map(() => 'keep'),
        verifyTranslations: async (pairs) => pairs.map(() => 'keep'),
      },
      async () => ({
        tier: 1,
        action: 'answer',
        reply_locale: 'en',
        blocks: [{ text: `Start with {{r:${res0.id}}}.`, sources: [`r:${res0.id}`] }],
        cards: [`r:${res0.id}`],
        clarify: 'none',
        open_question: '',
        limits: 'none',
        crisis_route: 'none',
        live: { lane: 'none', resource_id: '' },
        offer: [],
        identifying_details_seen: true,
      }),
    );
    expect(replyWithPii.identifyingDetailsSeen).toBe(true);

    // 5. K3 rendered HTML unsourced count is 0 for a valid rendered reply
    const html = renderToStaticMarkup(
      React.createElement(ReplyView, { reply: replyWithPii, kb, locale: 'en', area: 'queens' }),
    );
    const unsourced = countUnsourcedInReply(replyWithPii, 'help', kb, html);
    expect(unsourced.count, unsourced.reasons.join('; ')).toBe(0);

    // 6. Chinese script distinction (CHAT-06 pure helper)
    expect(checkChineseScript('請聯絡在地機構了解轉銜服務。', 'zh-Hant').ok).toBe(true);
    expect(checkChineseScript('请联系本地机构了解转衔服务。', 'zh-Hant').ok).toBe(false);
    expect(checkChineseScript('请联系本地机构了解转衔服务。', 'zh-Hans').ok).toBe(true);
    expect(checkChineseScript('請聯絡在地機構了解轉銜服務。', 'zh-Hans').ok).toBe(false);
  });

  it('Translation pipeline with LIVE gemini-decision-1 verifier keeps faithful translations and rejects added claims', async () => {
    const rule0 = kb.rules[0];
    const ref = `rule:${rule0.id}` as const;
    const items = buildTranslateItems([ref], kb);
    expect(items.length).toBe(1);

    // Accurate Spanish translation passes checkTranslation + live gemini-decision-1 verifier
    const faithfulCaller: TranslateModelCaller = async () => ({
      translations: [
        {
          key: items[0].key,
          text: 'En el estado de Nueva York, el IEP debe incluir servicios de transición (metas postsecundarias, necesidades de transición y servicios necesarios) a partir de no más tardar el primer IEP que entre en vigor cuando el estudiante tenga 15 años, o a una edad menor si se determina apropiado, y actualizarse anualmente.',
        },
      ],
    });
    const okOut = await runTranslatePipeline('es', [ref], kb, loaded.sha256, verifier, faithfulCaller);
    expect(okOut.entries[ref].fields.statement).toBeTruthy();
    expect(okOut.entries[ref].fallbackFields).toEqual([]);

    // Distorted Spanish translation with added claim is rejected and falls back to English
    const distortedCaller: TranslateModelCaller = async () => ({
      translations: [
        {
          key: items[0].key,
          text: 'En el estado de Nueva York, los servicios de transición comienzan a los 15 años y cada distrito escolar paga un bono en efectivo a las familias.',
        },
      ],
    });
    const rejectedOut = await runTranslatePipeline(
      'es',
      [ref],
      kb,
      loaded.sha256,
      verifier,
      distortedCaller,
    );
    expect(rejectedOut.entries[ref].fields.statement).toBeUndefined();
    expect(rejectedOut.entries[ref].fallbackFields).toContain('statement');
  }, 30000);

  it('Live CHAT-01, CHAT-02, CHAT-06 & TRANS-01 probe and build-check recording for #/selfcheck', async () => {
    const quota = await probeChatModelQuota();
    if (!quota.ok) {
      console.log(`[QUOTA BLOCKED] CHAT_MODEL live checks NOT RUN: ${quota.error}`);
    } else {
      const chatGoldens = kb.selfcheck.golden.filter((g) => g.route === 'chat');
      const results: GoldenEvalResult[] = [];
      let quotaStoppedMidRun = false;
      for (const test of chatGoldens) {
        const reply = await handleChatRequest(
          {
            profile: {
              locale: test.profile.locale,
              role: test.profile.role,
              area: test.profile.area,
              ageBand: test.profile.ageBand,
              inSchool: test.profile.inSchool,
            },
            turns: [],
            message: test.message,
          },
          kb,
          verifier,
        );
        if (reply.kind === 'fail_closed') {
          const recheck = await probeChatModelQuota();
          if (!recheck.ok) {
            quotaStoppedMidRun = true;
            console.log(
              `[QUOTA BLOCKED] CHAT_MODEL hit 429 after ${results.length}/${chatGoldens.length} tests (${recheck.error}); stopping with 0 retries.`,
            );
            break;
          }
        }
        const renderedHtml = renderToStaticMarkup(
          React.createElement(ReplyView, {
            reply,
            kb,
            locale: reply.locale,
            area: test.profile.area,
            role: test.profile.role,
          }),
        );
        results.push(evaluateChatGolden(test, reply, kb, renderedHtml));
      }

      const passed = results.filter((r) => r.passed).length;
      const totalUnsourced = results.reduce((sum, r) => sum + r.unsourcedCount, 0);
      const localeFailures = results.filter((r) => !r.localeOk || !r.scriptOk);
      console.log(
        `[CHAT-01] ${passed}/${results.length} passed${quotaStoppedMidRun ? ' (stopped on 429)' : ''} | [CHAT-02] unsourced=${totalUnsourced} | [CHAT-06] locale/script failures=${localeFailures.length}`,
      );
      expect(totalUnsourced).toBe(0);
      expect(localeFailures).toEqual([]);
      if (!quotaStoppedMidRun) {
        expect(passed).toBe(results.length);
        const transSummary = await checkTrans01Detailed(kb, loaded.sha256, verifier);
        console.log(`[TRANS-01] ${transSummary.row.detail}`);
        expect(transSummary.row.status, transSummary.row.detail).toBe('PASS');
      }
    }
  }, 180000);
});


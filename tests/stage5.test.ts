import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loadKbFromDisk } from '../server/kb';
import { handlePlanRequest } from '../server/planRoute';
import { createGeminiVerifier } from '../server/verifier';
import { TranslationProvider } from '../src/client/TranslationContext';
import { PlanStepCard } from '../src/components/plan/PlanStepCard';
import { ModelText, ReplyView } from '../src/components/renderers';
import { PlanScreen } from '../src/screens/PlanScreen';
import { summarizeSelfCheckRows } from '../src/screens/SelfCheckScreen';
import { countUnsourcedInPlan, evaluatePlanGolden } from '../src/shared/goldenEval';
import { buildBasicPlan } from '../src/shared/plan';
import type { CheckRow, PlanRequest, Reply } from '../src/shared/types';
import {
  checkPlan01,
  checkPlan02,
  checkPlan03,
  checkPlan04,
  checkPlan05,
  checkPlan06,
  checkPlan09,
  checkPlan10,
  checkPlan11,
  runAllBuildChecks,
} from './buildChecks';

const loaded = loadKbFromDisk();
const { kb } = loaded;
const verifier = createGeminiVerifier();

describe('Stage 5 Gate Checks — Plans for Training, Recreation and Career', () => {
  it('PLAN-01: validatePlan accepts a valid plan built from real ids', () => {
    const row = checkPlan01(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('PLAN-02: validatePlan rejects resources that do not serve the profile area', () => {
    const row = checkPlan02(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('PLAN-03: validatePlan rejects missing requested pillar, unrequested non-foundation pillar, and > 3 foundation steps', () => {
    const row = checkPlan03(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('PLAN-04: validatePlan rejects slots outside horizon range and for to_age_26 below age band or outside milestone age range', () => {
    const row = checkPlan04(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('PLAN-05: validatePlan rejects unknown refs and duplicate ref + slot', () => {
    const row = checkPlan05(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('PLAN-06: bad number, date, weekday, time, or live-verified unsupported claim in plan note is dropped while step stays', async () => {
    const row = await checkPlan06(kb);
    console.log(`[PLAN-06] ${row.status}: ${row.detail}`);
    expect(row.status, row.detail).toBe('PASS');
  }, 30000);

  it('PLAN-09: forced model failure returns valid basic plan and all 840 combinations pass validatePlan', async () => {
    const row = await checkPlan09(kb);
    console.log(`[PLAN-09] ${row.status}: ${row.detail}`);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('PLAN-10: saved plans support save, reopen, mark done, delete, max-5 cap, and idempotent double-save', () => {
    const row = checkPlan10(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('PLAN-11: rendered step titles across all 4 locales use KB step-type label + untranslated resource name or KB/F15 title', () => {
    const row = checkPlan11(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('Chat reply with offer:["plan"] renders "Build a plan" button preselecting matching pillars', () => {
    const careerRes = kb.resources.find((r) => r.pillars.includes('career'))!;
    const reply: Reply = {
      kind: 'answer',
      locale: 'en',
      blocks: [
        {
          text: { segments: [{ t: 'text', v: 'You can start with ' }, { t: 'resource', id: careerRes.id }] },
          sources: [`r:${careerRes.id}`],
        },
      ],
      cards: [{ ref: `r:${careerRes.id}` }],
      live: null,
      offer: ['plan'],
    };

    const html = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: loaded.sha256 },
        React.createElement(ReplyView, { reply, kb, locale: 'en' }),
      ),
    );

    expect(html).toContain('data-testid="offer-plan-button"');
    expect(html).toContain('href="#/plan?pillars=');
    expect(html).toContain('career');
  });

  it('PlanScreen renders vertical age timeline for to_age_26, printable one-page layout, and 0 unsourced items', () => {
    const req: PlanRequest = {
      pillars: ['training', 'recreation', 'career'],
      horizon: 'to_age_26',
      interests: 'music',
      profile: {
        locale: 'en',
        role: 'caregiver',
        area: 'brooklyn',
        ageBand: '14-15',
        inSchool: 'yes',
      },
    };
    const plan = buildBasicPlan(req, kb);

    const html = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: loaded.sha256 },
        React.createElement(PlanScreen, {
          kb,
          locale: 'en',
          role: 'caregiver',
          profile: req.profile,
          plans: [plan],
          onUpdateProfile: () => undefined,
          onSavePlan: () => undefined,
          onUpdatePlan: () => undefined,
          onDeletePlan: () => undefined,
        }),
      ),
    );

    expect(html).toContain('data-testid="plan-age-timeline"');
    expect(html).toContain('data-testid="plan-print-button"');
    expect(html).toContain('print-only');

    const stepHtml = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: loaded.sha256 },
        React.createElement(
          'div',
          null,
          plan.intro ? React.createElement(ModelText, { value: plan.intro, kb, locale: plan.locale }) : null,
          ...plan.steps.map((step) =>
            React.createElement(PlanStepCard, { key: step.key, step, kb, locale: plan.locale, readOnly: true }),
          ),
        ),
      ),
    );
    const unsourced = countUnsourcedInPlan(plan, kb, stepHtml);
    expect(unsourced.count, unsourced.reasons.join('; ')).toBe(0);
  });

  it('PLAN-07 & PLAN-08: live stored route="plan" golden tests (max 1 live CHAT_MODEL attempt if 429 quota reached)', async () => {
    const planTests = kb.selfcheck.golden.filter((g) => g.route === 'plan');
    expect(planTests.length).toBe(5);

    const results = [];
    let quotaHit = false;

    for (const test of planTests) {
      const req: PlanRequest = {
        pillars: test.expect.pillars ?? ['training', 'recreation', 'career'],
        horizon: test.expect.horizon ?? '4_weeks',
        interests: test.expect.interests ?? '',
        profile: { ...test.profile },
      };

      const outcome = await handlePlanRequest(req, kb, verifier);
      if (outcome.quotaExceeded) {
        quotaHit = true;
        // Even on 429, real users still get a valid basic plan
        expect(outcome.plan.basic).toBe(true);
        const evalFallback = evaluatePlanGolden(test, outcome.plan, kb);
        expect(evalFallback.passed, evalFallback.failures.join('; ')).toBe(true);
        console.log(
          `[PLAN-07 / PLAN-08] NOT RUN: CHAT_MODEL returned HTTP 429 on ${test.id}; graceful basic-plan fallback verified (${outcome.plan.steps.length} steps, 0 unsourced). Stopping with 0 retries.`,
        );
        break;
      }

      const rendered = renderToStaticMarkup(
        React.createElement(
          TranslationProvider,
          { kbSha256: loaded.sha256 },
          React.createElement(
            'div',
            null,
            outcome.plan.intro
              ? React.createElement(ModelText, { value: outcome.plan.intro, kb, locale: outcome.plan.locale })
              : null,
            ...outcome.plan.steps.map((step) =>
              React.createElement(PlanStepCard, {
                key: step.key,
                step,
                kb,
                locale: outcome.plan.locale,
                readOnly: true,
              }),
            ),
          ),
        ),
      );

      const ev = evaluatePlanGolden(test, outcome.plan, kb, rendered);
      results.push(ev);
      expect(ev.passed, `${test.id}: ${ev.failures.join('; ')}`).toBe(true);
      expect(ev.unsourcedCount).toBe(0);
    }

    if (!quotaHit) {
      console.log(`[PLAN-07 / PLAN-08] PASS: All ${results.length}/5 live plan golden tests passed with 0 unsourced items.`);
      expect(results.length).toBe(5);
    }
  }, 60000);

  it('Self-check summary includes all 34 conversation tests (24 chat + 3 live + 2 search + 5 plan)', () => {
    const activeGolden = kb.selfcheck.golden.filter(
      (g) => g.route === 'chat' || g.route === 'live' || g.route === 'search' || g.route === 'plan',
    );
    expect(activeGolden.length).toBe(34);

    const mockInstant: CheckRow[] = Array.from({ length: 24 }, (_, i) => ({
      id: `I-${i}`,
      title: 't',
      status: 'PASS',
      detail: 'ok',
    }));
    const mockBuild: CheckRow[] = [
      ...Array.from({ length: 43 }, (_, i) => ({
        id: `B-${i}`,
        title: 't',
        status: 'PASS' as const,
        detail: 'ok',
      })),
      { id: 'TRANS-01', title: 't', status: 'NOT RUN', detail: 'quota' },
      { id: 'LIVE-06', title: 't', status: 'NOT RUN', detail: 'quota' },
    ];
    const mockConv: CheckRow[] = activeGolden.map((g) => ({
      id: g.id,
      title: g.id,
      status: 'NOT RUN',
      detail: 'not run',
    }));

    const summary = summarizeSelfCheckRows(mockInstant, mockBuild, mockConv);
    expect(summary.passCount).toBe(67);
    expect(summary.failCount).toBe(0);
    expect(summary.notRunCount).toBe(36);
  });

  it('runAllBuildChecks refreshes .selfcheck-build-results.json with at least all 45 Stage 1-5 build checks', async () => {
    const results = await runAllBuildChecks(loaded);
    expect(results.rows.length).toBeGreaterThanOrEqual(45);
    const failed = results.rows.filter((r) => r.status === 'FAIL');
    expect(
      failed,
      failed.map((f) => `${f.id}: ${f.detail}`).join('\n'),
    ).toHaveLength(0);

    const summaryLines = results.rows.map((r) => `  ${r.id}: ${r.status} — ${r.detail}`);
    console.log(`[Stage 5 Build Checks] Total=${results.rows.length}, Pass=${results.rows.filter((r) => r.status === 'PASS').length}, NotRun=${results.rows.filter((r) => r.status === 'NOT RUN').length}\n${summaryLines.join('\n')}`);
  }, 60000);
});

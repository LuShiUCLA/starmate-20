import React, { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { CrisisCard } from '../components/cards';
import { AlertTriangleIcon, CheckShieldIcon, InfoIcon, ListChecksIcon, XIcon } from '../components/Icons';
import { PlanStepCard } from '../components/plan/PlanStepCard';
import { LiveResultView, ModelText, ReplyView, WebBlock } from '../components/renderers';
import { StarCharacter } from '../components/StarCharacter';
import { I18N_BUNDLE, t } from '../i18n';
import { runInstantChecks } from '../shared/checks';
import {
  evaluateChatGolden,
  evaluateLiveGolden,
  evaluatePlanGolden,
  evaluateSearchGolden,
  type GoldenEvalResult,
} from '../shared/goldenEval';
import { CSS_COLOR_TOKENS } from '../shared/kbUtils';
import { crisisScreen } from '../shared/locks';
import {
  AreaId,
  BuildResults,
  BuildResultsSchema,
  CheckRow,
  CheckStatus,
  KnowledgeBase,
  LiveResponseSchema,
  LiveResult,
  Locale,
  pick,
  Plan,
  PlanSchema,
  Reply,
  ReplySchema,
  WebResult,
  WebResultSchema,
} from '../shared/types';

export function summarizeSelfCheckRows(
  instantRows: readonly CheckRow[],
  buildRows: readonly CheckRow[],
  convRows: readonly CheckRow[],
): { passCount: number; failCount: number; notRunCount: number; totalCount: number } {
  const allRows = [...instantRows, ...buildRows, ...convRows];
  return {
    passCount: allRows.filter((r) => r.status === 'PASS').length,
    failCount: allRows.filter((r) => r.status === 'FAIL').length,
    notRunCount: allRows.filter((r) => r.status === 'NOT RUN').length,
    totalCount: allRows.length,
  };
}

interface SelfCheckScreenProps {
  rawKb: unknown;
  kb: KnowledgeBase;
  locale: Locale;
}

function readComputedColorTokens(): Record<string, string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {};
  }
  const style = window.getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const token of Object.keys(CSS_COLOR_TOKENS)) {
    out[token] = style.getPropertyValue(token).trim();
  }
  return out;
}

function renderReplyToHtml(reply: Reply, kb: KnowledgeBase, area: AreaId | null): string {
  if (typeof document === 'undefined') return '';
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(
        <ReplyView
          reply={reply}
          kb={kb}
          locale={reply.locale}
          area={area}
          clarifyDisabled
        />,
      );
    });
    return host.innerHTML;
  } finally {
    root.unmount();
  }
}

function renderLiveResultsToHtml(
  results: readonly LiveResult[],
  kb: KnowledgeBase,
  locale: Locale,
): string {
  if (typeof document === 'undefined') return '';
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(
        <div>
          {results.map((r, idx) => (
            <LiveResultView key={idx} result={r} kb={kb} locale={locale} defaultQuoteOpen />
          ))}
        </div>,
      );
    });
    return host.innerHTML;
  } finally {
    root.unmount();
  }
}

function renderWebResultToHtml(web: WebResult, kb: KnowledgeBase, locale: Locale): string {
  if (typeof document === 'undefined') return '';
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(<WebBlock result={web} lane="web" kb={kb} locale={locale} />);
    });
    return host.innerHTML;
  } finally {
    root.unmount();
  }
}

function renderPlanToHtml(plan: Plan, kb: KnowledgeBase): string {
  if (typeof document === 'undefined') return '';
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(
        <div>
          {plan.intro && <ModelText value={plan.intro} kb={kb} locale={plan.locale} />}
          {plan.steps.map((step) => (
            <PlanStepCard key={step.key} step={step} kb={kb} locale={plan.locale} readOnly />
          ))}
        </div>,
      );
    });
    return host.innerHTML;
  } finally {
    root.unmount();
  }
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export const SelfCheckScreen: React.FC<SelfCheckScreenProps> = ({ rawKb, kb, locale }) => {
  const [buildResults, setBuildResults] = useState<BuildResults | null>(null);
  const [loadingBuild, setLoadingBuild] = useState(true);
  const [runningBuild, setRunningBuild] = useState(false);
  const [buildBanner, setBuildBanner] = useState<{
    kind: 'done' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [crisisInput, setCrisisInput] = useState('');
  const [crisisArea, setCrisisArea] = useState<AreaId | ''>('');

  // Part 3: Conversation checks state (Stage 3 chat + Stage 4 live & search + Stage 5 plan routes)
  const activeGoldenTests = useMemo(
    () =>
      kb.selfcheck.golden.filter(
        (g) =>
          g.route === 'chat' ||
          g.route === 'live' ||
          g.route === 'search' ||
          g.route === 'plan',
      ),
    [kb.selfcheck.golden],
  );
  const [convResults, setConvResults] = useState<Record<string, GoldenEvalResult>>({});
  const [runningConv, setRunningConv] = useState(false);
  const [convStatusBanner, setConvStatusBanner] = useState<{
    kind: 'done' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [convWaitSeconds, setConvWaitSeconds] = useState<number | null>(null);
  const [convElapsedSec, setConvElapsedSec] = useState(0);
  const convAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      convAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!runningConv) return;
    const started = Date.now();
    setConvElapsedSec(0);
    const interval = window.setInterval(() => {
      setConvElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(interval);
  }, [runningConv]);

  const instantRows = useMemo(() => {
    const cssVars = readComputedColorTokens();
    return runInstantChecks(rawKb, kb, I18N_BUNDLE, cssVars);
  }, [rawKb, kb]);

  const matchedCrisisRouteId = useMemo(
    () => (crisisInput.trim().length > 0 ? crisisScreen(crisisInput, kb) : null),
    [crisisInput, kb],
  );
  const matchedCrisisRoute = useMemo(
    () =>
      matchedCrisisRouteId
        ? (kb.crisis_routes.find((r) => r.id === matchedCrisisRouteId) ?? null)
        : null,
    [matchedCrisisRouteId, kb],
  );

  useEffect(() => {
    let cancelled = false;
    fetch('/api/selfcheck/build')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((json) => {
        if (cancelled) return;
        const parsed = BuildResultsSchema.safeParse(json);
        if (parsed.success) {
          setBuildResults(parsed.data);
        }
      })
      .catch(() => {
        // Leave null so UI shows calm error state if needed
      })
      .finally(() => {
        if (!cancelled) setLoadingBuild(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRunBuildChecks = async () => {
    setRunningBuild(true);
    setBuildBanner(null);
    try {
      const res = await fetch('/api/selfcheck/build', { method: 'POST' });
      if (res.status === 429) {
        setBuildBanner({ kind: 'warn', text: t(locale, 'selfcheck.build_rate_limited') });
        return;
      }
      if (res.status === 403) {
        setBuildBanner({ kind: 'warn', text: t(locale, 'selfcheck.build_disabled') });
        return;
      }
      if (!res.ok) {
        setBuildBanner({ kind: 'error', text: t(locale, 'selfcheck.build_error') });
        return;
      }
      const json = await res.json();
      const parsed = BuildResultsSchema.safeParse(json);
      if (parsed.success) {
        setBuildResults(parsed.data);
        setBuildBanner({ kind: 'done', text: t(locale, 'selfcheck.build_done') });
      } else {
        setBuildBanner({ kind: 'error', text: t(locale, 'selfcheck.build_error') });
      }
    } catch {
      setBuildBanner({ kind: 'error', text: t(locale, 'selfcheck.build_error') });
    } finally {
      setRunningBuild(false);
    }
  };

  const handleRunConversationChecks = async () => {
    if (runningConv) return;
    const controller = new AbortController();
    convAbortRef.current = controller;
    setRunningConv(true);
    setConvResults({});
    setConvStatusBanner(null);
    setConvWaitSeconds(null);

    const fetchWithRateLimitWait = async (
      url: string,
      payload: unknown,
    ): Promise<Response | null> => {
      while (!controller.signal.aborted) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify(payload),
        });

        if (res.status === 429) {
          const headerRetry = Number(res.headers.get('Retry-After'));
          let retrySec = Number.isFinite(headerRetry) && headerRetry > 0 ? headerRetry : 30;
          try {
            const body = (await res.json()) as { retryAfter?: number };
            if (typeof body.retryAfter === 'number' && body.retryAfter > 0) {
              retrySec = body.retryAfter;
            }
          } catch {
            // keep header retrySec
          }

          let remaining = Math.ceil(retrySec);
          while (remaining > 0 && !controller.signal.aborted) {
            setConvWaitSeconds(remaining);
            await sleepAbortable(1000, controller.signal);
            remaining--;
          }
          setConvWaitSeconds(null);
          continue;
        }

        return res;
      }
      return null;
    };

    try {
      let stoppedForQuota = false;

      for (const test of activeGoldenTests) {
        if (controller.signal.aborted) break;

        if (test.route === 'chat') {
          const res = await fetchWithRateLimitWait('/api/chat', {
            profile: {
              locale: test.profile.locale,
              role: test.profile.role,
              area: test.profile.area,
              ageBand: test.profile.ageBand,
              inSchool: test.profile.inSchool,
            },
            turns: [],
            message: test.message,
          });
          if (!res || controller.signal.aborted) break;
          if (res.headers.get('X-StarMate-Quota-429') === '1') {
            stoppedForQuota = true;
            break;
          }
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} on ${test.id}`);
          }
          const json = await res.json();
          const reply = ReplySchema.parse(json);
          const renderedHtml = renderReplyToHtml(reply, kb, test.profile.area);
          const evalResult = evaluateChatGolden(test, reply, kb, renderedHtml);
          setConvResults((prev) => ({ ...prev, [test.id]: evalResult }));
        } else if (test.route === 'live') {
          const resourceId = test.expect.resource ?? '';
          const res = await fetchWithRateLimitWait('/api/live', {
            resourceId,
            question: test.message,
            locale: test.locale,
          });
          if (!res || controller.signal.aborted) break;
          if (res.headers.get('X-StarMate-Quota-429') === '1') {
            stoppedForQuota = true;
            break;
          }
          if (res.status === 503) {
            try {
              const body = (await res.json()) as { quotaExceeded?: boolean };
              if (body.quotaExceeded) {
                stoppedForQuota = true;
                break;
              }
            } catch {
              // fall through
            }
            throw new Error(`HTTP 503 on ${test.id}`);
          }
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} on ${test.id}`);
          }
          const json = await res.json();
          const parsed = LiveResponseSchema.parse(json);
          const renderedHtml = renderLiveResultsToHtml(parsed.results, kb, test.locale);
          const evalResult = evaluateLiveGolden(test, parsed.results, kb, renderedHtml);
          setConvResults((prev) => ({ ...prev, [test.id]: evalResult }));
        } else if (test.route === 'search') {
          const areaObj = test.profile.area
            ? kb.areas.find((a) => a.id === test.profile.area)
            : null;
          const areaLabel = areaObj ? pick(areaObj.label, test.locale) : undefined;
          const res = await fetchWithRateLimitWait('/api/search', {
            question: test.message,
            ...(areaLabel ? { areaLabel } : {}),
            locale: test.locale,
          });
          if (!res || controller.signal.aborted) break;
          if (res.headers.get('X-StarMate-Quota-429') === '1') {
            stoppedForQuota = true;
            break;
          }
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} on ${test.id}`);
          }
          const json = await res.json();
          const web = WebResultSchema.parse(json);
          const renderedHtml = renderWebResultToHtml(web, kb, test.locale);
          const evalResult = evaluateSearchGolden(test, web, kb, renderedHtml);
          setConvResults((prev) => ({ ...prev, [test.id]: evalResult }));
        } else if (test.route === 'plan') {
          const res = await fetchWithRateLimitWait('/api/plan', {
            pillars: test.expect.pillars ?? ['training', 'recreation', 'career'],
            horizon: test.expect.horizon ?? '4_weeks',
            interests: test.expect.interests ?? '',
            profile: {
              locale: test.profile.locale,
              role: test.profile.role,
              area: test.profile.area,
              ageBand: test.profile.ageBand,
              inSchool: test.profile.inSchool,
            },
          });
          if (!res || controller.signal.aborted) break;
          if (
            res.headers.get('X-StarMate-Quota-429') === '1' ||
            res.headers.get('X-StarMate-Plan-Fallback') === 'quota_429'
          ) {
            stoppedForQuota = true;
            break;
          }
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} on ${test.id}`);
          }
          const json = await res.json();
          const plan = PlanSchema.parse(json);
          const renderedHtml = renderPlanToHtml(plan, kb);
          const evalResult = evaluatePlanGolden(test, plan, kb, renderedHtml);
          setConvResults((prev) => ({ ...prev, [test.id]: evalResult }));
        }
      }

      if (stoppedForQuota) {
        setConvStatusBanner({
          kind: 'warn',
          text: t(locale, 'selfcheck.conversation_quota_stopped'),
        });
      } else if (!controller.signal.aborted) {
        setConvStatusBanner({ kind: 'done', text: t(locale, 'selfcheck.conversation_done') });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setConvStatusBanner({ kind: 'warn', text: t(locale, 'selfcheck.conversation_stopped') });
      } else {
        setConvStatusBanner({
          kind: 'error',
          text: err instanceof Error ? err.message : t(locale, 'selfcheck.build_error'),
        });
      }
    } finally {
      setConvWaitSeconds(null);
      if (convAbortRef.current === controller) {
        convAbortRef.current = null;
      }
      setRunningConv(false);
    }
  };

  const handleStopConversationChecks = () => {
    convAbortRef.current?.abort();
  };

  const convRows: CheckRow[] = useMemo(() => {
    return activeGoldenTests.map((test) => {
      const routeLabel =
        test.route === 'live'
          ? t(locale, 'selfcheck.conversation_route_live')
          : test.route === 'search'
            ? t(locale, 'selfcheck.conversation_route_search')
            : test.route === 'plan'
              ? t(locale, 'selfcheck.conversation_route_plan')
              : t(locale, 'selfcheck.conversation_route_chat');
      const displayTitle =
        test.message.trim().length > 0
          ? test.message
          : `${(test.expect.pillars ?? []).join(', ')} · ${test.expect.horizon ?? ''} (${test.profile.area ?? ''}, ${test.profile.ageBand ?? ''})`;
      const result = convResults[test.id];
      if (!result) {
        const expectedParts = [
          routeLabel,
          test.expect.resource ? `resource ${test.expect.resource}` : null,
          test.expect.horizon ? `horizon ${test.expect.horizon}` : null,
          test.expect.pillars?.length ? `pillars [${test.expect.pillars.join(', ')}]` : null,
          test.expect.tiers?.length ? `tiers [${test.expect.tiers.join(', ')}]` : null,
          test.expect.actions?.length ? `actions [${test.expect.actions.join(', ')}]` : null,
          `locale ${test.locale}`,
        ].filter(Boolean);
        return {
          id: test.id,
          title: displayTitle,
          status: 'NOT RUN' as CheckStatus,
          detail: `Expected ${expectedParts.join(', ')}.`,
        };
      }
      return {
        id: test.id,
        title: displayTitle,
        status: (result.passed ? 'PASS' : 'FAIL') as CheckStatus,
        detail: result.passed
          ? `${routeLabel} · ${result.gotSummary} · unsourced: ${result.unsourcedCount}`
          : `${routeLabel} · Expected: ${result.expectedSummary} | Got: ${result.gotSummary} | ${result.failures.join('; ')}`,
      };
    });
  }, [activeGoldenTests, convResults, locale]);

  const convDoneCount = Object.keys(convResults).length;
  const convPassCount = Object.values(convResults).filter((r) => r.passed).length;
  const totalUnsourcedCount = Object.values(convResults).reduce(
    (sum, r) => sum + r.unsourcedCount,
    0,
  );

  // Count EVERY check across Instant, Build, and Conversation checks (Stage 4 correction)
  const { passCount, failCount, notRunCount } = summarizeSelfCheckRows(
    instantRows,
    buildResults?.rows ?? [],
    convRows,
  );

  const renderStatusBadge = (status: CheckStatus) => {
    if (status === 'PASS') {
      return (
        <span className="sm-chip inline-flex items-center gap-1 bg-[var(--color-confirmed-bg)] px-2.5 py-0.5 text-xs font-bold text-[var(--color-confirmed-text)]">
          <CheckShieldIcon size={14} />
          <span>{t(locale, 'selfcheck.status_pass')}</span>
        </span>
      );
    }
    if (status === 'FAIL') {
      return (
        <span className="sm-chip inline-flex items-center gap-1 bg-[var(--color-crisis-bg)] px-2.5 py-0.5 text-xs font-bold text-[var(--color-crisis-text)]">
          <AlertTriangleIcon size={14} />
          <span>{t(locale, 'selfcheck.status_fail')}</span>
        </span>
      );
    }
    return (
      <span className="sm-chip inline-flex items-center gap-1 bg-[var(--color-confirm-needed-bg)] px-2.5 py-0.5 text-xs font-bold text-[var(--color-confirm-needed-text)]">
        <InfoIcon size={14} />
        <span>
          {status === 'CONFLICT'
            ? t(locale, 'selfcheck.status_conflict')
            : t(locale, 'selfcheck.status_not_run')}
        </span>
      </span>
    );
  };

  const renderRows = (rows: readonly CheckRow[]) => (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-[var(--color-border)] text-xs font-bold text-[var(--color-muted)]">
            <th className="py-2 pr-3">{t(locale, 'selfcheck.col_id')}</th>
            <th className="py-2 pr-3">{t(locale, 'selfcheck.col_status')}</th>
            <th className="py-2">{t(locale, 'selfcheck.col_detail')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-[var(--color-border)] last:border-b-0">
              <td className="py-3 pr-3 align-top font-mono text-xs font-bold text-[var(--color-ink)] whitespace-nowrap">
                {r.id}
              </td>
              <td className="py-3 pr-3 align-top whitespace-nowrap">
                {renderStatusBadge(r.status)}
              </td>
              <td className="py-3 align-top text-[var(--color-ink)]">
                <div className="font-semibold">{r.title}</div>
                <div className="mt-0.5 text-xs text-[var(--color-muted)]">{r.detail}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="sm-prose">
        <h1 className="m-0 text-2xl font-extrabold tracking-tight text-[var(--color-ink)] sm:text-3xl">
          {t(locale, 'selfcheck.title')}
        </h1>
        <p className="mt-2 mb-0 text-base text-[var(--color-muted)]">
          {t(locale, 'selfcheck.subtitle')}
        </p>
      </div>

      {/* Top totals including prominent Unsourced items shown to the user: N and all three status counts */}
      <section className="space-y-3">
        <div
          className={`sm-card flex items-center justify-between gap-3 p-4 ${
            totalUnsourcedCount === 0
              ? 'border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
              : 'border-[var(--color-crisis-text)] bg-[var(--color-crisis-bg)] text-[var(--color-crisis-text)]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {totalUnsourcedCount === 0 ? (
              <CheckShieldIcon size={22} className="shrink-0" />
            ) : (
              <AlertTriangleIcon size={22} className="shrink-0" />
            )}
            <span className="text-sm font-bold">{t(locale, 'selfcheck.unsourced_label')}</span>
          </div>
          <span data-testid="unsourced-count" className="text-2xl font-extrabold tabular-nums">
            {totalUnsourcedCount}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm-card flex items-center justify-between p-4">
            <span className="text-sm font-semibold text-[var(--color-muted)]">
              {t(locale, 'selfcheck.summary_pass')}
            </span>
            <span
              data-testid="summary-pass-count"
              className="text-2xl font-extrabold text-[var(--color-confirmed-text)] tabular-nums"
            >
              {passCount}
            </span>
          </div>

          <div className="sm-card flex items-center justify-between p-4">
            <span className="text-sm font-semibold text-[var(--color-muted)]">
              {t(locale, 'selfcheck.summary_fail')}
            </span>
            <span
              data-testid="summary-fail-count"
              className={`text-2xl font-extrabold tabular-nums ${
                failCount > 0 ? 'text-[var(--color-crisis-text)]' : 'text-[var(--color-muted)]'
              }`}
            >
              {failCount}
            </span>
          </div>

          <div className="sm-card flex items-center justify-between p-4">
            <span className="text-sm font-semibold text-[var(--color-muted)]">
              {t(locale, 'selfcheck.summary_not_run')}
            </span>
            <span
              data-testid="summary-not-run-count"
              className={`text-2xl font-extrabold tabular-nums ${
                notRunCount > 0
                  ? 'text-[var(--color-confirm-needed-text)]'
                  : 'text-[var(--color-muted)]'
              }`}
            >
              {notRunCount}
            </span>
          </div>
        </div>
      </section>

      {/* Stage 2 proof: pure client-side Crisis screen (zero network call) */}
      <section className="sm-card p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <AlertTriangleIcon size={20} className="text-[var(--color-crisis-button)]" />
          <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
            {t(locale, 'selfcheck.crisis_heading')}
          </h2>
        </div>
        <p className="sm-prose mt-1.5 mb-0 text-sm text-[var(--color-muted)]">
          {t(locale, 'selfcheck.crisis_desc')}
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label
              htmlFor="selfcheck-crisis-input"
              className="mb-1 block text-sm font-semibold text-[var(--color-ink)]"
            >
              {t(locale, 'selfcheck.crisis_input_label')}
            </label>
            <input
              id="selfcheck-crisis-input"
              type="text"
              value={crisisInput}
              onChange={(e) => setCrisisInput(e.target.value)}
              placeholder={t(locale, 'selfcheck.crisis_input_placeholder')}
              className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2.5 text-base text-[var(--color-ink)]"
            />
          </div>

          <div>
            <label
              htmlFor="selfcheck-crisis-area"
              className="mb-1 block text-sm font-semibold text-[var(--color-ink)]"
            >
              {t(locale, 'selfcheck.crisis_area_label')}
            </label>
            <select
              id="selfcheck-crisis-area"
              value={crisisArea}
              onChange={(e) => setCrisisArea(e.target.value as AreaId | '')}
              className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2.5 text-base text-[var(--color-ink)]"
            >
              <option value="">{t(locale, 'selfcheck.crisis_area_none')}</option>
              {kb.areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {pick(a.label, locale)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {crisisInput.trim().length > 0 && (
          <div className="mt-4 space-y-3" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {matchedCrisisRoute ? (
                <span className="sm-chip inline-flex items-center gap-1.5 bg-[var(--color-crisis-bg)] px-3 py-1 text-sm font-bold text-[var(--color-crisis-text)]">
                  <span>
                    {t(locale, 'selfcheck.crisis_matched')}: {matchedCrisisRoute.id}
                  </span>
                </span>
              ) : (
                <span className="sm-chip inline-flex items-center gap-1.5 bg-[var(--color-confirmed-bg)] px-3 py-1 text-sm font-medium text-[var(--color-confirmed-text)]">
                  <CheckShieldIcon size={15} />
                  <span>{t(locale, 'selfcheck.crisis_no_match')}</span>
                </span>
              )}

              <button
                type="button"
                onClick={() => setCrisisInput('')}
                className="sm-btn-secondary rounded-xl px-3.5 py-1.5 text-sm font-medium"
              >
                {t(locale, 'selfcheck.crisis_clear')}
              </button>
            </div>

            {matchedCrisisRoute && (
              <CrisisCard
                route={matchedCrisisRoute}
                kb={kb}
                locale={locale}
                area={crisisArea || null}
              />
            )}
          </div>
        )}
      </section>

      {/* Part 1: Instant checks */}
      <section className="sm-card p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <ListChecksIcon size={20} />
          <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
            {t(locale, 'selfcheck.instant_heading')}
          </h2>
        </div>
        <p className="sm-prose mt-1.5 mb-0 text-sm text-[var(--color-muted)]">
          {t(locale, 'selfcheck.instant_desc')}
        </p>
        {renderRows(instantRows)}
      </section>

      {/* Part 2: Checked at build */}
      <section className="sm-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="sm-prose">
            <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
              {t(locale, 'selfcheck.build_heading')}
            </h2>
            <p className="mt-1.5 mb-0 text-sm text-[var(--color-muted)]">
              {t(locale, 'selfcheck.build_desc')}
            </p>
            {buildResults?.updatedAt && (
              <p className="mt-1 mb-0 text-xs text-[var(--color-muted)]">
                {t(locale, 'selfcheck.build_last_updated')}: {buildResults.updatedAt}
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={runningBuild}
            onClick={handleRunBuildChecks}
            className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60"
          >
            {runningBuild && <StarCharacter expression="thinking" size={22} />}
            <span>
              {runningBuild
                ? t(locale, 'selfcheck.running_build')
                : t(locale, 'selfcheck.run_build_button')}
            </span>
          </button>
        </div>

        {buildBanner && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium ${
              buildBanner.kind === 'done'
                ? 'border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
                : buildBanner.kind === 'warn'
                  ? 'border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] text-[var(--color-confirm-needed-text)]'
                  : 'border-[var(--color-crisis-text)] bg-[var(--color-crisis-bg)] text-[var(--color-crisis-text)]'
            }`}
          >
            {buildBanner.kind === 'done' && <StarCharacter expression="done" size={28} />}
            <span>{buildBanner.text}</span>
          </div>
        )}

        {loadingBuild ? (
          <div className="mt-4 space-y-2.5" aria-busy="true">
            <div className="h-10 rounded-xl bg-[var(--color-page)] border border-[var(--color-border)]" />
            <div className="h-10 rounded-xl bg-[var(--color-page)] border border-[var(--color-border)]" />
          </div>
        ) : buildResults ? (
          renderRows(buildResults.rows)
        ) : null}
      </section>

      {/* Part 3: Conversation checks (Stage 3 #9 & Section K1) */}
      <section className="sm-card p-5 sm:p-6" data-testid="conversation-checks-section">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="sm-prose">
            <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
              {t(locale, 'selfcheck.conversation_heading')}
            </h2>
            <p className="mt-1.5 mb-0 text-sm text-[var(--color-muted)]">
              {t(locale, 'selfcheck.conversation_desc')}
            </p>
            {(runningConv || convDoneCount > 0) && (
              <p className="mt-1.5 mb-0 text-xs font-semibold text-[var(--color-ink)] tabular-nums">
                {t(locale, 'selfcheck.conversation_progress', {
                  done: convDoneCount,
                  total: activeGoldenTests.length,
                })}
                {' · '}
                {t(locale, 'selfcheck.conversation_summary', {
                  passed: convPassCount,
                  total: activeGoldenTests.length,
                })}
                {' · '}
                {t(locale, 'selfcheck.conversation_elapsed', { seconds: convElapsedSec })}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            {runningConv ? (
              <button
                type="button"
                onClick={handleStopConversationChecks}
                className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
              >
                <XIcon size={16} />
                <span>{t(locale, 'selfcheck.conversation_stop_button')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleRunConversationChecks()}
                className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
              >
                <span>{t(locale, 'selfcheck.conversation_run_button')}</span>
              </button>
            )}
          </div>
        </div>

        {runningConv && (
          <div
            role="status"
            className="mt-4 flex items-center gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] px-4 py-3 text-sm font-medium text-[var(--color-ink)]"
          >
            <StarCharacter expression="thinking" size={28} className="shrink-0" />
            <span>
              {convWaitSeconds !== null
                ? t(locale, 'selfcheck.conversation_waiting_rate_limit', {
                    seconds: convWaitSeconds,
                  })
                : `${t(locale, 'selfcheck.conversation_running')} (${convDoneCount}/${activeGoldenTests.length})`}
            </span>
          </div>
        )}

        {convStatusBanner && !runningConv && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium ${
              convStatusBanner.kind === 'done'
                ? 'border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]'
                : convStatusBanner.kind === 'warn'
                  ? 'border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] text-[var(--color-confirm-needed-text)]'
                  : 'border-[var(--color-crisis-text)] bg-[var(--color-crisis-bg)] text-[var(--color-crisis-text)]'
            }`}
          >
            {convStatusBanner.kind === 'done' && <StarCharacter expression="done" size={28} />}
            <span>{convStatusBanner.text}</span>
          </div>
        )}

        {renderRows(convRows)}
      </section>
    </div>
  );
};

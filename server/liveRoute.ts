import { callStructuredInteraction, isRateLimit429Error } from './gemini.ts';
import { fetchKbPage, runLivePipeline } from './livePipeline.ts';
import { LIVE_PAGE_INSTRUCTIONS } from './prompts.ts';
import type { Verifier } from './verifier.ts';
import { toNyWallDate } from '../src/shared/dates.ts';
import {
  type KnowledgeBase,
  type LiveRequestBody,
  type LiveResponse,
  type LiveResult,
  type Locale,
  LOCALES,
} from '../src/shared/types.ts';

const MAX_PAGE_TEXT_CHARS = 60_000;

export type LiveModelCaller = (params: {
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
}) => Promise<unknown>;

export function getModelLiveJsonSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      reply_locale: {
        type: 'string',
        enum: [...LOCALES],
      },
      items: {
        type: 'array',
        maxItems: 8,
        items: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['event', 'hours', 'contact', 'notice', 'other'],
            },
            text: { type: 'string' },
            quote: { type: 'string' },
            date: { type: 'string' },
            start: { type: 'string' },
            end: { type: 'string' },
            place: { type: 'string' },
          },
          required: ['kind', 'text', 'quote', 'date', 'start', 'end', 'place'],
          additionalProperties: false,
        },
      },
    },
    required: ['reply_locale', 'items'],
    additionalProperties: false,
  };
}

function localeName(locale: Locale): string {
  switch (locale) {
    case 'en':
      return 'English (en)';
    case 'es':
      return 'Spanish (es)';
    case 'zh-Hant':
      return 'Traditional Chinese (zh-Hant)';
    case 'zh-Hans':
      return 'Simplified Chinese (zh-Hans)';
  }
}

export function formatLivePageInput(params: {
  pageUrl: string;
  todayNy: string;
  locale: Locale;
  question: string;
  pageText: string;
}): string {
  const truncatedText =
    params.pageText.length > MAX_PAGE_TEXT_CHARS
      ? params.pageText.slice(0, MAX_PAGE_TEXT_CHARS)
      : params.pageText;

  return [
    `PAGE ADDRESS: ${params.pageUrl}`,
    `TODAY'S DATE (America/New_York): ${params.todayNy}`,
    `USER LANGUAGE: ${localeName(params.locale)}`,
    `USER QUESTION: ${params.question}`,
    '',
    '=== OFFICIAL PAGE TEXT ===',
    truncatedText,
  ].join('\n');
}

export interface HandleLiveDeps {
  fetchImpl?: typeof fetch;
  modelCaller?: LiveModelCaller;
  now?: Date;
  bypassCache?: boolean;
  maxRetries?: number;
  throwOnModelError?: boolean;
}

export type HandleLiveOutcome =
  | {
      ok: true;
      response: LiveResponse;
      fetchedTexts: Record<string, string>;
    }
  | {
      ok: false;
      status: 400 | 503;
      error: 'no_live_pages' | 'model_unavailable';
      quotaExceeded?: boolean;
      detail: string;
    };

/**
 * Handles POST /api/live (F5, Stage 4 #1, LIVE-04).
 * Refuses any resource id not in the KB or with no live-readable pages.
 * Fetches only KB-listed live-readable pages, runs CHAT_MODEL with store=false and no tools,
 * and validates every item through runLivePipeline (verifyLiveItem + verifier).
 */
export async function handleLiveRequest(
  body: LiveRequestBody,
  kb: KnowledgeBase,
  verifier: Verifier,
  deps: HandleLiveDeps = {},
): Promise<HandleLiveOutcome> {
  const resource = kb.resources.find((r) => r.id === body.resourceId);
  if (!resource) {
    return {
      ok: false,
      status: 400,
      error: 'no_live_pages',
      detail: `Resource "${body.resourceId}" is not in the KB.`,
    };
  }

  const readablePages = resource.live_pages.filter((p) => p.readable);
  if (readablePages.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'no_live_pages',
      detail: `Resource "${resource.id}" has no live-readable pages in the KB.`,
    };
  }

  const now = deps.now ?? new Date();
  const todayNy = toNyWallDate(now).iso;
  const schema = getModelLiveJsonSchema();
  const modelCaller: LiveModelCaller =
    deps.modelCaller ??
    ((params) =>
      callStructuredInteraction({
        systemInstruction: params.systemInstruction,
        input: params.input,
        schema: params.schema,
        thinkingLevel: 'low',
        maxRetries: deps.maxRetries,
      }));

  const results: LiveResult[] = [];
  const fetchedTexts: Record<string, string> = {};

  for (const page of readablePages) {
    const fetched = await fetchKbPage(page.url, kb, {
      fetchImpl: deps.fetchImpl,
      now,
      bypassCache: deps.bypassCache,
    });

    if (!fetched.ok) {
      results.push({
        kind: 'unreadable',
        locale: body.locale,
        resourceId: resource.id,
        url: page.url,
      });
      continue;
    }

    fetchedTexts[fetched.finalUrl] = fetched.text;

    let rawModelOutput: unknown;
    try {
      rawModelOutput = await modelCaller({
        systemInstruction: LIVE_PAGE_INSTRUCTIONS,
        input: formatLivePageInput({
          pageUrl: fetched.finalUrl,
          todayNy,
          locale: body.locale,
          question: body.question,
          pageText: fetched.text,
        }),
        schema,
      });
    } catch (err) {
      if (deps.throwOnModelError) {
        throw err;
      }
      return {
        ok: false,
        status: 503,
        error: 'model_unavailable',
        quotaExceeded: isRateLimit429Error(err),
        detail: err instanceof Error ? err.message : String(err),
      };
    }

    const result = await runLivePipeline(rawModelOutput, fetched.text, now, verifier, {
      resourceId: resource.id,
      url: fetched.finalUrl,
      fallbackLocale: body.locale,
    });
    results.push(result);
  }

  return {
    ok: true,
    response: {
      resourceId: resource.id,
      results,
    },
    fetchedTexts,
  };
}

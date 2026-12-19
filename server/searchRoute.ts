import { callSearchInteraction, isRateLimit429Error } from './gemini.ts';
import { WEB_SEARCH_INSTRUCTIONS } from './prompts.ts';
import { citationCoverage } from '../src/shared/numbers.ts';
import { type Locale, type SearchRequestBody, type WebCitation, type WebResult } from '../src/shared/types.ts';

/**
 * Stateless web search route handler (F5, Z5, Stage 4 #4, WEB-01 through WEB-04).
 * Per Google Search Grounding Terms:
 * - Never caches or stores any search result or suggestions HTML on the server.
 * - Never fetches or scrapes any cited URL.
 * - Never edits, shortens, translates, reorders, or merges returned answer text or suggestions HTML.
 */

export type SearchModelCaller = (params: {
  systemInstruction: string;
  input: string;
}) => Promise<unknown>;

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

export function formatSearchInput(
  question: string,
  areaLabel: string | null | undefined,
  locale: Locale,
): string {
  const lines = [`Answer language: ${localeName(locale)}`];
  if (areaLabel && areaLabel.trim().length > 0) {
    lines.push(`Area in Greater New York: ${areaLabel.trim()}`);
  }
  lines.push(`Question: ${question}`);
  return lines.join('\n');
}

/**
 * Converts a UTF-8 byte offset (as returned by Gemini url_citation start_index/end_index)
 * into a JavaScript UTF-16 code-unit index within `text`.
 */
export function utf8ByteOffsetToCharIndex(text: string, byteOffset: number): number {
  if (byteOffset <= 0) return 0;
  const totalBytes = Buffer.byteLength(text, 'utf8');
  if (byteOffset >= totalBytes) return text.length;

  let bytes = 0;
  let idx = 0;
  while (idx < text.length) {
    const codePoint = text.codePointAt(idx)!;
    const charLen = codePoint > 0xffff ? 2 : 1;
    const utf8Len =
      codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
    if (bytes + utf8Len > byteOffset) {
      return idx;
    }
    bytes += utf8Len;
    idx += charLen;
    if (bytes === byteOffset) {
      return idx;
    }
  }
  return text.length;
}

interface RawUrlAnnotation {
  type?: string;
  start_index?: number;
  end_index?: number;
  url?: string;
  title?: string;
}

interface RawContentPart {
  type?: string;
  text?: string;
  annotations?: RawUrlAnnotation[];
}

interface RawInteractionStep {
  type?: string;
  content?: RawContentPart[];
  result?: unknown;
}

interface RawSearchInteraction {
  output_text?: string;
  steps?: RawInteractionStep[];
}

/**
 * Extracts exact text, url_citation spans, and Google Search suggestions HTML
 * from an Interactions API response with google_search enabled.
 * Leaves answer text and suggestionsHtml completely unedited.
 */
export function extractWebInteraction(rawInteraction: unknown): {
  text: string;
  citations: WebCitation[];
  suggestionsHtml: string;
} {
  const interaction = (rawInteraction ?? {}) as RawSearchInteraction;
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];

  const suggestionParts: string[] = [];
  let text = '';
  const citations: WebCitation[] = [];

  for (const step of steps) {
    if (step.type === 'google_search_result' && step.result !== undefined) {
      if (Array.isArray(step.result)) {
        for (const item of step.result) {
          if (
            item &&
            typeof item === 'object' &&
            typeof (item as { search_suggestions?: unknown }).search_suggestions === 'string'
          ) {
            const html = (item as { search_suggestions: string }).search_suggestions;
            if (html.trim().length > 0 && !suggestionParts.includes(html)) {
              suggestionParts.push(html);
            }
          }
        }
      } else if (
        step.result &&
        typeof step.result === 'object' &&
        typeof (step.result as { search_suggestions?: unknown }).search_suggestions === 'string'
      ) {
        const html = (step.result as { search_suggestions: string }).search_suggestions;
        if (html.trim().length > 0 && !suggestionParts.includes(html)) {
          suggestionParts.push(html);
        }
      }
    }

    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part.type === 'text' && typeof part.text === 'string') {
          const baseCharOffset = text.length;
          const partText = part.text;
          text += partText;

          if (Array.isArray(part.annotations)) {
            for (const anno of part.annotations) {
              if (anno.type !== 'url_citation') continue;
              if (typeof anno.url !== 'string' || anno.url.trim().length === 0) continue;

              const rawStart = typeof anno.start_index === 'number' ? anno.start_index : 0;
              const rawEnd =
                typeof anno.end_index === 'number'
                  ? anno.end_index
                  : Buffer.byteLength(partText, 'utf8');

              const localStart = utf8ByteOffsetToCharIndex(partText, rawStart);
              const localEnd = utf8ByteOffsetToCharIndex(partText, rawEnd);

              if (localEnd > localStart) {
                citations.push({
                  start: baseCharOffset + localStart,
                  end: baseCharOffset + localEnd,
                  url: anno.url,
                  title: typeof anno.title === 'string' ? anno.title : '',
                });
              }
            }
          }
        }
      }
    }
  }

  // If no model_output text parts were in steps, fall back to output_text unchanged
  if (text.length === 0 && typeof interaction.output_text === 'string') {
    text = interaction.output_text;
  }

  return {
    text,
    citations,
    suggestionsHtml: suggestionParts.join('\n'),
  };
}

/**
 * Decides between "shown", "withheld", and "unavailable" per Rule Zero Z5 and Section K3.
 * A "shown" result requires non-empty text, at least one citation, non-empty search suggestions,
 * and passing citationCoverage (every sentence with a number lies inside at least one citation span).
 */
export function runSearchPipeline(
  rawInteraction: unknown,
  locale: Locale,
  now: Date = new Date(),
): WebResult {
  const readAt = now.toISOString();
  const { text, citations, suggestionsHtml } = extractWebInteraction(rawInteraction);

  const hasText = text.trim().length > 0;
  const hasCitations = citations.length > 0;
  const hasSuggestions = suggestionsHtml.trim().length > 0;

  if (hasText && hasCitations && hasSuggestions) {
    const coverage = citationCoverage(text, citations, locale);
    if (coverage.ok) {
      return {
        kind: 'shown',
        locale,
        text,
        citations,
        suggestionsHtml,
        readAt,
      };
    }
  }

  if (hasSuggestions) {
    return {
      kind: 'withheld',
      locale,
      suggestionsHtml,
      readAt,
    };
  }

  return {
    kind: 'unavailable',
    locale,
  };
}

export interface HandleSearchDeps {
  modelCaller?: SearchModelCaller;
  now?: Date;
  maxRetries?: number;
  throwOnModelError?: boolean;
  onQuota429?: () => void;
}

export async function handleSearchRequest(
  body: SearchRequestBody,
  deps: HandleSearchDeps = {},
): Promise<WebResult> {
  const now = deps.now ?? new Date();
  const modelCaller: SearchModelCaller =
    deps.modelCaller ??
    ((params) =>
      callSearchInteraction({
        systemInstruction: params.systemInstruction,
        input: params.input,
        maxRetries: deps.maxRetries,
      }));

  try {
    const rawInteraction = await modelCaller({
      systemInstruction: WEB_SEARCH_INSTRUCTIONS,
      input: formatSearchInput(body.question, body.areaLabel, body.locale),
    });
    return runSearchPipeline(rawInteraction, body.locale, now);
  } catch (err) {
    if (isRateLimit429Error(err)) {
      deps.onQuota429?.();
    }
    if (deps.throwOnModelError) {
      throw err;
    }
    return {
      kind: 'unavailable',
      locale: body.locale,
    };
  }
}

import { parse } from 'node-html-parser';
import { verifyLiveItem } from '../src/shared/dates.ts';
import {
  type KnowledgeBase,
  type LiveResult,
  type Locale,
  ModelLiveSchema,
  type VerifiedLiveItem,
} from '../src/shared/types.ts';
import type { Verifier } from './verifier.ts';

const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_REDIRECTS = 5;
const HONEST_USER_AGENT = 'StarMate/0.1 (autism-transition-guide; official-page-reader)';

interface CacheEntry {
  text: string;
  finalUrl: string;
  expiresAt: number;
}

const pageCache = new Map<string, CacheEntry>();

export function clearLivePageCache(): void {
  pageCache.clear();
}

export type FetchKbPageResult =
  | { ok: true; text: string; finalUrl: string; fromCache: boolean }
  | { ok: false; code: string; detail: string };

export interface FetchKbPageOptions {
  fetchImpl?: typeof fetch;
  now?: Date;
  bypassCache?: boolean;
}

function collectAllowedKbUrls(kb: KnowledgeBase): Set<string> {
  const allowed = new Set<string>();
  for (const r of kb.resources) {
    for (const lp of r.live_pages) {
      if (lp.readable && lp.url) {
        try {
          allowed.add(new URL(lp.url).href);
        } catch {
          // Skip malformed URLs
        }
      }
    }
  }
  return allowed;
}

function isAllowedContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return mime === 'text/html' || mime === 'text/plain' || mime === 'application/xhtml+xml';
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<string | null> {
  const contentLength = response.headers.get('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    return null;
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) return null;
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'BR',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'FORM',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE', 'HEAD']);

export function htmlToText(html: string): string {
  const root = parse(html, { comment: false });
  const parts: string[] = [];

  const walk = (node: ReturnType<typeof parse>['childNodes'][number]): void => {
    // nodeType 3 = text node, 1 = element node
    if (node.nodeType === 3) {
      const val = node.text;
      if (val) parts.push(val);
      return;
    }
    if (node.nodeType !== 1) return;

    const el = node as ReturnType<typeof parse>;
    const tag = (el.rawTagName ?? '').toUpperCase();
    if (SKIP_TAGS.has(tag)) return;

    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) parts.push('\n');

    for (const child of el.childNodes) {
      walk(child);
    }

    if (isBlock) parts.push('\n');
  };

  for (const child of root.childNodes) {
    walk(child);
  }

  return parts
    .join('')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function fetchKbPage(
  url: string,
  kb: KnowledgeBase,
  options: FetchKbPageOptions = {},
): Promise<FetchKbPageResult> {
  let parsedOriginal: URL;
  try {
    parsedOriginal = new URL(url);
  } catch {
    return { ok: false, code: 'INVALID_URL', detail: `Invalid URL "${url}".` };
  }

  if (parsedOriginal.protocol !== 'http:' && parsedOriginal.protocol !== 'https:') {
    return {
      ok: false,
      code: 'DISALLOWED_PROTOCOL',
      detail: `Protocol "${parsedOriginal.protocol}" is not allowed.`,
    };
  }

  if (parsedOriginal.username || parsedOriginal.password) {
    return {
      ok: false,
      code: 'URL_NOT_IN_KB',
      detail: 'URLs with embedded credentials are refused.',
    };
  }

  const allowedUrls = collectAllowedKbUrls(kb);
  const canonicalUrl = parsedOriginal.href;

  if (!allowedUrls.has(canonicalUrl)) {
    return {
      ok: false,
      code: 'URL_NOT_IN_KB',
      detail: `Address "${url}" is not a live-readable page listed in the KB.`,
    };
  }

  const nowMs = (options.now ?? new Date()).getTime();
  if (!options.bypassCache) {
    const cached = pageCache.get(canonicalUrl);
    if (cached && cached.expiresAt > nowMs) {
      return { ok: true, text: cached.text, finalUrl: cached.finalUrl, fromCache: true };
    }
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const originalHost = parsedOriginal.hostname.toLowerCase();
  let currentUrl = canonicalUrl;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      const response = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': HONEST_USER_AGENT,
          Accept: 'text/html, text/plain;q=0.9',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          return {
            ok: false,
            code: 'REDIRECT_WITHOUT_LOCATION',
            detail: `Redirect status ${response.status} had no Location header.`,
          };
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          return {
            ok: false,
            code: 'INVALID_REDIRECT_URL',
            detail: `Malformed redirect location "${location}".`,
          };
        }
        if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
          return {
            ok: false,
            code: 'REDIRECT_DISALLOWED_PROTOCOL',
            detail: `Redirect to protocol "${nextUrl.protocol}" refused.`,
          };
        }
        if (nextUrl.hostname.toLowerCase() !== originalHost) {
          return {
            ok: false,
            code: 'REDIRECT_LEFT_HOST',
            detail: `Redirect left KB host "${originalHost}" for "${nextUrl.hostname}".`,
          };
        }
        if (hops === MAX_REDIRECTS) {
          return {
            ok: false,
            code: 'TOO_MANY_REDIRECTS',
            detail: `Exceeded ${MAX_REDIRECTS} same-host redirects.`,
          };
        }
        currentUrl = nextUrl.href;
        continue;
      }

      if (!response.ok) {
        return {
          ok: false,
          code: 'HTTP_ERROR',
          detail: `Official page returned HTTP ${response.status}.`,
        };
      }

      const contentType = response.headers.get('content-type');
      if (!isAllowedContentType(contentType)) {
        return {
          ok: false,
          code: 'UNSUPPORTED_CONTENT_TYPE',
          detail: `Unsupported content type "${contentType ?? 'none'}".`,
        };
      }

      const rawBody = await readBodyWithLimit(response, MAX_RESPONSE_BYTES);
      if (rawBody === null) {
        return {
          ok: false,
          code: 'RESPONSE_TOO_LARGE',
          detail: 'Official page exceeded the 2 MB size limit.',
        };
      }

      const mime = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
      const text = mime === 'text/plain' ? rawBody.trim() : htmlToText(rawBody);

      if (!options.bypassCache) {
        pageCache.set(canonicalUrl, {
          text,
          finalUrl: currentUrl,
          expiresAt: nowMs + CACHE_TTL_MS,
        });
      }

      return { ok: true, text, finalUrl: currentUrl, fromCache: false };
    }

    return { ok: false, code: 'TOO_MANY_REDIRECTS', detail: 'Exceeded redirect limit.' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, code: 'FETCH_FAILED', detail: message };
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface LivePipelineMeta {
  resourceId?: string;
  url?: string;
  fallbackLocale?: Locale;
}

export async function runLivePipeline(
  modelLiveJson: unknown,
  pageText: string,
  now: Date,
  verifier: Verifier,
  meta: LivePipelineMeta = {},
): Promise<LiveResult> {
  const resourceId = meta.resourceId ?? '';
  const url = meta.url ?? '';
  const fallbackLocale: Locale = meta.fallbackLocale ?? 'en';
  const readAt = now.toISOString();

  const parsed = ModelLiveSchema.safeParse(modelLiveJson);
  if (!parsed.success) {
    return {
      kind: 'nothing_found',
      locale: fallbackLocale,
      resourceId,
      url,
      readAt,
    };
  }

  const locale = parsed.data.reply_locale;
  const surviving = parsed.data.items.filter(
    (item) => verifyLiveItem(item, pageText, now).length === 0,
  );

  if (surviving.length === 0) {
    return {
      kind: 'nothing_found',
      locale,
      resourceId,
      url,
      readAt,
    };
  }

  let verdicts;
  try {
    verdicts = await verifier.verifyLiveItems(
      surviving.map((item) => ({ text: item.text, quote: item.quote })),
    );
  } catch {
    return {
      kind: 'nothing_found',
      locale,
      resourceId,
      url,
      readAt,
    };
  }

  const verifiedItems: VerifiedLiveItem[] = [];
  for (let i = 0; i < surviving.length; i++) {
    if (verdicts[i] !== 'keep') continue;
    const item = surviving[i];
    verifiedItems.push({
      kind: item.kind,
      text: item.text,
      quote: item.quote,
      date: item.date !== '' ? item.date : null,
      start: item.start !== '' ? item.start : null,
      end: item.end !== '' ? item.end : null,
      place: item.place !== '' ? item.place : null,
    });
  }

  if (verifiedItems.length === 0) {
    return {
      kind: 'nothing_found',
      locale,
      resourceId,
      url,
      readAt,
    };
  }

  return {
    kind: 'found',
    locale,
    resourceId,
    url,
    readAt,
    items: verifiedItems,
  };
}

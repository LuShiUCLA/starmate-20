import { GoogleGenAI } from '@google/genai';
import { CHAT_MODEL } from './config.ts';

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 2;

let sharedClient: GoogleGenAI | null = null;

function getApiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key.trim().length === 0) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return key;
}

export function getGeminiClient(): GoogleGenAI {
  if (!sharedClient) {
    sharedClient = new GoogleGenAI({
      apiKey: getApiKey(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedClient;
}

/**
 * Detects a daily Free Tier quota exhaustion (429 with long Retry-After or "per day" message)
 * so we do not waste retries or hang for 30s waiting on a multi-hour quota reset.
 */
export function isDailyQuotaError(err: unknown): boolean {
  if (!err) return false;
  const status =
    (err as { status?: number; statusCode?: number }).status ??
    (err as { statusCode?: number }).statusCode;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 429 || /\b429\b|too_many_requests|rate limit exceeded/i.test(msg)) {
    if (/per day|free tier|retry in \d+h/i.test(msg)) {
      return true;
    }
    const headers = (err as { headers?: { get?: (k: string) => string | null } }).headers;
    const retryAfter = headers?.get?.('retry-after');
    if (retryAfter && Number(retryAfter) > 60) {
      return true;
    }
  }
  return false;
}

function isRetryableGeminiError(err: unknown): boolean {
  if (!err) return false;
  if (isDailyQuotaError(err)) return false;
  const status =
    (err as { status?: number; statusCode?: number }).status ??
    (err as { statusCode?: number }).statusCode;
  if (typeof status === 'number') {
    return status === 429 || (status >= 500 && status <= 599);
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(429|500|502|503|504|resource_exhausted|unavailable|deadline|overloaded)\b/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isRateLimit429Error(err: unknown): boolean {
  if (!err) return false;
  const status =
    (err as { status?: number; statusCode?: number }).status ??
    (err as { statusCode?: number }).statusCode;
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|too_many_requests|rate limit exceeded|resource_exhausted/i.test(msg);
}

export interface StructuredInteractionOptions {
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
  thinkingLevel?: 'low' | 'medium' | 'high';
  timeoutMs?: number;
  maxRetries?: number;
}

export interface SearchInteractionOptions {
  systemInstruction: string;
  input: string;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface NearbyInteractionOptions {
  systemInstruction: string;
  input: string;
  latitude: number;
  longitude: number;
  timeoutMs?: number;
  maxRetries?: number;
}

function extractInteractionText(interaction: {
  output_text?: string;
  steps?: Array<{ type: string; content?: Array<{ type: string; text?: string }> }>;
}): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim().length > 0) {
    return interaction.output_text.trim();
  }
  let combined = '';
  if (Array.isArray(interaction.steps)) {
    for (const step of interaction.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part.type === 'text' && typeof part.text === 'string') {
            combined += part.text;
          }
        }
      }
    }
  }
  return combined.trim();
}

/**
 * Calls CHAT_MODEL through the Interactions API with store=false, no tools,
 * strict JSON Schema response_format, a 30s timeout, and at most 2 retries on transient 429/5xx (F3, F4, F9).
 * SDK internal retries are disabled so our own timeout and max-2 retry loop stay strictly bounded.
 */
export async function callStructuredInteraction(
  options: StructuredInteractionOptions,
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? MAX_RETRIES;
  const client = getGeminiClient();

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const apiPromise = client.interactions.create(
        {
          model: CHAT_MODEL,
          system_instruction: options.systemInstruction,
          input: options.input,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: options.schema,
          },
          ...(options.thinkingLevel
            ? { generation_config: { thinking_level: options.thinkingLevel } }
            : {}),
        },
        {
          timeout_ms: timeoutMs,
          retries: { strategy: 'none' },
        },
      );

      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Model request timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      });

      const interaction = await Promise.race([apiPromise, timeoutPromise]);
      const rawText = extractInteractionText(
        interaction as {
          output_text?: string;
          steps?: Array<{ type: string; content?: Array<{ type: string; text?: string }> }>;
        },
      );
      if (!rawText) {
        throw new Error('Model returned empty JSON text.');
      }
      return JSON.parse(rawText);
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRetryableGeminiError(err)) {
        const delayMs = 600 * Math.pow(3, attempt);
        await sleep(delayMs);
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('Model request failed.');
}

/**
 * Calls CHAT_MODEL through the Interactions API with the google_search tool and store=false (F3, F4, F5, F8).
 * Returns the raw interaction object so the caller can extract exact text, url_citation annotations,
 * and Google Search suggestions without modifying or caching anything.
 */
export async function callSearchInteraction(
  options: SearchInteractionOptions,
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? MAX_RETRIES;
  const client = getGeminiClient();

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const apiPromise = client.interactions.create(
        {
          model: CHAT_MODEL,
          system_instruction: options.systemInstruction,
          input: options.input,
          tools: [{ type: 'google_search' }],
          store: false,
        },
        {
          timeout_ms: timeoutMs,
          retries: { strategy: 'none' },
        },
      );

      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Search request timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      });

      return await Promise.race([apiPromise, timeoutPromise]);
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRetryableGeminiError(err)) {
        const delayMs = 600 * Math.pow(3, attempt);
        await sleep(delayMs);
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('Search request failed.');
}

/**
 * Calls CHAT_MODEL through the Interactions API with the google_maps tool and store=false (F3, F4, F5, F11).
 * Returns the raw interaction object so the caller can extract exact text and place_citation annotations
 * without modifying or caching anything.
 */
export async function callNearbyInteraction(
  options: NearbyInteractionOptions,
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? MAX_RETRIES;
  const client = getGeminiClient();

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const apiPromise = client.interactions.create(
        {
          model: CHAT_MODEL,
          system_instruction: options.systemInstruction,
          input: options.input,
          tools: [
            {
              type: 'google_maps',
              latitude: options.latitude,
              longitude: options.longitude,
            },
          ],
          store: false,
        },
        {
          timeout_ms: timeoutMs,
          retries: { strategy: 'none' },
        },
      );

      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Nearby Maps request timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      });

      return await Promise.race([apiPromise, timeoutPromise]);
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRetryableGeminiError(err)) {
        const delayMs = 600 * Math.pow(3, attempt);
        await sleep(delayMs);
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('Nearby Maps request failed.');
}

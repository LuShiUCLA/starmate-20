import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { CHAT_MODEL, VERIFIER_MODEL } from './config.ts';
import { resolveTokens, sourceText } from '../src/shared/locks.ts';
import type { BlockVerdict, KnowledgeBase, SourceRef } from '../src/shared/types.ts';

export const VERIFIER_THRESHOLD = 0.85;

export const SOURCED_QUESTION =
  'Does the reference text state everything that this passage states about services, organizations, laws, eligibility, costs, ages, dates and schedules? The passage may be in another language.';

export const NO_SOURCE_QUESTION =
  'Is this passage free of factual claims about services, organizations, laws, eligibility, costs, ages, dates and schedules?';

export interface VerifierBlockInput {
  text: string;
  sources: readonly SourceRef[];
}

export interface VerifierLiveItemInput {
  text: string;
  quote: string;
}

export interface VerifierTranslationInput {
  english: string;
  translated: string;
}

export type VerifierBackend = 'decisions_api' | 'chat_model_fallback';

export interface Verifier {
  verifyBlocks(
    blocks: readonly VerifierBlockInput[],
    kb: KnowledgeBase,
    userText: string,
  ): Promise<BlockVerdict[]>;
  verifyLiveItems(items: readonly VerifierLiveItemInput[]): Promise<BlockVerdict[]>;
  verifyTranslations(pairs: readonly VerifierTranslationInput[]): Promise<BlockVerdict[]>;
  getLastBackend?(): VerifierBackend | null;
}

interface DecisionQuestionSpec {
  key: string;
  referenceLabel: string | null;
  passage: string;
  question: string;
}

const FallbackResultSchema = z
  .object({
    results: z.array(
      z
        .object({
          key: z.string(),
          supported: z.boolean(),
          unsupported_words: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

const FALLBACK_JSON_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          supported: { type: 'boolean' },
          unsupported_words: { type: 'string' },
        },
        required: ['key', 'supported', 'unsupported_words'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
};

function renderBlockTextForVerifier(rawText: string, kb: KnowledgeBase): string {
  const resolved = resolveTokens(rawText, kb);
  if (Array.isArray(resolved)) return rawText;
  return resolved.segments
    .map((seg) => {
      if (seg.t === 'text') return seg.v;
      const res = kb.resources.find((r) => r.id === seg.id);
      return res ? res.name : seg.id;
    })
    .join('');
}

function isDecisionsApiUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes('404') ||
    lower.includes('not found') ||
    lower.includes('not supported') ||
    lower.includes('unimplemented') ||
    lower.includes('not available') ||
    lower.includes('permission') ||
    lower.includes('403') ||
    lower.includes('unknown model') ||
    lower.includes('decisions is not') ||
    lower.includes('cannot read properties of undefined')
  );
}

function getApiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key.trim().length === 0) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return key;
}

export class GeminiVerifier implements Verifier {
  private lastBackend: VerifierBackend | null = null;
  private decisionsAi: GoogleGenAI | null = null;
  private interactionsAi: GoogleGenAI | null = null;

  getLastBackend(): VerifierBackend | null {
    return this.lastBackend;
  }

  private getDecisionsClient(): GoogleGenAI {
    if (!this.decisionsAi) {
      this.decisionsAi = new GoogleGenAI({
        apiKey: getApiKey(),
        apiVersion: 'v1beta',
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    return this.decisionsAi;
  }

  private getInteractionsClient(): GoogleGenAI {
    if (!this.interactionsAi) {
      this.interactionsAi = new GoogleGenAI({
        apiKey: getApiKey(),
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    return this.interactionsAi;
  }

  private async runQuestions(
    sharedContext: string,
    specs: readonly DecisionQuestionSpec[],
  ): Promise<BlockVerdict[]> {
    if (specs.length === 0) return [];

    // First attempt: Decisions API with VERIFIER_MODEL (gemini-decision-1)
    try {
      const client = this.getDecisionsClient();
      const questions: Record<string, { type: 'noul'; instructions: string }> = {};

      for (const spec of specs) {
        const refClause = spec.referenceLabel
          ? `Reference text to check against: ${spec.referenceLabel}\n`
          : '';
        questions[spec.key] = {
          type: 'noul',
          instructions: `${refClause}Passage:\n"""\n${spec.passage}\n"""\n\nQuestion: ${spec.question}`,
        };
      }

      const result = await client.decisions.create({
        model: VERIFIER_MODEL,
        input: [{ type: 'text', text: sharedContext }],
        questions,
      });

      this.lastBackend = 'decisions_api';

      return specs.map((spec) => {
        const answer = result.answers?.[spec.key];
        if (answer && answer.type === 'noul' && typeof answer.noul === 'number') {
          return answer.noul >= VERIFIER_THRESHOLD ? 'keep' : 'remove';
        }
        return 'remove';
      });
    } catch (err) {
      if (!isDecisionsApiUnavailableError(err)) {
        throw err;
      }
    }

    // Fallback ONLY when Decisions API is unavailable to this account: structured-output CHAT_MODEL
    const client = this.getInteractionsClient();
    const promptLines: string[] = [
      'You are a strict grounding verifier. Evaluate each passage independently against the reference text provided below.',
      'For each item, return supported (true only if the answer to the question is clearly yes) and unsupported_words (exact unsupported words from the passage, or "" when supported is true).',
      '',
      '=== SHARED CONTEXT ===',
      sharedContext,
      '',
      '=== PASSAGES TO VERIFY ===',
    ];

    for (const spec of specs) {
      promptLines.push(`Key: ${spec.key}`);
      if (spec.referenceLabel) {
        promptLines.push(`Reference: ${spec.referenceLabel}`);
      }
      promptLines.push(`Question: ${spec.question}`);
      promptLines.push(`Passage: ${spec.passage}`);
      promptLines.push('---');
    }

    const interaction = await client.interactions.create({
      model: CHAT_MODEL,
      input: promptLines.join('\n'),
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: FALLBACK_JSON_SCHEMA,
      },
    });

    let rawText = typeof interaction.output_text === 'string' ? interaction.output_text : '';
    if (!rawText && Array.isArray(interaction.steps)) {
      for (const step of interaction.steps) {
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          for (const part of step.content) {
            if (part.type === 'text' && typeof part.text === 'string') {
              rawText += part.text;
            }
          }
        }
      }
    }
    if (!rawText) {
      throw new Error('Verifier fallback returned no text output.');
    }

    const parsed = FallbackResultSchema.parse(JSON.parse(rawText));
    const byKey = new Map(parsed.results.map((r) => [r.key, r]));

    this.lastBackend = 'chat_model_fallback';

    return specs.map((spec) => {
      const entry = byKey.get(spec.key);
      if (!entry) return 'remove';
      return entry.supported && entry.unsupported_words.trim() === '' ? 'keep' : 'remove';
    });
  }

  async verifyBlocks(
    blocks: readonly VerifierBlockInput[],
    kb: KnowledgeBase,
    userText: string,
  ): Promise<BlockVerdict[]> {
    if (blocks.length === 0) return [];

    const uniqueRefs = new Set<SourceRef>();
    for (const b of blocks) {
      for (const ref of b.sources) uniqueRefs.add(ref);
    }

    const contextParts: string[] = [`USER MESSAGE:\n${userText}`];
    for (const ref of uniqueRefs) {
      contextParts.push(`REFERENCE [${ref}]:\n${sourceText(ref, kb)}`);
    }

    const specs: DecisionQuestionSpec[] = blocks.map((block, idx) => {
      const passage = renderBlockTextForVerifier(block.text, kb);
      if (block.sources.length > 0) {
        const refLabels = block.sources.map((r) => `[${r}]`).join(', ');
        return {
          key: `block_${idx}`,
          referenceLabel: `Only the sections labeled ${refLabels} (plus facts explicitly stated in USER MESSAGE).`,
          passage,
          question: SOURCED_QUESTION,
        };
      }
      return {
        key: `block_${idx}`,
        referenceLabel: null,
        passage,
        question: NO_SOURCE_QUESTION,
      };
    });

    return this.runQuestions(contextParts.join('\n\n'), specs);
  }

  async verifyLiveItems(items: readonly VerifierLiveItemInput[]): Promise<BlockVerdict[]> {
    if (items.length === 0) return [];

    const contextParts = items.map(
      (item, idx) => `QUOTE [quote_${idx}]:\n${item.quote}`,
    );

    const specs: DecisionQuestionSpec[] = items.map((item, idx) => ({
      key: `live_${idx}`,
      referenceLabel: `Only QUOTE [quote_${idx}].`,
      passage: item.text,
      question: SOURCED_QUESTION,
    }));

    return this.runQuestions(contextParts.join('\n\n'), specs);
  }

  async verifyTranslations(pairs: readonly VerifierTranslationInput[]): Promise<BlockVerdict[]> {
    if (pairs.length === 0) return [];

    const contextParts = pairs.map(
      (pair, idx) => `ENGLISH ORIGINAL [orig_${idx}]:\n${pair.english}`,
    );

    const specs: DecisionQuestionSpec[] = pairs.map((pair, idx) => ({
      key: `trans_${idx}`,
      referenceLabel: `Only ENGLISH ORIGINAL [orig_${idx}].`,
      passage: pair.translated,
      question: SOURCED_QUESTION,
    }));

    return this.runQuestions(contextParts.join('\n\n'), specs);
  }
}

const defaultVerifier = new GeminiVerifier();

export function createGeminiVerifier(): GeminiVerifier {
  return new GeminiVerifier();
}

export function verifyBlocks(
  blocks: readonly VerifierBlockInput[],
  kb: KnowledgeBase,
  userText: string,
): Promise<BlockVerdict[]> {
  return defaultVerifier.verifyBlocks(blocks, kb, userText);
}

export function verifyLiveItems(
  items: readonly VerifierLiveItemInput[],
): Promise<BlockVerdict[]> {
  return defaultVerifier.verifyLiveItems(items);
}

export function verifyTranslations(
  pairs: readonly VerifierTranslationInput[],
): Promise<BlockVerdict[]> {
  return defaultVerifier.verifyTranslations(pairs);
}

export function getLastVerifierBackend(): VerifierBackend | null {
  return defaultVerifier.getLastBackend();
}

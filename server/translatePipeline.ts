import { z } from 'zod';
import { findContacts, maskForTranslation, restoreContacts } from '../src/shared/contacts.ts';
import { resolveSourceRef } from '../src/shared/kbUtils.ts';
import { checkTranslation } from '../src/shared/numbers.ts';
import type {
  KnowledgeBase,
  NonEnglishLocale,
  SourceRef,
  TranslatedEntry,
  TranslateResponse,
} from '../src/shared/types.ts';
import { callStructuredInteraction } from './gemini.ts';
import { TRANSLATION_INSTRUCTIONS } from './prompts.ts';
import type { Verifier } from './verifier.ts';

export interface TranslatableField {
  key: string;
  ref: SourceRef;
  field: string;
  englishOriginal: string;
  masked: string;
  originals: string[];
}

export interface TranslatePayloadItem {
  key: string;
  text: string;
}

const ModelTranslationOutputSchema = z
  .object({
    translations: z.array(
      z
        .object({
          key: z.string(),
          text: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

const MODEL_TRANSLATION_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    translations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['key', 'text'],
        additionalProperties: false,
      },
    },
  },
  required: ['translations'],
  additionalProperties: false,
};

const LOCALE_LANGUAGE_NAMES: Record<NonEnglishLocale, string> = {
  es: 'Spanish (plain, respectful Latin American / US Spanish for family caregivers)',
  'zh-Hant': 'Traditional Chinese (繁體中文 — use Traditional Chinese characters only)',
  'zh-Hans': 'Simplified Chinese (简体中文 — use Simplified Chinese characters only)',
};

/**
 * Extracts only the translatable description fields specified in F15.
 * Never extracts name, org, phone, email, address, url, or languages.
 */
export function extractTranslatableFields(
  ref: SourceRef,
  kb: KnowledgeBase,
): { field: string; text: string }[] {
  const resolved = resolveSourceRef(ref, kb);
  if (!resolved) return [];

  const fields: { field: string; text: string }[] = [];
  const add = (field: string, value: string | null | undefined) => {
    if (typeof value === 'string' && value.trim().length > 0) {
      fields.push({ field, text: value });
    }
  };

  switch (resolved.kind) {
    case 'resource': {
      const r = resolved.entry;
      add('what', r.what);
      add('who', r.who);
      add('how_to_start', r.how_to_start);
      add('cost', r.cost);
      add('phone_note', r.phone_note);
      break;
    }
    case 'rule': {
      add('statement', resolved.entry.statement);
      break;
    }
    case 'milestone': {
      add('title', resolved.entry.title);
      add('detail', resolved.entry.detail);
      break;
    }
    case 'guide': {
      add('title', resolved.entry.title);
      for (const step of resolved.entry.steps) {
        add(`step_${step.n}`, step.text);
      }
      break;
    }
    case 'practice': {
      add('title', resolved.entry.title);
      add('detail', resolved.entry.detail);
      break;
    }
    case 'glossary': {
      // Glossary terms are official names/abbreviations; kept in English.
      break;
    }
  }

  return fields;
}

/**
 * Masks every translatable field using maskForTranslation (F15) and builds the
 * exact payload items sent to the translation model.
 */
export function buildTranslateItems(
  refs: readonly SourceRef[],
  kb: KnowledgeBase,
): TranslatableField[] {
  const items: TranslatableField[] = [];
  const seenRefs = new Set<string>();

  for (const ref of refs) {
    if (seenRefs.has(ref)) continue;
    seenRefs.add(ref);

    const extracted = extractTranslatableFields(ref, kb);
    for (const { field, text } of extracted) {
      const { masked, originals } = maskForTranslation(text);
      items.push({
        key: `${ref}::${field}`,
        ref,
        field,
        englishOriginal: text,
        masked,
        originals,
      });
    }
  }

  return items;
}

export function formatTranslationInput(
  locale: NonEnglishLocale,
  payloadItems: readonly TranslatePayloadItem[],
): string {
  return [
    `Target language: ${LOCALE_LANGUAGE_NAMES[locale]}`,
    'Return one entry in "translations" for every item below, using the exact same "key".',
    'Keep every number written in digits unchanged, keep every [[1]], [[2]], ... marker unchanged once, and keep organization, program, and law names in English.',
    '',
    JSON.stringify({ items: payloadItems }, null, 2),
  ].join('\n');
}

export type TranslateModelCaller = (params: {
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
}) => Promise<unknown>;

const defaultTranslateModelCaller: TranslateModelCaller = async ({
  systemInstruction,
  input,
  schema,
}) =>
  callStructuredInteraction({
    systemInstruction,
    input,
    schema,
    thinkingLevel: 'low',
  });

export async function runTranslatePipeline(
  locale: NonEnglishLocale,
  refs: readonly SourceRef[],
  kb: KnowledgeBase,
  kbSha256: string,
  verifier: Verifier,
  modelCaller: TranslateModelCaller = defaultTranslateModelCaller,
): Promise<TranslateResponse> {
  const uniqueRefs = [...new Set(refs)].slice(0, 10);
  const items = buildTranslateItems(uniqueRefs, kb);

  const entries: Record<string, TranslatedEntry> = {};
  for (const ref of uniqueRefs) {
    entries[ref] = { ref, fields: {}, fallbackFields: [] };
  }

  if (items.length === 0) {
    return { locale, kbSha256, entries };
  }

  // Enforce TRANS-02 invariant: zero contacts detected in any text sent to the model
  const payloadItems: TranslatePayloadItem[] = items.map((item) => {
    const remainingContacts = findContacts(item.masked);
    if (remainingContacts.length > 0) {
      throw new Error(`Unmasked contact remained in translation input for ${item.key}`);
    }
    return { key: item.key, text: item.masked };
  });

  const input = formatTranslationInput(locale, payloadItems);

  let translatedByKey = new Map<string, string>();
  try {
    const raw = await modelCaller({
      systemInstruction: TRANSLATION_INSTRUCTIONS,
      input,
      schema: MODEL_TRANSLATION_JSON_SCHEMA,
    });
    const parsed = ModelTranslationOutputSchema.parse(raw);
    translatedByKey = new Map(parsed.translations.map((t) => [t.key, t.text]));
  } catch {
    // Fail closed: every field falls back to English original
    for (const item of items) {
      entries[item.ref].fallbackFields.push(item.field);
    }
    return { locale, kbSha256, entries };
  }

  // Step 1: deterministic checkTranslation on each masked pair
  const passedDeterministic: { item: TranslatableField; translatedMasked: string }[] = [];
  for (const item of items) {
    const candidate = translatedByKey.get(item.key);
    if (!candidate || candidate.trim().length === 0) {
      entries[item.ref].fallbackFields.push(item.field);
      continue;
    }
    const violations = checkTranslation(item.masked, candidate);
    if (violations.length > 0) {
      entries[item.ref].fallbackFields.push(item.field);
      continue;
    }
    passedDeterministic.push({ item, translatedMasked: candidate });
  }

  if (passedDeterministic.length === 0) {
    return { locale, kbSha256, entries };
  }

  // Step 2: grounding verifier check (batched) against masked English original
  let verdicts: ('keep' | 'remove')[];
  try {
    verdicts = await verifier.verifyTranslations(
      passedDeterministic.map(({ item, translatedMasked }) => ({
        english: item.masked,
        translated: translatedMasked,
      })),
    );
    if (verdicts.length !== passedDeterministic.length) {
      throw new Error('Verifier returned unexpected number of translation verdicts.');
    }
  } catch {
    // Fail closed: verifier unavailable => show English originals
    for (const { item } of passedDeterministic) {
      entries[item.ref].fallbackFields.push(item.field);
    }
    return { locale, kbSha256, entries };
  }

  // Step 3: restore exact original contacts into verified fields
  for (let i = 0; i < passedDeterministic.length; i++) {
    const { item, translatedMasked } = passedDeterministic[i];
    if (verdicts[i] === 'keep') {
      entries[item.ref].fields[item.field] = restoreContacts(translatedMasked, item.originals);
    } else {
      entries[item.ref].fallbackFields.push(item.field);
    }
  }

  return { locale, kbSha256, entries };
}

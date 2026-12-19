import { kbIndex } from '../src/shared/locks.ts';
import { buildBasicPlan } from '../src/shared/plan.ts';
import type { KnowledgeBase, Plan, PlanRequest, Violation } from '../src/shared/types.ts';
import { callStructuredInteraction, isRateLimit429Error } from './gemini.ts';
import { runPlanPipeline } from './planPipeline.ts';
import { PLAN_INSTRUCTIONS } from './prompts.ts';
import type { Verifier } from './verifier.ts';

const cachedPlanSystemInstructions = new WeakMap<KnowledgeBase, string>();
const cachedPlanSchemas = new WeakMap<KnowledgeBase, Record<string, unknown>>();

export function getPlanSystemInstruction(kb: KnowledgeBase): string {
  const existing = cachedPlanSystemInstructions.get(kb);
  if (existing) return existing;
  const built = `${PLAN_INSTRUCTIONS}\n\nKNOWLEDGE BASE INDEX\n${kbIndex(kb)}`;
  cachedPlanSystemInstructions.set(kb, built);
  return built;
}

export function getModelPlanJsonSchema(kb: KnowledgeBase): Record<string, unknown> {
  const existing = cachedPlanSchemas.get(kb);
  if (existing) return existing;

  const pillarEnum = kb.pillars.map((p) => p.id);
  const stepTypeEnum = kb.step_types.map((st) => st.id);

  const noteSchema = {
    type: 'object',
    properties: {
      text: {
        type: 'string',
        description:
          'At most one or two short plain sentences in reply_locale (or "" for no note). Use {{r:resource-id}} to name a resource. Never write phone numbers, emails, street addresses, links, dates, times, or days of the week.',
      },
      sources: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Exact KB entry ids (r:..., rule:..., m:..., guide:..., g:..., p:...) stating every fact in text. Empty array only if text is "" or states zero facts.',
      },
    },
    required: ['text', 'sources'],
    additionalProperties: false,
  };

  const schema: Record<string, unknown> = {
    type: 'object',
    properties: {
      reply_locale: {
        type: 'string',
        enum: ['en', 'es', 'zh-Hant', 'zh-Hans'],
      },
      intro: noteSchema,
      steps: {
        type: 'array',
        minItems: 4,
        maxItems: 12,
        items: {
          type: 'object',
          properties: {
            pillar: {
              type: 'string',
              enum: pillarEnum,
            },
            slot: {
              type: 'integer',
              description:
                '1..4 for 4_weeks (week number), 1..12 for 12_months (month number), or age integer (starting at the lower end of the age band through 26) for to_age_26.',
            },
            ref: {
              type: 'string',
              description:
                'Exact KB entry ref: r:<id>, m:<id>, guide:<id>#<n>, or p:<id>.',
            },
            step_type: {
              type: 'string',
              enum: stepTypeEnum,
            },
            note: noteSchema,
          },
          required: ['pillar', 'slot', 'ref', 'step_type', 'note'],
          additionalProperties: false,
        },
      },
    },
    required: ['reply_locale', 'intro', 'steps'],
    additionalProperties: false,
  };

  cachedPlanSchemas.set(kb, schema);
  return schema;
}

export function formatPlanInput(request: PlanRequest, kb: KnowledgeBase): string {
  const areaObj = kb.areas.find((a) => a.id === request.profile.area);
  const ageBandObj = kb.age_bands.find((b) => b.id === request.profile.ageBand);
  const horizonObj = kb.horizons.find((h) => h.id === request.horizon);

  const lines: string[] = [
    'PLAN REQUEST',
    `role: ${request.profile.role}`,
    `locale: ${request.profile.locale}`,
    `area: ${request.profile.area ?? 'not provided'}${areaObj ? ` (${areaObj.label.en})` : ''}`,
    `age_band: ${request.profile.ageBand ?? 'not provided'}${ageBandObj ? ` (ages ${ageBandObj.from} to ${ageBandObj.to})` : ''}`,
    `in_school: ${request.profile.inSchool ?? 'not provided'}`,
    `pillars: ${request.pillars.join(', ')}`,
    `horizon: ${request.horizon}${horizonObj ? ` (${horizonObj.label.en})` : ''}`,
    `interests: ${request.interests.trim() || '(none provided)'}`,
  ];

  if (request.horizon === '4_weeks') {
    lines.push('valid_slots: integers 1 through 4 (weeks)');
  } else if (request.horizon === '12_months') {
    lines.push('valid_slots: integers 1 through 12 (months)');
  } else if (ageBandObj) {
    lines.push(`valid_slots: integers ${ageBandObj.from} through 26 (ages)`);
  }

  return lines.join('\n');
}

export type PlanModelCaller = (params: {
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
}) => Promise<unknown>;

const defaultPlanModelCaller: PlanModelCaller = async ({ systemInstruction, input, schema }) =>
  callStructuredInteraction({
    systemInstruction,
    input,
    schema,
    thinkingLevel: 'medium',
  });

export interface HandlePlanResult {
  plan: Plan;
  quotaExceeded: boolean;
  fallbackReason: 'none' | 'quota_429' | 'model_error' | 'invalid_plan';
}

export async function handlePlanRequest(
  request: PlanRequest,
  kb: KnowledgeBase,
  verifier: Verifier,
  modelCaller: PlanModelCaller = defaultPlanModelCaller,
  now: Date = new Date(),
): Promise<HandlePlanResult> {
  const systemInstruction = getPlanSystemInstruction(kb);
  const schema = getModelPlanJsonSchema(kb);
  const baseInput = formatPlanInput(request, kb);

  let rawModelPlan: unknown;
  try {
    rawModelPlan = await modelCaller({ systemInstruction, input: baseInput, schema });
  } catch (err) {
    const quotaExceeded = isRateLimit429Error(err);
    return {
      plan: buildBasicPlan(request, kb, now),
      quotaExceeded,
      fallbackReason: quotaExceeded ? 'quota_429' : 'model_error',
    };
  }

  let retryQuotaExceeded = false;
  const regenerate = async (violations: Violation[]): Promise<unknown> => {
    const violationLines = violations
      .map((v) => `- [${v.code}] ${v.detail}`)
      .join('\n');
    const retryInput = [
      baseInput,
      '',
      'PREVIOUS PLAN VIOLATIONS (fix every item below and return a valid JSON plan):',
      violationLines,
    ].join('\n');

    try {
      return await modelCaller({ systemInstruction, input: retryInput, schema });
    } catch (err) {
      if (isRateLimit429Error(err)) {
        retryQuotaExceeded = true;
      }
      throw err;
    }
  };

  const result = await runPlanPipeline(rawModelPlan, request, kb, verifier, regenerate, now);
  return {
    plan: result.plan,
    quotaExceeded: retryQuotaExceeded,
    fallbackReason: retryQuotaExceeded ? 'quota_429' : result.fallbackReason,
  };
}

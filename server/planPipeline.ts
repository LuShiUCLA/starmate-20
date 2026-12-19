import { resolveTokens } from '../src/shared/locks.ts';
import {
  buildBasicPlan,
  checkPlanTextBlock,
  makePlanStepKey,
  validatePlan,
} from '../src/shared/plan.ts';
import {
  type CheckedBlock,
  type KnowledgeBase,
  type ModelPlan,
  ModelPlanSchema,
  type Plan,
  type PlanRequest,
  type PlanStep,
  type SourceRef,
  type Violation,
} from '../src/shared/types.ts';
import type { Verifier, VerifierBlockInput } from './verifier.ts';

export type PlanRegenerateFn = (violations: Violation[]) => Promise<unknown>;

export interface PlanPipelineResult {
  plan: Plan;
  fallbackReason: 'none' | 'invalid_plan';
  regenerated: boolean;
  droppedTextCount: number;
}

function parseAndValidateModelPlan(
  raw: unknown,
  request: PlanRequest,
  kb: KnowledgeBase,
): { parsed: ModelPlan | null; violations: Violation[] } {
  const zodResult = ModelPlanSchema.safeParse(raw);
  if (!zodResult.success) {
    const issueText = zodResult.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    return {
      parsed: null,
      violations: [
        {
          code: 'PLAN_SCHEMA_INVALID',
          effect: 'regenerate',
          index: null,
          detail: `Model plan JSON did not match required schema: ${issueText}`,
        },
      ],
    };
  }

  const violations = validatePlan(zodResult.data, request, kb);
  return { parsed: zodResult.data, violations };
}

/**
 * Full server-side plan verification pipeline (Section G & Stage 5 #1–#2):
 * 1. Parse and validate ModelPlan via validatePlan (PLAN-01..PLAN-05).
 * 2. On violations, allow at most one regeneration attempt.
 * 3. If still invalid or regeneration fails, return buildBasicPlan (PLAN-09).
 * 4. Run checkPlanTextBlock on intro and every step note; drop failing text, keeping steps.
 * 5. Verify all surviving text in a single batched verifier.verifyBlocks call (PLAN-06).
 *    Drop any "remove" verdict (or all model text if verifier errors), keeping steps.
 */
export async function runPlanPipeline(
  rawModelPlan: unknown,
  request: PlanRequest,
  kb: KnowledgeBase,
  verifier: Verifier,
  regenerate?: PlanRegenerateFn,
  now: Date = new Date(),
): Promise<PlanPipelineResult> {
  const normalizedRequest: PlanRequest = {
    pillars: Array.from(new Set(request.pillars)),
    horizon: request.horizon,
    interests: request.interests.trim().slice(0, 200),
    profile: { ...request.profile },
  };

  let { parsed, violations } = parseAndValidateModelPlan(rawModelPlan, normalizedRequest, kb);
  let regenerated = false;

  if ((!parsed || violations.length > 0) && regenerate) {
    regenerated = true;
    try {
      const retriedRaw = await regenerate(violations);
      const retried = parseAndValidateModelPlan(retriedRaw, normalizedRequest, kb);
      parsed = retried.parsed;
      violations = retried.violations;
    } catch {
      parsed = null;
    }
  }

  if (!parsed || violations.length > 0) {
    return {
      plan: buildBasicPlan(normalizedRequest, kb, now),
      fallbackReason: 'invalid_plan',
      regenerated,
      droppedTextCount: 0,
    };
  }

  let droppedTextCount = 0;

  interface PendingCandidate {
    kind: 'intro' | 'step';
    stepIndex: number;
    rawText: string;
    sources: SourceRef[];
    checked: CheckedBlock;
  }

  const candidates: PendingCandidate[] = [];

  const toCheckedBlock = (rawText: string, sources: readonly SourceRef[]): CheckedBlock | null => {
    const resolved = resolveTokens(rawText.trim(), kb);
    if (Array.isArray(resolved)) return null;
    return { text: resolved, sources: [...sources] };
  };

  if (parsed.intro.text.trim().length > 0) {
    const noteViolations = checkPlanTextBlock(
      parsed.intro,
      normalizedRequest.interests,
      kb,
      null,
    );
    const checked =
      noteViolations.length === 0
        ? toCheckedBlock(parsed.intro.text, parsed.intro.sources)
        : null;
    if (checked) {
      candidates.push({
        kind: 'intro',
        stepIndex: -1,
        rawText: parsed.intro.text,
        sources: [...parsed.intro.sources],
        checked,
      });
    } else {
      droppedTextCount += 1;
    }
  }

  for (let i = 0; i < parsed.steps.length; i++) {
    const step = parsed.steps[i];
    if (step.note.text.trim().length === 0) continue;
    const noteViolations = checkPlanTextBlock(
      step.note,
      normalizedRequest.interests,
      kb,
      i,
    );
    const checked =
      noteViolations.length === 0
        ? toCheckedBlock(step.note.text, step.note.sources)
        : null;
    if (checked) {
      candidates.push({
        kind: 'step',
        stepIndex: i,
        rawText: step.note.text,
        sources: [...step.note.sources],
        checked,
      });
    } else {
      droppedTextCount += 1;
    }
  }

  let finalIntro: CheckedBlock | null = null;
  const stepNotes = new Map<number, CheckedBlock>();

  if (candidates.length > 0) {
    const verifierInputs: VerifierBlockInput[] = candidates.map((c) => ({
      text: c.rawText,
      sources: c.sources,
    }));

    try {
      const verdicts = await verifier.verifyBlocks(
        verifierInputs,
        kb,
        normalizedRequest.interests,
      );

      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        const verdict = verdicts[i];
        if (verdict === 'keep') {
          if (candidate.kind === 'intro') {
            finalIntro = candidate.checked;
          } else {
            stepNotes.set(candidate.stepIndex, candidate.checked);
          }
        } else {
          droppedTextCount += 1;
        }
      }
    } catch {
      // Fail-closed: if verifier errors, drop all model-written text while keeping validated KB steps.
      droppedTextCount += candidates.length;
    }
  }

  const steps: PlanStep[] = parsed.steps.map((s, idx) => ({
    key: makePlanStepKey(s.pillar, s.slot, s.ref, idx),
    pillar: s.pillar,
    slot: s.slot,
    ref: s.ref,
    stepType: s.step_type,
    note: stepNotes.get(idx) ?? null,
    done: false,
  }));

  const plan: Plan = {
    id: `plan_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: now.toISOString(),
    locale: parsed.reply_locale,
    basic: false,
    request: normalizedRequest,
    intro: finalIntro,
    steps,
  };

  return {
    plan,
    fallbackReason: 'none',
    regenerated,
    droppedTextCount,
  };
}

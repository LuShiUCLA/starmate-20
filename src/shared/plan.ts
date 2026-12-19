import { findContacts } from './contacts.ts';
import { findSchedule } from './dates.ts';
import { resolveSourceRef, servesArea } from './kbUtils.ts';
import { resolveTokens, sourceText } from './locks.ts';
import { numbersIn, referenceNumbers, stripResourceTokens } from './numbers.ts';
import {
  type KnowledgeBase,
  type Locale,
  type ModelPlan,
  type ModelPlanNote,
  pick,
  type Plan,
  type PlanRequest,
  type PlanStep,
  type SelectablePillar,
  type SourceRef,
  type StepType,
  type TranslatedEntry,
  type Violation,
} from './types.ts';

export const MAX_SAVED_PLANS = 5;

/**
 * Normalizes a step ref to its base translation cache ref.
 * Guide step refs ("guide:<id>#<n>") share the guide's translation entry ("guide:<id>").
 */
export function translationRefForPlanStep(ref: SourceRef): SourceRef {
  if (ref.startsWith('guide:') && ref.includes('#')) {
    return ref.split('#')[0] ?? ref;
  }
  return ref;
}

/**
 * Validates a ModelPlan against Section G & Stage 5 rules (PLAN-01..PLAN-05).
 * Every violation here has effect "regenerate".
 */
export function validatePlan(
  plan: ModelPlan,
  request: PlanRequest,
  kb: KnowledgeBase,
): Violation[] {
  const violations: Violation[] = [];

  if (!request.profile.area) {
    violations.push({
      code: 'PLAN_MISSING_AREA',
      effect: 'regenerate',
      index: null,
      detail: 'Plan request profile must specify an area.',
    });
    return violations;
  }

  if (!request.profile.ageBand) {
    violations.push({
      code: 'PLAN_MISSING_AGE_BAND',
      effect: 'regenerate',
      index: null,
      detail: 'Plan request profile must specify an age band.',
    });
    return violations;
  }

  const area = request.profile.area;
  const ageBandObj = kb.age_bands.find((b) => b.id === request.profile.ageBand);
  if (!ageBandObj) {
    violations.push({
      code: 'PLAN_UNKNOWN_AGE_BAND',
      effect: 'regenerate',
      index: null,
      detail: `Unknown age band "${request.profile.ageBand}".`,
    });
    return violations;
  }

  if (plan.steps.length < 4 || plan.steps.length > 12) {
    violations.push({
      code: 'PLAN_STEP_COUNT',
      effect: 'regenerate',
      index: null,
      detail: `Plan must contain between 4 and 12 steps (got ${plan.steps.length}).`,
    });
  }

  const requestedPillars = new Set<SelectablePillar>(request.pillars);
  const coveredPillars = new Set<SelectablePillar>();
  const seenRefSlots = new Set<string>();
  let foundationCount = 0;

  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];

    // 1. Pillar must be requested or "foundation"
    if (step.pillar === 'foundation') {
      foundationCount++;
    } else if (requestedPillars.has(step.pillar)) {
      coveredPillars.add(step.pillar);
    } else {
      violations.push({
        code: 'PLAN_UNREQUESTED_PILLAR',
        effect: 'regenerate',
        index: i,
        detail: `Step ${i} has pillar "${step.pillar}", which was not requested.`,
      });
    }

    // 2. Duplicate (ref, slot) check
    const refSlotKey = `${step.ref}@@${step.slot}`;
    if (seenRefSlots.has(refSlotKey)) {
      violations.push({
        code: 'PLAN_DUPLICATE_REF_SLOT',
        effect: 'regenerate',
        index: i,
        detail: `Step ${i} duplicates ref "${step.ref}" at slot ${step.slot}.`,
      });
    } else {
      seenRefSlots.add(refSlotKey);
    }

    // 3. Slot range check by horizon
    if (!Number.isInteger(step.slot)) {
      violations.push({
        code: 'PLAN_SLOT_OUT_OF_RANGE',
        effect: 'regenerate',
        index: i,
        detail: `Step ${i} slot ${step.slot} must be an integer.`,
      });
    } else if (request.horizon === '4_weeks') {
      if (step.slot < 1 || step.slot > 4) {
        violations.push({
          code: 'PLAN_SLOT_OUT_OF_RANGE',
          effect: 'regenerate',
          index: i,
          detail: `Step ${i} slot ${step.slot} is outside 1..4 for horizon "4_weeks".`,
        });
      }
    } else if (request.horizon === '12_months') {
      if (step.slot < 1 || step.slot > 12) {
        violations.push({
          code: 'PLAN_SLOT_OUT_OF_RANGE',
          effect: 'regenerate',
          index: i,
          detail: `Step ${i} slot ${step.slot} is outside 1..12 for horizon "12_months".`,
        });
      }
    } else if (request.horizon === 'to_age_26') {
      if (step.slot < ageBandObj.from || step.slot > 26) {
        violations.push({
          code: 'PLAN_SLOT_OUT_OF_RANGE',
          effect: 'regenerate',
          index: i,
          detail: `Step ${i} slot ${step.slot} is outside ${ageBandObj.from}..26 for horizon "to_age_26".`,
        });
      }
    }

    // 4. Resolve ref and validate kind, area, pillar compatibility, and milestone age range
    const resolved = resolveSourceRef(step.ref, kb);
    if (!resolved) {
      violations.push({
        code: 'PLAN_UNKNOWN_REF',
        effect: 'regenerate',
        index: i,
        detail: `Step ${i} references unknown KB entry "${step.ref}".`,
      });
      continue;
    }

    if (resolved.kind === 'rule' || resolved.kind === 'glossary') {
      violations.push({
        code: 'PLAN_INVALID_REF_KIND',
        effect: 'regenerate',
        index: i,
        detail: `Step ${i} ref "${step.ref}" (${resolved.kind}) is not allowed as a plan step.`,
      });
      continue;
    }

    if (resolved.kind === 'guide' && resolved.stepNumber === null) {
      violations.push({
        code: 'PLAN_GUIDE_NEEDS_STEP',
        effect: 'regenerate',
        index: i,
        detail: `Step ${i} guide ref "${step.ref}" must target a single step ("guide:<id>#<n>").`,
      });
      continue;
    }

    if (resolved.kind === 'resource') {
      if (!servesArea(resolved.entry, area, kb)) {
        violations.push({
          code: 'PLAN_AREA_MISMATCH',
          effect: 'regenerate',
          index: i,
          detail: `Step ${i} resource "${resolved.entry.id}" does not serve area "${area}".`,
        });
      }
      if (!resolved.entry.pillars.includes(step.pillar)) {
        violations.push({
          code: 'PLAN_ENTRY_PILLAR_MISMATCH',
          effect: 'regenerate',
          index: i,
          detail: `Step ${i} resource "${resolved.entry.id}" does not list pillar "${step.pillar}".`,
        });
      }
    } else if (resolved.kind === 'milestone') {
      if (resolved.entry.pillar !== step.pillar) {
        violations.push({
          code: 'PLAN_ENTRY_PILLAR_MISMATCH',
          effect: 'regenerate',
          index: i,
          detail: `Step ${i} milestone "${resolved.entry.id}" has pillar "${resolved.entry.pillar}", not "${step.pillar}".`,
        });
      }
      if (
        request.horizon === 'to_age_26' &&
        (step.slot < resolved.entry.age_from || step.slot > resolved.entry.age_to)
      ) {
        violations.push({
          code: 'PLAN_MILESTONE_AGE_RANGE',
          effect: 'regenerate',
          index: i,
          detail: `Step ${i} milestone "${resolved.entry.id}" age range ${resolved.entry.age_from}-${resolved.entry.age_to} does not contain slot ${step.slot}.`,
        });
      }
    } else if (resolved.kind === 'practice') {
      if (resolved.entry.pillar !== step.pillar) {
        violations.push({
          code: 'PLAN_ENTRY_PILLAR_MISMATCH',
          effect: 'regenerate',
          index: i,
          detail: `Step ${i} practice "${resolved.entry.id}" has pillar "${resolved.entry.pillar}", not "${step.pillar}".`,
        });
      }
    }
  }

  // 5. Every requested pillar must have at least one step
  for (const pillar of requestedPillars) {
    if (!coveredPillars.has(pillar)) {
      violations.push({
        code: 'PLAN_MISSING_PILLAR',
        effect: 'regenerate',
        index: null,
        detail: `Requested pillar "${pillar}" has no steps in the plan.`,
      });
    }
  }

  // 6. At most 3 foundation steps
  if (foundationCount > 3) {
    violations.push({
      code: 'PLAN_TOO_MANY_FOUNDATION',
      effect: 'regenerate',
      index: null,
      detail: `Plan has ${foundationCount} foundation steps; maximum is 3.`,
    });
  }

  return violations;
}

/**
 * Deterministic checks for plan intro or a step note (PLAN-06 / Stage 5 #2).
 * Any violation has effect "remove": the failing intro or note is dropped while its step stays.
 */
export function checkPlanTextBlock(
  block: ModelPlanNote,
  interestsText: string,
  kb: KnowledgeBase,
  index: number | null,
): Violation[] {
  const trimmed = block.text.trim();
  if (trimmed.length === 0) return [];

  const violations: Violation[] = [];
  const label = index === null ? 'Intro' : `Step ${index} note`;

  // 1. Validate cited sources exist
  const validRefs: SourceRef[] = [];
  for (const ref of block.sources) {
    if (!resolveSourceRef(ref, kb)) {
      violations.push({
        code: 'PLAN_NOTE_UNKNOWN_SOURCE',
        effect: 'remove',
        index,
        detail: `${label} cites unknown source "${ref}".`,
      });
    } else {
      validRefs.push(ref);
    }
  }

  // 2. Validate tokens
  const tokenRes = resolveTokens(trimmed, kb);
  if (Array.isArray(tokenRes)) {
    for (const v of tokenRes) {
      violations.push({
        code: `PLAN_NOTE_${v.code}`,
        effect: 'remove',
        index,
        detail: `${label}: ${v.detail}`,
      });
    }
  }

  const stripped = stripResourceTokens(trimmed);

  // 3. No contact details (phone, email, address, link)
  const contacts = findContacts(stripped);
  for (const c of contacts) {
    violations.push({
      code: 'PLAN_NOTE_CONTACT',
      effect: 'remove',
      index,
      detail: `${label} contains a ${c.kind} ("${stripped.slice(c.start, c.end)}").`,
    });
  }

  // 4. No schedule (date, weekday, or clock time) per Stage 5 #2 & PLAN-06
  if (findSchedule(stripped)) {
    violations.push({
      code: 'PLAN_NOTE_SCHEDULE',
      effect: 'remove',
      index,
      detail: `${label} contains a date, weekday, or time.`,
    });
  }

  // 5. Number check against cited sources + user interests
  const allowedNumbers = new Set<string>(numbersIn(interestsText));
  for (const ref of validRefs) {
    for (const n of referenceNumbers(sourceText(ref, kb))) {
      allowedNumbers.add(n);
    }
  }

  for (const num of numbersIn(stripped)) {
    if (!allowedNumbers.has(num)) {
      violations.push({
        code: 'PLAN_NOTE_UNSUPPORTED_NUMBER',
        effect: 'remove',
        index,
        detail: `${label} contains number "${num}" not in cited sources or interests.`,
      });
    }
  }

  return violations;
}

export function makePlanStepKey(
  pillar: string,
  slot: number,
  ref: string,
  index: number,
): string {
  const safeRef = ref.replace(/[^A-Za-z0-9_-]/g, '_');
  return `st_${index}_${pillar}_${slot}_${safeRef}`;
}

/**
 * Builds the deterministic code-only basic plan per Stage 5 #2 and PLAN-09:
 * For each requested pillar in turn, takes the first three KB resources in KB order
 * that list the pillar, serve the area, and are not yet in this plan (stepType "contact"),
 * followed by the first KB practice block of that pillar (stepType "practice").
 * Slot is 1..4 within the pillar for "4_weeks" and "12_months", and the lower bound
 * of the profile's age band for "to_age_26".
 */
export function buildBasicPlan(
  request: PlanRequest,
  kb: KnowledgeBase,
  now: Date = new Date(),
  id?: string,
): Plan {
  const area = request.profile.area ?? kb.areas[0].id;
  const ageBandObj =
    kb.age_bands.find((b) => b.id === request.profile.ageBand) ?? kb.age_bands[0];

  const uniquePillars: SelectablePillar[] = [];
  for (const p of request.pillars) {
    if (!uniquePillars.includes(p)) uniquePillars.push(p);
  }
  const pillarsToUse: SelectablePillar[] =
    uniquePillars.length > 0 ? uniquePillars : ['training', 'recreation', 'career'];

  const usedRefs = new Set<string>();
  const steps: PlanStep[] = [];

  for (const pillar of pillarsToUse) {
    let positionInPillar = 0;

    // First 3 KB resources in KB order matching pillar + area, not yet in this plan
    const matchingResources = kb.resources.filter(
      (r) => r.pillars.includes(pillar) && servesArea(r, area, kb),
    );
    let addedResources = 0;
    for (const res of matchingResources) {
      if (addedResources >= 3) break;
      const ref: SourceRef = `r:${res.id}`;
      if (usedRefs.has(ref)) continue;
      usedRefs.add(ref);
      positionInPillar++;
      addedResources++;
      const slot = request.horizon === 'to_age_26' ? ageBandObj.from : positionInPillar;
      steps.push({
        key: makePlanStepKey(pillar, slot, ref, steps.length),
        pillar,
        slot,
        ref,
        stepType: 'contact',
        note: null,
        done: false,
      });
    }

    // First KB practice block of that pillar
    const practice = kb.practice_blocks.find(
      (pb) => pb.pillar === pillar && !usedRefs.has(`p:${pb.id}`),
    );
    if (practice) {
      const ref: SourceRef = `p:${practice.id}`;
      usedRefs.add(ref);
      positionInPillar++;
      const slot = request.horizon === 'to_age_26' ? ageBandObj.from : positionInPillar;
      steps.push({
        key: makePlanStepKey(pillar, slot, ref, steps.length),
        pillar,
        slot,
        ref,
        stepType: 'practice',
        note: null,
        done: false,
      });
    }
  }

  const normalizedRequest: PlanRequest = {
    ...request,
    profile: {
      ...request.profile,
      area,
      ageBand: ageBandObj.id,
    },
    pillars: pillarsToUse,
    interests: request.interests.slice(0, 200),
  };

  return {
    id: id ?? `plan_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: now.toISOString(),
    locale: request.profile.locale,
    basic: true,
    request: normalizedRequest,
    intro: null,
    steps,
  };
}

/**
 * Converts a Plan back into its ModelPlan shape for verification (e.g. PLAN-09 checking buildBasicPlan with validatePlan).
 */
export function planToModelPlan(plan: Plan): ModelPlan {
  return {
    reply_locale: plan.locale,
    intro: { text: '', sources: [] },
    steps: plan.steps.map((s) => ({
      pillar: s.pillar,
      slot: s.slot,
      ref: s.ref,
      step_type: s.stepType,
      note: { text: '', sources: [] },
    })),
  };
}

export interface StepTitleParts {
  stepTypeLabel: string;
  entryTitle: string;
  fullTitle: string;
  entryLang: string;
  isTranslated: boolean;
  isFallback: boolean;
}

/**
 * Builds the exact step title per Stage 5 #3 and PLAN-11:
 * KB step-type label + KB name (for resources, never translated) OR KB title / verified F15 translation
 * (for milestones, guide steps, and practice blocks).
 */
export function buildStepTitle(
  step: { ref: SourceRef; stepType: StepType },
  kb: KnowledgeBase,
  locale: Locale,
  translatedEntry?: TranslatedEntry | null,
  showOriginal = false,
): StepTitleParts {
  const stepTypeObj = kb.step_types.find((st) => st.id === step.stepType);
  const stepTypeLabel = stepTypeObj ? pick(stepTypeObj.label, locale) : step.stepType;

  const resolved = resolveSourceRef(step.ref, kb);
  if (!resolved) {
    return {
      stepTypeLabel,
      entryTitle: step.ref,
      fullTitle: `${stepTypeLabel}: ${step.ref}`,
      entryLang: 'en',
      isTranslated: false,
      isFallback: false,
    };
  }

  // Resources: name is NEVER translated (Z7, Stage 5 #3, PLAN-11)
  if (resolved.kind === 'resource') {
    const name = resolved.entry.name;
    return {
      stepTypeLabel,
      entryTitle: name,
      fullTitle: `${stepTypeLabel}: ${name}`,
      entryLang: 'en',
      isTranslated: false,
      isFallback: false,
    };
  }

  let englishText = '';
  let fieldKey = 'title';

  if (resolved.kind === 'milestone' || resolved.kind === 'practice') {
    englishText = resolved.entry.title;
    fieldKey = 'title';
  } else if (resolved.kind === 'guide') {
    if (resolved.stepNumber !== null) {
      const foundStep = resolved.entry.steps.find((s) => s.n === resolved.stepNumber);
      englishText = foundStep ? foundStep.text : resolved.entry.title;
      fieldKey = `step_${resolved.stepNumber}`;
    } else {
      englishText = resolved.entry.title;
      fieldKey = 'title';
    }
  } else if (resolved.kind === 'rule') {
    englishText = resolved.entry.statement;
    fieldKey = 'statement';
  } else {
    englishText = `${resolved.entry.term} (${resolved.entry.full_name})`;
    fieldKey = 'full_name';
  }

  if (locale !== 'en' && !showOriginal && translatedEntry) {
    const translated = translatedEntry.fields[fieldKey];
    if (typeof translated === 'string' && translated.trim().length > 0) {
      return {
        stepTypeLabel,
        entryTitle: translated,
        fullTitle: `${stepTypeLabel}: ${translated}`,
        entryLang: locale,
        isTranslated: true,
        isFallback: false,
      };
    }
    const isFallback = translatedEntry.fallbackFields.includes(fieldKey);
    return {
      stepTypeLabel,
      entryTitle: englishText,
      fullTitle: `${stepTypeLabel}: ${englishText}`,
      entryLang: 'en',
      isTranslated: false,
      isFallback,
    };
  }

  return {
    stepTypeLabel,
    entryTitle: englishText,
    fullTitle: `${stepTypeLabel}: ${englishText}`,
    entryLang: 'en',
    isTranslated: false,
    isFallback: false,
  };
}

/**
 * Pure idempotent save operation for up to 5 plans (C10, Stage 5 #4, PLAN-10).
 * Saving a plan with an existing id updates it in place without duplicating it.
 */
export function upsertSavedPlan(
  plans: readonly Plan[],
  plan: Plan,
  maxPlans = MAX_SAVED_PLANS,
): Plan[] {
  const existingIdx = plans.findIndex((p) => p.id === plan.id);
  if (existingIdx !== -1) {
    const next = [...plans];
    next[existingIdx] = plan;
    return next.slice(0, maxPlans);
  }
  return [plan, ...plans].slice(0, maxPlans);
}

export function togglePlanStepDone(plan: Plan, stepKey: string): Plan {
  return {
    ...plan,
    steps: plan.steps.map((s) => (s.key === stepKey ? { ...s, done: !s.done } : s)),
  };
}

export function deleteSavedPlan(plans: readonly Plan[], planId: string): Plan[] {
  return plans.filter((p) => p.id !== planId);
}

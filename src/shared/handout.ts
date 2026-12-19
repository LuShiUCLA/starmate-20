import { formatNyDate } from './calendar';
import { collectSourceUrls, earliestCheckedDate, resolveSourceRef } from './kbUtils';
import {
  CheckedBlock,
  KnowledgeBase,
  LiveResult,
  Locale,
  pick,
  pickFixed,
  Plan,
  PlanStep,
  Reply,
  Resource,
  SourceRef,
  Text,
  VerifiedLiveItem,
} from './types';

export function plainTextValue(v: string): Text {
  return { segments: [{ t: 'text', v }] };
}

export interface HandoutLiveEntry {
  resourceId: string;
  resourceName: string;
  url: string;
  readDateNy: string;
  item: VerifiedLiveItem;
}

export interface HandoutNextStep {
  label: string;
  detail?: string;
}

export interface ChatHandoutData {
  kind: 'chat';
  locale: Locale;
  preparedDate: string;
  kbVersion: string;
  disclaimer: string;
  blocks: CheckedBlock[];
  cardRefs: SourceRef[];
  liveItems: HandoutLiveEntry[];
  nextSteps: HandoutNextStep[];
}

export interface PlanHandoutStep {
  step: PlanStep;
  resource: Resource | null;
  checkedOn: string;
  urls: string[];
  isPractice: boolean;
}

export interface PlanHandoutData {
  kind: 'plan';
  locale: Locale;
  preparedDate: string;
  kbVersion: string;
  disclaimer: string;
  horizonLabel: string;
  areaLabel: string;
  ageBandLabel: string;
  basic: boolean;
  intro: CheckedBlock | null;
  steps: PlanHandoutStep[];
  foundationSteps: PlanHandoutStep[];
}

/**
 * Builds the data for a one-page printable professional handout from a chat reply (Stage 8 #4, RENDER-03).
 * Uses the conversation's language (reply.locale).
 * Strictly excludes any web search (WebResult) or Google Maps (NearbyResult) content.
 */
export function buildChatHandoutData(params: {
  reply: Reply;
  liveResults?: readonly LiveResult[];
  kb: KnowledgeBase;
  preparedDate: string;
}): ChatHandoutData {
  const { reply, liveResults = [], kb, preparedDate } = params;
  const locale = reply.locale;

  const blocks: CheckedBlock[] = [];
  const cardRefs: SourceRef[] = [];
  const seenRefs = new Set<string>();
  const addRef = (ref: SourceRef) => {
    if (!seenRefs.has(ref) && resolveSourceRef(ref, kb)) {
      seenRefs.add(ref);
      cardRefs.push(ref);
    }
  };

  if (reply.kind === 'answer') {
    blocks.push(...reply.blocks);
    for (const c of reply.cards) addRef(c.ref);
  } else if (reply.kind === 'limits_and_refer') {
    blocks.push(...reply.blocks);
    for (const c of reply.cards) addRef(c.ref);
    for (const id of reply.referTo) addRef(`r:${id}`);
  } else if (reply.kind === 'fail_closed') {
    for (const c of reply.cards) addRef(c.ref);
    for (const id of reply.helpIds) addRef(`r:${id}`);
  } else if (reply.kind === 'no_source') {
    for (const id of reply.helpIds) addRef(`r:${id}`);
  } else if (reply.kind === 'escalate') {
    if (reply.lead) blocks.push(reply.lead);
    const route = kb.crisis_routes.find((r) => r.id === reply.route);
    if (route) {
      for (const id of route.resource_ids) addRef(`r:${id}`);
    }
  } else if (reply.kind === 'clarify') {
    if (reply.lead) blocks.push(reply.lead);
  }

  // Only verified official live items (never web search, never Google Maps)
  const liveItems: HandoutLiveEntry[] = [];
  for (const lr of liveResults) {
    if (lr.kind !== 'found') continue;
    const res = kb.resources.find((r) => r.id === lr.resourceId);
    const readDateNy = formatNyDate(lr.readAt);
    for (const item of lr.items) {
      liveItems.push({
        resourceId: lr.resourceId,
        resourceName: res?.name ?? lr.resourceId,
        url: lr.url,
        readDateNy,
        item,
      });
    }
  }

  // Next steps derived strictly from KB cards (how_to_start or guide steps)
  const nextSteps: HandoutNextStep[] = [];
  for (const ref of cardRefs) {
    const resolved = resolveSourceRef(ref, kb);
    if (!resolved) continue;
    if (resolved.kind === 'resource') {
      const contactBits = [
        resolved.entry.phone?.display ?? null,
        resolved.entry.url ?? null,
      ].filter(Boolean);
      nextSteps.push({
        label: resolved.entry.name,
        detail: resolved.entry.how_to_start ?? (contactBits.length > 0 ? contactBits.join(' · ') : undefined),
      });
    } else if (resolved.kind === 'guide') {
      for (const st of resolved.entry.steps.slice(0, 3)) {
        nextSteps.push({
          label: `${resolved.entry.title} (${st.n})`,
          detail: st.text,
        });
      }
    } else if (resolved.kind === 'milestone') {
      nextSteps.push({
        label: resolved.entry.title,
        detail: resolved.entry.detail,
      });
    }
  }

  return {
    kind: 'chat',
    locale,
    preparedDate,
    kbVersion: kb.meta.version,
    disclaimer: pickFixed(kb, 'handout_disclaimer', locale),
    blocks,
    cardRefs,
    liveItems,
    nextSteps: nextSteps.slice(0, 6),
  };
}

/**
 * Builds the data for a one-page printable professional handout from a plan (Stage 8 #4, RENDER-03).
 * Uses the plan's language (plan.locale).
 */
export function buildPlanHandoutData(params: {
  plan: Plan;
  kb: KnowledgeBase;
  preparedDate: string;
}): PlanHandoutData {
  const { plan, kb, preparedDate } = params;
  const locale = plan.locale;

  const horizonObj = kb.horizons.find((h) => h.id === plan.request.horizon);
  const horizonLabel = horizonObj ? pick(horizonObj.label, locale) : plan.request.horizon;

  const areaObj = plan.request.profile.area
    ? kb.areas.find((a) => a.id === plan.request.profile.area)
    : undefined;
  const areaLabel = areaObj ? pick(areaObj.label, locale) : '';

  const ageObj = plan.request.profile.ageBand
    ? kb.age_bands.find((a) => a.id === plan.request.profile.ageBand)
    : undefined;
  const ageBandLabel = ageObj ? pick(ageObj.label, locale) : '';

  const toHandoutStep = (step: PlanStep): PlanHandoutStep => {
    const resolved = resolveSourceRef(step.ref, kb);
    const isPractice = resolved?.kind === 'practice';
    return {
      step,
      resource: resolved?.kind === 'resource' ? resolved.entry : null,
      checkedOn: isPractice ? kb.meta.checked_on : earliestCheckedDate([step.ref], kb),
      urls: isPractice ? [] : collectSourceUrls([step.ref], kb),
      isPractice,
    };
  };

  return {
    kind: 'plan',
    locale,
    preparedDate,
    kbVersion: kb.meta.version,
    disclaimer: pickFixed(kb, 'handout_disclaimer', locale),
    horizonLabel,
    areaLabel,
    ageBandLabel,
    basic: plan.basic,
    intro: plan.intro,
    steps: plan.steps.filter((s) => s.pillar !== 'foundation').map(toHandoutStep),
    foundationSteps: plan.steps.filter((s) => s.pillar === 'foundation').map(toHandoutStep),
  };
}

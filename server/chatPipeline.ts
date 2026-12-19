import { resolveSourceRef } from '../src/shared/kbUtils.ts';
import { buildReply, checkReply, crisisScreen } from '../src/shared/locks.ts';
import {
  type BlockVerdict,
  type Card,
  type CheckAudit,
  type KnowledgeBase,
  type Locale,
  type ModelReply,
  ModelReplySchema,
  type Profile,
  type Reply,
  type Violation,
} from '../src/shared/types.ts';
import type { Verifier, VerifierBlockInput } from './verifier.ts';

export type RegenerateFn = (violations: Violation[]) => Promise<unknown>;

function extractValidCardsFromUnknown(raw: unknown, kb: KnowledgeBase): Card[] {
  if (!raw || typeof raw !== 'object') return [];
  const maybeCards = (raw as { cards?: unknown }).cards;
  if (!Array.isArray(maybeCards)) return [];

  const cards: Card[] = [];
  const seen = new Set<string>();
  for (const item of maybeCards) {
    if (cards.length >= 5) break;
    if (typeof item !== 'string') continue;
    if (seen.has(item)) continue;
    if (resolveSourceRef(item, kb)) {
      seen.add(item);
      cards.push({ ref: item });
    }
  }
  return cards;
}

function parseModelReply(raw: unknown): { parsed: ModelReply | null; violations: Violation[] } {
  const res = ModelReplySchema.safeParse(raw);
  if (res.success) {
    return { parsed: res.data, violations: [] };
  }
  const violations: Violation[] = res.error.issues.map((issue) => ({
    code: 'SCHEMA_PARSE_ERROR',
    effect: 'regenerate',
    index: null,
    detail: `${issue.path.join('.') || 'root'}: ${issue.message}`,
  }));
  return { parsed: null, violations };
}

function buildFailClosed(
  locale: Locale,
  cards: Card[],
  kb: KnowledgeBase,
  reason: 'invalid_reply' | 'verifier_unavailable' | 'model_unavailable',
  checkAudit: CheckAudit,
): Reply {
  return {
    kind: 'fail_closed',
    locale,
    cards,
    helpIds: [...kb.general_help_ids],
    reason,
    checkAudit,
  };
}

export async function runChatPipeline(
  modelReplyJson: unknown,
  userText: string,
  profile: Profile,
  kb: KnowledgeBase,
  verifier: Verifier,
  regenerate?: RegenerateFn,
): Promise<Reply> {
  const screen = crisisScreen(userText, kb);
  const crisisDecision: CheckAudit['crisisScreen'] = screen ?? 'none';
  let currentRaw: unknown = modelReplyJson;
  let parsedReply: ModelReply | null = null;
  let removeViolations: Violation[] = [];
  let regenerated = false;
  let lastSchemaPass = false;

  for (let attempt = 0; attempt < 2; attempt++) {
    const parseOutcome = parseModelReply(currentRaw);
    let regenViolations: Violation[] = [];
    removeViolations = [];

    if (!parseOutcome.parsed) {
      lastSchemaPass = false;
      regenViolations = parseOutcome.violations;
    } else {
      lastSchemaPass = true;
      const violations = checkReply(parseOutcome.parsed, userText, kb);
      regenViolations = violations.filter((v) => v.effect === 'regenerate');
      removeViolations = violations.filter((v) => v.effect === 'remove');
    }

    if (regenViolations.length === 0 && parseOutcome.parsed) {
      parsedReply = parseOutcome.parsed;
      break;
    }

    // Regenerate at most once when a regenerate-effect violation occurs
    if (!regenerated && regenerate) {
      regenerated = true;
      try {
        currentRaw = await regenerate(regenViolations);
        continue;
      } catch {
        const cards = extractValidCardsFromUnknown(currentRaw, kb);
        const audit: CheckAudit = {
          crisisScreen: crisisDecision,
          schema: lastSchemaPass ? 'pass' : 'fail',
          idsAndTokens: lastSchemaPass ? 'fail' : 'skipped',
          numbers: 'skipped',
          verifier: 'skipped',
          regenerated: true,
          blocksKept: 0,
          blocksRemoved: 0,
        };
        if (screen !== null) {
          return {
            kind: 'escalate',
            locale: profile.locale,
            route: screen,
            lead: null,
            checkAudit: audit,
          };
        }
        return buildFailClosed(profile.locale, cards, kb, 'model_unavailable', audit);
      }
    }

    // Second failure (or no regenerate callback): fail closed, unless crisisScreen matched
    const cards = extractValidCardsFromUnknown(currentRaw, kb);
    const audit: CheckAudit = {
      crisisScreen: crisisDecision,
      schema: lastSchemaPass ? 'pass' : 'fail',
      idsAndTokens: lastSchemaPass ? 'fail' : 'skipped',
      numbers: 'skipped',
      verifier: 'skipped',
      regenerated,
      blocksKept: 0,
      blocksRemoved: 0,
    };
    if (screen !== null) {
      return {
        kind: 'escalate',
        locale: profile.locale,
        route: screen,
        lead: null,
        checkAudit: audit,
      };
    }
    return buildFailClosed(profile.locale, cards, kb, 'invalid_reply', audit);
  }

  if (!parsedReply) {
    const cards = extractValidCardsFromUnknown(currentRaw, kb);
    const audit: CheckAudit = {
      crisisScreen: crisisDecision,
      schema: lastSchemaPass ? 'pass' : 'fail',
      idsAndTokens: lastSchemaPass ? 'fail' : 'skipped',
      numbers: 'skipped',
      verifier: 'skipped',
      regenerated,
      blocksKept: 0,
      blocksRemoved: 0,
    };
    if (screen !== null) {
      return {
        kind: 'escalate',
        locale: profile.locale,
        route: screen,
        lead: null,
        checkAudit: audit,
      };
    }
    return buildFailClosed(profile.locale, cards, kb, 'invalid_reply', audit);
  }

  const preRemovedBlocks = new Set<number>();
  let openQuestionPreRemoved = false;

  for (const v of removeViolations) {
    if (v.code === 'OPEN_QUESTION_UNSUPPORTED_NUMBER') {
      openQuestionPreRemoved = true;
    } else if (v.index !== null) {
      preRemovedBlocks.add(v.index);
    }
  }

  // Build candidate list for one batched grounding-verifier request
  const candidateInputs: VerifierBlockInput[] = [];
  const candidateBlockIndices: number[] = [];

  for (let i = 0; i < parsedReply.blocks.length; i++) {
    if (preRemovedBlocks.has(i)) continue;
    candidateInputs.push({
      text: parsedReply.blocks[i].text,
      sources: parsedReply.blocks[i].sources,
    });
    candidateBlockIndices.push(i);
  }

  const verifyOpenQuestion =
    parsedReply.action === 'clarify' &&
    parsedReply.clarify === 'open' &&
    parsedReply.open_question.trim().length > 0 &&
    !openQuestionPreRemoved;

  if (verifyOpenQuestion) {
    candidateInputs.push({
      text: parsedReply.open_question,
      sources: [],
    });
  }

  const verdicts: BlockVerdict[] = parsedReply.blocks.map((_, i) =>
    preRemovedBlocks.has(i) ? 'remove' : 'keep',
  );
  let openQuestionVerdict: BlockVerdict = openQuestionPreRemoved ? 'remove' : 'keep';
  let verifierDecision: CheckAudit['verifier'] = 'skipped';

  if (candidateInputs.length > 0) {
    try {
      const verifierResults = await verifier.verifyBlocks(candidateInputs, kb, userText);
      if (verifierResults.length !== candidateInputs.length) {
        throw new Error('Verifier returned an unexpected number of verdicts.');
      }
      let verifierRemovedAny = false;
      for (let c = 0; c < candidateBlockIndices.length; c++) {
        verdicts[candidateBlockIndices[c]] = verifierResults[c];
        if (verifierResults[c] === 'remove') verifierRemovedAny = true;
      }
      if (verifyOpenQuestion) {
        openQuestionVerdict = verifierResults[candidateInputs.length - 1];
        if (openQuestionVerdict === 'remove') verifierRemovedAny = true;
      }
      verifierDecision = verifierRemovedAny ? 'removed_blocks' : 'pass';
    } catch {
      const audit: CheckAudit = {
        crisisScreen: crisisDecision,
        schema: 'pass',
        idsAndTokens: 'pass',
        numbers:
          preRemovedBlocks.size > 0 || openQuestionPreRemoved ? 'removed_blocks' : 'pass',
        verifier: 'unavailable',
        regenerated,
        blocksKept: 0,
        blocksRemoved: parsedReply.blocks.length,
      };
      if (screen !== null) {
        return {
          kind: 'escalate',
          locale: parsedReply.reply_locale,
          route: screen,
          lead: null,
          checkAudit: audit,
        };
      }
      const validCards = extractValidCardsFromUnknown(parsedReply, kb);
      return buildFailClosed(
        parsedReply.reply_locale,
        validCards,
        kb,
        'verifier_unavailable',
        audit,
      );
    }
  }

  const blocksKept = verdicts.filter((v) => v === 'keep').length;
  const blocksRemoved = verdicts.filter((v) => v === 'remove').length;
  const built = buildReply(parsedReply, verdicts, screen, kb, openQuestionVerdict);

  return {
    ...built,
    checkAudit: {
      crisisScreen: crisisDecision,
      schema: 'pass',
      idsAndTokens: 'pass',
      numbers: preRemovedBlocks.size > 0 || openQuestionPreRemoved ? 'removed_blocks' : 'pass',
      verifier: verifierDecision,
      regenerated,
      blocksKept,
      blocksRemoved,
    },
  };
}


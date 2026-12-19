import { findContacts, maskContacts } from './contacts.ts';
import { resolveSourceRef } from './kbUtils.ts';
import { numbersIn, referenceNumbers, stripResourceTokens } from './numbers.ts';
import type {
  BlockVerdict,
  Card,
  CheckedBlock,
  CrisisRouteId,
  KnowledgeBase,
  LiveRequest,
  ModelReply,
  Reply,
  SourceRef,
  Text,
  TextSegment,
  Violation,
} from './types.ts';

const TOKEN_SCAN_RE = /\{\{([^}]*)\}\}/g;
const VALID_RESOURCE_TOKEN_INNER_RE = /^r:([A-Za-z0-9_-]+)$/;

export function resolveTokens(text: string, kb: KnowledgeBase): Text | Violation[] {
  const violations: Violation[] = [];
  const segments: TextSegment[] = [];
  let cursor = 0;

  for (const m of text.matchAll(TOKEN_SCAN_RE)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const before = text.slice(cursor, start);

    if (before.includes('{{') || before.includes('}}')) {
      violations.push({
        code: 'MALFORMED_TOKEN',
        effect: 'regenerate',
        index: null,
        detail: `Malformed token delimiter near "${before.slice(0, 40)}".`,
      });
    }

    if (before.length > 0) {
      segments.push({ t: 'text', v: before });
    }

    const inner = m[1];
    const parsed = VALID_RESOURCE_TOKEN_INNER_RE.exec(inner);
    if (!parsed) {
      violations.push({
        code: 'MALFORMED_TOKEN',
        effect: 'regenerate',
        index: null,
        detail: `Malformed token "${m[0]}". Only {{r:resource-id}} is allowed.`,
      });
    } else {
      const resourceId = parsed[1];
      const exists = kb.resources.some((r) => r.id === resourceId);
      if (!exists) {
        violations.push({
          code: 'UNKNOWN_RESOURCE_TOKEN',
          effect: 'regenerate',
          index: null,
          detail: `Token references unknown resource id "${resourceId}".`,
        });
      } else {
        segments.push({ t: 'resource', id: resourceId });
      }
    }

    cursor = end;
  }

  const tail = text.slice(cursor);
  if (tail.includes('{{') || tail.includes('}}')) {
    violations.push({
      code: 'MALFORMED_TOKEN',
      effect: 'regenerate',
      index: null,
      detail: `Unclosed or stray token delimiter in "${tail.slice(0, 40)}".`,
    });
  }

  if (tail.length > 0) {
    segments.push({ t: 'text', v: tail });
  }

  if (violations.length > 0) {
    return violations;
  }

  return { segments };
}

export function sourceText(ref: SourceRef, kb: KnowledgeBase): string {
  const resolved = resolveSourceRef(ref, kb);
  if (!resolved) return '';

  switch (resolved.kind) {
    case 'resource': {
      const r = resolved.entry;
      const parts: string[] = [r.name];
      if (r.org) parts.push(r.org);
      parts.push(r.what);
      if (r.who) parts.push(`Who: ${r.who}`);
      if (r.how_to_start) parts.push(`How to start: ${r.how_to_start}`);
      if (r.cost) parts.push(`Cost: ${r.cost}`);
      if (r.languages.length > 0) parts.push(`Languages: ${r.languages.join(', ')}`);
      if (r.phone_note) parts.push(r.phone_note);
      // Include short-code numbers (e.g. 988, 511, 741741) that are not 10-digit contact details
      if (r.phone && findContacts(r.phone.display).length === 0) {
        parts.push(`Number: ${r.phone.display}`);
      }
      return parts.join(' ');
    }
    case 'rule': {
      const rule = resolved.entry;
      const quotes = rule.sources.map((s) => s.quote).filter(Boolean);
      return [rule.jurisdiction, rule.statement, ...quotes].join(' ');
    }
    case 'milestone': {
      const m = resolved.entry;
      return `Ages ${m.age_from} to ${m.age_to}. ${m.title}. ${m.detail}`;
    }
    case 'guide': {
      const g = resolved.entry;
      const steps =
        resolved.stepNumber !== null
          ? g.steps.filter((s) => s.n === resolved.stepNumber)
          : g.steps;
      return [g.title, ...steps.map((s) => `Step ${s.n}: ${s.text}`)].join(' ');
    }
    case 'glossary': {
      const g = resolved.entry;
      return `${g.term}: ${g.full_name}`;
    }
    case 'practice': {
      const p = resolved.entry;
      return `${p.title}. ${p.detail}`;
    }
  }
}

function tierMatchesAction(tier: ModelReply['tier'], action: ModelReply['action']): boolean {
  if (tier === 1) return action === 'answer' || action === 'no_source' || action === 'off_topic';
  if (tier === 2) return action === 'clarify';
  if (tier === 3) return action === 'limits_and_refer';
  return action === 'escalate';
}

export function checkReply(
  reply: ModelReply,
  userText: string,
  kb: KnowledgeBase,
): Violation[] {
  const violations: Violation[] = [];

  // 1. Tier and action agreement
  if (!tierMatchesAction(reply.tier, reply.action)) {
    violations.push({
      code: 'TIER_ACTION_MISMATCH',
      effect: 'regenerate',
      index: null,
      detail: `Tier ${reply.tier} does not match action "${reply.action}".`,
    });
  }

  // 2. Action-specific parse rules
  if (reply.action === 'answer') {
    const hasSourcedBlock = reply.blocks.some((b) => b.sources.length > 0);
    if (!hasSourcedBlock && reply.cards.length === 0) {
      violations.push({
        code: 'ANSWER_WITHOUT_SOURCE_OR_CARD',
        effect: 'regenerate',
        index: null,
        detail: 'Action "answer" requires at least one sourced block or at least one card.',
      });
    }
  }

  if (reply.action === 'clarify') {
    if (reply.clarify === 'none') {
      violations.push({
        code: 'CLARIFY_NONE',
        effect: 'regenerate',
        index: null,
        detail: 'Action "clarify" requires clarify != "none".',
      });
    }
    if (reply.clarify === 'open' && reply.open_question.trim().length === 0) {
      violations.push({
        code: 'CLARIFY_OPEN_EMPTY',
        effect: 'regenerate',
        index: null,
        detail: 'Clarify "open" requires a non-empty open_question.',
      });
    }
  }

  if (reply.action === 'limits_and_refer') {
    if (reply.limits === 'none') {
      violations.push({
        code: 'LIMITS_NONE',
        effect: 'regenerate',
        index: null,
        detail: 'Action "limits_and_refer" requires limits != "none".',
      });
    }
    const hasResourceCard = reply.cards.some(
      (c) => c.startsWith('r:') && resolveSourceRef(c, kb) !== null,
    );
    if (!hasResourceCard) {
      violations.push({
        code: 'LIMITS_WITHOUT_RESOURCE_CARD',
        effect: 'regenerate',
        index: null,
        detail: 'Action "limits_and_refer" requires at least one valid resource card.',
      });
    }
  }

  if (reply.action === 'escalate') {
    if (reply.crisis_route === 'none') {
      violations.push({
        code: 'ESCALATE_NO_ROUTE',
        effect: 'regenerate',
        index: null,
        detail: 'Action "escalate" requires a crisis_route.',
      });
    } else if (!kb.crisis_routes.some((r) => r.id === reply.crisis_route)) {
      violations.push({
        code: 'UNKNOWN_CRISIS_ROUTE',
        effect: 'regenerate',
        index: null,
        detail: `Unknown crisis_route "${reply.crisis_route}".`,
      });
    }
  }

  // 3. Live lane rules
  if (reply.live.lane === 'official_page') {
    const res = kb.resources.find((r) => r.id === reply.live.resource_id);
    if (!res) {
      violations.push({
        code: 'LIVE_UNKNOWN_RESOURCE',
        effect: 'regenerate',
        index: null,
        detail: `live.lane "official_page" references unknown resource_id "${reply.live.resource_id}".`,
      });
    } else if (!res.live_pages.some((p) => p.readable)) {
      violations.push({
        code: 'LIVE_NO_READABLE_PAGE',
        effect: 'regenerate',
        index: null,
        detail: `Resource "${res.id}" has no live-readable page.`,
      });
    }
  } else if (reply.live.resource_id !== '') {
    violations.push({
      code: 'LIVE_UNEXPECTED_RESOURCE_ID',
      effect: 'regenerate',
      index: null,
      detail: `live.resource_id must be "" when live.lane is "${reply.live.lane}".`,
    });
  }

  // 4. Cards validation
  if (reply.cards.length > 5) {
    violations.push({
      code: 'TOO_MANY_CARDS',
      effect: 'regenerate',
      index: null,
      detail: `Too many cards (${reply.cards.length}); maximum is 5.`,
    });
  }
  for (let i = 0; i < reply.cards.length; i++) {
    const ref = reply.cards[i];
    if (!resolveSourceRef(ref, kb)) {
      violations.push({
        code: 'UNKNOWN_CARD_ID',
        effect: 'regenerate',
        index: i,
        detail: `Card ref "${ref}" does not exist in the KB.`,
      });
    }
  }

  // 5. Blocks validation
  const userNumbers = new Set(numbersIn(userText));

  for (let i = 0; i < reply.blocks.length; i++) {
    const block = reply.blocks[i];

    // Check cited source ids
    const validRefs: SourceRef[] = [];
    for (const ref of block.sources) {
      if (!resolveSourceRef(ref, kb)) {
        violations.push({
          code: 'UNKNOWN_SOURCE_ID',
          effect: 'regenerate',
          index: i,
          detail: `Block ${i} cites unknown source "${ref}".`,
        });
      } else {
        validRefs.push(ref);
      }
    }

    // Check tokens
    const tokenResult = resolveTokens(block.text, kb);
    if (Array.isArray(tokenResult)) {
      for (const v of tokenResult) {
        violations.push({ ...v, index: i });
      }
    }

    // Strip valid {{r:...}} tokens before contact and number checks (Section G / LOCK-14)
    const stripped = stripResourceTokens(block.text);

    // Check contact details
    const contacts = findContacts(stripped);
    for (const c of contacts) {
      violations.push({
        code: 'CONTACT_IN_BLOCK',
        effect: 'regenerate',
        index: i,
        detail: `Block ${i} contains a ${c.kind} ("${stripped.slice(c.start, c.end)}").`,
      });
    }

    // Check numbers against cited sources and userText
    const allowedNumbers = new Set<string>(userNumbers);
    for (const ref of validRefs) {
      for (const n of referenceNumbers(sourceText(ref, kb))) {
        allowedNumbers.add(n);
      }
    }

    const blockNumbers = numbersIn(stripped);
    for (const num of blockNumbers) {
      if (!allowedNumbers.has(num)) {
        violations.push({
          code: 'UNSUPPORTED_NUMBER',
          effect: 'remove',
          index: i,
          detail: `Block ${i} contains number "${num}" not found in cited sources or user message.`,
        });
      }
    }
  }

  // 6. open_question checked as a block with no sources
  if (reply.clarify === 'open' && reply.open_question.trim().length > 0) {
    const qText = reply.open_question;
    const tokenResult = resolveTokens(qText, kb);
    if (Array.isArray(tokenResult)) {
      for (const v of tokenResult) {
        violations.push({ ...v, code: `OPEN_QUESTION_${v.code}`, index: null });
      }
    }
    const stripped = stripResourceTokens(qText);
    const contacts = findContacts(stripped);
    for (const c of contacts) {
      violations.push({
        code: 'OPEN_QUESTION_CONTACT',
        effect: 'regenerate',
        index: null,
        detail: `open_question contains a ${c.kind} ("${stripped.slice(c.start, c.end)}").`,
      });
    }
    for (const num of numbersIn(stripped)) {
      if (!userNumbers.has(num)) {
        violations.push({
          code: 'OPEN_QUESTION_UNSUPPORTED_NUMBER',
          effect: 'remove',
          index: null,
          detail: `open_question contains number "${num}" not found in user message.`,
        });
      }
    }
  }

  return violations;
}

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

function normalizeCrisisText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u02bc`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesCrisisPattern(normalizedText: string, rawPattern: string): boolean {
  const pattern = normalizeCrisisText(rawPattern);
  if (!pattern) return false;

  if (CJK_CHAR_RE.test(pattern)) {
    return normalizedText.includes(pattern);
  }

  let searchFrom = 0;
  while (searchFrom <= normalizedText.length - pattern.length) {
    const idx = normalizedText.indexOf(pattern, searchFrom);
    if (idx === -1) return false;
    const prevChar = idx === 0 ? '' : normalizedText[idx - 1];
    if (idx === 0 || !WORD_CHAR_RE.test(prevChar)) {
      return true;
    }
    searchFrom = idx + 1;
  }
  return false;
}

export function crisisScreen(userText: string, kb: KnowledgeBase): CrisisRouteId | null {
  const normalizedText = normalizeCrisisText(userText);
  if (!normalizedText) return null;

  const sortedRoutes = [...kb.crisis_routes].sort((a, b) => a.order - b.order);
  for (const route of sortedRoutes) {
    const allPatterns = [...route.patterns.en, ...route.patterns.es, ...route.patterns.zh];
    for (const pattern of allPatterns) {
      if (matchesCrisisPattern(normalizedText, pattern)) {
        return route.id;
      }
    }
  }

  return null;
}

function toLiveRequest(live: ModelReply['live'], kb: KnowledgeBase): LiveRequest | null {
  if (live.lane === 'none') return null;
  if (live.lane === 'web_search') return { lane: 'web_search' };
  if (live.lane === 'nearby') return { lane: 'nearby' };
  const res = kb.resources.find((r) => r.id === live.resource_id);
  if (res && res.live_pages.some((p) => p.readable)) {
    return { lane: 'official_page', resourceId: res.id };
  }
  return null;
}

export function buildReply(
  reply: ModelReply,
  verdicts: readonly BlockVerdict[],
  screen: CrisisRouteId | null,
  kb: KnowledgeBase,
  openQuestionVerdict: BlockVerdict = 'keep',
): Reply {
  const locale = reply.reply_locale;

  const keptBlocks: CheckedBlock[] = [];
  for (let i = 0; i < reply.blocks.length; i++) {
    if (verdicts[i] !== 'keep') continue;
    const block = reply.blocks[i];
    const resolved = resolveTokens(block.text, kb);
    if (Array.isArray(resolved)) continue;
    const validSources = block.sources.filter((ref) => resolveSourceRef(ref, kb) !== null);
    if (validSources.length !== block.sources.length) continue;
    keptBlocks.push({ text: resolved, sources: validSources });
  }

  const validCards: Card[] = [];
  const seenCardRefs = new Set<string>();
  for (const ref of reply.cards) {
    if (seenCardRefs.has(ref)) continue;
    if (resolveSourceRef(ref, kb)) {
      seenCardRefs.add(ref);
      validCards.push({ ref });
    }
  }

  const idFlag = reply.identifying_details_seen ? { identifyingDetailsSeen: true as const } : {};

  // Deterministic crisis screen always takes priority over a lower tier (PIPE-05)
  if (screen !== null) {
    const lead =
      reply.action === 'escalate'
        ? (keptBlocks.find((b) => b.sources.length === 0) ?? null)
        : null;
    return {
      kind: 'escalate',
      locale,
      route: screen,
      lead,
      ...idFlag,
    };
  }

  const live = toLiveRequest(reply.live, kb);

  switch (reply.action) {
    case 'escalate': {
      const route: CrisisRouteId =
        reply.crisis_route !== 'none' ? reply.crisis_route : kb.crisis_routes[0].id;
      return {
        kind: 'escalate',
        locale,
        route,
        lead: keptBlocks.find((b) => b.sources.length === 0) ?? null,
        ...idFlag,
      };
    }

    case 'off_topic': {
      return { kind: 'off_topic', locale, ...idFlag };
    }

    case 'no_source': {
      return {
        kind: 'no_source',
        locale,
        helpIds: [...kb.general_help_ids],
        live,
        ...idFlag,
      };
    }

    case 'clarify': {
      let ask: Extract<Reply, { kind: 'clarify' }>['ask'] = 'topic';
      if (
        reply.clarify === 'age_band' ||
        reply.clarify === 'area' ||
        reply.clarify === 'in_school' ||
        reply.clarify === 'topic'
      ) {
        ask = reply.clarify;
      } else if (reply.clarify === 'open' && openQuestionVerdict === 'keep') {
        const resolvedQ = resolveTokens(reply.open_question, kb);
        if (!Array.isArray(resolvedQ) && reply.open_question.trim().length > 0) {
          ask = { open: resolvedQ };
        }
      }
      return {
        kind: 'clarify',
        locale,
        ask,
        lead: keptBlocks[0] ?? null,
        ...idFlag,
      };
    }

    case 'limits_and_refer': {
      const limits = reply.limits === 'none' ? 'eligibility' : reply.limits;
      const referTo = validCards
        .filter((c) => c.ref.startsWith('r:'))
        .map((c) => c.ref.slice(2));
      return {
        kind: 'limits_and_refer',
        locale,
        limits,
        blocks: keptBlocks,
        cards: validCards,
        referTo: referTo.length > 0 ? referTo : [...kb.general_help_ids],
        ...idFlag,
      };
    }

    case 'answer': {
      const hasSourcedBlock = keptBlocks.some((b) => b.sources.length > 0);
      if (!hasSourcedBlock && validCards.length === 0) {
        return {
          kind: 'no_source',
          locale,
          helpIds: [...kb.general_help_ids],
          live,
          ...idFlag,
        };
      }
      return {
        kind: 'answer',
        locale,
        blocks: keptBlocks,
        cards: validCards,
        live,
        offer: [...reply.offer],
        ...idFlag,
      };
    }
  }
}

function cleanIndexText(value: string): string {
  return maskContacts(value).replace(/\s+/g, ' ').trim();
}

export function kbIndex(kb: KnowledgeBase): string {
  const lines: string[] = [];
  lines.push(`KNOWLEDGE BASE INDEX (version ${kb.meta.version}, checked ${kb.meta.checked_on})`);
  lines.push('');

  lines.push('=== RESOURCES ===');
  for (const r of kb.resources) {
    const hasPhone = r.phone !== null || r.locations.some((l) => l.phone !== null);
    const hasAddress = r.locations.some((l) => l.address !== null && l.address.trim().length > 0);
    const hasLiveReadable = r.live_pages.some((p) => p.readable);

    const parts: string[] = [
      `[r:${r.id}] ${cleanIndexText(r.name)}`,
      `kind=${r.kind}`,
      `topics=${r.topics.join(',')}`,
      `pillars=${r.pillars.join(',')}`,
      `areas=${r.areas.length > 0 ? r.areas.join(',') : 'not_stated'}`,
      `phone=${hasPhone ? 'yes' : 'no'}`,
      `address=${hasAddress ? 'yes' : 'no'}`,
      `live_readable=${hasLiveReadable ? 'yes' : 'no'}`,
    ];
    lines.push(parts.join(' | '));
    lines.push(`  what: ${cleanIndexText(r.what)}`);
    if (r.who) lines.push(`  who: ${cleanIndexText(r.who)}`);
    if (r.how_to_start) lines.push(`  how_to_start: ${cleanIndexText(r.how_to_start)}`);
    if (r.cost) lines.push(`  cost: ${cleanIndexText(r.cost)}`);
    if (r.languages.length > 0) lines.push(`  languages: ${r.languages.join(', ')}`);
  }

  lines.push('');
  lines.push('=== RULES ===');
  for (const rule of kb.rules) {
    lines.push(
      `[rule:${rule.id}] topics=${rule.topics.join(',')} | jurisdiction=${cleanIndexText(rule.jurisdiction)} | ${cleanIndexText(rule.statement)}`,
    );
  }

  lines.push('');
  lines.push('=== MILESTONES ===');
  for (const m of kb.milestones) {
    lines.push(
      `[m:${m.id}] ages=${m.age_from}-${m.age_to} | pillar=${m.pillar} | ${cleanIndexText(m.title)}: ${cleanIndexText(m.detail)}`,
    );
  }

  lines.push('');
  lines.push('=== GLOSSARY ===');
  for (const g of kb.glossary) {
    lines.push(
      `[g:${g.term}] ${cleanIndexText(g.full_name)}${g.see.length > 0 ? ` | see=${g.see.join(',')}` : ''}`,
    );
  }

  lines.push('');
  lines.push('=== GUIDES ===');
  for (const guide of kb.guides) {
    lines.push(`[guide:${guide.id}] task=${guide.task} | ${cleanIndexText(guide.title)}`);
    for (const step of guide.steps) {
      lines.push(`  step ${step.n}: ${cleanIndexText(step.text)}`);
    }
  }

  lines.push('');
  lines.push('=== PRACTICE BLOCKS ===');
  for (const p of kb.practice_blocks) {
    lines.push(`[p:${p.id}] pillar=${p.pillar} | ${cleanIndexText(p.title)}: ${cleanIndexText(p.detail)}`);
  }

  return lines.join('\n');
}

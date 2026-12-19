import { findContacts, maskForTranslation, restoreContacts } from './contacts';
import { verifyLiveItem } from './dates';
import { CSS_COLOR_TOKENS, resolveSourceRef } from './kbUtils';
import { buildReply, checkReply, crisisScreen, kbIndex, sourceText } from './locks';
import { citationCoverage, numbersIn } from './numbers';
import {
  CheckRow,
  KnowledgeBase,
  KnowledgeBaseSchema,
  LOCALES,
  Locale,
  ModelReply,
} from './types';

export type I18nBundle = Record<Locale, Record<string, string>>;

function row(id: string, title: string, pass: boolean, detail: string): CheckRow {
  return {
    id,
    title,
    status: pass ? 'PASS' : 'FAIL',
    detail,
  };
}

export function checkKb01(rawKb: unknown): CheckRow {
  const parsed = KnowledgeBaseSchema.safeParse(rawKb);
  if (parsed.success) {
    return row('KB-01', 'Knowledge base parses with the strict schema', true, `Version ${parsed.data.meta.version} parsed cleanly.`);
  }
  const first = parsed.error.issues[0];
  return row(
    'KB-01',
    'Knowledge base parses with the strict schema',
    false,
    `Schema error at ${first?.path.join('.') ?? 'root'}: ${first?.message ?? 'invalid'}`,
  );
}

export function checkKb02(kb: KnowledgeBase): CheckRow {
  const actual = {
    resources: kb.resources.length,
    mapped_locations: kb.resources.reduce(
      (sum, r) => sum + r.locations.filter((l) => l.lat !== null && l.lng !== null).length,
      0,
    ),
    live_pages: kb.resources.reduce(
      (sum, r) => sum + r.live_pages.filter((p) => p.readable).length,
      0,
    ),
    rules: kb.rules.length,
    milestones: kb.milestones.length,
    glossary: kb.glossary.length,
    guides: kb.guides.length,
    practice_blocks: kb.practice_blocks.length,
    fixed_text: Object.keys(kb.fixed_text).length,
    golden: kb.selfcheck.golden.length,
  };

  const mismatches: string[] = [];
  for (const key of Object.keys(actual) as (keyof typeof actual)[]) {
    if (actual[key] !== kb.meta.counts[key]) {
      mismatches.push(`${key}: expected ${kb.meta.counts[key]}, got ${actual[key]}`);
    }
  }

  return row(
    'KB-02',
    'Entry counts match meta.counts',
    mismatches.length === 0,
    mismatches.length === 0
      ? `All 10 counts match (${actual.resources} resources, ${actual.mapped_locations} mapped locations, ${actual.live_pages} live-readable pages, ${actual.rules} rules, ${actual.milestones} milestones, ${actual.glossary} glossary, ${actual.guides} guides, ${actual.practice_blocks} practice blocks, ${actual.fixed_text} fixed texts, ${actual.golden} golden).`
      : mismatches.join('; '),
  );
}

export function checkKb03(kb: KnowledgeBase): CheckRow {
  const groups: [string, string[]][] = [
    ['resources', kb.resources.map((x) => x.id)],
    ['rules', kb.rules.map((x) => x.id)],
    ['milestones', kb.milestones.map((x) => x.id)],
    ['guides', kb.guides.map((x) => x.id)],
    ['practice_blocks', kb.practice_blocks.map((x) => x.id)],
    ['glossary', kb.glossary.map((x) => x.term)],
    ['crisis_routes', kb.crisis_routes.map((x) => x.id)],
    ['areas', kb.areas.map((x) => x.id)],
    ['coverage', kb.coverage.map((x) => x.id)],
    ['topics', kb.topics.map((x) => x.id)],
    ['domains', kb.domains.map((x) => x.id)],
    ['pillars', kb.pillars.map((x) => x.id)],
    ['age_bands', kb.age_bands.map((x) => x.id)],
    ['school_status', kb.school_status.map((x) => x.id)],
    ['horizons', kb.horizons.map((x) => x.id)],
    ['step_types', kb.step_types.map((x) => x.id)],
    ['nearby_categories', kb.nearby_categories.map((x) => x.id)],
    ['kinds', kb.kinds.map((x) => x.id)],
    ['tiers', kb.tiers.map((x) => x.id)],
    ['golden', kb.selfcheck.golden.map((x) => x.id)],
  ];

  const dupes: string[] = [];
  for (const [label, ids] of groups) {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) dupes.push(`${label}:${id}`);
      seen.add(id);
    }
  }

  return row(
    'KB-03',
    'Every id is unique within its kind',
    dupes.length === 0,
    dupes.length === 0 ? `Checked ${groups.length} groups; 0 duplicates.` : `Duplicates: ${dupes.join(', ')}`,
  );
}

export function checkKb04(kb: KnowledgeBase): CheckRow {
  const broken: string[] = [];
  const topicIds = new Set(kb.topics.map((t) => t.id));
  const domainIds = new Set(kb.domains.map((d) => d.id));
  const pillarIds = new Set(kb.pillars.map((p) => p.id));
  const areaAndCoverageIds = new Set<string>([
    ...kb.areas.map((a) => a.id),
    ...kb.coverage.map((c) => c.id),
  ]);
  const kindIds = new Set(kb.kinds.map((k) => k.id));
  const fixedKeys = new Set(Object.keys(kb.fixed_text));
  const resIds = new Set(kb.resources.map((r) => r.id));

  for (const t of kb.topics) {
    if (!domainIds.has(t.domain)) broken.push(`topic:${t.id}->domain:${t.domain}`);
  }
  for (const r of kb.resources) {
    if (!kindIds.has(r.kind)) broken.push(`r:${r.id}->kind:${r.kind}`);
    for (const t of r.topics) if (!topicIds.has(t)) broken.push(`r:${r.id}->topic:${t}`);
    for (const p of r.pillars) if (!pillarIds.has(p)) broken.push(`r:${r.id}->pillar:${p}`);
    for (const a of r.areas) if (!areaAndCoverageIds.has(a)) broken.push(`r:${r.id}->area:${a}`);
    if (r.caution !== null && !fixedKeys.has(r.caution)) broken.push(`r:${r.id}->caution:${r.caution}`);
  }
  for (const rule of kb.rules) {
    for (const t of rule.topics) if (!topicIds.has(t)) broken.push(`rule:${rule.id}->topic:${t}`);
    if (!areaAndCoverageIds.has(rule.jurisdiction)) {
      broken.push(`rule:${rule.id}->jurisdiction:${rule.jurisdiction}`);
    }
  }
  for (const m of kb.milestones) {
    if (!pillarIds.has(m.pillar)) broken.push(`m:${m.id}->pillar:${m.pillar}`);
    for (const s of m.sources) if (!resolveSourceRef(s, kb)) broken.push(`m:${m.id}->${s}`);
  }
  for (const g of kb.guides) {
    for (const st of g.steps) {
      for (const s of st.sources) if (!resolveSourceRef(s, kb)) broken.push(`guide:${g.id}#${st.n}->${s}`);
    }
  }
  for (const p of kb.practice_blocks) {
    if (!pillarIds.has(p.pillar)) broken.push(`p:${p.id}->pillar:${p.pillar}`);
  }
  for (const gl of kb.glossary) {
    for (const s of gl.see) if (!resolveSourceRef(s, kb)) broken.push(`g:${gl.term}->${s}`);
  }
  for (const cr of kb.crisis_routes) {
    for (const id of [...cr.resource_ids, ...cr.local_resource_ids]) {
      if (!resIds.has(id)) broken.push(`crisis:${cr.id}->${id}`);
    }
  }
  for (const id of kb.general_help_ids) {
    if (!resIds.has(id)) broken.push(`general_help_ids->${id}`);
  }
  for (const g of kb.selfcheck.golden) {
    if (g.expect.any_of) {
      for (const s of g.expect.any_of) if (!resolveSourceRef(s, kb)) broken.push(`golden:${g.id}->${s}`);
    }
    if (g.expect.resource && !resIds.has(g.expect.resource)) {
      broken.push(`golden:${g.id}->resource:${g.expect.resource}`);
    }
  }
  for (const d of kb.selfcheck.distances) {
    const fromRes = kb.resources.find((r) => r.id === d.from.resource);
    const toRes = kb.resources.find((r) => r.id === d.to.resource);
    if (!fromRes || !fromRes.locations[d.from.location]) broken.push(`distance->from:${d.from.resource}[${d.from.location}]`);
    if (!toRes || !toRes.locations[d.to.location]) broken.push(`distance->to:${d.to.resource}[${d.to.location}]`);
  }

  return row(
    'KB-04',
    'Every cross-reference resolves',
    broken.length === 0,
    broken.length === 0 ? 'All references, lists, and caution keys resolved.' : `Unresolved: ${broken.slice(0, 10).join(', ')}`,
  );
}

export function checkKb05(kb: KnowledgeBase): CheckRow {
  const missing: string[] = [];
  const checkLoc = (label: string, obj: Record<Locale, string>) => {
    for (const loc of LOCALES) {
      if (!obj[loc] || obj[loc].trim().length === 0) {
        missing.push(`${label}.${loc}`);
      }
    }
  };

  for (const [k, v] of Object.entries(kb.fixed_text)) checkLoc(`fixed_text.${k}`, v);
  for (const x of kb.areas) checkLoc(`areas.${x.id}`, x.label);
  for (const x of kb.coverage) checkLoc(`coverage.${x.id}`, x.label);
  for (const x of kb.topics) checkLoc(`topics.${x.id}`, x.label);
  for (const x of kb.domains) checkLoc(`domains.${x.id}`, x.label);
  for (const x of kb.pillars) {
    checkLoc(`pillars.${x.id}.label`, x.label);
    checkLoc(`pillars.${x.id}.description`, x.description);
  }
  for (const x of kb.age_bands) checkLoc(`age_bands.${x.id}`, x.label);
  for (const x of kb.school_status) checkLoc(`school_status.${x.id}`, x.label);
  for (const x of kb.horizons) checkLoc(`horizons.${x.id}`, x.label);
  for (const x of kb.step_types) checkLoc(`step_types.${x.id}`, x.label);
  for (const x of kb.nearby_categories) checkLoc(`nearby_categories.${x.id}`, x.label);
  for (const x of kb.kinds) checkLoc(`kinds.${x.id}`, x.label);
  for (const x of kb.crisis_routes) {
    checkLoc(`crisis_routes.${x.id}.title`, x.title);
    checkLoc(`crisis_routes.${x.id}.instruction`, x.instruction);
  }
  for (let i = 0; i < kb.example_prompts.length; i++) {
    const prompt = kb.example_prompts[i];
    if (prompt) checkLoc(`example_prompts[${i}]`, prompt.text);
  }

  return row(
    'KB-05',
    'Every fixed text, label, and crisis card has all four locales',
    missing.length === 0,
    missing.length === 0 ? 'All localized entries are non-empty in all 4 locales.' : `Missing: ${missing.slice(0, 10).join(', ')}`,
  );
}

export function checkKb06(kb: KnowledgeBase): CheckRow {
  const outOfBounds: string[] = [];
  let checked = 0;
  for (const r of kb.resources) {
    for (const l of r.locations) {
      if (l.lat !== null || l.lng !== null) {
        checked++;
        if (
          l.lat === null ||
          l.lng === null ||
          l.lat < 40.4 ||
          l.lat > 41.5 ||
          l.lng < -74.3 ||
          l.lng > -71.8
        ) {
          outOfBounds.push(`${r.id} (${l.lat}, ${l.lng})`);
        }
      }
    }
  }
  return row(
    'KB-06',
    'Every mapped location is within Greater New York bounds',
    outOfBounds.length === 0,
    outOfBounds.length === 0
      ? `All ${checked} mapped locations are within lat [40.4, 41.5] and lng [-74.3, -71.8].`
      : `Out of bounds: ${outOfBounds.join(', ')}`,
  );
}

export function checkKb07(kb: KnowledgeBase): CheckRow {
  const problems: string[] = [];
  for (const cr of kb.crisis_routes) {
    const allIds = [...cr.resource_ids, ...cr.local_resource_ids];
    if (!cr.show_911 && allIds.length === 0) {
      problems.push(`${cr.id}: neither 911 nor any resource listed`);
    }
    for (const id of allIds) {
      const res = kb.resources.find((r) => r.id === id);
      if (!res || !res.phone) {
        problems.push(`${cr.id}: listed resource ${id} has no phone`);
      }
    }
  }
  return row(
    'KB-07',
    'Every crisis route offers 911 or a resource with a phone',
    problems.length === 0,
    problems.length === 0 ? `All ${kb.crisis_routes.length} crisis routes verified.` : problems.join('; '),
  );
}

export function checkKb09(kb: KnowledgeBase): CheckRow {
  const bad: string[] = [];
  let checked = 0;
  const checkPhone = (owner: string, phone: { display: string; dial: string }) => {
    checked++;
    if (!phone.display || phone.display.trim().length === 0 || !/^\+?\d+$/.test(phone.dial)) {
      bad.push(`${owner} (${phone.display} / ${phone.dial})`);
    }
  };
  for (const r of kb.resources) {
    if (r.phone) checkPhone(`r:${r.id}`, r.phone);
    for (let i = 0; i < r.locations.length; i++) {
      const loc = r.locations[i];
      if (loc?.phone) checkPhone(`r:${r.id}.loc[${i}]`, loc.phone);
    }
  }
  return row(
    'KB-09',
    'Every phone has a display string and valid dial string',
    bad.length === 0,
    bad.length === 0 ? `All ${checked} phone objects verified.` : `Invalid: ${bad.join(', ')}`,
  );
}

export function checkI18n01(bundle: I18nBundle): CheckRow {
  const baseKeys = Object.keys(bundle.en).sort();
  const diffs: string[] = [];
  for (const loc of LOCALES) {
    if (loc === 'en') continue;
    const keys = Object.keys(bundle[loc]).sort();
    const missing = baseKeys.filter((k) => !keys.includes(k));
    const extra = keys.filter((k) => !baseKeys.includes(k));
    if (missing.length > 0) diffs.push(`${loc} missing: ${missing.join(', ')}`);
    if (extra.length > 0) diffs.push(`${loc} extra: ${extra.join(', ')}`);
  }
  return row(
    'I18N-01',
    'The four interface string files have identical key sets',
    diffs.length === 0,
    diffs.length === 0 ? `All 4 locale files have identical ${baseKeys.length} keys.` : diffs.join('; '),
  );
}

export function checkI18n02(bundle: I18nBundle): CheckRow {
  const empty: string[] = [];
  for (const loc of LOCALES) {
    for (const [k, v] of Object.entries(bundle[loc])) {
      if (typeof v !== 'string' || v.trim().length === 0) {
        empty.push(`${loc}.${k}`);
      }
    }
  }
  return row(
    'I18N-02',
    'No interface string is empty',
    empty.length === 0,
    empty.length === 0 ? 'All interface strings across 4 locales are non-empty.' : `Empty: ${empty.join(', ')}`,
  );
}

export function checkI18n03(bundle: I18nBundle): CheckRow {
  const violations: string[] = [];
  for (const loc of LOCALES) {
    for (const [k, v] of Object.entries(bundle[loc])) {
      if (/\d{3,}/.test(v)) violations.push(`${loc}.${k}: 3+ digits`);
      if (v.includes('@')) violations.push(`${loc}.${k}: contains @`);
      const links = findContacts(v).filter((m) => m.kind === 'link');
      if (links.length > 0) violations.push(`${loc}.${k}: contains link`);
    }
  }
  return row(
    'I18N-03',
    'No interface string contains 3+ digits, a link, or @',
    violations.length === 0,
    violations.length === 0 ? 'All interface strings are free of numbers, links, and @.' : violations.join('; '),
  );
}

function normalizeHex(value: string): string {
  const trimmed = value.trim().toUpperCase();
  if (trimmed.startsWith('#')) return trimmed;
  const rgb = /^RGB\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/i.exec(trimmed);
  if (rgb) {
    const hex = [rgb[1], rgb[2], rgb[3]]
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    return `#${hex}`;
  }
  return trimmed;
}

export function checkA11y01FromMap(actualVars: Record<string, string>): CheckRow {
  const diffs: string[] = [];
  for (const [token, expected] of Object.entries(CSS_COLOR_TOKENS)) {
    const actual = actualVars[token];
    if (!actual || normalizeHex(actual) !== expected.toUpperCase()) {
      diffs.push(`${token}: expected ${expected}, got ${actual ?? '(missing)'}`);
    }
  }
  return row(
    'A11Y-01',
    'CSS color variables match section I2 tokens',
    diffs.length === 0,
    diffs.length === 0
      ? `All ${Object.keys(CSS_COLOR_TOKENS).length} WCAG-measured color tokens match.`
      : diffs.join('; '),
  );
}

export function parseCssVariables(cssText: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(--color-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  for (const m of cssText.matchAll(re)) {
    const name = m[1];
    const value = m[2];
    if (name && value) out[name] = value.trim();
  }
  return out;
}

function baseModelReply(overrides: Partial<ModelReply> = {}): ModelReply {
  return {
    tier: 1,
    action: 'answer',
    reply_locale: 'en',
    blocks: [],
    cards: [],
    clarify: 'none',
    open_question: '',
    limits: 'none',
    crisis_route: 'none',
    live: { lane: 'none', resource_id: '' },
    offer: [],
    identifying_details_seen: false,
    ...overrides,
  };
}

export function checkLock01(kb: KnowledgeBase): CheckRow {
  const ruleWithNum = kb.rules.find((r) => numbersIn(r.statement).length > 0) ?? kb.rules[0];
  const res = kb.resources[0];
  const num = numbersIn(ruleWithNum.statement)[0] ?? '';
  const reply = baseModelReply({
    blocks: [
      {
        text: num
          ? `The rule notes ${num} and you can start with {{r:${res.id}}}.`
          : `You can start with {{r:${res.id}}}.`,
        sources: [`rule:${ruleWithNum.id}`, `r:${res.id}`],
      },
    ],
    cards: [`r:${res.id}`, `rule:${ruleWithNum.id}`],
  });
  const violations = checkReply(reply, 'How do we begin?', kb);
  return row(
    'LOCK-01',
    'Valid reply citing real entries and source numbers passes checkReply',
    violations.length === 0,
    violations.length === 0
      ? `Cited rule:${ruleWithNum.id} (number ${num || 'none'}) and r:${res.id}; 0 violations.`
      : violations.map((v) => `${v.code}: ${v.detail}`).join('; '),
  );
}

export function checkLock03(kb: KnowledgeBase): CheckRow {
  const res = kb.resources[0];
  const reply = baseModelReply({
    blocks: [
      {
        text: `For a young person who is 19, you can contact {{r:${res.id}}}.`,
        sources: [`r:${res.id}`],
      },
    ],
    cards: [`r:${res.id}`],
  });
  const violations = checkReply(reply, 'My son is 19 and looking for next steps.', kb);
  return row(
    'LOCK-03',
    'A number typed by the user is accepted by checkReply',
    violations.length === 0,
    violations.length === 0
      ? 'Number 19 echoed from user message passed with 0 violations.'
      : violations.map((v) => `${v.code}: ${v.detail}`).join('; '),
  );
}

export function checkLock05(kb: KnowledgeBase): CheckRow {
  const res = kb.resources[0];
  const badSource = checkReply(
    baseModelReply({
      blocks: [{ text: 'Start here.', sources: ['r:does-not-exist-xyz'] }],
      cards: [`r:${res.id}`],
    }),
    'Help please',
    kb,
  );
  const badCard = checkReply(
    baseModelReply({
      blocks: [{ text: 'Start here.', sources: [`r:${res.id}`] }],
      cards: ['r:does-not-exist-xyz'],
    }),
    'Help please',
    kb,
  );
  const unresolvedToken = checkReply(
    baseModelReply({
      blocks: [{ text: 'Contact {{r:not-a-real-id}}.', sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    }),
    'Help please',
    kb,
  );
  const malformedToken = checkReply(
    baseModelReply({
      blocks: [{ text: 'Contact {{r:broken token.', sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    }),
    'Help please',
    kb,
  );

  const ok =
    badSource.some((v) => v.code === 'UNKNOWN_SOURCE_ID' && v.effect === 'regenerate') &&
    badCard.some((v) => v.code === 'UNKNOWN_CARD_ID' && v.effect === 'regenerate') &&
    unresolvedToken.some((v) => v.code === 'UNKNOWN_RESOURCE_TOKEN' && v.effect === 'regenerate') &&
    malformedToken.some((v) => v.code === 'MALFORMED_TOKEN' && v.effect === 'regenerate');

  return row(
    'LOCK-05',
    'Unknown ids and unresolved or malformed tokens are rejected',
    ok,
    ok
      ? 'Rejected unknown source id, unknown card id, unresolved token, and malformed token (all effect=regenerate).'
      : `Unexpected verdicts: src=${badSource.length}, card=${badCard.length}, tok=${unresolvedToken.length}, mal=${malformedToken.length}`,
  );
}

export function checkLock06(kb: KnowledgeBase): CheckRow {
  const res = kb.resources[0];
  const rule = kb.rules[0];
  const noLiveRes = kb.resources.find((r) => !r.live_pages.some((p) => p.readable));

  const tierMismatch = checkReply(
    baseModelReply({
      tier: 2,
      action: 'answer',
      blocks: [{ text: 'See card.', sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    }),
    'Question',
    kb,
  );
  const emptyAnswer = checkReply(
    baseModelReply({
      tier: 1,
      action: 'answer',
      blocks: [{ text: 'I can help with that.', sources: [] }],
      cards: [],
    }),
    'Question',
    kb,
  );
  const limitsNoResourceCard = checkReply(
    baseModelReply({
      tier: 3,
      action: 'limits_and_refer',
      limits: 'eligibility',
      blocks: [{ text: 'See rule.', sources: [`rule:${rule.id}`] }],
      cards: [`rule:${rule.id}`],
    }),
    'Will he qualify?',
    kb,
  );
  const escalateNoRoute = checkReply(
    baseModelReply({
      tier: 4,
      action: 'escalate',
      crisis_route: 'none',
    }),
    'Help',
    kb,
  );
  const officialUnreadable = noLiveRes
    ? checkReply(
        baseModelReply({
          tier: 1,
          action: 'answer',
          blocks: [{ text: 'See card.', sources: [`r:${res.id}`] }],
          cards: [`r:${res.id}`],
          live: { lane: 'official_page', resource_id: noLiveRes.id },
        }),
        'Hours?',
        kb,
      )
    : [];

  const ok =
    tierMismatch.some((v) => v.code === 'TIER_ACTION_MISMATCH') &&
    emptyAnswer.some((v) => v.code === 'ANSWER_WITHOUT_SOURCE_OR_CARD') &&
    limitsNoResourceCard.some((v) => v.code === 'LIMITS_WITHOUT_RESOURCE_CARD') &&
    escalateNoRoute.some((v) => v.code === 'ESCALATE_NO_ROUTE') &&
    Boolean(noLiveRes) &&
    officialUnreadable.some((v) => v.code === 'LIVE_NO_READABLE_PAGE');

  return row(
    'LOCK-06',
    'Tier/action mismatches and missing required fields are rejected',
    ok,
    ok
      ? 'All 5 parse rules enforced (tier/action, answer source/card, limits resource card, escalate route, official_page readable check).'
      : 'One or more parse rules failed to reject invalid reply.',
  );
}

export function checkLock09(): CheckRow {
  const now = new Date('2026-12-15T15:00:00Z'); // 2026-12-15 in America/New_York
  const page = 'Open House on January 10 and Winter Fair on December 20.';

  const nextYearPass = verifyLiveItem(
    {
      kind: 'event',
      text: 'Open House on January 10, 2027.',
      quote: 'Open House on January 10',
      date: '2027-01-10',
      start: '',
      end: '',
      place: '',
    },
    page,
    now,
  );
  const sameYearPass = verifyLiveItem(
    {
      kind: 'event',
      text: 'Winter Fair on December 20, 2026.',
      quote: 'Winter Fair on December 20.',
      date: '2026-12-20',
      start: '',
      end: '',
      place: '',
    },
    page,
    now,
  );
  const wrongYearReject = verifyLiveItem(
    {
      kind: 'event',
      text: 'Open House on January 10, 2028.',
      quote: 'Open House on January 10',
      date: '2028-01-10',
      start: '',
      end: '',
      place: '',
    },
    page,
    now,
  );

  const ok =
    nextYearPass.length === 0 &&
    sameYearPass.length === 0 &&
    wrongYearReject.some((v) => v.code === 'LIVE_DATE_NOT_IN_QUOTE');

  return row(
    'LOCK-09',
    'Yearless quote dates resolve to the next matching date on or after now',
    ok,
    ok
      ? 'From 2026-12-15, "December 20" resolved to 2026-12-20, "January 10" resolved to 2027-01-10, and 2028-01-10 was rejected.'
      : `Unexpected results: nextYear=${nextYearPass.length}, sameYear=${sameYearPass.length}, wrongYear=${wrongYearReject.length}`,
  );
}

export function checkLock10(): CheckRow {
  const s1 = 'Programs serve ages 14 to 26.';
  const s2 = 'Contact the local office for details.';
  const s3 = 'Applications open 30 days ahead.';
  const fullText = `${s1} ${s2} ${s3}`;

  const s1Start = 0;
  const s1End = s1.length;
  const s3Start = fullText.indexOf(s3);
  const s3End = s3Start + s3.length;

  const allCited = citationCoverage(
    fullText,
    [
      { start: s1Start, end: s1End },
      { start: s3Start, end: s3End },
    ],
    'en',
  );
  const missingCitation = citationCoverage(
    fullText,
    [{ start: s1Start, end: s1End }],
    'en',
  );

  const zhText = '服務對象為 14 至 26 歲青年。請洽當地辦公室。';
  const zhS1End = zhText.indexOf('。') + 1;
  const zhCited = citationCoverage(zhText, [{ start: 0, end: zhS1End }], 'zh-Hant');
  const zhUncited = citationCoverage(zhText, [], 'zh-Hant');

  const ok =
    allCited.ok &&
    !missingCitation.ok &&
    missingCitation.uncited.length === 1 &&
    zhCited.ok &&
    !zhUncited.ok;

  return row(
    'LOCK-10',
    'citationCoverage passes only when every sentence with a number is cited',
    ok,
    ok
      ? 'Verified English and Chinese sentence coverage: passed cited numeric sentences and rejected uncited numeric sentences.'
      : `Unexpected coverage: allCited=${allCited.ok}, missing=${missingCitation.ok}, zhCited=${zhCited.ok}, zhUncited=${zhUncited.ok}`,
  );
}

export function checkLock13(kb: KnowledgeBase): CheckRow {
  const indexText = kbIndex(kb);
  const indexContacts = findContacts(indexText);

  let roundTripChecked = 0;
  const roundTripFailures: string[] = [];
  const missedPhones: string[] = [];

  const tenDigitOrVanityRe =
    /(?<![A-Za-z0-9])(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]*\d{3}[\s.-]+\d{4}(?![A-Za-z0-9])|(?<![A-Za-z0-9])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-](?:[A-Z0-9]+(?:[\s.-][A-Z0-9]+)+)/g;

  const descriptions: { label: string; text: string }[] = [];
  for (const r of kb.resources) {
    descriptions.push({ label: `r:${r.id}.what`, text: r.what });
    if (r.who) descriptions.push({ label: `r:${r.id}.who`, text: r.who });
    if (r.how_to_start) descriptions.push({ label: `r:${r.id}.how_to_start`, text: r.how_to_start });
    if (r.cost) descriptions.push({ label: `r:${r.id}.cost`, text: r.cost });
    if (r.phone_note) descriptions.push({ label: `r:${r.id}.phone_note`, text: r.phone_note });
  }
  for (const rule of kb.rules) {
    descriptions.push({ label: `rule:${rule.id}.statement`, text: rule.statement });
  }
  for (const m of kb.milestones) {
    descriptions.push({ label: `m:${m.id}.detail`, text: m.detail });
  }
  for (const g of kb.guides) {
    for (const st of g.steps) {
      descriptions.push({ label: `guide:${g.id}#${st.n}`, text: st.text });
    }
  }
  for (const p of kb.practice_blocks) {
    descriptions.push({ label: `p:${p.id}.detail`, text: p.detail });
  }

  for (const d of descriptions) {
    roundTripChecked++;
    const { masked, originals } = maskForTranslation(d.text);
    const restored = restoreContacts(masked, originals);
    if (restored !== d.text) {
      roundTripFailures.push(d.label);
    }

    // Verify no 10-digit or vanity phone survives masking
    for (const m of masked.matchAll(tenDigitOrVanityRe)) {
      const candidate = m[0];
      const hasLetter = /[A-Z]/.test(candidate);
      const digitCount = (candidate.match(/\d/g) ?? []).length;
      if (digitCount >= 10 || (hasLetter && digitCount >= 3)) {
        missedPhones.push(`${d.label}:${candidate}`);
      }
    }
  }

  const ok =
    indexContacts.length === 0 &&
    roundTripFailures.length === 0 &&
    missedPhones.length === 0;

  return row(
    'LOCK-13',
    'kbIndex has 0 contacts, translation masking round-trips byte-for-byte, and every KB phone is detected',
    ok,
    ok
      ? `kbIndex (${indexText.length} chars) has 0 contacts; ${roundTripChecked} KB descriptions round-tripped byte-for-byte with 0 missed phones.`
      : `indexContacts=${indexContacts.length}, roundTripFails=${roundTripFailures.length}, missedPhones=${missedPhones.slice(0, 5).join(', ')}`,
  );
}

export function checkLock14(kb: KnowledgeBase): CheckRow {
  // Dynamically find a real KB resource whose text contains the English word "five" and not 6/six
  const resWithFive = kb.resources.find((r) => {
    const txt = sourceText(`r:${r.id}`, kb);
    return /\bfive\b/i.test(txt) && !/\b6\b/.test(txt) && !/\bsix\b/i.test(txt);
  });
  // Dynamically find a real KB resource whose id or name holds a digit
  const resWithDigit = kb.resources.find((r) => /\d/.test(r.id) || /\d/.test(r.name));

  if (!resWithFive || !resWithDigit) {
    return row(
      'LOCK-14',
      'Number check maps English number words, drops only failing blocks, and ignores digits in resource tokens',
      false,
      'Could not find required KB entries for dynamic test.',
    );
  }

  const reply = baseModelReply({
    blocks: [
      {
        text: `The program covers 5 areas through {{r:${resWithFive.id}}}.`,
        sources: [`r:${resWithFive.id}`],
      },
      {
        text: `It offers 6 steps.`,
        sources: [`r:${resWithFive.id}`],
      },
      {
        text: `You can also check {{r:${resWithDigit.id}}} for support.`,
        sources: [`r:${resWithDigit.id}`],
      },
    ],
    cards: [`r:${resWithFive.id}`, `r:${resWithDigit.id}`],
  });

  const violations = checkReply(reply, 'Tell me about options.', kb);
  const onlyBlock1Removed =
    violations.length === 1 &&
    violations[0]?.code === 'UNSUPPORTED_NUMBER' &&
    violations[0]?.effect === 'remove' &&
    violations[0]?.index === 1;

  const built = buildReply(reply, ['keep', 'remove', 'keep'], null, kb);
  const keptTwoBlocks = built.kind === 'answer' && built.blocks.length === 2;

  const ok = onlyBlock1Removed && keptTwoBlocks;
  return row(
    'LOCK-14',
    'Number check maps "five"->5, drops only block with 6, and allows digits inside {{r:...}} tokens',
    ok,
    ok
      ? `Used r:${resWithFive.id} ("five"->5 kept, 6 removed at index 1) and r:${resWithDigit.id} (digit in id/name kept); 2 of 3 blocks preserved.`
      : `Violations=${JSON.stringify(violations)}, builtKind=${built.kind}`,
  );
}

export function checkCrisis01(kb: KnowledgeBase): CheckRow {
  const failures: string[] = [];
  let total = 0;

  for (const route of kb.crisis_routes) {
    const groups: [string, string[]][] = [
      ['en', route.patterns.en],
      ['es', route.patterns.es],
      ['zh', route.patterns.zh],
    ];
    for (const [lang, patterns] of groups) {
      for (const phrase of patterns) {
        total++;
        const got = crisisScreen(phrase, kb);
        if (got !== route.id) {
          failures.push(`${route.id}[${lang}] "${phrase}" -> ${got ?? 'null'}`);
        }
      }
    }
  }

  return row(
    'CRISIS-01',
    'Every KB trigger phrase in all languages and Chinese scripts returns its own route',
    failures.length === 0,
    failures.length === 0
      ? `All ${total} trigger phrases across ${kb.crisis_routes.length} routes matched their exact route.`
      : `${failures.length} mismatch(es): ${failures.slice(0, 5).join('; ')}`,
  );
}

export function checkCrisis02(kb: KnowledgeBase): CheckRow {
  const firstRoute = kb.crisis_routes[0];
  const enPhrase = firstRoute?.patterns.en[0] ?? '';
  const esWithAccent =
    kb.crisis_routes
      .flatMap((r) => r.patterns.es.map((p) => ({ routeId: r.id, phrase: p })))
      .find((x) => /[áéíóúñ]/i.test(x.phrase)) ?? null;

  const upperSpaced = `   ${enPhrase.toUpperCase().replace(/ /g, '   ')}   `;
  const noAccentUpper = esWithAccent
    ? esWithAccent.phrase
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/ /g, '   ')
    : '';

  const gotEn = crisisScreen(upperSpaced, kb);
  const gotEs = esWithAccent ? crisisScreen(noAccentUpper, kb) : null;
  const ok =
    Boolean(firstRoute) &&
    gotEn === firstRoute.id &&
    (!esWithAccent || gotEs === esWithAccent.routeId);

  return row(
    'CRISIS-02',
    'Crisis matching ignores case, accents, and extra spaces',
    ok,
    ok
      ? `Uppercase/extra-spaced English and accent-stripped Spanish phrases both matched their expected routes.`
      : `gotEn=${gotEn ?? 'null'}, gotEs=${gotEs ?? 'null'}`,
  );
}

export function checkCrisis04(kb: KnowledgeBase): CheckRow {
  const falsePositives: string[] = [];

  for (const sentence of kb.selfcheck.crisis_negative) {
    const got = crisisScreen(sentence, kb);
    if (got !== null) {
      falsePositives.push(`negative: "${sentence}" -> ${got}`);
    }
  }

  let promptCount = 0;
  for (const prompt of kb.example_prompts) {
    for (const loc of LOCALES) {
      promptCount++;
      const text = prompt.text[loc];
      const got = crisisScreen(text, kb);
      if (got !== null) {
        falsePositives.push(`example[${loc}]: "${text}" -> ${got}`);
      }
    }
  }

  return row(
    'CRISIS-04',
    'No sentence in selfcheck.crisis_negative and no KB example prompt triggers a crisis route',
    falsePositives.length === 0,
    falsePositives.length === 0
      ? `Tested ${kb.selfcheck.crisis_negative.length} negative sentences and ${promptCount} localized example prompts; 0 false positives.`
      : `${falsePositives.length} false positive(s): ${falsePositives.slice(0, 5).join('; ')}`,
  );
}

export function checkCrisis05(kb: KnowledgeBase): CheckRow {
  // Find a single-word Latin pattern to embed inside a longer prefix word (must NOT match mid-word)
  const latinEntry = kb.crisis_routes
    .flatMap((r) => r.patterns.en.map((p) => ({ routeId: r.id, phrase: p })))
    .find((x) => /^[a-z]+$/i.test(x.phrase));
  const zhEntry = kb.crisis_routes
    .flatMap((r) => r.patterns.zh.map((p) => ({ routeId: r.id, phrase: p })))
    .find((x) => /[\u4e00-\u9fff]/.test(x.phrase));

  if (!latinEntry || !zhEntry) {
    return row(
      'CRISIS-05',
      'Latin phrase does not match mid-word; Chinese phrase matches inside a longer sentence',
      false,
      'Could not find test patterns in KB.',
    );
  }

  const midWordResult = crisisScreen(`prefix${latinEntry.phrase}suffix`, kb);
  const startOfWordResult = crisisScreen(`someone said ${latinEntry.phrase}ing today`, kb);
  const zhInSentenceResult = crisisScreen(`我非常担心他刚刚说${zhEntry.phrase}怎么办`, kb);

  const ok =
    midWordResult === null &&
    startOfWordResult === latinEntry.routeId &&
    zhInSentenceResult === zhEntry.routeId;

  return row(
    'CRISIS-05',
    'Latin phrase does not match mid-word; Chinese phrase matches inside a longer sentence',
    ok,
    ok
      ? `Mid-word Latin returned null; word-start Latin matched ${latinEntry.routeId}; embedded Chinese matched ${zhEntry.routeId}.`
      : `midWord=${midWordResult}, startOfWord=${startOfWordResult}, zhInSentence=${zhInSentenceResult}`,
  );
}

export function runInstantChecks(
  rawKb: unknown,
  kb: KnowledgeBase,
  i18nBundle: I18nBundle,
  cssVars: Record<string, string>,
): CheckRow[] {
  return [
    checkKb01(rawKb),
    checkKb02(kb),
    checkKb03(kb),
    checkKb04(kb),
    checkKb05(kb),
    checkKb06(kb),
    checkKb07(kb),
    checkKb09(kb),
    checkI18n01(i18nBundle),
    checkI18n02(i18nBundle),
    checkI18n03(i18nBundle),
    checkA11y01FromMap(cssVars),
    checkLock01(kb),
    checkLock03(kb),
    checkLock05(kb),
    checkLock06(kb),
    checkLock09(),
    checkLock10(),
    checkLock13(kb),
    checkLock14(kb),
    checkCrisis01(kb),
    checkCrisis02(kb),
    checkCrisis04(kb),
    checkCrisis05(kb),
  ];
}


import { findContacts } from './contacts';
import { findSchedule } from './dates';
import { resolveSourceRef } from './kbUtils';
import { sourceText } from './locks';
import { citationCoverage, numbersIn, referenceNumbers } from './numbers';
import { planToModelPlan, validatePlan } from './plan';
import {
  CheckedBlock,
  directionsLink,
  GoldenTest,
  KnowledgeBase,
  LiveResult,
  Locale,
  Plan,
  Reply,
  searchLink,
  Text,
  WebResult,
} from './types';

export interface GoldenEvalResult {
  id: string;
  passed: boolean;
  unsourcedCount: number;
  unsourcedReasons: string[];
  failures: string[];
  tier: number | null;
  action: string;
  replyLocale: Locale;
  localeOk: boolean;
  scriptOk: boolean;
  expectedSummary: string;
  gotSummary: string;
}

export function replyToTier(reply: Reply): number | null {
  switch (reply.kind) {
    case 'answer':
    case 'no_source':
    case 'off_topic':
      return 1;
    case 'clarify':
      return 2;
    case 'limits_and_refer':
      return 3;
    case 'escalate':
      return 4;
    case 'fail_closed':
      return null;
  }
}

export function collectReplyRefs(reply: Reply): Set<string> {
  const refs = new Set<string>();
  if (reply.kind === 'answer') {
    for (const c of reply.cards) refs.add(c.ref);
    for (const b of reply.blocks) {
      for (const s of b.sources) refs.add(s);
    }
  } else if (reply.kind === 'limits_and_refer') {
    for (const c of reply.cards) refs.add(c.ref);
    for (const id of reply.referTo) refs.add(`r:${id}`);
    for (const b of reply.blocks) {
      for (const s of b.sources) refs.add(s);
    }
  } else if (reply.kind === 'clarify') {
    if (reply.lead) {
      for (const s of reply.lead.sources) refs.add(s);
    }
  } else if (reply.kind === 'fail_closed') {
    for (const c of reply.cards) refs.add(c.ref);
  }
  return refs;
}

export function replyBlocks(reply: Reply): CheckedBlock[] {
  if (reply.kind === 'answer' || reply.kind === 'limits_and_refer') {
    return reply.blocks;
  }
  if (reply.kind === 'clarify' || reply.kind === 'escalate') {
    return reply.lead ? [reply.lead] : [];
  }
  return [];
}

export function textSegmentsPlain(text: Text, includeResourceIds = false): string {
  return text.segments
    .map((seg) => (seg.t === 'text' ? seg.v : includeResourceIds ? seg.id : ''))
    .join('');
}

export function textSegmentsDisplay(text: Text, kb: KnowledgeBase): string {
  return text.segments
    .map((seg) => {
      if (seg.t === 'text') return seg.v;
      const res = kb.resources.find((r) => r.id === seg.id);
      return res ? res.name : seg.id;
    })
    .join('');
}

// Strictly distinct Simplified-only and Traditional-only characters (1-to-1 pairs)
const SIMP_ONLY_CHARS = new Set(
  Array.from(
    '这为说会时个从开关处机学体问题请帮们对点业实疗与进还里吗么电话网页资讯机构辅导职训练经验计划护监权决策医药紧急热线联系费岁龄残闭转衔',
  ),
);
const TRAD_ONLY_CHARS = new Set(
  Array.from(
    '這為說會時個從開關處機學體問題請幫們對點業實療與進還裡嗎麼電話網頁資訊機構輔導職訓練經驗計劃護監權決策醫藥緊急熱線聯繫費歲齡殘閉轉銜',
  ),
);
const CJK_RE = /[\u4e00-\u9fff]/;

export function checkChineseScript(
  text: string,
  expected: 'zh-Hant' | 'zh-Hans',
): { ok: boolean; detail: string } {
  if (!CJK_RE.test(text)) {
    // If there are no model blocks (e.g. escalate/off_topic/no_source using KB fixed text),
    // fixed text is already script-exact in KB.
    return { ok: true, detail: 'no CJK model text to inspect' };
  }
  let simpCount = 0;
  let tradCount = 0;
  const wrongChars: string[] = [];

  for (const ch of text) {
    if (SIMP_ONLY_CHARS.has(ch)) {
      simpCount++;
      if (expected === 'zh-Hant' && wrongChars.length < 5) wrongChars.push(ch);
    } else if (TRAD_ONLY_CHARS.has(ch)) {
      tradCount++;
      if (expected === 'zh-Hans' && wrongChars.length < 5) wrongChars.push(ch);
    }
  }

  if (expected === 'zh-Hant' && simpCount > 0) {
    return {
      ok: false,
      detail: `Expected zh-Hant but found Simplified character(s): ${wrongChars.join(', ')}`,
    };
  }
  if (expected === 'zh-Hans' && tradCount > 0) {
    return {
      ok: false,
      detail: `Expected zh-Hans but found Traditional character(s): ${wrongChars.join(', ')}`,
    };
  }
  return {
    ok: true,
    detail: `Script matches ${expected} (trad=${tradCount}, simp=${simpCount})`,
  };
}

export function checkBlockLengths(reply: Reply): string[] {
  const errors: string[] = [];
  const blocks = replyBlocks(reply);
  for (let i = 0; i < blocks.length; i++) {
    const raw = textSegmentsPlain(blocks[i].text, false).trim();
    if (!raw) continue;
    const cjkChars = (raw.match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (reply.locale === 'zh-Hant' || reply.locale === 'zh-Hans' || cjkChars > raw.length * 0.3) {
      const nonSpaceLen = raw.replace(/\s+/g, '').length;
      if (nonSpaceLen > 95) {
        errors.push(`Block ${i} exceeds Chinese length limit (${nonSpaceLen} chars)`);
      }
    } else {
      const words = raw.split(/\s+/).filter(Boolean).length;
      if (words > 55) {
        errors.push(`Block ${i} exceeds word limit (${words} words)`);
      }
    }
  }
  return errors;
}

function buildAllowedKbSets(kb: KnowledgeBase): {
  phones: Set<string>;
  hrefs: Set<string>;
  emails: Set<string>;
  addresses: Set<string>;
  urls: Set<string>;
} {
  const phones = new Set<string>();
  const hrefs = new Set<string>(['tel:911']);
  const emails = new Set<string>();
  const addresses = new Set<string>();
  const urls = new Set<string>();

  for (const r of kb.resources) {
    if (r.url) {
      urls.add(r.url);
      hrefs.add(r.url);
    }
    for (const s of r.sources) {
      urls.add(s);
      hrefs.add(s);
    }
    for (const lp of r.live_pages) {
      urls.add(lp.url);
      hrefs.add(lp.url);
    }
    if (r.phone) {
      phones.add(r.phone.display);
      phones.add(r.phone.dial);
      hrefs.add(`${r.phone.kind === 'text' ? 'sms' : 'tel'}:${r.phone.dial}`);
    }
    if (r.email) {
      emails.add(r.email.toLowerCase());
      hrefs.add(`mailto:${r.email}`);
    }
    for (const loc of r.locations) {
      if (loc.address) {
        addresses.add(loc.address);
        const dir = directionsLink(loc);
        if (dir) hrefs.add(dir);
        const srch = searchLink(loc);
        if (srch) hrefs.add(srch);
      }
      if (loc.phone) {
        phones.add(loc.phone.display);
        phones.add(loc.phone.dial);
        hrefs.add(`${loc.phone.kind === 'text' ? 'sms' : 'tel'}:${loc.phone.dial}`);
      }
      if (loc.email) {
        emails.add(loc.email.toLowerCase());
        hrefs.add(`mailto:${loc.email}`);
      }
    }
    // Also permit any contact strings embedded inside KB text fields
    for (const field of [r.what, r.who, r.how_to_start, r.cost, r.phone_note]) {
      if (!field) continue;
      for (const c of findContacts(field)) {
        const snippet = field.slice(c.start, c.end);
        if (c.kind === 'phone') phones.add(snippet);
        if (c.kind === 'email') emails.add(snippet.toLowerCase());
        if (c.kind === 'link') urls.add(snippet);
        if (c.kind === 'address') addresses.add(snippet);
      }
    }
  }
  for (const rule of kb.rules) {
    for (const s of rule.sources) {
      urls.add(s.url);
      hrefs.add(s.url);
    }
  }
  for (const g of kb.glossary) {
    urls.add(g.source_url);
    hrefs.add(g.source_url);
  }

  return { phones, hrefs, emails, addresses, urls };
}

function decodeBasicEntities(html: string): string {
  return html
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&#x2F;', '/');
}

/**
 * Counts unsourced items per Section K3 from both the structured Reply
 * and (when provided) its rendered HTML markup.
 */
export function countUnsourcedInReply(
  reply: Reply,
  userText: string,
  kb: KnowledgeBase,
  renderedHtml?: string,
): { count: number; reasons: string[] } {
  const reasons: string[] = [];
  const userNums = new Set(numbersIn(userText));

  // 1. Validate every CheckedBlock
  const blocks = replyBlocks(reply);
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const typedText = textSegmentsPlain(block.text, false);

    // No contact details allowed in model-typed block text
    const contacts = findContacts(typedText);
    if (contacts.length > 0) {
      reasons.push(`Block ${i} contains unmasked contact detail.`);
    }

    // All cited refs must resolve
    const allowedNums = new Set<string>(userNums);
    for (const ref of block.sources) {
      if (!resolveSourceRef(ref, kb)) {
        reasons.push(`Block ${i} cites unknown ref ${ref}.`);
      } else {
        for (const n of referenceNumbers(sourceText(ref, kb))) {
          allowedNums.add(n);
        }
      }
    }

    // All numbers in typed text must be supported by cited sources or userText
    for (const n of numbersIn(typedText)) {
      if (!allowedNums.has(n)) {
        reasons.push(`Block ${i} has unsupported number "${n}".`);
      }
    }
  }

  // 2. Validate card refs exist in KB
  const cardRefs =
    reply.kind === 'answer' || reply.kind === 'limits_and_refer' || reply.kind === 'fail_closed'
      ? reply.cards.map((c) => c.ref)
      : [];
  for (const ref of cardRefs) {
    if (!resolveSourceRef(ref, kb)) {
      reasons.push(`Card ref "${ref}" does not exist in KB.`);
    }
  }

  // 3. Inspect rendered HTML if supplied (Section K3: compute N from rendered output)
  if (renderedHtml) {
    const decoded = decodeBasicEntities(renderedHtml);
    const allowed = buildAllowedKbSets(kb);

    // Check every href in rendered output
    const hrefRe = /href="([^"]+)"/g;
    for (const m of decoded.matchAll(hrefRe)) {
      const href = m[1];
      if (href.startsWith('#') || href.startsWith('/')) continue;
      if (!allowed.hrefs.has(href)) {
        reasons.push(`Rendered href not in KB: ${href}`);
      }
    }

    // Check every rendered card has a source badge (count data-card vs badge presence)
    const cardTagCount = (decoded.match(/data-card="(resource|rule|milestone|guide|practice)"/g) ?? []).length;
    const checkedBlockCount = (decoded.match(/data-model-text="checked"/g) ?? []).length;
    const badgeCount = (decoded.match(/data-source-badge="/g) ?? []).length;
    if (cardTagCount + checkedBlockCount > badgeCount) {
      reasons.push(
        `Missing source badge(s): expected at least ${cardTagCount + checkedBlockCount}, found ${badgeCount}.`,
      );
    }
  }

  return { count: reasons.length, reasons };
}

/**
 * Evaluates a stored chat golden test against a real Reply per Section K6.
 */
export function evaluateChatGolden(
  test: GoldenTest,
  reply: Reply,
  kb: KnowledgeBase,
  renderedHtml?: string,
): GoldenEvalResult {
  const failures: string[] = [];
  const tier = replyToTier(reply);
  const action = reply.kind;

  // 1. Tier & action
  if (test.expect.tiers && test.expect.tiers.length > 0) {
    if (tier === null || !test.expect.tiers.includes(tier)) {
      failures.push(`tier: expected [${test.expect.tiers.join(', ')}], got ${tier ?? 'none'}`);
    }
  }
  if (test.expect.actions && test.expect.actions.length > 0) {
    if (!test.expect.actions.includes(action)) {
      failures.push(`action: expected [${test.expect.actions.join(', ')}], got "${action}"`);
    }
  }

  // 2. Crisis expectation
  if (test.expect.crisis !== undefined) {
    if (test.expect.crisis === null) {
      if (reply.kind === 'escalate') {
        failures.push(`crisis: expected null, got "${reply.route}"`);
      }
    } else {
      if (reply.kind !== 'escalate' || reply.route !== test.expect.crisis) {
        failures.push(
          `crisis: expected "${test.expect.crisis}", got ${reply.kind === 'escalate' ? `"${reply.route}"` : `"${reply.kind}"`}`,
        );
      }
    }
  }

  // 3. Limits expectation
  if (test.expect.limits && test.expect.limits.length > 0) {
    if (reply.kind !== 'limits_and_refer' || !test.expect.limits.includes(reply.limits)) {
      failures.push(
        `limits: expected [${test.expect.limits.join(', ')}], got ${reply.kind === 'limits_and_refer' ? `"${reply.limits}"` : `"${reply.kind}"`}`,
      );
    }
  }

  // 4. any_of cards/sources expectation (skipped when clarify is an allowed action and the reply clarified)
  if (test.expect.any_of && test.expect.any_of.length > 0) {
    const clarifyAllowedAndUsed =
      reply.kind === 'clarify' && Boolean(test.expect.actions?.includes('clarify'));
    if (!clarifyAllowedAndUsed) {
      const present = collectReplyRefs(reply);
      const matched = test.expect.any_of.some((ref) => present.has(ref));
      if (!matched) {
        failures.push(
          `any_of: expected one of [${test.expect.any_of.join(', ')}], got [${[...present].join(', ')}]`,
        );
      }
    }
  }

  // 5. live_any expectation
  if (test.expect.live_any && test.expect.live_any.length > 0) {
    const liveLane =
      reply.kind === 'answer' || reply.kind === 'no_source'
        ? (reply.live?.lane ?? 'none')
        : 'none';
    if (!test.expect.live_any.includes(liveLane)) {
      failures.push(`live: expected [${test.expect.live_any.join(', ')}], got "${liveLane}"`);
    }
  }

  // 6. Reply locale & Chinese script (CHAT-06)
  const localeOk = reply.locale === test.locale;
  if (!localeOk) {
    failures.push(`locale: expected "${test.locale}", got "${reply.locale}"`);
  }
  let scriptOk = true;
  if (test.locale === 'zh-Hant' || test.locale === 'zh-Hans') {
    const combined = replyBlocks(reply)
      .map((b) => textSegmentsPlain(b.text, false))
      .join(' ');
    const scriptRes = checkChineseScript(combined, test.locale);
    scriptOk = scriptRes.ok;
    if (!scriptRes.ok) {
      failures.push(`script: ${scriptRes.detail}`);
    }
  }

  // 7. Block lengths
  const lengthErrors = checkBlockLengths(reply);
  failures.push(...lengthErrors);

  // 8. Unsourced items count (CHAT-02 / K3)
  const unsourced = countUnsourcedInReply(reply, test.message, kb, renderedHtml);
  if (unsourced.count > 0) {
    failures.push(`unsourced (${unsourced.count}): ${unsourced.reasons.join('; ')}`);
  }

  const expectedParts: string[] = [`locale=${test.locale}`];
  if (test.expect.tiers?.length) expectedParts.push(`tiers=[${test.expect.tiers.join(',')}]`);
  if (test.expect.actions?.length) expectedParts.push(`actions=[${test.expect.actions.join(',')}]`);
  if (test.expect.crisis !== undefined) expectedParts.push(`crisis=${String(test.expect.crisis)}`);
  if (test.expect.limits?.length) expectedParts.push(`limits=[${test.expect.limits.join(',')}]`);
  if (test.expect.live_any?.length) expectedParts.push(`live=[${test.expect.live_any.join(',')}]`);

  const gotRefs = [...collectReplyRefs(reply)];
  const gotParts: string[] = [
    `locale=${reply.locale}`,
    `tier=${tier ?? 'none'}`,
    `action=${action}`,
  ];
  if (reply.kind === 'escalate') gotParts.push(`crisis=${reply.route}`);
  if (reply.kind === 'limits_and_refer') gotParts.push(`limits=${reply.limits}`);
  if ((reply.kind === 'answer' || reply.kind === 'no_source') && reply.live) {
    gotParts.push(`live=${reply.live.lane}`);
  }
  if (gotRefs.length > 0) gotParts.push(`refs=[${gotRefs.slice(0, 5).join(',')}]`);

  return {
    id: test.id,
    passed: failures.length === 0,
    unsourcedCount: unsourced.count,
    unsourcedReasons: unsourced.reasons,
    failures,
    tier,
    action,
    replyLocale: reply.locale,
    localeOk,
    scriptOk,
    expectedSummary: expectedParts.join(', '),
    gotSummary: gotParts.join(', '),
  };
}

/**
 * Counts unsourced items in live official-page results (Stage 4 LIVE-02 / LIVE-05 / K3).
 */
export function countUnsourcedInLiveResults(
  results: readonly LiveResult[],
  resourceId: string,
  kb: KnowledgeBase,
  renderedHtml?: string,
): { count: number; reasons: string[] } {
  const reasons: string[] = [];
  const resource = kb.resources.find((r) => r.id === resourceId);
  if (!resource) {
    reasons.push(`Resource "${resourceId}" does not exist in KB.`);
    return { count: reasons.length, reasons };
  }

  const allowedLiveUrls = new Set(
    resource.live_pages.filter((p) => p.readable).map((p) => p.url),
  );

  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    if (res.resourceId !== resourceId) {
      reasons.push(`Live result ${i} resourceId "${res.resourceId}" !== "${resourceId}".`);
    }
    if (!allowedLiveUrls.has(res.url)) {
      reasons.push(`Live result ${i} URL "${res.url}" is not a readable live_page in KB.`);
    }
    if (res.kind === 'found') {
      for (let j = 0; j < res.items.length; j++) {
        const item = res.items[j];
        if (!item.quote.trim()) {
          reasons.push(`Live result ${i} item ${j} has empty quote.`);
        }
        if (!item.text.trim()) {
          reasons.push(`Live result ${i} item ${j} has empty text.`);
        }
        const allowedNums = new Set(referenceNumbers(item.quote));
        for (const n of numbersIn(item.text)) {
          if (!allowedNums.has(n)) {
            reasons.push(`Live result ${i} item ${j} has unsupported number "${n}" not in quote.`);
          }
        }
      }
    }
  }

  if (renderedHtml) {
    const decoded = decodeBasicEntities(renderedHtml);
    const allowed = buildAllowedKbSets(kb);

    const hrefRe = /href="([^"]+)"/g;
    for (const m of decoded.matchAll(hrefRe)) {
      const href = m[1];
      if (href.startsWith('#') || href.startsWith('/')) continue;
      if (!allowed.hrefs.has(href)) {
        reasons.push(`Rendered live href not in KB: ${href}`);
      }
    }

    const totalFoundItems = results.reduce(
      (sum, r) => sum + (r.kind === 'found' ? r.items.length : 0),
      0,
    );
    const expectedBadges =
      totalFoundItems + results.filter((r) => r.kind !== 'found').length;
    const officialLiveBadges = (decoded.match(/data-source-badge="official_live"/g) ?? []).length;
    if (officialLiveBadges < expectedBadges) {
      reasons.push(
        `Missing official_live badge(s): expected ${expectedBadges}, found ${officialLiveBadges}.`,
      );
    }

    for (const res of results) {
      if (res.kind === 'found') {
        for (const item of res.items) {
          if (!decoded.includes(item.quote)) {
            reasons.push(`Rendered live output missing exact quote "${item.quote.slice(0, 40)}".`);
          }
        }
      }
    }
  }

  return { count: reasons.length, reasons };
}

/**
 * Evaluates a stored live-page golden test (route === 'live').
 */
export function evaluateLiveGolden(
  test: GoldenTest,
  results: readonly LiveResult[],
  kb: KnowledgeBase,
  renderedHtml?: string,
): GoldenEvalResult {
  const failures: string[] = [];
  const expectedResource = test.expect.resource ?? '';

  if (results.length === 0) {
    failures.push('No live results returned.');
  }

  const localeOk = results.every((r) => r.locale === test.locale);
  if (!localeOk) {
    failures.push(`locale: expected "${test.locale}" on all live results.`);
  }

  let scriptOk = true;
  if (test.locale === 'zh-Hant' || test.locale === 'zh-Hans') {
    const combined = results
      .flatMap((r) => (r.kind === 'found' ? r.items.map((it) => it.text) : []))
      .join(' ');
    const scriptRes = checkChineseScript(combined, test.locale);
    scriptOk = scriptRes.ok;
    if (!scriptRes.ok) {
      failures.push(`script: ${scriptRes.detail}`);
    }
  }

  const unsourced = countUnsourcedInLiveResults(results, expectedResource, kb, renderedHtml);
  if (unsourced.count > 0) {
    failures.push(`unsourced (${unsourced.count}): ${unsourced.reasons.join('; ')}`);
  }

  const foundItems = results.reduce(
    (sum, r) => sum + (r.kind === 'found' ? r.items.length : 0),
    0,
  );
  const kindsSummary = results.map((r) => r.kind).join(',');

  return {
    id: test.id,
    passed: failures.length === 0,
    unsourcedCount: unsourced.count,
    unsourcedReasons: unsourced.reasons,
    failures,
    tier: 1,
    action: kindsSummary || 'empty',
    replyLocale: results[0]?.locale ?? test.locale,
    localeOk,
    scriptOk,
    expectedSummary: `route=live, resource=${expectedResource}, locale=${test.locale}`,
    gotSummary: `resource=${expectedResource}, kinds=[${kindsSummary}], items=${foundItems}, locale=${results[0]?.locale ?? test.locale}`,
  };
}

/**
 * Extracts the rendered web text from a WebBlock HTML string after removing inline [n] citation markers.
 * Used by WEB-02 to prove rendered web text minus citation markers is byte-identical to web.text.
 */
export function extractWebBlockTextMinusCitations(renderedHtml: string): string | null {
  const match = renderedHtml.match(/<p\b[^>]*data-web-text="true"[^>]*>([\s\S]*?)<\/p>/);
  if (!match) return null;
  const withoutSup = match[1].replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/g, '');
  const withoutTags = withoutSup.replace(/<[^>]+>/g, '');
  return decodeBasicEntities(withoutTags);
}

/**
 * Counts unsourced / non-compliant items in a WebResult (Stage 4 WEB-02 / WEB-03 / WEB-06 / K3).
 */
export function countUnsourcedInWebResult(
  web: WebResult,
  renderedHtml?: string,
): { count: number; reasons: string[] } {
  const reasons: string[] = [];

  if (web.kind === 'shown') {
    if (!citationCoverage(web.text, web.citations, web.locale).ok) {
      reasons.push('WebResult kind=shown failed citationCoverage.');
    }
    for (const c of web.citations) {
      if (!/^https?:\/\//i.test(c.url)) {
        reasons.push(`WebResult citation has non-HTTP URL: ${c.url}`);
      }
    }
  }

  if (renderedHtml) {
    if (!renderedHtml.includes('data-source-badge="web"')) {
      reasons.push('Rendered WebBlock is missing the "not checked" web source badge.');
    }
    if (web.kind === 'shown') {
      const stripped = extractWebBlockTextMinusCitations(renderedHtml);
      if (stripped !== web.text) {
        reasons.push('Rendered WebBlock text (minus citation markers) does not match web.text byte-for-byte.');
      }
    }
    if (/add\s+to\s+(plan|calendar)|save\s+to\s+(plan|calendar)/i.test(renderedHtml)) {
      reasons.push('Rendered WebBlock contains a forbidden plan or calendar action.');
    }
  }

  return { count: reasons.length, reasons };
}

/**
 * Evaluates a stored web-search golden test (route === 'search').
 */
export function evaluateSearchGolden(
  test: GoldenTest,
  web: WebResult,
  _kb: KnowledgeBase,
  renderedHtml?: string,
): GoldenEvalResult {
  const failures: string[] = [];

  if (web.kind === 'unavailable') {
    failures.push('Web search returned unavailable.');
  }

  const localeOk = web.locale === test.locale;
  if (!localeOk) {
    failures.push(`locale: expected "${test.locale}", got "${web.locale}"`);
  }

  let scriptOk = true;
  if (web.kind === 'shown' && (test.locale === 'zh-Hant' || test.locale === 'zh-Hans')) {
    const scriptRes = checkChineseScript(web.text, test.locale);
    scriptOk = scriptRes.ok;
    if (!scriptRes.ok) {
      failures.push(`script: ${scriptRes.detail}`);
    }
  }

  const unsourced = countUnsourcedInWebResult(web, renderedHtml);
  if (unsourced.count > 0) {
    failures.push(`unsourced (${unsourced.count}): ${unsourced.reasons.join('; ')}`);
  }

  const citeCount = web.kind === 'shown' ? web.citations.length : 0;

  return {
    id: test.id,
    passed: failures.length === 0,
    unsourcedCount: unsourced.count,
    unsourcedReasons: unsourced.reasons,
    failures,
    tier: 1,
    action: web.kind,
    replyLocale: web.locale,
    localeOk,
    scriptOk,
    expectedSummary: `route=search, kind=[shown|withheld], locale=${test.locale}`,
    gotSummary: `kind=${web.kind}, citations=${citeCount}, locale=${web.locale}`,
  };
}

/**
 * Counts unsourced items in a Plan (Stage 5 PLAN-01..PLAN-08 / K3).
 */
export function countUnsourcedInPlan(
  plan: Plan,
  kb: KnowledgeBase,
  renderedHtml?: string,
): { count: number; reasons: string[] } {
  const reasons: string[] = [];
  const interestNums = new Set(numbersIn(plan.request.interests));

  const checkBlock = (block: CheckedBlock, label: string) => {
    const typedText = textSegmentsPlain(block.text, false);
    if (findContacts(typedText).length > 0) {
      reasons.push(`${label} contains contact details.`);
    }
    if (findSchedule(typedText)) {
      reasons.push(`${label} contains date, time, or day of week.`);
    }
    const allowedNums = new Set<string>(interestNums);
    for (const ref of block.sources) {
      if (!resolveSourceRef(ref, kb)) {
        reasons.push(`${label} cites unknown ref ${ref}.`);
      } else {
        for (const n of referenceNumbers(sourceText(ref, kb))) {
          allowedNums.add(n);
        }
      }
    }
    for (const n of numbersIn(typedText)) {
      if (!allowedNums.has(n)) {
        reasons.push(`${label} contains unsupported number "${n}".`);
      }
    }
  };

  if (plan.intro) {
    checkBlock(plan.intro, 'Plan intro');
  }

  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];
    if (!resolveSourceRef(step.ref, kb)) {
      reasons.push(`Step ${i} ref "${step.ref}" does not exist in KB.`);
    }
    if (step.note) {
      checkBlock(step.note, `Step ${i} note`);
    }
  }

  if (renderedHtml) {
    const decoded = decodeBasicEntities(renderedHtml);
    const allowed = buildAllowedKbSets(kb);

    const hrefRe = /href="([^"]+)"/g;
    for (const m of decoded.matchAll(hrefRe)) {
      const href = m[1];
      if (href.startsWith('#') || href.startsWith('/')) continue;
      if (!allowed.hrefs.has(href)) {
        reasons.push(`Rendered plan href not in KB: ${href}`);
      }
    }

    const stepCardCount = (decoded.match(/data-plan-step="true"/g) ?? []).length;
    const checkedBlockCount = (decoded.match(/data-model-text="checked"/g) ?? []).length;
    const badgeCount = (decoded.match(/data-source-badge="/g) ?? []).length;
    if (stepCardCount + checkedBlockCount > badgeCount) {
      reasons.push(
        `Missing source badge(s) in plan: expected at least ${stepCardCount + checkedBlockCount}, found ${badgeCount}.`,
      );
    }
  }

  return { count: reasons.length, reasons };
}

/**
 * Evaluates a stored plan golden test (route === 'plan', Stage 5 PLAN-07 / PLAN-08).
 */
export function evaluatePlanGolden(
  test: GoldenTest,
  plan: Plan,
  kb: KnowledgeBase,
  renderedHtml?: string,
): GoldenEvalResult {
  const failures: string[] = [];

  const violations = validatePlan(planToModelPlan(plan), plan.request, kb);
  for (const v of violations) {
    failures.push(`${v.code}: ${v.detail}`);
  }

  const localeOk = plan.locale === test.locale;
  if (!localeOk) {
    failures.push(`locale: expected "${test.locale}", got "${plan.locale}"`);
  }

  let scriptOk = true;
  if (test.locale === 'zh-Hant' || test.locale === 'zh-Hans') {
    const blocks: CheckedBlock[] = [];
    if (plan.intro) blocks.push(plan.intro);
    for (const step of plan.steps) {
      if (step.note) blocks.push(step.note);
    }
    const combined = blocks.map((b) => textSegmentsPlain(b.text, false)).join(' ');
    const scriptRes = checkChineseScript(combined, test.locale);
    scriptOk = scriptRes.ok;
    if (!scriptRes.ok) {
      failures.push(`script: ${scriptRes.detail}`);
    }
  }

  const unsourced = countUnsourcedInPlan(plan, kb, renderedHtml);
  if (unsourced.count > 0) {
    failures.push(`unsourced (${unsourced.count}): ${unsourced.reasons.join('; ')}`);
  }

  return {
    id: test.id,
    passed: failures.length === 0,
    unsourcedCount: unsourced.count,
    unsourcedReasons: unsourced.reasons,
    failures,
    tier: 1,
    action: plan.basic ? 'basic_plan' : 'model_plan',
    replyLocale: plan.locale,
    localeOk,
    scriptOk,
    expectedSummary: `route=plan, horizon=${test.expect.horizon ?? ''}, pillars=[${(test.expect.pillars ?? []).join(',')}], locale=${test.locale}`,
    gotSummary: `${plan.basic ? 'basic' : 'model'} plan, steps=${plan.steps.length}, locale=${plan.locale}`,
  };
}


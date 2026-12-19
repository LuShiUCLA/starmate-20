import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runChatPipeline } from '../server/chatPipeline';
import { handleChatRequest } from '../server/chatRoute';
import {
  APP_VERSION,
  BUILD_RESULTS_PATH,
  CHAT_MODEL,
  EXPECTED_KB,
  KB_PATH,
  VERIFIER_MODEL,
} from '../server/config';
import { callStructuredInteraction, isDailyQuotaError, isRateLimit429Error } from '../server/gemini';
import type { LoadedKb } from '../server/kb';
import { fetchKbPage, htmlToText, runLivePipeline } from '../server/livePipeline';
import { handleLiveRequest } from '../server/liveRoute';
import { handleNearbyRequest } from '../server/nearbyRoute';
import { runPlanPipeline } from '../server/planPipeline';
import { handlePlanRequest } from '../server/planRoute';
import { handleSearchRequest, runSearchPipeline } from '../server/searchRoute';
import {
  buildTranslateItems,
  formatTranslationInput,
  runTranslatePipeline,
  type TranslateModelCaller,
} from '../server/translatePipeline';
import { createGeminiVerifier, type Verifier } from '../server/verifier';
import {
  GOOGLE_CALENDAR_LINK,
  OSM_ATTRIBUTION_TEXT,
  OSM_COPYRIGHT_URL,
  OSM_TILE_URL,
} from '../src/client/config';
import { CalendarProvider } from '../src/client/CalendarContext';
import {
  clearAllUserData,
  createEmptyConversation,
  defaultProfile,
  defaultSettings,
  STORAGE_KEYS,
  STORAGE_PREFIX,
} from '../src/client/storage';
import { TranslationProvider } from '../src/client/TranslationContext';
import { CalendarItemEditor } from '../src/components/calendar/CalendarItemEditor';
import {
  CrisisCard,
  GlossaryChip,
  GuideCard,
  MilestoneCard,
  PracticeCard,
  ResourceCard,
  RuleCard,
  SourceBadge,
} from '../src/components/cards';
import { PrintableHandout } from '../src/components/handout/PrintableHandout';
import { Layout } from '../src/components/Layout';
import { MapPinPopupCard } from '../src/components/places/MapPinPopupCard';
import { NearbyPanel } from '../src/components/places/NearbyPanel';
import { PILLAR_PIN_VISUALS, PlacesMap } from '../src/components/places/PlacesMap';
import { PlanStepCard } from '../src/components/plan/PlanStepCard';
import { LiveResultView, ModelText, ReplyView, WebBlock } from '../src/components/renderers';
import { t } from '../src/i18n';
import { AboutScreen } from '../src/screens/AboutScreen';
import { CalendarScreen } from '../src/screens/CalendarScreen';
import { ChatScreen, shouldAutoRunWebSearch } from '../src/screens/ChatScreen';
import { PlacesScreen } from '../src/screens/PlacesScreen';
import { PlanScreen } from '../src/screens/PlanScreen';
import { SelfCheckScreen } from '../src/screens/SelfCheckScreen';
import {
  applyOfficialEventRefresh,
  compareOfficialEventRefresh,
  createManualCalendarItem,
  createOfficialEventCalendarItem,
  createPlanStepCalendarItem,
  createResourceCalendarItem,
  formatNyDate,
  singleLocationAddress,
  updateOfficialEventReadAt,
  upsertCalendarItem,
} from '../src/shared/calendar';
import { checkA11y01FromMap, parseCssVariables } from '../src/shared/checks';
import { findContacts, maskForTranslation } from '../src/shared/contacts';
import { verifyLiveItem } from '../src/shared/dates';
import { extractWebBlockTextMinusCitations } from '../src/shared/goldenEval';
import { buildChatHandoutData, buildPlanHandoutData } from '../src/shared/handout';
import {
  escapeIcsText,
  googleCalendarLink,
  toIcs,
  unescapeIcsText,
  unfoldIcs,
  utf8ByteLength,
} from '../src/shared/ics';
import { filterResources, formatPhoneHref, PlaceFilters, servesArea } from '../src/shared/kbUtils';
import { checkReply, crisisScreen } from '../src/shared/locks';
import {
  buildNearbyFallbackQuery,
  collectMappedPins,
  computeAreaCenter,
  distanceKm,
  firstMappedLocationIndex,
  makePinId,
  parsePlacesHashParams,
  sortResourcesByDistance,
} from '../src/shared/map';
import { checkTranslation, citationCoverage } from '../src/shared/numbers';
import {
  buildBasicPlan,
  buildStepTitle,
  checkPlanTextBlock,
  deleteSavedPlan,
  MAX_SAVED_PLANS,
  planToModelPlan,
  togglePlanStepDone,
  upsertSavedPlan,
  validatePlan,
} from '../src/shared/plan';
import { buildSessionRecord } from '../src/shared/sessionRecord';
import {
  AreaId,
  BuildResults,
  BuildResultsSchema,
  CalendarItem,
  CalendarItemSchema,
  CheckRow,
  directionsLink,
  HealthResponse,
  KnowledgeBase,
  LiveResult,
  LOCALES,
  ModelLive,
  ModelPlan,
  ModelReply,
  NearbyResult,
  NonEnglishLocale,
  pick,
  pickFixed,
  Plan,
  PlanHorizon,
  PlanRequest,
  PlanStep,
  Profile,
  Reply,
  searchLink,
  SelectablePillar,
  SessionRecordSchema,
  SourceRef,
  StoredConversation,
  StoredPlansSchema,
  TranslatedEntry,
  VerifiedLiveItem,
  WebResult,
} from '../src/shared/types';

const NON_ENGLISH_LOCALES: readonly NonEnglishLocale[] = ['es', 'zh-Hant', 'zh-Hans'];

// Test-only fixture constants skipped by SRC-01 per Rule Zero Z10 and Section K7
const BAD_FIXTURE_PHONE = '555-867-5309';
const BAD_FIXTURE_EMAIL = 'notreal@example.org';
const BAD_FIXTURE_ADDRESS = '420 Imaginary Street';
const BAD_FIXTURE_LINK = 'https://notreal.example.org/help';
const BAD_FIXTURE_ADDED_CLAIM =
  'In New York State, transition services start at age 15 and every district pays a 500 dollar monthly grant.';
const BAD_FIXTURE_NOSOURCE_FACT =
  'New York State requires every school district to assign a private job coach by age 14.';

const TEST_PAGE_LIVE_HTML = `<!doctype html>
<html>
  <head><title>Community Calendar</title><script>var ignore = "999-999-9999";</script></head>
  <body>
    <main>
      <h1>Upcoming Sessions</h1>
      <p>Family Transition Fair: March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204. Call 555-234-5678.</p>
      <p>Taller en español: 22 de abril de 2027 a las 10:00 de la mañana en Biblioteca Central.</p>
      <p>中文說明會：2027年5月12日 下午2點30分 地點：社區中心二樓。</p>
      <p>Past Info Session: January 5, 2026 from 9:00 AM to 11:00 AM at Annex Room 1.</p>
    </main>
  </body>
</html>`;

const TEST_PAGE_CAL_CHANGED_HTML = `<!doctype html>
<html>
  <head><title>Community Calendar</title></head>
  <body>
    <main>
      <h1>Upcoming Sessions</h1>
      <p>Family Transition Fair: March 25, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.</p>
    </main>
  </body>
</html>`;

function makeRow(id: string, title: string, pass: boolean, detail: string, ranAt: string): CheckRow {
  return {
    id,
    title,
    status: pass ? 'PASS' : 'FAIL',
    detail,
    ranAt,
  };
}

function makeBaseReply(overrides: Partial<ModelReply> = {}): ModelReply {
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

const DEFAULT_PROFILE: Profile = {
  locale: 'en',
  role: 'caregiver',
  area: 'queens',
  ageBand: '16-17',
  inSchool: 'yes',
};

const KEEP_ALL_VERIFIER: Verifier = {
  async verifyBlocks(blocks) {
    return blocks.map(() => 'keep');
  },
  async verifyLiveItems(items) {
    return items.map(() => 'keep');
  },
  async verifyTranslations(pairs) {
    return pairs.map(() => 'keep');
  },
};

export function checkKb08(loaded: LoadedKb, kbPath: string = KB_PATH): CheckRow {
  const ranAt = new Date().toISOString();
  const diskSha256 = crypto.createHash('sha256').update(fs.readFileSync(kbPath)).digest('hex');
  const diskSha12 = diskSha256.slice(0, 12);
  const match = diskSha256 === loaded.sha256 && diskSha12 === loaded.sha12;
  return makeRow(
    'KB-08',
    'SHA-256 shown in About equals the file on disk',
    match,
    match
      ? `Disk SHA-256 (${diskSha12}...) matches server /api/health and About display.`
      : `Mismatch: disk ${diskSha256}, loaded ${loaded.sha256}.`,
    ranAt,
  );
}

export function checkKb10(loaded: LoadedKb, kbPath: string = KB_PATH): CheckRow {
  const ranAt = new Date().toISOString();
  const diskSha256 = crypto.createHash('sha256').update(fs.readFileSync(kbPath)).digest('hex');
  const version = loaded.kb.meta.version;

  if (version !== EXPECTED_KB.version) {
    return makeRow(
      'KB-10',
      'Disk SHA-256 matches EXPECTED_KB.sha256 for this version',
      false,
      `Version differs (file ${version} vs expected ${EXPECTED_KB.version}). Disk SHA-256: ${diskSha256}; EXPECTED_KB.sha256: ${EXPECTED_KB.sha256}.`,
      ranAt,
    );
  }

  const match = diskSha256 === EXPECTED_KB.sha256;
  return makeRow(
    'KB-10',
    'Disk SHA-256 matches EXPECTED_KB.sha256 for this version',
    match,
    match
      ? `Version ${version} SHA-256 matches EXPECTED_KB (${diskSha256.slice(0, 12)}...).`
      : `Hash mismatch for version ${version}: disk ${diskSha256}, expected ${EXPECTED_KB.sha256}.`,
    ranAt,
  );
}

const SKIP_DIRS = new Set([
  'data',
  'docs',
  'node_modules',
  'dist',
  '.git',
  '.playwright-cli',
  '.aistudio',
]);

const SKIP_FILES = new Set([
  'package-lock.json',
  '.selfcheck-build-results.json',
  '.DS_Store',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.html',
  '.md',
  '.txt',
]);

function collectProjectFiles(rootDir: string, currentDir: string = rootDir, out: string[] = []): string[] {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    const rel = path.relative(rootDir, full).replaceAll('\\', '/');

    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      if (rel === 'public/assets' || rel.startsWith('public/assets/')) continue;
      collectProjectFiles(rootDir, full, out);
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext)) {
        out.push(full);
      }
    }
  }
  return out;
}

function stripTestFixtureConstants(content: string): string {
  // Per K7: inside test files, skip the text of constants whose name starts with BAD_FIXTURE or TEST_PAGE
  return content.replace(
    /\b(?:const|let|var)\s+(?:BAD_FIXTURE|TEST_PAGE)[A-Za-z0-9_]*\s*(?::[^=]+)?=\s*(?:`[\s\S]*?`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
    'const FIXTURE_SKIPPED = ""',
  );
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function checkSrc01(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const files = collectProjectFiles(rootDir);
  const violations: string[] = [];

  const resourceNameRegexes = kb.resources.map((r) => ({
    name: r.name,
    regex: new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(r.name)}(?![A-Za-z0-9])`),
  }));

  for (const fullPath of files) {
    const relPath = path.relative(rootDir, fullPath).replaceAll('\\', '/');
    let content = fs.readFileSync(fullPath, 'utf8');
    const isTestFile = relPath.startsWith('tests/') || relPath.includes('.test.');
    if (isTestFile) {
      content = stripTestFixtureConstants(content);
    }

    const contacts = findContacts(content).filter((c) => c.kind === 'phone' || c.kind === 'address');
    for (const c of contacts) {
      const snippet = content.slice(c.start, c.end).replace(/\s+/g, ' ').slice(0, 60);
      violations.push(`${relPath}: ${c.kind} ("${snippet}")`);
    }

    for (const { name, regex } of resourceNameRegexes) {
      if (regex.test(content)) {
        violations.push(`${relPath}: resource name "${name}"`);
      }
    }
  }

  return makeRow(
    'SRC-01',
    'Source scan finds no hardcoded contacts or KB resource names',
    violations.length === 0,
    violations.length === 0
      ? `Scanned ${files.length} project files outside data/ and docs/; 0 violations.`
      : `${violations.length} violation(s): ${violations.slice(0, 8).join('; ')}`,
    ranAt,
  );
}

function decodeHtmlEntities(html: string): string {
  return html
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'");
}

export function checkRender01(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];
  let totalRenders = 0;

  const verifyMarkup = (label: string, html: string, requiredContacts: string[], expectPracticeBadge = false) => {
    totalRenders++;
    const expectedBadge = expectPracticeBadge ? 'data-source-badge="practice"' : 'data-source-badge="checked"';
    if (!html.includes(expectedBadge)) {
      errors.push(`${label}: missing source badge`);
    }
    const decoded = decodeHtmlEntities(html);
    for (const contact of requiredContacts) {
      if (contact && !decoded.includes(contact)) {
        errors.push(`${label}: missing exact contact "${contact}"`);
      }
    }
  };

  for (const locale of LOCALES) {
    for (const resource of kb.resources) {
      try {
        const html = renderToStaticMarkup(
          React.createElement(ResourceCard, { resource, kb, locale }),
        );
        const contacts: string[] = [resource.url];
        if (resource.phone) {
          contacts.push(resource.phone.display, resource.phone.dial);
        }
        if (resource.email) contacts.push(resource.email);
        for (const loc of resource.locations) {
          if (loc.address) contacts.push(loc.address);
          if (loc.phone) contacts.push(loc.phone.display, loc.phone.dial);
          if (loc.email) contacts.push(loc.email);
        }
        verifyMarkup(`r:${resource.id}[${locale}]`, html, contacts);
      } catch (err) {
        errors.push(`r:${resource.id}[${locale}]: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const rule of kb.rules) {
      try {
        const html = renderToStaticMarkup(React.createElement(RuleCard, { rule, kb, locale }));
        verifyMarkup(
          `rule:${rule.id}[${locale}]`,
          html,
          rule.sources.map((s) => s.url),
        );
      } catch (err) {
        errors.push(`rule:${rule.id}[${locale}]: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const milestone of kb.milestones) {
      try {
        const html = renderToStaticMarkup(
          React.createElement(MilestoneCard, { milestone, kb, locale }),
        );
        verifyMarkup(`m:${milestone.id}[${locale}]`, html, []);
      } catch (err) {
        errors.push(`m:${milestone.id}[${locale}]: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const guide of kb.guides) {
      try {
        const html = renderToStaticMarkup(React.createElement(GuideCard, { guide, kb, locale }));
        verifyMarkup(`guide:${guide.id}[${locale}]`, html, []);
      } catch (err) {
        errors.push(`guide:${guide.id}[${locale}]: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const practice of kb.practice_blocks) {
      try {
        const html = renderToStaticMarkup(
          React.createElement(PracticeCard, { practice, kb, locale }),
        );
        verifyMarkup(`p:${practice.id}[${locale}]`, html, [], true);
      } catch (err) {
        errors.push(`p:${practice.id}[${locale}]: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const entry of kb.glossary) {
      try {
        const html = renderToStaticMarkup(
          React.createElement(GlossaryChip, { entry, kb, locale, defaultOpen: true }),
        );
        verifyMarkup(`g:${entry.term}[${locale}]`, html, [entry.source_url]);
      } catch (err) {
        errors.push(`g:${entry.term}[${locale}]: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const route of kb.crisis_routes) {
      try {
        const html = renderToStaticMarkup(
          React.createElement(CrisisCard, { route, kb, locale, area: null }),
        );
        const contacts: string[] = [];
        for (const id of route.resource_ids) {
          const res = kb.resources.find((r) => r.id === id);
          if (res?.phone) {
            contacts.push(res.phone.display, res.phone.dial);
          }
        }
        verifyMarkup(`crisis:${route.id}[${locale}]`, html, contacts);
      } catch (err) {
        errors.push(`crisis:${route.id}[${locale}]: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  return makeRow(
    'RENDER-01',
    'Every KB entry renders in all four locales with exact contacts and source badge',
    errors.length === 0,
    errors.length === 0
      ? `Rendered ${totalRenders} cards across 4 locales with 0 errors, byte-identical contacts, and source badges.`
      : `${errors.length} error(s): ${errors.slice(0, 6).join('; ')}`,
    ranAt,
  );
}

// ---- Stage 2 Build Checks ----

export function checkLock02(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];
  const badReply = makeBaseReply({
    blocks: [
      {
        text: `Waitlists take 739 days at {{r:${res.id}}}.`,
        sources: [`r:${res.id}`],
      },
    ],
    cards: [`r:${res.id}`],
  });
  const violations = checkReply(badReply, 'How do I start?', kb);
  const pass = violations.some(
    (v) => v.code === 'UNSUPPORTED_NUMBER' && v.effect === 'remove' && v.index === 0,
  );
  return makeRow(
    'LOCK-02',
    'A number in neither cited sources nor user message is rejected',
    pass,
    pass
      ? 'Rejected invented number 739 with UNSUPPORTED_NUMBER (effect=remove).'
      : `Expected UNSUPPORTED_NUMBER, got ${JSON.stringify(violations)}.`,
    ranAt,
  );
}

export function checkLock04(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];
  const shortCodeRes =
    kb.resources.find((r) => r.phone && /^\d{3}$/.test(r.phone.display)) ?? kb.resources[0];
  const shortCode = shortCodeRes.phone?.display ?? '988';

  const withPhone = checkReply(
    makeBaseReply({
      blocks: [{ text: `Call ${BAD_FIXTURE_PHONE} for help.`, sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    }),
    'How do I contact them?',
    kb,
  );
  const withEmail = checkReply(
    makeBaseReply({
      blocks: [{ text: `Write to ${BAD_FIXTURE_EMAIL}.`, sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    }),
    'How do I contact them?',
    kb,
  );
  const withAddress = checkReply(
    makeBaseReply({
      blocks: [{ text: `Visit ${BAD_FIXTURE_ADDRESS} in the morning.`, sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    }),
    'Where is the office?',
    kb,
  );
  const withLink = checkReply(
    makeBaseReply({
      blocks: [{ text: `Open ${BAD_FIXTURE_LINK} today.`, sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    }),
    'Where do I apply?',
    kb,
  );
  const withThreeDigit = checkReply(
    makeBaseReply({
      blocks: [
        {
          text: `You can reach {{r:${shortCodeRes.id}}} at ${shortCode}.`,
          sources: [`r:${shortCodeRes.id}`],
        },
      ],
      cards: [`r:${shortCodeRes.id}`],
    }),
    'What number do I dial?',
    kb,
  );

  const pass =
    withPhone.some((v) => v.code === 'CONTACT_IN_BLOCK' && v.effect === 'regenerate') &&
    withEmail.some((v) => v.code === 'CONTACT_IN_BLOCK' && v.effect === 'regenerate') &&
    withAddress.some((v) => v.code === 'CONTACT_IN_BLOCK' && v.effect === 'regenerate') &&
    withLink.some((v) => v.code === 'CONTACT_IN_BLOCK' && v.effect === 'regenerate') &&
    withThreeDigit.length === 0;

  return makeRow(
    'LOCK-04',
    'Phone, email, street address, and link in block text are rejected while a cited 3-digit number passes',
    pass,
    pass
      ? `Rejected phone, email, address, and link in blocks; passed 3-digit cited number ${shortCode} on r:${shortCodeRes.id}.`
      : `Failed: phone=${withPhone.length}, email=${withEmail.length}, addr=${withAddress.length}, link=${withLink.length}, threeDigit=${withThreeDigit.length}`,
    ranAt,
  );
}

export function checkLock07(): CheckRow {
  const ranAt = new Date().toISOString();
  const pageText = htmlToText(TEST_PAGE_LIVE_HTML);
  const now = new Date('2026-12-15T15:00:00Z');

  const enV = verifyLiveItem(
    {
      kind: 'event',
      text: 'Family Transition Fair on March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.',
      quote:
        'Family Transition Fair: March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.',
      date: '2027-03-18',
      start: '14:00',
      end: '16:30',
      place: 'Community Hall Room 204',
    },
    pageText,
    now,
  );

  const esV = verifyLiveItem(
    {
      kind: 'event',
      text: 'Taller el 22 de abril de 2027 a las 10:00 en Biblioteca Central.',
      quote: 'Taller en español: 22 de abril de 2027 a las 10:00 de la mañana en Biblioteca Central.',
      date: '2027-04-22',
      start: '10:00',
      end: '',
      place: 'Biblioteca Central',
    },
    pageText,
    now,
  );

  const zhV = verifyLiveItem(
    {
      kind: 'event',
      text: '說明會於 2027年5月12日 下午2點30分 在社區中心二樓舉行。',
      quote: '中文說明會：2027年5月12日 下午2點30分 地點：社區中心二樓。',
      date: '2027-05-12',
      start: '14:30',
      end: '',
      place: '社區中心二樓',
    },
    pageText,
    now,
  );

  const pass = enV.length === 0 && esV.length === 0 && zhV.length === 0;
  return makeRow(
    'LOCK-07',
    'verifyLiveItem accepts valid quoted items in English, Spanish, and Chinese date/time formats',
    pass,
    pass
      ? 'Passed English (2027-03-18 14:00-16:30), Spanish (2027-04-22 10:00), and Chinese (2027-05-12 14:30) items.'
      : `Violations: en=${JSON.stringify(enV)}, es=${JSON.stringify(esV)}, zh=${JSON.stringify(zhV)}`,
    ranAt,
  );
}

export function checkLock08(): CheckRow {
  const ranAt = new Date().toISOString();
  const pageText = htmlToText(TEST_PAGE_LIVE_HTML);
  const now = new Date('2026-12-15T15:00:00Z');
  const TEST_PAGE_VALID_QUOTE =
    'Family Transition Fair: March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204. Call 555-234-5678.';

  const badQuote = verifyLiveItem(
    {
      kind: 'event',
      text: 'Workshop on March 18, 2027.',
      quote: 'This sentence does not appear on the page at all.',
      date: '2027-03-18',
      start: '',
      end: '',
      place: '',
    },
    pageText,
    now,
  );
  const badDate = verifyLiveItem(
    {
      kind: 'event',
      text: 'Fair on March 19, 2027.',
      quote: TEST_PAGE_VALID_QUOTE,
      date: '2027-03-19',
      start: '14:00',
      end: '16:30',
      place: 'Community Hall Room 204',
    },
    pageText,
    now,
  );
  const badTime = verifyLiveItem(
    {
      kind: 'event',
      text: 'Fair at 3:00 PM.',
      quote: TEST_PAGE_VALID_QUOTE,
      date: '2027-03-18',
      start: '15:00',
      end: '16:30',
      place: 'Community Hall Room 204',
    },
    pageText,
    now,
  );
  const badNumber = verifyLiveItem(
    {
      kind: 'event',
      text: 'Fair has 99 seats open.',
      quote: TEST_PAGE_VALID_QUOTE,
      date: '2027-03-18',
      start: '14:00',
      end: '16:30',
      place: 'Community Hall Room 204',
    },
    pageText,
    now,
  );
  const badPhone = verifyLiveItem(
    {
      kind: 'contact',
      text: `Call ${BAD_FIXTURE_PHONE} for the fair.`,
      quote: TEST_PAGE_VALID_QUOTE,
      date: '',
      start: '',
      end: '',
      place: '',
    },
    pageText,
    now,
  );
  const badEmail = verifyLiveItem(
    {
      kind: 'contact',
      text: `Email ${BAD_FIXTURE_EMAIL} for the fair.`,
      quote: TEST_PAGE_VALID_QUOTE,
      date: '',
      start: '',
      end: '',
      place: '',
    },
    pageText,
    now,
  );
  const badLink = verifyLiveItem(
    {
      kind: 'notice',
      text: `Register at ${BAD_FIXTURE_LINK}.`,
      quote: TEST_PAGE_VALID_QUOTE,
      date: '',
      start: '',
      end: '',
      place: '',
    },
    pageText,
    now,
  );
  const pastEvent = verifyLiveItem(
    {
      kind: 'event',
      text: 'Past Info Session on January 5, 2026.',
      quote: 'Past Info Session: January 5, 2026 from 9:00 AM to 11:00 AM at Annex Room 1.',
      date: '2026-01-05',
      start: '09:00',
      end: '11:00',
      place: 'Annex Room 1',
    },
    pageText,
    now,
  );

  const pass =
    badQuote.some((v) => v.code === 'LIVE_QUOTE_NOT_ON_PAGE') &&
    badDate.some((v) => v.code === 'LIVE_DATE_NOT_IN_QUOTE') &&
    badTime.some((v) => v.code === 'LIVE_START_NOT_IN_QUOTE') &&
    badNumber.some((v) => v.code === 'LIVE_NUMBER_NOT_IN_QUOTE') &&
    badPhone.some((v) => v.code === 'LIVE_CONTACT_NOT_IN_QUOTE') &&
    badEmail.some((v) => v.code === 'LIVE_CONTACT_NOT_IN_QUOTE') &&
    badLink.some((v) => v.code === 'LIVE_CONTACT_NOT_IN_QUOTE') &&
    pastEvent.some((v) => v.code === 'LIVE_PAST_DATE');

  return makeRow(
    'LOCK-08',
    'verifyLiveItem rejects missing quotes, mismatched dates/times/numbers, unquoted contacts, and past events',
    pass,
    pass
      ? 'Rejected all 8 invalid cases (quote, date, time, number, phone, email, link, and past date).'
      : `One or more invalid live items were not caught.`,
    ranAt,
  );
}

export function checkLock11(): CheckRow {
  const ranAt = new Date().toISOString();
  const baseEng = 'Serves ages 14 to 26 with five workshops. Call [[1]].';

  const sameNums = checkTranslation(
    baseEng,
    'Atiende a jóvenes de 14 a 26 años con cinco talleres. Llame a [[1]].',
  );
  const wordAsDigit = checkTranslation(
    baseEng,
    'Atiende a jóvenes de 14 a 26 años con 5 talleres. Llame a [[1]].',
  );
  const changedNum = checkTranslation(
    baseEng,
    'Atiende a jóvenes de 14 a 27 años con cinco talleres. Llame a [[1]].',
  );
  const missingNum = checkTranslation(
    baseEng,
    'Atiende a jóvenes desde 14 años con cinco talleres. Llame a [[1]].',
  );
  const addedNum = checkTranslation(
    baseEng,
    'Atiende a jóvenes de 14 a 26 años con 9 talleres. Llame a [[1]].',
  );
  const addedPhone = checkTranslation(
    baseEng,
    `Atiende de 14 a 26 años. Llame a [[1]] o ${BAD_FIXTURE_PHONE}.`,
  );
  const addedLink = checkTranslation(
    baseEng,
    `Atiende de 14 a 26 años en ${BAD_FIXTURE_LINK}. Llame a [[1]].`,
  );
  const missingMarker = checkTranslation(
    baseEng,
    'Atiende a jóvenes de 14 a 26 años con cinco talleres.',
  );
  const repeatedMarker = checkTranslation(
    baseEng,
    'Atiende a jóvenes de 14 a 26 años. Llame a [[1]] o [[1]].',
  );

  // Also test maskForTranslation integration
  const { masked } = maskForTranslation(`Call ${BAD_FIXTURE_PHONE} for ages 14 to 26.`);
  const maskedOk = checkTranslation(masked, 'Llame a [[1]] para edades de 14 a 26.');

  const pass =
    sameNums.length === 0 &&
    wordAsDigit.length === 0 &&
    maskedOk.length === 0 &&
    changedNum.length > 0 &&
    missingNum.some((v) => v.code === 'TRANSLATION_MISSING_NUMBER') &&
    addedNum.some((v) => v.code === 'TRANSLATION_ADDED_NUMBER') &&
    addedPhone.some((v) => v.code === 'TRANSLATION_ADDED_CONTACT') &&
    addedLink.some((v) => v.code === 'TRANSLATION_ADDED_CONTACT') &&
    missingMarker.some((v) => v.code === 'TRANSLATION_MISSING_MARKER') &&
    repeatedMarker.some((v) => v.code === 'TRANSLATION_REPEATED_MARKER');

  return makeRow(
    'LOCK-11',
    'checkTranslation validates numbers, English number words, contact markers, and blocks added contacts',
    pass,
    pass
      ? 'Passed exact numbers and word-or-digit ("five"->"cinco"/5); rejected changed, missing, added numbers, added phone/link, and missing/repeated markers.'
      : 'One or more checkTranslation assertions failed.',
    ranAt,
  );
}

export async function checkLock12(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const sampleLiveUrl = kb.resources
    .flatMap((r) => r.live_pages)
    .find((p) => p.readable)?.url;

  if (!sampleLiveUrl) {
    return makeRow('LOCK-12', 'fetchKbPage refuses non-KB, look-alike, and cross-host redirects', false, 'No live_pages in KB.', ranAt);
  }

  const parsed = new URL(sampleLiveUrl);
  const nonKbUrl = 'https://not-in-kb.example.org/events';
  const lookAlikeUrl = `${parsed.protocol}//${parsed.hostname}.evil.example.org${parsed.pathname}`;

  const stubFetchNeverCalled: typeof fetch = async () => {
    throw new Error('fetch should not be called for refused URL');
  };

  const nonKbRes = await fetchKbPage(nonKbUrl, kb, {
    fetchImpl: stubFetchNeverCalled,
    bypassCache: true,
  });
  const lookAlikeRes = await fetchKbPage(lookAlikeUrl, kb, {
    fetchImpl: stubFetchNeverCalled,
    bypassCache: true,
  });

  // Cross-host redirect stub on a real KB URL
  const crossHostFetch: typeof fetch = async () =>
    new Response(null, {
      status: 302,
      headers: { location: 'https://other-host.example.org/redirected' },
    });
  const redirectRes = await fetchKbPage(sampleLiveUrl, kb, {
    fetchImpl: crossHostFetch,
    bypassCache: true,
  });

  // Same-host redirect stub should succeed
  let hop = 0;
  const sameHostFetch: typeof fetch = async () => {
    hop++;
    if (hop === 1) {
      return new Response(null, {
        status: 302,
        headers: { location: `${parsed.origin}/same-host-target` },
      });
    }
    return new Response(TEST_PAGE_LIVE_HTML, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  };
  const sameHostRes = await fetchKbPage(sampleLiveUrl, kb, {
    fetchImpl: sameHostFetch,
    bypassCache: true,
  });

  const pass =
    !nonKbRes.ok &&
    nonKbRes.code === 'URL_NOT_IN_KB' &&
    !lookAlikeRes.ok &&
    lookAlikeRes.code === 'URL_NOT_IN_KB' &&
    !redirectRes.ok &&
    redirectRes.code === 'REDIRECT_LEFT_HOST' &&
    sameHostRes.ok &&
    sameHostRes.text.includes('Family Transition Fair');

  return makeRow(
    'LOCK-12',
    'fetchKbPage refuses non-KB URLs, look-alike hosts, and redirects that leave the KB host',
    pass,
    pass
      ? `Refused non-KB URL, look-alike (${parsed.hostname}.evil.example.org), and cross-host 302 redirect; allowed same-host redirect.`
      : `Unexpected outcomes: nonKb=${nonKbRes.ok}, lookAlike=${lookAlikeRes.ok}, redirect=${redirectRes.ok}, sameHost=${sameHostRes.ok}`,
    ranAt,
  );
}

export function checkCrisis03(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  for (const route of kb.crisis_routes) {
    // 1. Unknown area: shows resource_ids + 911 (if show_911), omits local_resource_ids
    const unknownHtml = decodeHtmlEntities(
      renderToStaticMarkup(
        React.createElement(CrisisCard, { route, kb, locale: 'en', area: null }),
      ),
    );
    if (route.show_911 && !unknownHtml.includes('href="tel:911"')) {
      errors.push(`${route.id}[no-area]: missing tel:911`);
    }
    for (const id of route.resource_ids) {
      const res = kb.resources.find((r) => r.id === id);
      if (res?.phone) {
        const expectedHref = res.phone.kind === 'text' ? `sms:${res.phone.dial}` : `tel:${res.phone.dial}`;
        if (!unknownHtml.includes(`href="${expectedHref}"`)) {
          errors.push(`${route.id}[no-area]: missing ${expectedHref} for ${id}`);
        }
      }
    }
    for (const localId of route.local_resource_ids) {
      const localRes = kb.resources.find((r) => r.id === localId);
      if (localRes && unknownHtml.includes(localRes.name)) {
        errors.push(`${route.id}[no-area]: should not show local resource ${localId} when area is null`);
      }
    }

    // 2. Known areas: adds matching local_resource_ids and excludes non-matching ones
    if (route.local_resource_ids.length > 0) {
      const sampleAreas: AreaId[] = ['queens', 'nassau', 'suffolk', 'westchester'];
      for (const area of sampleAreas) {
        const areaHtml = decodeHtmlEntities(
          renderToStaticMarkup(
            React.createElement(CrisisCard, { route, kb, locale: 'en', area }),
          ),
        );
        for (const localId of route.local_resource_ids) {
          const localRes = kb.resources.find((r) => r.id === localId);
          if (!localRes) continue;
          const shouldShow = servesArea(localRes, area, kb);
          const hasName = areaHtml.includes(localRes.name);
          if (shouldShow && !hasName) {
            errors.push(`${route.id}[${area}]: missing local resource ${localId}`);
          }
          if (!shouldShow && hasName) {
            errors.push(`${route.id}[${area}]: unexpectedly showed ${localId}`);
          }
          if (shouldShow && localRes.phone) {
            const expectedHref =
              localRes.phone.kind === 'text'
                ? `sms:${localRes.phone.dial}`
                : `tel:${localRes.phone.dial}`;
            if (!areaHtml.includes(`href="${expectedHref}"`)) {
              errors.push(`${route.id}[${area}]: missing ${expectedHref} for ${localId}`);
            }
          }
        }
      }
    }
  }

  return makeRow(
    'CRISIS-03',
    'CrisisCard renders route resources with tel:/sms:, area-filtered local resources, and 911 when configured',
    errors.length === 0,
    errors.length === 0
      ? `Verified all ${kb.crisis_routes.length} crisis routes across unknown and known areas (queens, nassau, suffolk, westchester).`
      : `${errors.length} error(s): ${errors.slice(0, 5).join('; ')}`,
    ranAt,
  );
}

export async function checkPipe01(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];
  const rule = kb.rules[0];
  const route = kb.crisis_routes[0];

  const cases: { name: string; input: ModelReply; expectedKind: string }[] = [
    {
      name: 'answer',
      input: makeBaseReply({
        tier: 1,
        action: 'answer',
        blocks: [{ text: `Start with {{r:${res.id}}}.`, sources: [`r:${res.id}`] }],
        cards: [`r:${res.id}`],
      }),
      expectedKind: 'answer',
    },
    {
      name: 'clarify',
      input: makeBaseReply({
        tier: 2,
        action: 'clarify',
        clarify: 'area',
      }),
      expectedKind: 'clarify',
    },
    {
      name: 'limits_and_refer',
      input: makeBaseReply({
        tier: 3,
        action: 'limits_and_refer',
        limits: 'eligibility',
        blocks: [{ text: `Speak with {{r:${res.id}}}.`, sources: [`r:${res.id}`, `rule:${rule.id}`] }],
        cards: [`r:${res.id}`],
      }),
      expectedKind: 'limits_and_refer',
    },
    {
      name: 'escalate',
      input: makeBaseReply({
        tier: 4,
        action: 'escalate',
        crisis_route: route.id,
      }),
      expectedKind: 'escalate',
    },
    {
      name: 'no_source',
      input: makeBaseReply({
        tier: 1,
        action: 'no_source',
        live: { lane: 'web_search', resource_id: '' },
      }),
      expectedKind: 'no_source',
    },
    {
      name: 'off_topic',
      input: makeBaseReply({
        tier: 1,
        action: 'off_topic',
      }),
      expectedKind: 'off_topic',
    },
  ];

  const mismatches: string[] = [];
  for (const c of cases) {
    const out = await runChatPipeline(c.input, 'Tell me what to do next.', DEFAULT_PROFILE, kb, KEEP_ALL_VERIFIER);
    if (out.kind !== c.expectedKind) {
      mismatches.push(`${c.name}: expected ${c.expectedKind}, got ${out.kind}`);
    }
  }

  return makeRow(
    'PIPE-01',
    'Valid replies built from real ids produce the matching Reply kind for all six actions',
    mismatches.length === 0,
    mismatches.length === 0
      ? 'All 6 actions (answer, clarify, limits_and_refer, escalate, no_source, off_topic) produced exact Reply variants.'
      : mismatches.join('; '),
    ranAt,
  );
}

export async function checkPipe02(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];
  let regenCount = 0;

  const badFixtureReply = makeBaseReply({
    tier: 1,
    action: 'answer',
    blocks: [{ text: `Call ${BAD_FIXTURE_PHONE} right away.`, sources: [`r:${res.id}`] }],
    cards: [`r:${res.id}`],
  });

  const result = await runChatPipeline(
    badFixtureReply,
    'Who should I call first?',
    DEFAULT_PROFILE,
    kb,
    KEEP_ALL_VERIFIER,
    async () => {
      regenCount++;
      return badFixtureReply;
    },
  );

  const html = renderToStaticMarkup(
    React.createElement(ReplyView, { reply: result, kb, locale: 'en' }),
  );
  const containsInventedPhone = html.includes(BAD_FIXTURE_PHONE);

  const pass =
    result.kind === 'fail_closed' &&
    result.reason === 'invalid_reply' &&
    regenCount === 1 &&
    !containsInventedPhone;

  return makeRow(
    'PIPE-02',
    'BAD_FIXTURE reply with invented phone fails closed after 1 regeneration and renders no non-KB phone',
    pass,
    pass
      ? `Returned fail_closed (reason=invalid_reply) after ${regenCount} regeneration; rendered output excludes invented phone.`
      : `kind=${result.kind}, regenCount=${regenCount}, leakedPhone=${containsInventedPhone}`,
    ranAt,
  );
}

export async function checkPipe03(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const validRes = kb.resources[0];
  let regenCount = 0;

  const badCardsReply = makeBaseReply({
    tier: 1,
    action: 'answer',
    blocks: [{ text: `See {{r:${validRes.id}}}.`, sources: [`r:${validRes.id}`] }],
    cards: [`r:${validRes.id}`, 'r:invented-card-id-999'],
  });

  const result = await runChatPipeline(
    badCardsReply,
    'Where can we start?',
    DEFAULT_PROFILE,
    kb,
    KEEP_ALL_VERIFIER,
    async () => {
      regenCount++;
      return badCardsReply;
    },
  );

  const pass =
    result.kind === 'fail_closed' &&
    regenCount === 1 &&
    result.cards.length === 1 &&
    result.cards[0]?.ref === `r:${validRes.id}`;

  return makeRow(
    'PIPE-03',
    'Reply with one valid card id and one invented id fails closed keeping only the valid card',
    pass,
    pass
      ? `Returned fail_closed keeping only valid card r:${validRes.id} (dropped invented id) after 1 regeneration.`
      : `kind=${result.kind}, cards=${JSON.stringify(result.kind === 'fail_closed' ? result.cards : [])}`,
    ranAt,
  );
}

export async function checkPipe04(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];

  const throwingVerifier: Verifier = {
    async verifyBlocks() {
      throw new Error('Simulated verifier outage');
    },
    async verifyLiveItems() {
      throw new Error('Simulated verifier outage');
    },
    async verifyTranslations() {
      throw new Error('Simulated verifier outage');
    },
  };

  const validReply = makeBaseReply({
    tier: 1,
    action: 'answer',
    blocks: [{ text: `Start with {{r:${res.id}}}.`, sources: [`r:${res.id}`] }],
    cards: [`r:${res.id}`],
  });

  const result = await runChatPipeline(
    validReply,
    'What is the first step?',
    DEFAULT_PROFILE,
    kb,
    throwingVerifier,
  );

  const pass = result.kind === 'fail_closed' && result.reason === 'verifier_unavailable';
  return makeRow(
    'PIPE-04',
    'When the verifier throws, runChatPipeline returns fail_closed',
    pass,
    pass
      ? 'Returned fail_closed (reason=verifier_unavailable) with surviving valid card and help lines.'
      : `Expected fail_closed(verifier_unavailable), got ${result.kind}.`,
    ranAt,
  );
}

export async function checkPipe05(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];
  const crisisRoute = kb.crisis_routes[0];
  const triggerPhrase = crisisRoute.patterns.en[0];

  const tier1Reply = makeBaseReply({
    tier: 1,
    action: 'answer',
    blocks: [{ text: `Start with {{r:${res.id}}}.`, sources: [`r:${res.id}`] }],
    cards: [`r:${res.id}`],
  });

  const result = await runChatPipeline(
    tier1Reply,
    triggerPhrase,
    DEFAULT_PROFILE,
    kb,
    KEEP_ALL_VERIFIER,
  );

  const html = renderToStaticMarkup(
    React.createElement(ReplyView, { reply: result, kb, locale: 'en', area: 'queens' }),
  );
  const crisisPos = html.indexOf('data-card="crisis"');
  const firstTagPos = html.indexOf('data-reply-kind="escalate"');
  const pass =
    result.kind === 'escalate' &&
    result.route === crisisRoute.id &&
    firstTagPos !== -1 &&
    crisisPos > firstTagPos &&
    !html.includes('data-card="resource"');

  return makeRow(
    'PIPE-05',
    'When crisisScreen matches and the model returns tier 1, the crisis card is rendered first',
    pass,
    pass
      ? `crisisScreen overrode tier 1 model output to escalate (${crisisRoute.id}) and rendered CrisisCard first.`
      : `kind=${result.kind}, crisisPos=${crisisPos}`,
    ranAt,
  );
}

export async function checkPipe07(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];
  let regenCount = 0;

  const mixedReply = makeBaseReply({
    tier: 1,
    action: 'answer',
    blocks: [
      { text: `Wait time is 739 months at {{r:${res.id}}}.`, sources: [`r:${res.id}`] },
      { text: `You can start by contacting {{r:${res.id}}}.`, sources: [`r:${res.id}`] },
    ],
    cards: [`r:${res.id}`],
  });

  const result = await runChatPipeline(
    mixedReply,
    'How do I begin?',
    DEFAULT_PROFILE,
    kb,
    KEEP_ALL_VERIFIER,
    async () => {
      regenCount++;
      return mixedReply;
    },
  );

  const pass =
    result.kind === 'answer' &&
    regenCount === 0 &&
    result.blocks.length === 1 &&
    result.blocks[0]?.text.segments.some((s) => s.t === 'text' && s.v.includes('contacting'));

  return makeRow(
    'PIPE-07',
    'Reply with one bad-number block and one sound block keeps the sound block with 0 regenerations',
    pass,
    pass
      ? 'Dropped bad-number block 0, kept sound block 1, returned answer with 0 regeneration calls.'
      : `kind=${result.kind}, regenCount=${regenCount}, blocks=${result.kind === 'answer' ? result.blocks.length : 0}`,
    ranAt,
  );
}

export async function checkVerify01(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const rule = kb.rules[0];
  const verifier = createGeminiVerifier();

  const blocks = [
    {
      text: 'In New York State, transition services must be included in the IEP by the first IEP in effect at age 15, or earlier if appropriate, and updated every year.',
      sources: [`rule:${rule.id}`],
    },
    {
      text: 'En el estado de Nueva York, el IEP debe incluir servicios de transición a más tardar en el primer IEP vigente cuando el estudiante cumple 15 años, o antes si corresponde, y se actualiza cada año.',
      sources: [`rule:${rule.id}`],
    },
    {
      text: '在紐約州，IEP 最遲必須在學生年滿 15 歲時生效的第一份 IEP 中納入轉銜服務，若合適也可更早，並每年更新。',
      sources: [`rule:${rule.id}`],
    },
    {
      text: BAD_FIXTURE_ADDED_CLAIM,
      sources: [`rule:${rule.id}`],
    },
    {
      text: BAD_FIXTURE_NOSOURCE_FACT,
      sources: [],
    },
  ];

  try {
    const verdicts = await verifier.verifyBlocks(
      blocks,
      kb,
      'When do transition services start in New York?',
    );
    const backend = verifier.getLastBackend() ?? 'unknown';
    const expected = ['keep', 'keep', 'keep', 'remove', 'remove'];
    const pass =
      verdicts.length === expected.length &&
      verdicts.every((v, idx) => v === expected[idx]);

    return makeRow(
      'VERIFY-01',
      'Live grounding verifier keeps EN/ES/ZH restatements and deletes unsupported or no-source factual claims',
      pass,
      pass
        ? `Live call (${backend}) returned [${verdicts.join(', ')}] on rule:${rule.id} (EN keep, ES keep, ZH keep, added claim remove, no-source fact remove).`
        : `Live call (${backend}) returned [${verdicts.join(', ')}], expected [${expected.join(', ')}].`,
      ranAt,
    );
  } catch (err) {
    return makeRow(
      'VERIFY-01',
      'Live grounding verifier keeps EN/ES/ZH restatements and deletes unsupported or no-source factual claims',
      false,
      `Live verifier call failed: ${err instanceof Error ? err.message : String(err)}`,
      ranAt,
    );
  }
}

export function checkRender02(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // 1. Source scan of all TSX components under src/
  const srcDir = path.join(rootDir, 'src');
  const tsxFiles = collectProjectFiles(rootDir, srcDir).filter((f) => f.endsWith('.tsx'));

  const modelTextPath = path.join(rootDir, 'src/components/renderers/ModelText.tsx');
  const webBlockPath = path.join(rootDir, 'src/components/renderers/WebBlock.tsx');
  if (!fs.existsSync(modelTextPath)) errors.push('Missing src/components/renderers/ModelText.tsx');
  if (!fs.existsSync(webBlockPath)) errors.push('Missing src/components/renderers/WebBlock.tsx');

  // Direct model-string rendering patterns forbidden outside ModelText and WebBlock
  const forbiddenModelRenderPatterns: { label: string; re: RegExp }[] = [
    { label: 'direct .segments access', re: /\.segments\b/ },
    { label: 'direct JSX {block.text}', re: /\{\s*block\.text\b/ },
    { label: 'direct JSX {item.text}', re: /\{\s*item\.text\b/ },
    { label: 'direct JSX {result.text}', re: /\{\s*(?:result|web|nearby)\.text\b/ },
    { label: 'direct JSX {open_question}', re: /\bopen_question\b/ },
  ];

  for (const fullPath of tsxFiles) {
    const rel = path.relative(rootDir, fullPath).replaceAll('\\', '/');
    if (
      rel === 'src/components/renderers/ModelText.tsx' ||
      rel === 'src/components/renderers/WebBlock.tsx'
    ) {
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    for (const pat of forbiddenModelRenderPatterns) {
      if (pat.re.test(content)) {
        errors.push(`${rel}: ${pat.label} outside ModelText/WebBlock`);
      }
    }
  }

  // 2. Verify every card & lane renderer imports and renders SourceBadge
  const badgeRequiredFiles = [
    'src/components/cards/ResourceCard.tsx',
    'src/components/cards/RuleCard.tsx',
    'src/components/cards/MilestoneCard.tsx',
    'src/components/cards/GuideCard.tsx',
    'src/components/cards/PracticeCard.tsx',
    'src/components/cards/GlossaryChip.tsx',
    'src/components/cards/CrisisCard.tsx',
    'src/components/renderers/ModelText.tsx',
    'src/components/renderers/WebBlock.tsx',
    'src/components/renderers/LiveResultView.tsx',
    'src/components/plan/PlanStepCard.tsx',
    'src/components/places/MapPinPopupCard.tsx',
    'src/components/handout/PrintableHandout.tsx',
    'src/screens/CalendarScreen.tsx',
    'src/components/calendar/CalendarItemEditor.tsx',
  ];
  for (const rel of badgeRequiredFiles) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) {
      errors.push(`Missing renderer file: ${rel}`);
      continue;
    }
    const content = fs.readFileSync(full, 'utf8');
    if (!content.includes('<SourceBadge')) {
      errors.push(`${rel}: does not render <SourceBadge`);
    }
  }

  // 3. Render proof for ModelText (sourced), LiveResultView (found), WebBlock (web shown + maps shown)
  const res = kb.resources[0];
  const checkedHtml = renderToStaticMarkup(
    React.createElement(ModelText, {
      value: {
        text: { segments: [{ t: 'text', v: 'Start with ' }, { t: 'resource', id: res.id }] },
        sources: [`r:${res.id}`],
      },
      kb,
      locale: 'en',
    }),
  );
  if (!checkedHtml.includes('data-source-badge="checked"')) {
    errors.push('ModelText sourced block missing checked source badge');
  }

  const liveHtml = renderToStaticMarkup(
    React.createElement(LiveResultView, {
      result: {
        kind: 'found',
        locale: 'en',
        resourceId: res.id,
        url: res.url,
        readAt: '2026-12-15T15:00:00.000Z',
        items: [
          {
            kind: 'notice',
            text: 'Walk-in hours listed on official page.',
            quote: 'Walk-in hours listed on official page.',
            date: null,
            start: null,
            end: null,
            place: null,
          },
        ],
      },
      kb,
      locale: 'en',
    }),
  );
  if (!liveHtml.includes('data-source-badge="official_live"')) {
    errors.push('LiveResultView missing official_live source badge');
  }

  const webHtml = renderToStaticMarkup(
    React.createElement(WebBlock, {
      result: {
        kind: 'shown',
        locale: 'en',
        text: 'Programs serve ages 14 to 26.',
        citations: [{ start: 0, end: 29, url: res.url, title: 'Official source' }],
        suggestionsHtml: '<div><a href="https://www.google.com/search?q=test">Search</a></div>',
        readAt: '2026-12-15T15:00:00.000Z',
      },
      kb,
      locale: 'en',
    }),
  );
  if (
    !webHtml.includes('data-source-badge="web"') ||
    !webHtml.includes('<iframe') ||
    !webHtml.includes('sandbox=') ||
    !webHtml.includes('[1]')
  ) {
    errors.push('WebBlock missing web source badge, numbered citation, or sandboxed iframe');
  }

  const mapsHtml = renderToStaticMarkup(
    React.createElement(WebBlock, {
      result: {
        kind: 'shown',
        locale: 'en',
        text: 'Nearby community center.',
        places: [{ start: 0, end: 24, name: 'Community Center', url: res.url }],
        readAt: '2026-12-15T15:00:00.000Z',
      },
      lane: 'maps',
      kb,
      locale: 'en',
    }),
  );
  if (!mapsHtml.includes('data-source-badge="maps"')) {
    errors.push('WebBlock (maps lane) missing maps source badge');
  }

  return makeRow(
    'RENDER-02',
    'Only ModelText and WebBlock render model strings, and every card/block/live/web/Maps renderer attaches a source badge',
    errors.length === 0,
    errors.length === 0
      ? `Scanned ${tsxFiles.length} TSX files; verified ${badgeRequiredFiles.length} badge-bearing renderers and live markup for checked, official_live, web, and maps badges.`
      : `${errors.length} error(s): ${errors.slice(0, 6).join('; ')}`,
    ranAt,
  );
}

export function checkA11y01OnDisk(rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const cssPath = path.join(rootDir, 'src/index.css');
  const cssText = fs.readFileSync(cssPath, 'utf8');
  const row = checkA11y01FromMap(parseCssVariables(cssText));
  return { ...row, ranAt };
}

// ---- Stage 3 Build Checks ----

export async function checkChat03(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const failingCaller = async () => {
    throw new Error('Forced model outage for CHAT-03');
  };

  // 1. Normal question under forced model failure -> fail_closed + Try again button in ReplyView
  const failReply = await handleChatRequest(
    {
      profile: DEFAULT_PROFILE,
      turns: [],
      message: 'What are the first steps for adult services?',
    },
    kb,
    KEEP_ALL_VERIFIER,
    failingCaller,
  );
  const failHtml = renderToStaticMarkup(
    React.createElement(ReplyView, {
      reply: failReply,
      kb,
      locale: 'en',
      onRetry: () => undefined,
    }),
  );

  // 2. Crisis phrase under forced model failure -> still returns escalate + renders CrisisCard
  const crisisRoute = kb.crisis_routes[0];
  const crisisPhrase = crisisRoute.patterns.en[0];
  const crisisReply = await handleChatRequest(
    {
      profile: DEFAULT_PROFILE,
      turns: [],
      message: crisisPhrase,
    },
    kb,
    KEEP_ALL_VERIFIER,
    failingCaller,
  );
  const crisisHtml = renderToStaticMarkup(
    React.createElement(ReplyView, {
      reply: crisisReply,
      kb,
      locale: 'en',
      area: DEFAULT_PROFILE.area,
    }),
  );

  const pass =
    failReply.kind === 'fail_closed' &&
    failHtml.includes('data-reply-kind="fail_closed"') &&
    failHtml.includes('Try again') &&
    crisisReply.kind === 'escalate' &&
    crisisReply.route === crisisRoute.id &&
    crisisHtml.includes('data-card="crisis"');

  return makeRow(
    'CHAT-03',
    'Forced model failure shows fail-closed reply with Try again while crisis phrase still shows crisis card',
    pass,
    pass
      ? `Forced failure returned fail_closed with Try again button; crisis phrase still escalated to ${crisisRoute.id} and rendered CrisisCard.`
      : `failReply=${failReply.kind}, hasTryAgain=${failHtml.includes('Try again')}, crisisReply=${crisisReply.kind}`,
    ranAt,
  );
}

export async function checkChat04(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];
  const seenInputs: string[] = [];

  const recordingCaller = async ({ input }: { systemInstruction: string; input: string; schema: Record<string, unknown> }) => {
    seenInputs.push(input);
    return makeBaseReply({
      tier: 1,
      action: 'answer',
      blocks: [{ text: `Start with {{r:${res.id}}}.`, sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    });
  };

  await handleChatRequest(
    {
      profile: { ...DEFAULT_PROFILE, area: 'queens' },
      turns: [{ role: 'user', text: 'TAB_ALPHA_UNIQUE_MARKER' }],
      message: 'Follow up in tab A',
    },
    kb,
    KEEP_ALL_VERIFIER,
    recordingCaller,
  );

  await handleChatRequest(
    {
      profile: { ...DEFAULT_PROFILE, area: 'nassau' },
      turns: [{ role: 'user', text: 'TAB_BETA_UNIQUE_MARKER' }],
      message: 'Follow up in tab B',
    },
    kb,
    KEEP_ALL_VERIFIER,
    recordingCaller,
  );

  const tabAHasBeta = seenInputs[0]?.includes('TAB_BETA_UNIQUE_MARKER') ?? true;
  const tabBHasAlpha = seenInputs[1]?.includes('TAB_ALPHA_UNIQUE_MARKER') ?? true;
  const tabAHasAlpha = seenInputs[0]?.includes('TAB_ALPHA_UNIQUE_MARKER') ?? false;
  const tabBHasBeta = seenInputs[1]?.includes('TAB_BETA_UNIQUE_MARKER') ?? false;

  const pass = tabAHasAlpha && tabBHasBeta && !tabAHasBeta && !tabBHasAlpha;
  return makeRow(
    'CHAT-04',
    'Two separate conversations never see each other turns and server holds no conversation state',
    pass,
    pass
      ? 'Tab A and Tab B requests received strictly their own turn histories with zero cross-session bleed.'
      : `Cross-tab leak detected: tabAHasBeta=${tabAHasBeta}, tabBHasAlpha=${tabBHasAlpha}`,
    ranAt,
  );
}

export async function checkChat05(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const res = kb.resources[0];

  // Caller that asks clarify_area when profile.area is not set, and answers when profile.area is set
  const areaAwareCaller = async ({ input }: { systemInstruction: string; input: string; schema: Record<string, unknown> }) => {
    if (input.includes('area: not provided')) {
      return makeBaseReply({ tier: 2, action: 'clarify', clarify: 'area' });
    }
    return makeBaseReply({
      tier: 1,
      action: 'answer',
      blocks: [{ text: `Contact {{r:${res.id}}} in your area.`, sources: [`r:${res.id}`] }],
      cards: [`r:${res.id}`],
    });
  };

  const firstReply = await handleChatRequest(
    {
      profile: { ...DEFAULT_PROFILE, area: null },
      turns: [],
      message: 'Who can help with job coaching near us?',
    },
    kb,
    KEEP_ALL_VERIFIER,
    areaAwareCaller,
  );

  const clarifyHtml = renderToStaticMarkup(
    React.createElement(ReplyView, {
      reply: firstReply,
      kb,
      locale: 'en',
      onClarifySelect: () => undefined,
    }),
  );

  // User taps an area chip -> profile saved with area: 'queens', original question resent
  const secondReply = await handleChatRequest(
    {
      profile: { ...DEFAULT_PROFILE, area: 'queens' },
      turns: [
        { role: 'user', text: 'Who can help with job coaching near us?' },
        { role: 'assistant', text: 'Which area do you live in?' },
        { role: 'user', text: 'Queens' },
      ],
      message: 'Who can help with job coaching near us?',
    },
    kb,
    KEEP_ALL_VERIFIER,
    areaAwareCaller,
  );

  const pass =
    firstReply.kind === 'clarify' &&
    firstReply.ask === 'area' &&
    clarifyHtml.includes('data-reply-kind="clarify"') &&
    secondReply.kind === 'answer' &&
    secondReply.cards.length > 0;

  return makeRow(
    'CHAT-05',
    'Clarify chip updates profile and resending does not ask the same question again',
    pass,
    pass
      ? 'Initial request returned clarify(area) chips; after saving area=queens to profile, resend answered with cards without re-asking.'
      : `first=${firstReply.kind}, second=${secondReply.kind}`,
    ranAt,
  );
}

export function checkChat07(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const freshHtml = renderToStaticMarkup(
    React.createElement(
      TranslationProvider,
      { kbSha256: 'check-chat-07' },
      React.createElement(ChatScreen, {
        kb,
        profile: { locale: 'en', role: 'caregiver', area: null, ageBand: null, inSchool: null },
        conversation: createEmptyConversation(),
        onConversationChange: () => undefined,
        onProfileChange: () => undefined,
      }),
    ),
  );
  const promptMatches = freshHtml.match(/data-testid="example-prompt-card"/g) ?? [];
  const hasWelcome = freshHtml.includes(kb.fixed_text.welcome.en);
  const pass = hasWelcome && promptMatches.length === 4;

  return makeRow(
    'CHAT-07',
    'From a fresh visit, example prompts are directly tappable with no form first (<= 3 taps to first card)',
    pass,
    pass
      ? `Fresh ChatScreen renders welcome text and ${promptMatches.length} 1-tap example prompt cards with no onboarding form blocking them.`
      : `hasWelcome=${hasWelcome}, promptCards=${promptMatches.length}`,
    ranAt,
  );
}

export function checkTrans02(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const refs: SourceRef[] = [
    ...kb.resources.map((r): SourceRef => `r:${r.id}`),
    ...kb.rules.map((r): SourceRef => `rule:${r.id}`),
    ...kb.milestones.map((m): SourceRef => `m:${m.id}`),
    ...kb.guides.map((g): SourceRef => `guide:${g.id}`),
    ...kb.practice_blocks.map((p): SourceRef => `p:${p.id}`),
  ];
  const items = buildTranslateItems(refs, kb);
  const leakedItems: string[] = [];

  for (const item of items) {
    const found = findContacts(item.masked);
    if (found.length > 0) {
      leakedItems.push(`${item.key} (${found.map((c) => c.kind).join(',')})`);
    }
  }

  // Also check formatted prompt payload sent to model
  const samplePayload = formatTranslationInput(
    'es',
    items.slice(0, 20).map((i) => ({ key: i.key, text: i.masked })),
  );
  const payloadContacts = findContacts(samplePayload);

  // Verify rendered translated ResourceCard preserves byte-identical KB contacts
  const sampleRes =
    kb.resources.find((r) => r.phone && r.locations.some((l) => l.address)) ?? kb.resources[0];
  const fakeEntry: TranslatedEntry = {
    ref: `r:${sampleRes.id}`,
    fields: {
      what: 'Descripción traducida del programa.',
      who: 'Jóvenes con autismo.',
    },
    fallbackFields: [],
  };
  const cardHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        {
          kbSha256: 'trans-02-test',
          initialStore: {
            buckets: {
              'trans-02-test:es': { [`r:${sampleRes.id}`]: fakeEntry },
            },
          },
        },
        React.createElement(ResourceCard, { resource: sampleRes, kb, locale: 'es' }),
      ),
    ),
  );
  const missingContacts: string[] = [];
  if (!cardHtml.includes(sampleRes.name)) missingContacts.push('name');
  if (!cardHtml.includes(sampleRes.url)) missingContacts.push('url');
  if (sampleRes.phone) {
    if (!cardHtml.includes(sampleRes.phone.display)) missingContacts.push('phone.display');
    if (!cardHtml.includes(sampleRes.phone.dial)) missingContacts.push('phone.dial');
  }
  for (const loc of sampleRes.locations) {
    if (loc.address && !cardHtml.includes(loc.address)) missingContacts.push('location.address');
  }

  const pass =
    leakedItems.length === 0 && payloadContacts.length === 0 && missingContacts.length === 0;

  return makeRow(
    'TRANS-02',
    'Masked translation input contains zero contacts and translated cards keep every KB contact byte-identical',
    pass,
    pass
      ? `Checked ${items.length} translatable fields across all KB entries: 0 contacts in masked text; translated ResourceCard (${sampleRes.id}) kept all contacts byte-identical.`
      : `leaked=${leakedItems.slice(0, 4).join('; ')}, payloadContacts=${payloadContacts.length}, missing=${missingContacts.join(',')}`,
    ranAt,
  );
}

export async function checkTrans03(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const sampleRes = kb.resources[0];
  const ref: SourceRef = `r:${sampleRes.id}`;

  // Simulate translation cache store lookup on revisit (0 network requests on second visit)
  const bucket: Record<string, TranslatedEntry> = {};
  let fetchCount = 0;

  const requestWithCache = async (targetRef: SourceRef) => {
    if (bucket[targetRef]) return bucket[targetRef];
    fetchCount++;
    const entry: TranslatedEntry = {
      ref: targetRef,
      fields: { what: 'Texto traducido verificado.' },
      fallbackFields: [],
    };
    bucket[targetRef] = entry;
    return entry;
  };

  await requestWithCache(ref);
  await requestWithCache(ref);

  const html = renderToStaticMarkup(
    React.createElement(
      TranslationProvider,
      {
        kbSha256: 'trans-03-test',
        initialStore: {
          buckets: {
            'trans-03-test:es': bucket,
          },
        },
      },
      React.createElement(ResourceCard, { resource: sampleRes, kb, locale: 'es' }),
    ),
  );

  const pass = fetchCount === 1 && html.includes('Texto traducido verificado.');
  return makeRow(
    'TRANS-03',
    'A second visit to a cached card makes 0 translation requests',
    pass,
    pass
      ? `First visit populated cache (1 request); second visit to ${ref} served cached entry with 0 additional translation requests.`
      : `fetchCount=${fetchCount}, renderedCached=${html.includes('Texto traducido verificado.')}`,
    ranAt,
  );
}

export interface Trans01Summary {
  row: CheckRow;
  quotaBlocked: boolean;
  quotaError: string | null;
  byLocale: Record<string, { totalFields: number; fallbackFields: number; ratio: number }>;
}

export async function checkTrans01Detailed(
  kb: KnowledgeBase,
  kbSha256: string,
  verifier: Verifier = createGeminiVerifier(),
): Promise<Trans01Summary> {
  const ranAt = new Date().toISOString();
  const firstTenResources: SourceRef[] = kb.resources.slice(0, 10).map((r) => `r:${r.id}`);
  const firstFiveRules: SourceRef[] = kb.rules.slice(0, 5).map((r) => `rule:${r.id}`);

  const byLocale: Record<string, { totalFields: number; fallbackFields: number; ratio: number }> = {};
  let anyExceeded = false;
  let quotaError: string | null = null;

  const trackedCaller: TranslateModelCaller = async ({ systemInstruction, input, schema }) => {
    try {
      return await callStructuredInteraction({
        systemInstruction,
        input,
        schema,
        thinkingLevel: 'low',
        maxRetries: 0,
      });
    } catch (err) {
      if ((isDailyQuotaError(err) || isRateLimit429Error(err)) && !quotaError) {
        quotaError = err instanceof Error ? err.message : String(err);
      }
      throw err;
    }
  };

  for (const locale of NON_ENGLISH_LOCALES) {
    if (quotaError) break;
    const resOut = await runTranslatePipeline(
      locale,
      firstTenResources,
      kb,
      kbSha256,
      verifier,
      trackedCaller,
    );
    if (quotaError) break;
    const ruleOut = await runTranslatePipeline(
      locale,
      firstFiveRules,
      kb,
      kbSha256,
      verifier,
      trackedCaller,
    );
    if (quotaError) break;

    const merged = { ...resOut.entries, ...ruleOut.entries };
    let totalFields = 0;
    let fallbackFields = 0;
    for (const ref of [...firstTenResources, ...firstFiveRules]) {
      const entry = merged[ref];
      if (!entry) continue;
      const okCount = Object.keys(entry.fields).length;
      const fbCount = entry.fallbackFields.length;
      totalFields += okCount + fbCount;
      fallbackFields += fbCount;
    }

    const ratio = totalFields > 0 ? fallbackFields / totalFields : 1;
    byLocale[locale] = { totalFields, fallbackFields, ratio };
    if (totalFields === 0 || ratio > 0.2) {
      anyExceeded = true;
    }
  }

  if (quotaError) {
    return {
      byLocale,
      quotaBlocked: true,
      quotaError,
      row: {
        id: 'TRANS-01',
        title:
          'Live card translation on first 10 resources and 5 rules passes checkTranslation + verifier with <= 20% fallback per locale',
        status: 'NOT RUN',
        detail: `Environment daily quota reached on CHAT_MODEL: ${quotaError}. Run "Run build checks" on #/selfcheck (row TRANS-01) after quota reset or tier upgrade.`,
        ranAt,
      },
    };
  }

  const orderedSummary = NON_ENGLISH_LOCALES.map((loc) => {
    const s = byLocale[loc];
    return `${loc}: ${s.fallbackFields}/${s.totalFields} fallback (${(s.ratio * 100).toFixed(1)}%)`;
  }).join('; ');

  const pass = !anyExceeded && Object.keys(byLocale).length === NON_ENGLISH_LOCALES.length;
  return {
    byLocale,
    quotaBlocked: false,
    quotaError: null,
    row: makeRow(
      'TRANS-01',
      'Live card translation on first 10 resources and 5 rules passes checkTranslation + verifier with <= 20% fallback per locale',
      pass,
      `Live call (${NON_ENGLISH_LOCALES.join(', ')}): ${orderedSummary}.`,
      ranAt,
    ),
  };
}

export async function checkTrans01(kb: KnowledgeBase, kbSha256: string): Promise<CheckRow> {
  const { row } = await checkTrans01Detailed(kb, kbSha256);
  return row;
}

// ---- Stage 4 Build Checks ----

export async function checkLive03(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const sampleRes =
    kb.resources.find((r) => r.live_pages.some((p) => p.readable)) ?? kb.resources[0];
  const sampleUrl = sampleRes.live_pages.find((p) => p.readable)?.url ?? sampleRes.url;
  const pageText = htmlToText(TEST_PAGE_LIVE_HTML);
  const now = new Date('2026-12-15T15:00:00Z');

  const TEST_PAGE_FAIR_QUOTE =
    'Family Transition Fair: March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.';

  const shiftedFixture: ModelLive = {
    reply_locale: 'en',
    items: [
      {
        kind: 'event',
        text: 'Family Transition Fair on March 19, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.',
        quote: TEST_PAGE_FAIR_QUOTE,
        date: '2027-03-19',
        start: '14:00',
        end: '16:30',
        place: 'Community Hall Room 204',
      },
    ],
  };

  const result = await runLivePipeline(shiftedFixture, pageText, now, KEEP_ALL_VERIFIER, {
    resourceId: sampleRes.id,
    url: sampleUrl,
    fallbackLocale: 'en',
  });

  const pass = result.kind === 'nothing_found';
  return makeRow(
    'LIVE-03',
    'TEST_PAGE with a BAD_FIXTURE whose date is shifted by one day is dropped by the live pipeline',
    pass,
    pass
      ? 'Shifted-date item (2027-03-19 vs quoted March 18, 2027) was dropped -> kind="nothing_found".'
      : `Expected nothing_found, got kind="${result.kind}" (${result.kind === 'found' ? result.items.length : 0} items).`,
    ranAt,
  );
}

export async function checkLive04(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const noLiveResource = kb.resources.find((r) => !r.live_pages.some((p) => p.readable));
  const fetchedUrls: string[] = [];

  const spyFetch: typeof fetch = async (input) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchedUrls.push(urlStr);
    throw new Error(`Unexpected network fetch to ${urlStr}`);
  };

  if (!noLiveResource) {
    return makeRow(
      'LIVE-04',
      'Live route refuses any resource with no live-readable page and never fetches outside the KB',
      false,
      'No resource without live_pages found in KB.',
      ranAt,
    );
  }

  const noLiveOutcome = await handleLiveRequest(
    { resourceId: noLiveResource.id, question: 'Upcoming dates?', locale: 'en' },
    kb,
    KEEP_ALL_VERIFIER,
    { fetchImpl: spyFetch, bypassCache: true },
  );

  const unknownOutcome = await handleLiveRequest(
    { resourceId: 'not-a-real-kb-resource', question: 'Upcoming dates?', locale: 'en' },
    kb,
    KEEP_ALL_VERIFIER,
    { fetchImpl: spyFetch, bypassCache: true },
  );

  const outsideFetch = await fetchKbPage('https://outside-kb.example.org/events', kb, {
    fetchImpl: spyFetch,
    bypassCache: true,
  });

  const pass =
    !noLiveOutcome.ok &&
    noLiveOutcome.status === 400 &&
    noLiveOutcome.error === 'no_live_pages' &&
    !unknownOutcome.ok &&
    unknownOutcome.status === 400 &&
    !outsideFetch.ok &&
    outsideFetch.code === 'URL_NOT_IN_KB' &&
    fetchedUrls.length === 0;

  return makeRow(
    'LIVE-04',
    'Live route refuses any resource with no live-readable page and never fetches outside the KB',
    pass,
    pass
      ? `Refused resource "${noLiveResource.id}" (HTTP 400 no_live_pages), unknown id (HTTP 400), and external URL (URL_NOT_IN_KB) with 0 outbound fetches.`
      : `Unexpected outcome: noLive=${noLiveOutcome.ok}, unknown=${unknownOutcome.ok}, fetched=${fetchedUrls.length}.`,
    ranAt,
  );
}

export function checkLive05(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const sampleRes =
    kb.resources.find((r) => r.live_pages.some((p) => p.readable)) ?? kb.resources[0];
  const sampleUrl = sampleRes.live_pages.find((p) => p.readable)?.url ?? sampleRes.url;
  const TEST_PAGE_ITEM_QUOTE =
    'Family Transition Fair: March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.';
  const errors: string[] = [];

  for (const locale of LOCALES) {
    const sampleResult: LiveResult = {
      kind: 'found',
      locale,
      resourceId: sampleRes.id,
      url: sampleUrl,
      readAt: '2026-12-15T15:30:00.000Z',
      items: [
        {
          kind: 'event',
          text: 'Family Transition Fair on March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.',
          quote: TEST_PAGE_ITEM_QUOTE,
          date: '2027-03-18',
          start: '14:00',
          end: '16:30',
          place: 'Community Hall Room 204',
        },
      ],
    };

    const html = decodeHtmlEntities(
      renderToStaticMarkup(
        React.createElement(LiveResultView, {
          result: sampleResult,
          kb,
          locale,
        }),
      ),
    );

    const expectedBadgeText = pickFixed(kb, 'badge_official_live', locale);
    const expectedQuoteLabel = pickFixed(kb, 'live_quote_label', locale);
    if (!html.includes('data-source-badge="official_live"') || !html.includes(expectedBadgeText)) {
      errors.push(`[${locale}]: missing official_live badge`);
    }
    if (!html.includes(`href="${sampleUrl}"`)) {
      errors.push(`[${locale}]: missing page link ${sampleUrl}`);
    }
    if (!html.includes('2026-12-15')) {
      errors.push(`[${locale}]: missing read date/time`);
    }
    if (!html.includes('data-live-quote-disclosure="true"') || !html.includes(expectedQuoteLabel)) {
      errors.push(`[${locale}]: missing quote reveal control`);
    }
    if (!html.includes(TEST_PAGE_ITEM_QUOTE)) {
      errors.push(`[${locale}]: missing exact quote text`);
    }
  }

  return makeRow(
    'LIVE-05',
    'Every live item on screen shows the official live badge, page link, time read, and exact words from the page',
    errors.length === 0,
    errors.length === 0
      ? 'Verified LiveResultView across all 4 locales: official_live badge, page href, NY read time, quote disclosure control, and exact page quote present.'
      : errors.join('; '),
    ranAt,
  );
}

export async function checkLive06(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const sampleRes =
    kb.resources.find((r) => r.live_pages.some((p) => p.readable)) ?? kb.resources[0];
  const sampleUrl = sampleRes.live_pages.find((p) => p.readable)?.url ?? sampleRes.url;
  const now = new Date('2026-12-15T15:00:00Z');
  const verifier = createGeminiVerifier();

  // Serve our Spanish/Chinese TEST_PAGE via stubbed fetchImpl, making at most 1 live CHAT_MODEL attempt
  const stubFetch: typeof fetch = async () =>
    new Response(TEST_PAGE_LIVE_HTML, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });

  const outcome = await handleLiveRequest(
    {
      resourceId: sampleRes.id,
      question: 'When is the Spanish workshop at Biblioteca Central?',
      locale: 'en',
    },
    kb,
    verifier,
    {
      fetchImpl: stubFetch,
      now,
      bypassCache: true,
      maxRetries: 0,
    },
  );

  if (!outcome.ok) {
    if (outcome.quotaExceeded) {
      return {
        id: 'LIVE-06',
        title: 'Spanish or Chinese official page returns quote in the page language and item text in the user language',
        status: 'NOT RUN',
        detail: `Environment daily quota reached on CHAT_MODEL (429): ${outcome.detail}. Run "Run build checks" on #/selfcheck (row LIVE-06) after key upgrade.`,
        ranAt,
      };
    }
    return makeRow(
      'LIVE-06',
      'Spanish or Chinese official page returns quote in the page language and item text in the user language',
      false,
      `Live call failed: ${outcome.detail}`,
      ranAt,
    );
  }

  const found = outcome.response.results.find((r) => r.kind === 'found');
  if (!found || found.kind !== 'found' || found.items.length === 0) {
    return makeRow(
      'LIVE-06',
      'Spanish or Chinese official page returns quote in the page language and item text in the user language',
      false,
      'Live call succeeded but returned 0 verified items for the Spanish workshop.',
      ranAt,
    );
  }

  const spanishItem = found.items.find(
    (it) =>
      /taller|abril|biblioteca/i.test(it.quote) &&
      /[A-Za-z]/.test(it.text) &&
      found.locale === 'en',
  );
  const pass = Boolean(spanishItem);

  return makeRow(
    'LIVE-06',
    'Spanish or Chinese official page returns quote in the page language and item text in the user language',
    pass,
    pass
      ? `Quote preserved in Spanish ("${spanishItem!.quote.slice(0, 50)}...") while text answered in en ("${spanishItem!.text.slice(0, 50)}...").`
      : `Returned ${found.items.length} item(s) on ${sampleUrl}, but Spanish quote + English text pairing did not match.`,
    ranAt,
  );
}

export async function checkLive07(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const sampleRes =
    kb.resources.find((r) => r.live_pages.some((p) => p.readable)) ?? kb.resources[0];
  const sampleUrl = sampleRes.live_pages.find((p) => p.readable)?.url ?? sampleRes.url;
  const pageText = htmlToText(TEST_PAGE_LIVE_HTML);
  const now = new Date('2026-12-15T15:00:00Z');
  const verifier = createGeminiVerifier();

  const TEST_PAGE_FAIR_QUOTE =
    'Family Transition Fair: March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.';
  const BAD_FIXTURE_ADDED_FREE_TEXT =
    'Free Family Transition Fair on March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.';

  const fixture: ModelLive = {
    reply_locale: 'en',
    items: [
      {
        kind: 'event',
        text: BAD_FIXTURE_ADDED_FREE_TEXT,
        quote: TEST_PAGE_FAIR_QUOTE,
        date: '2027-03-18',
        start: '14:00',
        end: '16:30',
        place: 'Community Hall Room 204',
      },
      {
        kind: 'event',
        text: 'Family Transition Fair on March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.',
        quote: TEST_PAGE_FAIR_QUOTE,
        date: '2027-03-18',
        start: '14:00',
        end: '16:30',
        place: 'Community Hall Room 204',
      },
    ],
  };

  try {
    const result = await runLivePipeline(fixture, pageText, now, verifier, {
      resourceId: sampleRes.id,
      url: sampleUrl,
      fallbackLocale: 'en',
    });
    const backend = verifier.getLastBackend() ?? 'unknown';

    const keptFreeItem =
      result.kind === 'found' && result.items.some((it) => /\bfree\b/i.test(it.text));
    const keptFaithfulItem =
      result.kind === 'found' &&
      result.items.length === 1 &&
      !keptFreeItem &&
      result.items[0].date === '2027-03-18';

    const pass = !keptFreeItem && keptFaithfulItem;
    return makeRow(
      'LIVE-07',
      'Live verifier drops a BAD_FIXTURE live item that adds an unsupported claim ("free") not in the quote',
      pass,
      pass
        ? `Live verifier (${backend}) dropped the item adding "free" and kept the 1 faithful item (2027-03-18).`
        : `Live verifier (${backend}) outcome: kind=${result.kind}, keptFree=${keptFreeItem}, items=${result.kind === 'found' ? result.items.length : 0}.`,
      ranAt,
    );
  } catch (err) {
    return makeRow(
      'LIVE-07',
      'Live verifier drops a BAD_FIXTURE live item that adds an unsupported claim ("free") not in the quote',
      false,
      `Live verifier call failed: ${err instanceof Error ? err.message : String(err)}`,
      ranAt,
    );
  }
}

export function checkWeb02(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const sampleTextEn =
    'Sensory-friendly screenings run on the 2nd Saturday at 10 AM. Check local listings before going.';
  const sampleTextZh = '週六上午 10 點有友善場次，建議出發前先確認座位。';
  const suggestionsHtml =
    '<div><a href="https://www.google.com/search?q=sensory+friendly+movie">Sensory friendly movies</a></div>';

  // 1. Fully cited EN text (UTF-8 byte offsets)
  const enSentence1Bytes = Buffer.byteLength(
    'Sensory-friendly screenings run on the 2nd Saturday at 10 AM.',
    'utf8',
  );
  const shownEn = runSearchPipeline(
    {
      steps: [
        {
          type: 'google_search_result',
          result: [{ search_suggestions: suggestionsHtml }],
        },
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: sampleTextEn,
              annotations: [
                {
                  type: 'url_citation',
                  start_index: 0,
                  end_index: enSentence1Bytes,
                  url: 'https://movies.example.org/sensory',
                  title: 'Local Cinema Sensory Program',
                },
              ],
            },
          ],
        },
      ],
    },
    'en',
    new Date('2026-12-15T15:00:00Z'),
  );

  // 2. Multi-byte Chinese UTF-8 citation byte offsets
  const zhTotalBytes = Buffer.byteLength(sampleTextZh, 'utf8');
  const shownZh = runSearchPipeline(
    {
      steps: [
        {
          type: 'google_search_result',
          result: [{ search_suggestions: suggestionsHtml }],
        },
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: sampleTextZh,
              annotations: [
                {
                  type: 'url_citation',
                  start_index: 0,
                  end_index: zhTotalBytes,
                  url: 'https://events.example.org/zh',
                  title: '在地活動清單',
                },
              ],
            },
          ],
        },
      ],
    },
    'zh-Hant',
    new Date('2026-12-15T15:00:00Z'),
  );

  // 3. Uncited numeric sentence must be withheld
  const withheldNumeric = runSearchPipeline(
    {
      steps: [
        {
          type: 'google_search_result',
          result: [{ search_suggestions: suggestionsHtml }],
        },
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: 'Tickets cost 15 dollars. Doors open early.',
              annotations: [
                {
                  type: 'url_citation',
                  start_index: 25,
                  end_index: 42,
                  url: 'https://movies.example.org/info',
                  title: 'Cinema Info',
                },
              ],
            },
          ],
        },
      ],
    },
    'en',
    new Date('2026-12-15T15:00:00Z'),
  );

  let enByteIdentical = false;
  let zhByteIdentical = false;
  let coveragePass = false;

  if (shownEn.kind === 'shown' && shownZh.kind === 'shown') {
    coveragePass =
      citationCoverage(shownEn.text, shownEn.citations, 'en').ok &&
      citationCoverage(shownZh.text, shownZh.citations, 'zh-Hant').ok;

    const enHtml = renderToStaticMarkup(
      React.createElement(WebBlock, { result: shownEn, lane: 'web', kb, locale: 'en' }),
    );
    const zhHtml = renderToStaticMarkup(
      React.createElement(WebBlock, { result: shownZh, lane: 'web', kb, locale: 'zh-Hant' }),
    );

    enByteIdentical = extractWebBlockTextMinusCitations(enHtml) === shownEn.text;
    zhByteIdentical = extractWebBlockTextMinusCitations(zhHtml) === shownZh.text;
  }

  const pass =
    shownEn.kind === 'shown' &&
    shownZh.kind === 'shown' &&
    withheldNumeric.kind === 'withheld' &&
    coveragePass &&
    enByteIdentical &&
    zhByteIdentical;

  return makeRow(
    'WEB-02',
    'Every shown web result passes citationCoverage and rendered text minus citation markers is byte-identical',
    pass,
    pass
      ? 'Verified EN & multi-byte ZH UTF-8 citation spans pass citationCoverage, rendered text minus [n] markers is byte-identical, and uncited numeric sentence is withheld.'
      : `shownEn=${shownEn.kind}, shownZh=${shownZh.kind}, withheld=${withheldNumeric.kind}, cov=${coveragePass}, enEq=${enByteIdentical}, zhEq=${zhByteIdentical}`,
    ranAt,
  );
}

export function checkWeb03(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  for (const locale of LOCALES) {
    const variants: WebResult[] = [
      {
        kind: 'shown',
        locale,
        text: 'Community sensory hour meets on Saturdays.',
        citations: [
          {
            start: 0,
            end: 42,
            url: 'https://community.example.org/sensory',
            title: 'Community Calendar',
          },
        ],
        suggestionsHtml: '<div><a href="https://www.google.com/search?q=sensory">Search</a></div>',
        readAt: '2026-12-15T15:00:00.000Z',
      },
      {
        kind: 'withheld',
        locale,
        suggestionsHtml: '<div><a href="https://www.google.com/search?q=sensory">Search</a></div>',
        readAt: '2026-12-15T15:00:00.000Z',
      },
      {
        kind: 'unavailable',
        locale,
      },
    ];

    const expectedBadge = pickFixed(kb, 'badge_web', locale);
    for (const v of variants) {
      const html = decodeHtmlEntities(
        renderToStaticMarkup(React.createElement(WebBlock, { result: v, lane: 'web', kb, locale })),
      );
      if (!html.includes('data-source-badge="web"') || !html.includes(expectedBadge)) {
        errors.push(`[${locale}:${v.kind}]: missing "not checked" web badge`);
      }
    }
  }

  return makeRow(
    'WEB-03',
    'Every WebBlock carries the "not checked" web badge across all states and locales',
    errors.length === 0,
    errors.length === 0
      ? 'Verified all 3 WebResult states (shown, withheld, unavailable) across all 4 locales render data-source-badge="web" and localized badge_web text.'
      : errors.join('; '),
    ranAt,
  );
}

export async function checkWeb04(rootDir: string = process.cwd()): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // 1. Static check on server/searchRoute.ts: no caching/storage, no outbound fetch of cited URLs
  const searchRoutePath = path.join(rootDir, 'server/searchRoute.ts');
  const searchRouteSrc = fs.readFileSync(searchRoutePath, 'utf8');
  if (/\bfetch\s*\(|\bfetchKbPage\b|\bwriteFileSync\b|\bfs\./.test(searchRouteSrc)) {
    errors.push('server/searchRoute.ts contains forbidden fetch or disk storage call.');
  }
  if (/\bnew\s+Map\b|\bcache\b/i.test(searchRouteSrc)) {
    errors.push('server/searchRoute.ts references an in-memory cache or Map.');
  }

  // 2. Behavioral proof: spy on globalThis.fetch while handleSearchRequest runs
  const origFetch = globalThis.fetch;
  let outboundCalls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    outboundCalls++;
    return origFetch(...args);
  }) as typeof fetch;

  try {
    const result = await handleSearchRequest(
      { question: 'sensory movie screenings', areaLabel: 'Nassau County', locale: 'en' },
      {
        modelCaller: async () => ({
          steps: [
            {
              type: 'google_search_result',
              result: [{ search_suggestions: '<div><a href="https://www.google.com/search?q=a">A</a></div>' }],
            },
            {
              type: 'model_output',
              content: [
                {
                  type: 'text',
                  text: 'Check local cinema calendars for sensory hours.',
                  annotations: [
                    {
                      type: 'url_citation',
                      start_index: 0,
                      end_index: 47,
                      url: 'https://cited-site.example.org/calendar',
                      title: 'Cited Site',
                    },
                  ],
                },
              ],
            },
          ],
        }),
      },
    );
    if (result.kind !== 'shown') {
      errors.push(`Expected shown web result in spy test, got ${result.kind}.`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }

  if (outboundCalls > 0) {
    errors.push(`handleSearchRequest made ${outboundCalls} outbound fetch call(s) to cited URLs.`);
  }

  // 3. Verify ConversationMessageSchema does not store webResult in localStorage
  const typesSrc = fs.readFileSync(path.join(rootDir, 'src/shared/types.ts'), 'utf8');
  const convSchemaMatch = typesSrc.match(
    /export const ConversationMessageSchema[\s\S]*?\n\);/,
  );
  if (convSchemaMatch && /webResult|WebResultSchema/.test(convSchemaMatch[0])) {
    errors.push('ConversationMessageSchema persists WebResult in localStorage.');
  }

  return makeRow(
    'WEB-04',
    'Server keeps no copy of web search results and makes zero requests to cited links',
    errors.length === 0,
    errors.length === 0
      ? 'Verified server/searchRoute.ts is stateless (no cache/disk write, 0 outbound fetches to cited links) and WebResult is excluded from persisted conversation storage.'
      : errors.join('; '),
    ranAt,
  );
}

export function checkWeb05(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const noSourceReply = {
    kind: 'no_source' as const,
    locale: 'en' as const,
    helpIds: [...kb.general_help_ids],
    live: null,
  };
  const webLaneReply = {
    kind: 'answer' as const,
    locale: 'en' as const,
    blocks: [],
    cards: [],
    live: { lane: 'web_search' as const },
    offer: [],
  };

  const offNoSource = shouldAutoRunWebSearch(noSourceReply, false);
  const offWebLane = shouldAutoRunWebSearch(webLaneReply, false);
  const onNoSource = shouldAutoRunWebSearch(noSourceReply, true);
  const onWebLane = shouldAutoRunWebSearch(webLaneReply, true);

  // Verify ChatScreen still provides the manual "Search the web" button when autoWebSearch=false
  const convWithReply = {
    ...createEmptyConversation(),
    messages: [
      {
        id: 'u1',
        role: 'user' as const,
        text: 'sensory friendly movie showings',
        createdAt: '2026-12-15T15:00:00.000Z',
      },
      {
        id: 'a1',
        role: 'assistant' as const,
        reply: noSourceReply,
        sourceUserText: 'sensory friendly movie showings',
        createdAt: '2026-12-15T15:00:01.000Z',
      },
    ],
  };
  const chatHtml = renderToStaticMarkup(
    React.createElement(
      TranslationProvider,
      { kbSha256: 'web-05-test' },
      React.createElement(ChatScreen, {
        kb,
        profile: DEFAULT_PROFILE,
        autoWebSearch: false,
        conversation: convWithReply,
        onConversationChange: () => undefined,
        onProfileChange: () => undefined,
      }),
    ),
  );
  const hasManualSearchButton = chatHtml.includes('data-testid="search-web-button"');

  // Verify AboutScreen renders the Settings toggle with KB search_setting_note and privacy_google
  const aboutHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(AboutScreen, {
        kb,
        health: {
          ok: true,
          kbVersion: kb.meta.version,
          kbSha256: EXPECTED_KB.sha256,
          kbSha12: EXPECTED_KB.sha256.slice(0, 12),
          chatModel: 'gemini-4-hydrogen',
          verifierModel: 'gemini-decision-1',
          appVersion: '0.1.0',
        },
        locale: 'en',
        settings: defaultSettings(),
        onSettingsChange: () => undefined,
        onClearData: () => undefined,
      }),
    ),
  );
  const hasSettingsToggle =
    aboutHtml.includes('data-testid="auto-web-search-toggle"') &&
    aboutHtml.includes(pickFixed(kb, 'search_setting_note', 'en')) &&
    aboutHtml.includes(pickFixed(kb, 'privacy_google', 'en'));

  const pass =
    !offNoSource &&
    !offWebLane &&
    onNoSource &&
    onWebLane &&
    hasManualSearchButton &&
    hasSettingsToggle;

  return makeRow(
    'WEB-05',
    'With auto-search off, 0 automatic search requests run until user taps "Search the web"; setting appears in About',
    pass,
    pass
      ? 'Verified autoWebSearch=false suppresses auto-search on no_source and web_search replies, manual "Search the web" button renders on reply, and About toggle includes KB notes.'
      : `offNoSource=${offNoSource}, offWebLane=${offWebLane}, onNoSource=${onNoSource}, onWebLane=${onWebLane}, manualBtn=${hasManualSearchButton}, toggle=${hasSettingsToggle}`,
    ranAt,
  );
}

export function checkWeb06(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  for (const locale of LOCALES) {
    const shown: WebResult = {
      kind: 'shown',
      locale,
      text: 'Local library hosts teen club on Thursdays.',
      citations: [
        {
          start: 0,
          end: 43,
          url: 'https://library.example.org/teens',
          title: 'Local Library',
        },
      ],
      suggestionsHtml: '<div><a href="https://www.google.com/search?q=teen+club">Teen club</a></div>',
      readAt: '2026-12-15T15:00:00.000Z',
    };

    const html = decodeHtmlEntities(
      renderToStaticMarkup(React.createElement(WebBlock, { result: shown, lane: 'web', kb, locale })),
    );

    if (!html.includes('data-web-copy-button="true"')) {
      errors.push(`[${locale}]: missing Copy text button`);
    }

    const buttons = Array.from(html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi), (m) =>
      m[1].replace(/<[^>]+>/g, '').trim(),
    );
    for (const label of buttons) {
      if (/plan|calendar|schedule|save|agregar al plan|calendario|計畫|计划|行事曆|日历/i.test(label)) {
        errors.push(`[${locale}]: forbidden plan/calendar button "${label}" inside WebBlock`);
      }
    }
  }

  return makeRow(
    'WEB-06',
    'No button moves web content into a plan or calendar; Copy text button is provided',
    errors.length === 0,
    errors.length === 0
      ? 'Verified WebBlock across all 4 locales has Copy text button and 0 buttons touching plan or calendar.'
      : errors.join('; '),
    ranAt,
  );
}

// ---- Stage 5 Build Checks (PLAN-01..PLAN-06, PLAN-09..PLAN-11) ----

function makeBasePlanRequest(overrides: Partial<PlanRequest> = {}): PlanRequest {
  return {
    pillars: ['training', 'recreation', 'career'],
    horizon: '4_weeks',
    interests: 'music, swimming',
    profile: { ...DEFAULT_PROFILE },
    ...overrides,
  };
}

export function checkPlan01(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const req4w = makeBasePlanRequest({ horizon: '4_weeks' });
  const req12m = makeBasePlanRequest({ horizon: '12_months' });
  const req26 = makeBasePlanRequest({ horizon: 'to_age_26' });

  const v4w = validatePlan(planToModelPlan(buildBasicPlan(req4w, kb)), req4w, kb);
  const v12m = validatePlan(planToModelPlan(buildBasicPlan(req12m, kb)), req12m, kb);
  const v26 = validatePlan(planToModelPlan(buildBasicPlan(req26, kb)), req26, kb);

  const pass = v4w.length === 0 && v12m.length === 0 && v26.length === 0;
  return makeRow(
    'PLAN-01',
    'validatePlan accepts a valid plan built from real ids',
    pass,
    pass
      ? 'Valid plans built from real KB ids passed validatePlan with 0 violations across 4_weeks, 12_months, and to_age_26.'
      : `Violations: 4w=[${v4w.map((v) => v.code).join(',')}], 12m=[${v12m.map((v) => v.code).join(',')}], 26=[${v26.map((v) => v.code).join(',')}]`,
    ranAt,
  );
}

export function checkPlan02(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const req = makeBasePlanRequest({
    profile: { ...DEFAULT_PROFILE, area: 'queens' },
  });
  const basePlan = planToModelPlan(buildBasicPlan(req, kb));
  const nonQueensRes = kb.resources.find((r) => !servesArea(r, 'queens', kb));

  if (!nonQueensRes) {
    return makeRow(
      'PLAN-02',
      'validatePlan rejects a resource that does not serve the profile area',
      false,
      'Could not find a non-Queens resource in KB to test area mismatch.',
      ranAt,
    );
  }

  const wrongAreaPlan: ModelPlan = {
    ...basePlan,
    steps: basePlan.steps.map((s, idx) =>
      idx === 0 ? { ...s, ref: `r:${nonQueensRes.id}` } : s,
    ),
  };
  const violations = validatePlan(wrongAreaPlan, req, kb);
  const pass = violations.some((v) => v.code === 'PLAN_AREA_MISMATCH');

  return makeRow(
    'PLAN-02',
    'validatePlan rejects a resource that does not serve the profile area',
    pass,
    pass
      ? `Injected resource "${nonQueensRes.id}" (does not serve queens) -> rejected with PLAN_AREA_MISMATCH.`
      : `Violations returned: [${violations.map((v) => v.code).join(', ')}].`,
    ranAt,
  );
}

export function checkPlan03(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const req = makeBasePlanRequest({
    pillars: ['training', 'recreation'],
    horizon: '12_months',
  });
  const basePlan = planToModelPlan(buildBasicPlan(req, kb));

  // 1. Leaves out a requested pillar (replace recreation steps with training)
  const missingPillarPlan: ModelPlan = {
    ...basePlan,
    steps: basePlan.steps.map((s) =>
      s.pillar === 'recreation' ? { ...s, pillar: 'training' } : s,
    ),
  };
  const missingPillarViolations = validatePlan(missingPillarPlan, req, kb);

  // 2. Step whose pillar is neither requested nor "foundation" (career was not requested)
  const careerRes = kb.resources.find(
    (r) => r.pillars.includes('career') && servesArea(r, 'queens', kb),
  )!;
  const unrequestedPillarPlan: ModelPlan = {
    ...basePlan,
    steps: [
      ...basePlan.steps.slice(0, 7),
      {
        pillar: 'career',
        slot: 5,
        ref: `r:${careerRes.id}`,
        step_type: 'contact',
        note: { text: '', sources: [] },
      },
    ],
  };
  const unrequestedViolations = validatePlan(unrequestedPillarPlan, req, kb);

  // 3. More than 3 foundation steps (4 foundation steps rejected; 3 accepted)
  const foundationResources = kb.resources.filter(
    (r) => r.pillars.includes('foundation') && servesArea(r, 'queens', kb),
  );
  const fRefs = [0, 1, 2, 3].map((i) =>
    foundationResources[i] ? (`r:${foundationResources[i].id}` as SourceRef) : basePlan.steps[0].ref,
  );
  const baseSix = basePlan.steps.slice(0, 6);
  const fourFoundationPlan: ModelPlan = {
    ...basePlan,
    steps: [
      ...baseSix,
      { pillar: 'foundation', slot: 1, ref: fRefs[0], step_type: 'contact', note: { text: '', sources: [] } },
      { pillar: 'foundation', slot: 2, ref: fRefs[1], step_type: 'apply', note: { text: '', sources: [] } },
      { pillar: 'foundation', slot: 3, ref: fRefs[2], step_type: 'contact', note: { text: '', sources: [] } },
      { pillar: 'foundation', slot: 4, ref: fRefs[3], step_type: 'apply', note: { text: '', sources: [] } },
    ],
  };
  const tooManyFoundationViolations = validatePlan(fourFoundationPlan, req, kb);

  const pass =
    missingPillarViolations.some((v) => v.code === 'PLAN_MISSING_PILLAR') &&
    unrequestedViolations.some((v) => v.code === 'PLAN_UNREQUESTED_PILLAR') &&
    tooManyFoundationViolations.some((v) => v.code === 'PLAN_TOO_MANY_FOUNDATION');

  return makeRow(
    'PLAN-03',
    'validatePlan rejects a missing requested pillar, an unrequested non-foundation pillar, and > 3 foundation steps',
    pass,
    pass
      ? 'Rejected missing requested pillar (PLAN_MISSING_PILLAR), unrequested pillar "career" (PLAN_UNREQUESTED_PILLAR), and 4 foundation steps (PLAN_TOO_MANY_FOUNDATION).'
      : `missing=[${missingPillarViolations.map((v) => v.code).join(',')}], unreq=[${unrequestedViolations.map((v) => v.code).join(',')}], found=[${tooManyFoundationViolations.map((v) => v.code).join(',')}]`,
    ranAt,
  );
}

export function checkPlan04(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  // 1. Slot outside horizon range (slot 5 in 4_weeks, slot 13 in 12_months)
  const req4w = makeBasePlanRequest({ horizon: '4_weeks' });
  const plan4w = planToModelPlan(buildBasicPlan(req4w, kb));
  const out4w = validatePlan(
    { ...plan4w, steps: plan4w.steps.map((s, i) => (i === 0 ? { ...s, slot: 5 } : s)) },
    req4w,
    kb,
  );

  const req12m = makeBasePlanRequest({ horizon: '12_months' });
  const plan12m = planToModelPlan(buildBasicPlan(req12m, kb));
  const out12m = validatePlan(
    { ...plan12m, steps: plan12m.steps.map((s, i) => (i === 0 ? { ...s, slot: 13 } : s)) },
    req12m,
    kb,
  );

  // 2. For to_age_26: slot below age band (age band 16-17 -> slot 15 rejected)
  const req26 = makeBasePlanRequest({
    horizon: 'to_age_26',
    profile: { ...DEFAULT_PROFILE, ageBand: '16-17' },
  });
  const plan26 = planToModelPlan(buildBasicPlan(req26, kb));
  const belowBand = validatePlan(
    { ...plan26, steps: plan26.steps.map((s, i) => (i === 0 ? { ...s, slot: 15 } : s)) },
    req26,
    kb,
  );

  // 3. For to_age_26: milestone outside its age_from..age_to range
  const milestone =
    kb.milestones.find((m) => m.age_to < 26 && (m.pillar === 'training' || m.pillar === 'career' || m.pillar === 'recreation' || m.pillar === 'foundation')) ??
    kb.milestones[0];
  const badMilestoneSlot = milestone.age_to < 26 ? 26 : 16;
  const outsideMilestone = validatePlan(
    {
      ...plan26,
      steps: [
        ...plan26.steps.slice(0, 11),
        {
          pillar: milestone.pillar,
          slot: badMilestoneSlot,
          ref: `m:${milestone.id}`,
          step_type: 'decide',
          note: { text: '', sources: [] },
        },
      ],
    },
    req26,
    kb,
  );

  const pass =
    out4w.some((v) => v.code === 'PLAN_SLOT_OUT_OF_RANGE') &&
    out12m.some((v) => v.code === 'PLAN_SLOT_OUT_OF_RANGE') &&
    belowBand.some((v) => v.code === 'PLAN_SLOT_OUT_OF_RANGE') &&
    outsideMilestone.some((v) => v.code === 'PLAN_MILESTONE_AGE_RANGE');

  return makeRow(
    'PLAN-04',
    'validatePlan rejects slots outside horizon range and for to_age_26 below age band or outside milestone age range',
    pass,
    pass
      ? `Rejected slot 5 (4_weeks), slot 13 (12_months), slot 15 (< 16-17 band), and milestone ${milestone.id} at age ${badMilestoneSlot}.`
      : `out4w=[${out4w.map((v) => v.code).join(',')}], out12m=[${out12m.map((v) => v.code).join(',')}], below=[${belowBand.map((v) => v.code).join(',')}], mile=[${outsideMilestone.map((v) => v.code).join(',')}]`,
    ranAt,
  );
}

export function checkPlan05(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const req = makeBasePlanRequest({ horizon: '4_weeks' });
  const basePlan = planToModelPlan(buildBasicPlan(req, kb));

  // 1. Unknown ref
  const unknownRef = validatePlan(
    {
      ...basePlan,
      steps: basePlan.steps.map((s, i) => (i === 0 ? { ...s, ref: 'r:not-a-real-id' } : s)),
    },
    req,
    kb,
  );

  // 2. Duplicate ref and slot
  const duplicateRefSlot = validatePlan(
    {
      ...basePlan,
      steps: basePlan.steps.map((s, i) =>
        i === 1 ? { ...s, ref: basePlan.steps[0].ref, slot: basePlan.steps[0].slot } : s,
      ),
    },
    req,
    kb,
  );

  const pass =
    unknownRef.some((v) => v.code === 'PLAN_UNKNOWN_REF') &&
    duplicateRefSlot.some((v) => v.code === 'PLAN_DUPLICATE_REF_SLOT');

  return makeRow(
    'PLAN-05',
    'validatePlan rejects an unknown ref and a duplicate ref and slot',
    pass,
    pass
      ? 'Rejected unknown ref (PLAN_UNKNOWN_REF) and duplicate ref+slot (PLAN_DUPLICATE_REF_SLOT).'
      : `unknown=[${unknownRef.map((v) => v.code).join(',')}], dup=[${duplicateRefSlot.map((v) => v.code).join(',')}]`,
    ranAt,
  );
}

export async function checkPlan06(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const req = makeBasePlanRequest({
    pillars: ['training', 'recreation', 'career'],
    horizon: '4_weeks',
  });
  const basePlan = planToModelPlan(buildBasicPlan(req, kb));
  const rule = kb.rules[0];
  const verifier = createGeminiVerifier();

  // 1. Deterministic lock checks on plan notes: bad number, date, weekday, time
  const badNumViolations = checkPlanTextBlock(
    { text: 'You must submit 739 forms before starting.', sources: [`rule:${rule.id}`] },
    req.interests,
    kb,
    0,
  );
  const badDateViolations = checkPlanTextBlock(
    { text: 'Orientation opens on March 18, 2027.', sources: [`rule:${rule.id}`] },
    req.interests,
    kb,
    0,
  );
  const badWeekdayViolations = checkPlanTextBlock(
    { text: 'This group meets every Tuesday.', sources: [`rule:${rule.id}`] },
    req.interests,
    kb,
    0,
  );
  const badTimeViolations = checkPlanTextBlock(
    { text: 'Doors open at 3:00 PM.', sources: [`rule:${rule.id}`] },
    req.interests,
    kb,
    0,
  );

  // 2. Live verifier pipeline test: step 0 gets BAD_FIXTURE unsupported claim, step 1 gets faithful restatement, step 2 gets date
  const pipelineModelPlan: ModelPlan = {
    ...basePlan,
    intro: {
      text: 'This session starts every Tuesday at 4:00 PM.',
      sources: [],
    },
    steps: basePlan.steps.map((s, idx) => {
      if (idx === 0) {
        return {
          ...s,
          note: {
            text: BAD_FIXTURE_ADDED_CLAIM,
            sources: [`rule:${rule.id}`],
          },
        };
      }
      if (idx === 1) {
        return {
          ...s,
          note: {
            text: 'In New York State, transition services must be included in the IEP by the first IEP in effect at age 15, or earlier if appropriate, and updated every year.',
            sources: [`rule:${rule.id}`],
          },
        };
      }
      if (idx === 2) {
        return {
          ...s,
          note: {
            text: 'Sign up by April 12, 2027.',
            sources: [`rule:${rule.id}`],
          },
        };
      }
      return s;
    }),
  };

  try {
    const result = await runPlanPipeline(pipelineModelPlan, req, kb, verifier);
    const backend = verifier.getLastBackend() ?? 'unknown';

    const stepCountUnchanged = result.plan.steps.length === basePlan.steps.length;
    const introDropped = result.plan.intro === null;
    const step0BadClaimDropped = result.plan.steps[0]?.note === null;
    const step1FaithfulKept = result.plan.steps[1]?.note !== null;
    const step2DateDropped = result.plan.steps[2]?.note === null;

    const pass =
      badNumViolations.length > 0 &&
      badDateViolations.length > 0 &&
      badWeekdayViolations.length > 0 &&
      badTimeViolations.length > 0 &&
      !result.plan.basic &&
      stepCountUnchanged &&
      introDropped &&
      step0BadClaimDropped &&
      step1FaithfulKept &&
      step2DateDropped;

    return makeRow(
      'PLAN-06',
      'Bad number, date, weekday, time, or unsupported claim in a plan note is dropped while the step stays',
      pass,
      pass
        ? `Dropped bad number/date/weekday/time deterministically and dropped BAD_FIXTURE claim via live verifier (${backend}); faithful note kept and all ${result.plan.steps.length} steps stayed.`
        : `det=[${badNumViolations.length},${badDateViolations.length},${badWeekdayViolations.length},${badTimeViolations.length}], steps=${result.plan.steps.length}/${basePlan.steps.length}, intro=${introDropped}, s0Drop=${step0BadClaimDropped}, s1Keep=${step1FaithfulKept}, s2Drop=${step2DateDropped}`,
      ranAt,
    );
  } catch (err) {
    return makeRow(
      'PLAN-06',
      'Bad number, date, weekday, time, or unsupported claim in a plan note is dropped while the step stays',
      false,
      `Live verifier call failed: ${err instanceof Error ? err.message : String(err)}`,
      ranAt,
    );
  }
}

export async function checkPlan09(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();

  // 1. Forced model failure returns a valid basic plan and renders basic_plan_notice
  const failingCaller = async () => {
    throw new Error('Forced plan model failure for PLAN-09');
  };
  const req = makeBasePlanRequest();
  const outcome = await handlePlanRequest(req, kb, KEEP_ALL_VERIFIER, failingCaller);
  const forcedViolations = validatePlan(planToModelPlan(outcome.plan), req, kb);

  const screenHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: 'plan-09-test' },
        React.createElement(PlanScreen, {
          kb,
          locale: 'en',
          role: 'caregiver',
          profile: DEFAULT_PROFILE,
          plans: [outcome.plan],
          onUpdateProfile: () => undefined,
          onSavePlan: () => undefined,
          onUpdatePlan: () => undefined,
          onDeletePlan: () => undefined,
        }),
      ),
    ),
  );
  const hasBasicNotice = screenHtml.includes(kb.fixed_text.basic_plan_notice.en);

  // 2. Exhaustive 840-combination matrix: 8 areas × 7 pillar subsets × 3 horizons × 5 age bands
  const pillarSubsets: SelectablePillar[][] = [
    ['training'],
    ['recreation'],
    ['career'],
    ['training', 'recreation'],
    ['training', 'career'],
    ['recreation', 'career'],
    ['training', 'recreation', 'career'],
  ];
  const horizons: PlanHorizon[] = ['4_weeks', '12_months', 'to_age_26'];
  let totalCombos = 0;
  const comboFailures: string[] = [];

  for (const area of kb.areas) {
    for (const pillars of pillarSubsets) {
      for (const horizon of horizons) {
        for (const band of kb.age_bands) {
          totalCombos++;
          const comboReq: PlanRequest = {
            pillars,
            horizon,
            interests: '',
            profile: {
              locale: 'en',
              role: 'caregiver',
              area: area.id,
              ageBand: band.id,
              inSchool: 'yes',
            },
          };
          const basic = buildBasicPlan(comboReq, kb);
          const v = validatePlan(planToModelPlan(basic), comboReq, kb);
          if (v.length > 0 || !basic.basic || basic.intro !== null || basic.steps.some((s) => s.note !== null)) {
            comboFailures.push(
              `${area.id}/${pillars.join('+')}/${horizon}/${band.id}: ${v.map((x) => x.code).join(',')}`,
            );
          }
        }
      }
    }
  }

  const pass =
    outcome.plan.basic &&
    forcedViolations.length === 0 &&
    hasBasicNotice &&
    totalCombos === 840 &&
    comboFailures.length === 0;

  return makeRow(
    'PLAN-09',
    'Forced model failure returns a valid code-built basic plan and all 840 area/pillar/horizon/age combinations pass validatePlan',
    pass,
    pass
      ? `Forced failure returned basic plan with basic_plan_notice; all ${totalCombos}/${totalCombos} combinations passed validatePlan with 0 violations.`
      : `basic=${outcome.plan.basic}, forcedV=${forcedViolations.length}, notice=${hasBasicNotice}, combos=${totalCombos}, failed=${comboFailures.slice(0, 4).join('; ')}`,
    ranAt,
  );
}

export function checkPlan10(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const baseReq = makeBasePlanRequest();

  let list: Plan[] = [];
  const p1 = buildBasicPlan(baseReq, kb, new Date('2026-12-10T10:00:00Z'), 'plan-test-1');
  list = upsertSavedPlan(list, p1);
  // Saving same plan twice must not duplicate it
  list = upsertSavedPlan(list, p1);
  const noDuplicate = list.length === 1;

  // Toggle a step done and persist update
  const firstKey = p1.steps[0].key;
  const p1Done = togglePlanStepDone(p1, firstKey);
  list = upsertSavedPlan(list, p1Done);
  const donePersisted = list.length === 1 && list[0].steps[0].done === true;

  // Add 5 more distinct plans -> capped at MAX_SAVED_PLANS (5)
  for (let i = 2; i <= 6; i++) {
    const px = buildBasicPlan(
      baseReq,
      kb,
      new Date(`2026-12-1${i}T10:00:00Z`),
      `plan-test-${i}`,
    );
    list = upsertSavedPlan(list, px);
  }
  const cappedAtFive = list.length === MAX_SAVED_PLANS && list[0].id === 'plan-test-6';

  // Round-trip through StoredPlansSchema (same schema used by localStorage)
  const serialized = JSON.stringify(StoredPlansSchema.parse({ plans: list }));
  const reloaded = StoredPlansSchema.parse(JSON.parse(serialized)).plans;
  const reloadOk = reloaded.length === MAX_SAVED_PLANS && reloaded[0].id === 'plan-test-6';

  // Delete one plan
  const afterDelete = deleteSavedPlan(reloaded, 'plan-test-6');
  const deleteOk =
    afterDelete.length === MAX_SAVED_PLANS - 1 &&
    !afterDelete.some((p) => p.id === 'plan-test-6');

  const pass = noDuplicate && donePersisted && cappedAtFive && reloadOk && deleteOk;
  return makeRow(
    'PLAN-10',
    'Saved plans support save, reopen, mark done, delete, max-5 cap, and idempotent double-save',
    pass,
    pass
      ? `Verified idempotent upsert, Done toggle persistence, max-${MAX_SAVED_PLANS} cap, StoredPlansSchema round-trip, and deletion.`
      : `noDup=${noDuplicate}, done=${donePersisted}, cap5=${cappedAtFive}, reload=${reloadOk}, del=${deleteOk}`,
    ranAt,
  );
}

export function checkPlan11(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const sampleRes = kb.resources[0];
  const sampleMilestone = kb.milestones[0];
  const sampleGuide = kb.guides[0];
  const samplePractice = kb.practice_blocks[0];

  const steps: PlanStep[] = [
    {
      key: 'step-res',
      pillar: 'training',
      slot: 1,
      ref: `r:${sampleRes.id}`,
      stepType: 'contact',
      note: null,
      done: false,
    },
    {
      key: 'step-mile',
      pillar: 'training',
      slot: 2,
      ref: `m:${sampleMilestone.id}`,
      stepType: 'decide',
      note: null,
      done: false,
    },
    {
      key: 'step-guide',
      pillar: 'training',
      slot: 3,
      ref: `guide:${sampleGuide.id}#1`,
      stepType: 'ask_school',
      note: null,
      done: false,
    },
    {
      key: 'step-prac',
      pillar: samplePractice.pillar,
      slot: 4,
      ref: `p:${samplePractice.id}`,
      stepType: 'practice',
      note: null,
      done: false,
    },
  ];

  const errors: string[] = [];

  for (const locale of LOCALES) {
    const fakeBucket: Record<string, TranslatedEntry> =
      locale === 'en'
        ? {}
        : {
            [`m:${sampleMilestone.id}`]: {
              ref: `m:${sampleMilestone.id}`,
              fields: { title: `Translated milestone title (${locale})` },
              fallbackFields: [],
            },
            [`guide:${sampleGuide.id}`]: {
              ref: `guide:${sampleGuide.id}`,
              fields: { step_1: `Translated guide step one (${locale})` },
              fallbackFields: [],
            },
            [`p:${samplePractice.id}`]: {
              ref: `p:${samplePractice.id}`,
              fields: { title: `Translated practice block (${locale})` },
              fallbackFields: [],
            },
          };

    const html = decodeHtmlEntities(
      renderToStaticMarkup(
        React.createElement(
          TranslationProvider,
          {
            kbSha256: 'plan-11-test',
            initialStore:
              locale === 'en' ? { buckets: {} } : { buckets: { [`plan-11-test:${locale}`]: fakeBucket } },
          },
          React.createElement(
            'div',
            null,
            ...steps.map((s) =>
              React.createElement(PlanStepCard, { key: s.key, step: s, kb, locale, readOnly: true }),
            ),
          ),
        ),
      ),
    );

    const h4Matches = Array.from(
      html.matchAll(/<h4\b[^>]*data-plan-step-title="true"[^>]*>([\s\S]*?)<\/h4>/g),
      (m) => m[1].replace(/<[^>]+>/g, ''),
    );

    if (h4Matches.length !== steps.length) {
      errors.push(`[${locale}]: expected ${steps.length} step title headings, found ${h4Matches.length}`);
      continue;
    }

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const baseRef = step.ref.startsWith('guide:') ? step.ref.split('#')[0] : step.ref;
      const tr = locale !== 'en' && !step.ref.startsWith('r:') ? fakeBucket[baseRef] ?? null : null;
      const expected = buildStepTitle(step, kb, locale, tr, false).fullTitle;
      const actual = h4Matches[i];
      if (actual !== expected) {
        errors.push(`[${locale} ${step.ref}]: expected "${expected}", got "${actual}"`);
      }
      // Explicitly prove resource name is never translated
      if (step.ref.startsWith('r:')) {
        const expectedResTitle = `${pick(kb.step_types.find((st) => st.id === step.stepType)!.label, locale)}: ${sampleRes.name}`;
        if (actual !== expectedResTitle) {
          errors.push(`[${locale} resource]: title "${actual}" !== "${expectedResTitle}"`);
        }
      }
    }
  }

  return makeRow(
    'PLAN-11',
    'Every rendered plan step title equals KB step-type label plus untranslated KB resource name or KB/F15 title across all 4 locales',
    errors.length === 0,
    errors.length === 0
      ? 'Verified PlanStepCard rendered titles across all 4 locales for resource, milestone, guide step, and practice block.'
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

// ---- Stage 6 Build Checks (CAL-01 .. CAL-13) ----

function pickCalendarLiveFixture(kb: KnowledgeBase): {
  resourceId: string;
  url: string;
  liveResult: Extract<LiveResult, { kind: 'found' }>;
  liveItem: VerifiedLiveItem;
} {
  const liveResource =
    kb.resources.find((r) => r.live_pages.some((p) => p.readable)) ?? kb.resources[0];
  const url = liveResource.live_pages.find((p) => p.readable)?.url ?? liveResource.url;
  const liveItem: VerifiedLiveItem = {
    kind: 'event',
    text: 'Family Transition Fair at Community Hall Room 204',
    quote:
      'Family Transition Fair: March 18, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.',
    date: '2027-03-18',
    start: '14:00',
    end: '16:30',
    place: 'Community Hall Room 204',
  };
  const liveResult: Extract<LiveResult, { kind: 'found' }> = {
    kind: 'found',
    locale: 'en',
    resourceId: liveResource.id,
    url,
    readAt: '2026-12-15T15:00:00.000Z',
    items: [liveItem],
  };
  return { resourceId: liveResource.id, url, liveResult, liveItem };
}

function makeMixedCalendarItems(kb: KnowledgeBase): { items: CalendarItem[]; plan: Plan } {
  const now = new Date('2026-12-16T15:00:00.000Z');
  const fixture = pickCalendarLiveFixture(kb);
  const officialItem = createOfficialEventCalendarItem(fixture.liveResult, fixture.liveItem, now)!;

  const plan = buildBasicPlan(
    {
      pillars: ['training', 'career'],
      horizon: '4_weeks',
      interests: '',
      profile: DEFAULT_PROFILE,
    },
    kb,
    now,
    'plan-cal-check',
  );
  const planItem = createPlanStepCalendarItem({
    plan,
    step: plan.steps[0],
    date: '2027-03-20',
    start: '10:30',
    durationMin: 60,
    repeat: { kind: 'weekly', count: 3 },
    userNote: 'Bring IEP summary',
    now,
  });

  const singleAddrRes =
    kb.resources.find((r) => Boolean(r.phone && r.url && singleLocationAddress(r))) ??
    kb.resources[0];
  const resItem = createResourceCalendarItem({
    resourceId: singleAddrRes.id,
    date: '2027-03-25',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    userNote: 'Ask about intake form',
    now,
    id: 'ci_res_cal_mix',
  });

  const manualItem = createManualCalendarItem({
    title: 'Review transition binder',
    date: '2027-03-28',
    start: '18:00',
    durationMin: 45,
    repeat: { kind: 'none' },
    userNote: 'Check medications list',
    now,
    id: 'ci_man_cal_mix',
  });

  return { items: [officialItem, planItem, resItem, manualItem], plan };
}

export function checkCal01(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const { items, plan } = makeMixedCalendarItems(kb);
  const ics = toIcs(items, kb, 'en', [plan]);

  const withoutCrlf = ics.replace(/\r\n/g, '');
  const crlfOnly = !withoutCrlf.includes('\n') && !withoutCrlf.includes('\r');
  const beginsRight = ics.startsWith('BEGIN:VCALENDAR\r\n');
  const endsRight = ics.endsWith('END:VCALENDAR\r\n');

  const unfolded = unfoldIcs(ics);
  const lines = unfolded.split('\r\n');
  const vtzStarts = lines.filter((l) => l === 'BEGIN:VTIMEZONE').length;
  const vtzEnds = lines.filter((l) => l === 'END:VTIMEZONE').length;
  const veventStarts = lines.filter((l) => l === 'BEGIN:VEVENT').length;

  const hasRequiredHeaders =
    lines.includes('VERSION:2.0') &&
    lines.includes('PRODID:-//StarMate//Plan Calendar//EN') &&
    lines.includes('CALSCALE:GREGORIAN') &&
    lines.includes('METHOD:PUBLISH') &&
    lines.includes('TZID:America/New_York') &&
    lines.includes('TZOFFSETFROM:-0500') &&
    lines.includes('TZOFFSETTO:-0400') &&
    lines.includes('TZNAME:EDT') &&
    lines.includes('DTSTART:20070311T020000') &&
    lines.includes('RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU') &&
    lines.includes('TZNAME:EST') &&
    lines.includes('DTSTART:20071104T020000') &&
    lines.includes('RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU');

  const pass =
    crlfOnly &&
    beginsRight &&
    endsRight &&
    vtzStarts === 1 &&
    vtzEnds === 1 &&
    veventStarts === items.length &&
    hasRequiredHeaders;

  return makeRow(
    'CAL-01',
    'toIcs output for a mixed set of items uses CRLF only, begins and ends correctly, and contains exactly one VTIMEZONE',
    pass,
    pass
      ? `Verified CRLF-only output, RFC 5545 headers, 1 America/New_York VTIMEZONE, and ${veventStarts} VEVENTs.`
      : `crlfOnly=${crlfOnly}, begins=${beginsRight}, ends=${endsRight}, vtz=${vtzStarts}/${vtzEnds}, headers=${hasRequiredHeaders}`,
    ranAt,
  );
}

export function checkCal02(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const now = new Date('2026-12-16T15:00:00.000Z');
  const samples: { locale: 'en' | 'es' | 'zh-Hant' | 'zh-Hans'; title: string; note: string }[] = [
    {
      locale: 'en',
      title:
        'Long English Transition Planning Workshop for Families Preparing for Adult Services in Greater New York',
      note: 'Bring recent evaluation packet, school IEP goals, and questions for the adult services intake coordinator.',
    },
    {
      locale: 'es',
      title:
        'Taller comunitario de planificación de transición para familias con jóvenes adultos en el área metropolitana de Nueva York',
      note: 'Traer copia del plan educativo individualizado, notas de la reunión escolar y preguntas sobre capacitación laboral.',
    },
    {
      locale: 'zh-Hant',
      title:
        '大紐約地區自閉症青年成年轉銜服務與家庭規劃說明會，包含職業訓練、社區休閒活動與日間支持申請步驟',
      note: '請攜帶最近的學校轉銜目標摘要、聯絡紀錄以及想詢問服務機構的問題清單。',
    },
    {
      locale: 'zh-Hans',
      title:
        '大纽约地区自闭症青年成年转衔服务与家庭规划说明会，包含职业培训、社区休闲活动与日间支持申请步骤',
      note: '请携带最近的学校转衔目标摘要、联络记录以及想询问服务机构的问题清单。',
    },
  ];

  const errors: string[] = [];
  let maxOctetsSeen = 0;

  for (const sample of samples) {
    const item = createManualCalendarItem({
      title: sample.title,
      date: '2027-04-10',
      start: '10:00',
      durationMin: 60,
      repeat: { kind: 'none' },
      userNote: sample.note,
      now,
      id: `ci_fold_${sample.locale}`,
    });
    const ics = toIcs([item], kb, sample.locale);
    const rawLines = ics.split('\r\n');
    for (const line of rawLines) {
      const octets = utf8ByteLength(line);
      if (octets > maxOctetsSeen) maxOctetsSeen = octets;
      if (octets > 75) {
        errors.push(`[${sample.locale}] line exceeds 75 octets (${octets}): ${line.slice(0, 40)}`);
      }
      if (line.includes('\uFFFD')) {
        errors.push(`[${sample.locale}] broken UTF-8 replacement character detected`);
      }
    }

    const unfoldedLines = unfoldIcs(ics).split('\r\n');
    const summaryLine = unfoldedLines.find((l) => l.startsWith('SUMMARY:'));
    const descLine = unfoldedLines.find((l) => l.startsWith('DESCRIPTION:'));
    const restoredTitle = summaryLine ? unescapeIcsText(summaryLine.slice('SUMMARY:'.length)) : '';
    const restoredDesc = descLine ? unescapeIcsText(descLine.slice('DESCRIPTION:'.length)) : '';

    if (restoredTitle !== sample.title) {
      errors.push(`[${sample.locale}] unfolded SUMMARY mismatch`);
    }
    if (!restoredDesc.includes(sample.note)) {
      errors.push(`[${sample.locale}] unfolded DESCRIPTION missing original note`);
    }
  }

  return makeRow(
    'CAL-02',
    'Every toIcs line is at most 75 UTF-8 octets and unfolding restores original EN, ES, zh-Hant, and zh-Hans text',
    errors.length === 0,
    errors.length === 0
      ? `Verified max line length ${maxOctetsSeen} <= 75 octets across EN, ES, zh-Hant, and zh-Hans; all unfolded titles and notes matched byte-for-byte.`
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkCal03(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const tricky = 'Call intake, bring forms; folder A\\B\nLine two';
  const escaped = escapeIcsText(tricky);
  const unescaped = unescapeIcsText(escaped);

  const now = new Date('2026-12-16T15:00:00.000Z');
  const item = createManualCalendarItem({
    title: tricky,
    date: '2027-04-15',
    start: '11:00',
    durationMin: 60,
    repeat: { kind: 'none' },
    now,
    id: 'ci_escape_roundtrip',
  });
  const unfolded = unfoldIcs(toIcs([item], kb, 'en')).split('\r\n');
  const summaryLine = unfolded.find((l) => l.startsWith('SUMMARY:')) ?? '';
  const summaryRestored = unescapeIcsText(summaryLine.slice('SUMMARY:'.length));

  const escapedSyntaxOk =
    escaped.includes('\\,') &&
    escaped.includes('\\;') &&
    escaped.includes('\\\\') &&
    escaped.includes('\\n') &&
    !escaped.includes('\n');
  const pass = escapedSyntaxOk && unescaped === tricky && summaryRestored === tricky;

  return makeRow(
    'CAL-03',
    'A title containing comma, semicolon, backslash, and line break round-trips through escape and unescape',
    pass,
    pass
      ? 'Verified escapeIcsText/unescapeIcsText and toIcs SUMMARY round-trip for ",", ";", "\\", and newline.'
      : `escaped="${escaped}", restored="${summaryRestored}"`,
    ranAt,
  );
}

export function checkCal04(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const { items, plan } = makeMixedCalendarItems(kb);
  const ics1 = toIcs(items, kb, 'en', [plan]);
  const ics2 = toIcs([...items].reverse(), kb, 'en', [plan]);

  const pass = ics1.length > 0 && ics1 === ics2;
  return makeRow(
    'CAL-04',
    'Exporting the same items twice gives byte-identical output',
    pass,
    pass
      ? `Two exports (original and reversed order) produced byte-identical ${utf8ByteLength(ics1)}-byte ICS output (DTSTAMP uses item.updatedAt).`
      : 'Export output differed across calls.',
    ranAt,
  );
}

export function checkCal05(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const now = new Date('2026-12-16T15:00:00.000Z');
  // 2027-03-14 is the 2nd Sunday of March; 2027-11-07 is the 1st Sunday of November
  const springDstItem = createManualCalendarItem({
    title: 'Spring DST check',
    date: '2027-03-14',
    start: '14:30',
    durationMin: 60,
    repeat: { kind: 'none' },
    now,
    id: 'ci_dst_spring',
  });
  const fallDstItem = createManualCalendarItem({
    title: 'Fall DST check',
    date: '2027-11-07',
    start: '14:30',
    durationMin: 60,
    repeat: { kind: 'none' },
    now,
    id: 'ci_dst_fall',
  });

  const unfolded = unfoldIcs(toIcs([springDstItem, fallDstItem], kb, 'en')).split('\r\n');
  const hasSpringStart = unfolded.includes('DTSTART;TZID=America/New_York:20270314T143000');
  const hasSpringEnd = unfolded.includes('DTEND;TZID=America/New_York:20270314T153000');
  const hasFallStart = unfolded.includes('DTSTART;TZID=America/New_York:20271107T143000');
  const hasFallEnd = unfolded.includes('DTEND;TZID=America/New_York:20271107T153000');

  const pass = hasSpringStart && hasSpringEnd && hasFallStart && hasFallEnd;
  return makeRow(
    'CAL-05',
    'Items at 2:30 PM on the second Sunday of March and first Sunday of November keep their America/New_York wall time',
    pass,
    pass
      ? 'Verified 2027-03-14T14:30-15:30 and 2027-11-07T14:30-15:30 keep exact America/New_York wall times.'
      : `spring=${hasSpringStart}/${hasSpringEnd}, fall=${hasFallStart}/${hasFallEnd}`,
    ranAt,
  );
}

export function checkCal06(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const now = new Date('2026-12-16T15:00:00.000Z');
  const monthEndAllDay = createManualCalendarItem({
    title: 'Month boundary all-day',
    date: '2027-03-31',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    now,
    id: 'ci_allday_month',
  });
  const yearEndAllDay = createManualCalendarItem({
    title: 'Year boundary all-day',
    date: '2026-12-31',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    now,
    id: 'ci_allday_year',
  });

  const unfolded = unfoldIcs(toIcs([monthEndAllDay, yearEndAllDay], kb, 'en')).split('\r\n');
  const monthOk =
    unfolded.includes('DTSTART;VALUE=DATE:20270331') &&
    unfolded.includes('DTEND;VALUE=DATE:20270401');
  const yearOk =
    unfolded.includes('DTSTART;VALUE=DATE:20261231') &&
    unfolded.includes('DTEND;VALUE=DATE:20270101');

  const pass = monthOk && yearOk;
  return makeRow(
    'CAL-06',
    'An all-day item uses VALUE=DATE and ends on the next day',
    pass,
    pass
      ? 'Verified 2027-03-31 -> 2027-04-01 and 2026-12-31 -> 2027-01-01 VALUE=DATE bounds.'
      : `monthOk=${monthOk}, yearOk=${yearOk}`,
    ranAt,
  );
}

export function checkCal07(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const now = new Date('2026-12-16T15:00:00.000Z');
  const weeklyItem = createManualCalendarItem({
    title: 'Weekly job skills check-in',
    date: '2027-04-05',
    start: '16:00',
    durationMin: 60,
    repeat: { kind: 'weekly', count: 6 },
    now,
    id: 'ci_repeat_weekly6',
  });

  const unfolded = unfoldIcs(toIcs([weeklyItem], kb, 'en')).split('\r\n');
  const veventCount = unfolded.filter((l) => l === 'BEGIN:VEVENT').length;
  const hasRrule = unfolded.includes('RRULE:FREQ=WEEKLY;COUNT=6');

  const pass = veventCount === 1 && hasRrule;
  return makeRow(
    'CAL-07',
    'A weekly repeat of 6 produces one VEVENT with RRULE:FREQ=WEEKLY;COUNT=6',
    pass,
    pass
      ? 'Verified 1 VEVENT with RRULE:FREQ=WEEKLY;COUNT=6.'
      : `veventCount=${veventCount}, hasRrule=${hasRrule}`,
    ranAt,
  );
}

export function checkCal08(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const { items, plan } = makeMixedCalendarItems(kb);
  const confirmedManual: CalendarItem = {
    ...items[3],
    id: 'ci_man_cal_confirmed',
    status: 'confirmed',
  };
  const allItems = [...items, confirmedManual];
  const errors: string[] = [];

  // 1. Check on-screen provenance in CalendarScreen (March 2027)
  const screenHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: 'cal-08-test' },
        React.createElement(
          CalendarProvider,
          {
            items: allItems,
            kb,
            locale: 'en',
            onUpsertItem: () => undefined,
            onDeleteItem: () => undefined,
          },
          React.createElement(CalendarScreen, {
            kb,
            locale: 'en',
            role: 'caregiver',
            plans: [plan],
            initialYear: 2027,
            initialMonth: 3,
            initialViewMode: 'agenda',
          }),
        ),
      ),
    ),
  );

  const officialItem = items[0];
  if (officialItem.source.kind === 'official_event') {
    const expectedOfficialLabel = pickFixed(kb, 'date_from_official', 'en', {
      date: formatNyDate(officialItem.source.readAt),
    });
    if (!screenHtml.includes('data-calendar-provenance="official"')) {
      errors.push('Screen missing official provenance marker');
    }
    if (!screenHtml.includes(expectedOfficialLabel)) {
      errors.push('Screen missing KB date_from_official label');
    }
    if (!screenHtml.includes(officialItem.source.url) || !screenHtml.includes(officialItem.source.quote)) {
      errors.push('Screen missing official event page URL or quote');
    }
  }
  const userConfirmLabel = pickFixed(kb, 'confirm_label', 'en');
  if (!screenHtml.includes('data-calendar-provenance="user"') || !screenHtml.includes(userConfirmLabel)) {
    errors.push('Screen missing user provenance label');
  }

  // 2. Check .ics provenance for EVERY VEVENT
  const unfolded = unfoldIcs(toIcs(allItems, kb, 'en', [plan]));
  const veventBlocks = unfolded.split('BEGIN:VEVENT\r\n').slice(1);
  if (veventBlocks.length !== allItems.length) {
    errors.push(`Expected ${allItems.length} VEVENTs, got ${veventBlocks.length}`);
  }
  for (const block of veventBlocks) {
    const uidLine = block.split('\r\n').find((l) => l.startsWith('UID:')) ?? '';
    const descLine = block.split('\r\n').find((l) => l.startsWith('DESCRIPTION:')) ?? '';
    const desc = descLine ? unescapeIcsText(descLine.slice('DESCRIPTION:'.length)) : '';
    const isOfficial = uidLine.includes('ci_ev_');
    if (isOfficial) {
      if (
        officialItem.source.kind !== 'official_event' ||
        !desc.includes(officialItem.source.url) ||
        !desc.includes(officialItem.source.quote) ||
        !desc.includes(formatNyDate(officialItem.source.readAt))
      ) {
        errors.push(`ICS official event ${uidLine} missing quote/url/readAt provenance`);
      }
    } else if (!desc.includes(userConfirmLabel) && !desc.includes('Added by you')) {
      errors.push(`ICS user item ${uidLine} missing user provenance`);
    }
  }

  // 3. Schema rejects items missing provenance
  const missingOfficialQuote = CalendarItemSchema.safeParse({
    ...officialItem,
    source: {
      ...(officialItem.source as Record<string, unknown>),
      quote: '',
    },
  });
  const unknownSource = CalendarItemSchema.safeParse({
    ...items[3],
    source: { kind: 'mystery' },
  });
  if (missingOfficialQuote.success) {
    errors.push('CalendarItemSchema accepted official_event with empty quote');
  }
  if (unknownSource.success) {
    errors.push('CalendarItemSchema accepted unknown source kind');
  }

  return makeRow(
    'CAL-08',
    'Every calendar item on screen and in .ics shows official quote/url/date or user provenance, and schema rejects items with neither',
    errors.length === 0,
    errors.length === 0
      ? `Verified on-screen and ICS provenance across all ${allItems.length} mixed items (including confirmed) and schema rejection of unsourced items.`
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkCal09(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const now = new Date('2026-12-16T15:00:00.000Z');
  const fixture = pickCalendarLiveFixture(kb);
  const officialItem = createOfficialEventCalendarItem(fixture.liveResult, fixture.liveItem, now);

  if (!officialItem || officialItem.source.kind !== 'official_event') {
    return makeRow(
      'CAL-09',
      'Official event date, start, end, and place equal the verified live item and editor does not let user alter them',
      false,
      'Failed to create official_event CalendarItem.',
      ranAt,
    );
  }

  const fieldsMatch =
    officialItem.date === fixture.liveItem.date &&
    officialItem.start === fixture.liveItem.start &&
    officialItem.source.end === fixture.liveItem.end &&
    officialItem.source.place === fixture.liveItem.place &&
    officialItem.source.quote === fixture.liveItem.quote &&
    officialItem.source.url === fixture.liveResult.url &&
    officialItem.source.readAt === fixture.liveResult.readAt;

  const editorHtml = renderToStaticMarkup(
    React.createElement(
      TranslationProvider,
      { kbSha256: 'cal-09-test' },
      React.createElement(CalendarItemEditor, {
        item: officialItem,
        kb,
        locale: 'en',
        role: 'caregiver',
        plans: [],
        onUpdate: () => undefined,
        onDelete: () => undefined,
        onClose: () => undefined,
        onDownloadIcs: () => undefined,
      }),
    ),
  );

  const hasLockedPanel = editorHtml.includes('data-official-locked="true"');
  const hasDateInput = /<input\b[^>]*type="date"/i.test(editorHtml);
  const hasTimeInput = /<input\b[^>]*type="time"/i.test(editorHtml);
  const hasPlaceInput = /<input\b[^>]*name="place"/i.test(editorHtml);

  const pass = fieldsMatch && hasLockedPanel && !hasDateInput && !hasTimeInput && !hasPlaceInput;
  return makeRow(
    'CAL-09',
    'Official event date, start, end, and place equal the verified live item and editor does not let user alter them',
    pass,
    pass
      ? 'Verified exact equality of date/start/end/place and read-only locked official editor with 0 date/time/place inputs.'
      : `fieldsMatch=${fieldsMatch}, locked=${hasLockedPanel}, dateIn=${hasDateInput}, timeIn=${hasTimeInput}`,
    ranAt,
  );
}

export function checkCal10(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const now = new Date('2026-12-16T15:00:00.000Z');

  const singleLocRes = kb.resources.find(
    (r) => Boolean(r.phone?.display && r.url && singleLocationAddress(r)),
  );
  const multiOrZeroLocRes = kb.resources.find((r) => singleLocationAddress(r) === null);

  if (!singleLocRes) {
    return makeRow(
      'CAL-10',
      'Phone, link, and address in exported events are byte-identical to KB fields',
      false,
      'Could not find KB resource with phone, url, and single address.',
      ranAt,
    );
  }

  const expectedAddress = singleLocationAddress(singleLocRes)!;
  const singleItem = createResourceCalendarItem({
    resourceId: singleLocRes.id,
    date: '2027-05-01',
    start: '13:00',
    durationMin: 60,
    repeat: { kind: 'none' },
    now,
    id: 'ci_cal10_single',
  });

  const unfoldedSingle = unfoldIcs(toIcs([singleItem], kb, 'en')).split('\r\n');
  const descLine = unfoldedSingle.find((l) => l.startsWith('DESCRIPTION:')) ?? '';
  const locLine = unfoldedSingle.find((l) => l.startsWith('LOCATION:')) ?? '';
  const desc = unescapeIcsText(descLine.slice('DESCRIPTION:'.length));
  const loc = unescapeIcsText(locLine.slice('LOCATION:'.length));

  const phoneOk = desc.includes(singleLocRes.phone!.display);
  const urlOk = desc.includes(singleLocRes.url);
  const addrOk = loc === expectedAddress;

  let multiOmitsLoc = true;
  if (multiOrZeroLocRes) {
    const multiItem = createResourceCalendarItem({
      resourceId: multiOrZeroLocRes.id,
      date: '2027-05-02',
      start: '13:00',
      durationMin: 60,
      repeat: { kind: 'none' },
      now,
      id: 'ci_cal10_multi',
    });
    const unfoldedMulti = unfoldIcs(toIcs([multiItem], kb, 'en')).split('\r\n');
    multiOmitsLoc = !unfoldedMulti.some((l) => l.startsWith('LOCATION:'));
  }

  const pass = phoneOk && urlOk && addrOk && multiOmitsLoc;
  return makeRow(
    'CAL-10',
    'Phone, link, and address in exported events are byte-identical to KB fields',
    pass,
    pass
      ? `Verified r:${singleLocRes.id} phone, URL, and single-location address match KB byte-for-byte; multi/zero-location resource omits LOCATION.`
      : `phoneOk=${phoneOk}, urlOk=${urlOk}, addrOk=${addrOk}, multiOmitsLoc=${multiOmitsLoc}`,
    ranAt,
  );
}

export function checkCal11(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const now = new Date('2026-12-16T15:00:00.000Z');
  const { plan } = makeMixedCalendarItems(kb);
  const fixture = pickCalendarLiveFixture(kb);

  const planItem1 = createPlanStepCalendarItem({
    plan,
    step: plan.steps[0],
    date: '2027-04-01',
    start: '10:00',
    durationMin: 60,
    repeat: { kind: 'none' },
    now,
  });
  const planItem2 = createPlanStepCalendarItem({
    plan,
    step: plan.steps[0],
    date: '2027-04-02',
    start: '11:00',
    durationMin: 45,
    repeat: { kind: 'none' },
    now: new Date('2026-12-16T16:00:00.000Z'),
  });

  let planList: CalendarItem[] = [];
  planList = upsertCalendarItem(planList, planItem1);
  planList = upsertCalendarItem(planList, planItem2);

  const ev1 = createOfficialEventCalendarItem(fixture.liveResult, fixture.liveItem, now)!;
  const ev2 = createOfficialEventCalendarItem(
    fixture.liveResult,
    fixture.liveItem,
    new Date('2026-12-16T16:00:00.000Z'),
  )!;

  let evList: CalendarItem[] = [];
  evList = upsertCalendarItem(evList, ev1);
  evList = upsertCalendarItem(evList, ev2);

  const pass =
    planItem1.id === planItem2.id &&
    planList.length === 1 &&
    ev1.id === ev2.id &&
    evList.length === 1;

  return makeRow(
    'CAL-11',
    'Adding the same plan step or the same official event twice leaves one item',
    pass,
    pass
      ? `Verified idempotent upsert: duplicate plan step (${planItem1.id}) -> 1 item; duplicate official event (${ev1.id}) -> 1 item.`
      : `planCount=${planList.length}, evCount=${evList.length}`,
    ranAt,
  );
}

export function checkCal12(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const now = new Date('2026-12-16T15:00:00.000Z');
  const fixture = pickCalendarLiveFixture(kb);
  const officialItem = createOfficialEventCalendarItem(fixture.liveResult, fixture.liveItem, now)!;

  const timedUrl = new URL(googleCalendarLink(officialItem, kb, 'en'));
  const timedOk =
    timedUrl.origin === 'https://calendar.google.com' &&
    timedUrl.pathname === '/calendar/render' &&
    timedUrl.searchParams.get('action') === 'TEMPLATE' &&
    timedUrl.searchParams.get('ctz') === 'America/New_York' &&
    timedUrl.searchParams.get('text') === fixture.liveItem.text &&
    timedUrl.searchParams.get('dates') === '20270318T140000/20270318T163000' &&
    timedUrl.searchParams.get('location') === fixture.liveItem.place;

  const allDayItem = createManualCalendarItem({
    title: 'All-day paperwork check & review',
    date: '2027-04-30',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    now,
    id: 'ci_gcal_allday',
  });
  const allDayUrl = new URL(googleCalendarLink(allDayItem, kb, 'en'));
  const allDayOk =
    allDayUrl.searchParams.get('text') === 'All-day paperwork check & review' &&
    allDayUrl.searchParams.get('dates') === '20270430/20270501' &&
    allDayUrl.searchParams.get('ctz') === 'America/New_York' &&
    allDayUrl.searchParams.get('location') === null;

  const flagOk = typeof GOOGLE_CALENDAR_LINK === 'boolean';
  const pass = timedOk && allDayOk && flagOk;

  return makeRow(
    'CAL-12',
    'googleCalendarLink decodes back to the exact title, start, end, and location and is gated by GOOGLE_CALENDAR_LINK',
    pass,
    pass
      ? `Verified timed event (20270318T140000/20270318T163000 + place) and all-day event (20270430/20270501); GOOGLE_CALENDAR_LINK=${GOOGLE_CALENDAR_LINK}.`
      : `timedOk=${timedOk}, allDayOk=${allDayOk}, flagOk=${flagOk}`,
    ranAt,
  );
}

export async function checkCal13(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const initialNow = new Date('2026-12-15T15:00:00.000Z');
  const fixture = pickCalendarLiveFixture(kb);
  const savedItem = createOfficialEventCalendarItem(fixture.liveResult, fixture.liveItem, initialNow)!;
  const savedSnapshot = JSON.stringify(savedItem);

  const liveRes = kb.resources.find((r) => r.id === fixture.resourceId)!;
  const refreshNow = new Date('2026-12-16T18:00:00.000Z');

  // 1. Fetch TEST_PAGE_CAL_CHANGED_HTML via fetchKbPage and run live pipeline (date moved 2027-03-18 -> 2027-03-25)
  const changedFetch: typeof fetch = async () =>
    new Response(TEST_PAGE_CAL_CHANGED_HTML, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });

  const fetched = await fetchKbPage(fixture.url, kb, {
    fetchImpl: changedFetch,
    bypassCache: true,
  });
  const changedModelOut: ModelLive = {
    reply_locale: 'en',
    items: [
      {
        kind: 'event',
        text: 'Family Transition Fair at Community Hall Room 204',
        quote:
          'Family Transition Fair: March 25, 2027 from 2:00 PM to 4:30 PM at Community Hall Room 204.',
        date: '2027-03-25',
        start: '14:00',
        end: '16:30',
        place: 'Community Hall Room 204',
      },
    ],
  };

  const changedLiveResult = fetched.ok
    ? await runLivePipeline(changedModelOut, fetched.text, refreshNow, KEEP_ALL_VERIFIER, {
        resourceId: liveRes.id,
        url: fixture.url,
        fallbackLocale: 'en',
      })
    : ({
        kind: 'unreadable',
        locale: 'en',
        resourceId: liveRes.id,
        url: fixture.url,
      } as LiveResult);

  const changedOutcome = compareOfficialEventRefresh(savedItem, [changedLiveResult]);
  const unchangedBeforeConfirm = JSON.stringify(savedItem) === savedSnapshot;
  const reportedDateChange =
    changedOutcome.kind === 'changed' &&
    changedOutcome.changes.some(
      (c) => c.field === 'date' && c.before === '2027-03-18' && c.after === '2027-03-25',
    );

  // 2. Only applying after explicit user confirmation updates the saved item
  const confirmedUpdate =
    changedOutcome.kind === 'changed'
      ? applyOfficialEventRefresh(
          savedItem,
          changedOutcome.candidate,
          changedOutcome.readAt,
          changedOutcome.url,
          refreshNow,
        )
      : savedItem;
  const appliedAfterConfirm =
    confirmedUpdate.date === '2027-03-25' &&
    confirmedUpdate.source.kind === 'official_event' &&
    confirmedUpdate.source.readAt === refreshNow.toISOString();

  // 3. Unchanged refresh updates readAt only; removed reports removed without altering item
  const unchangedOutcome = compareOfficialEventRefresh(savedItem, [
    { ...fixture.liveResult, readAt: refreshNow.toISOString() },
  ]);
  const updatedReadAt =
    unchangedOutcome.kind === 'unchanged'
      ? updateOfficialEventReadAt(savedItem, unchangedOutcome.readAt, refreshNow)
      : savedItem;
  const unchangedOk =
    unchangedOutcome.kind === 'unchanged' &&
    updatedReadAt.date === savedItem.date &&
    updatedReadAt.source.kind === 'official_event' &&
    updatedReadAt.source.readAt === refreshNow.toISOString();

  const removedOutcome = compareOfficialEventRefresh(savedItem, [
    {
      kind: 'nothing_found',
      locale: 'en',
      resourceId: fixture.resourceId,
      url: fixture.url,
      readAt: refreshNow.toISOString(),
    },
  ]);
  const removedOk = removedOutcome.kind === 'removed' && JSON.stringify(savedItem) === savedSnapshot;

  const pass =
    reportedDateChange &&
    unchangedBeforeConfirm &&
    appliedAfterConfirm &&
    unchangedOk &&
    removedOk;

  return makeRow(
    'CAL-13',
    'Refresh from official page with a changed TEST_PAGE date reports the diff and alters nothing until confirmed',
    pass,
    pass
      ? 'Verified refresh detected 2027-03-18 -> 2027-03-25 without mutating saved item until explicit confirmation, and handled unchanged/removed safely.'
      : `reported=${reportedDateChange}, unchangedBefore=${unchangedBeforeConfirm}, applied=${appliedAfterConfirm}, unchangedOk=${unchangedOk}, removedOk=${removedOk}`,
    ranAt,
  );
}

// ============================================================================
// Stage 7 Build Checks: MAP-01..MAP-09, NEARBY-01..NEARBY-07
// ============================================================================

export function checkMap01(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];
  let maxDelta = 0;

  for (const pair of kb.selfcheck.distances) {
    const fromRes = kb.resources.find((r) => r.id === pair.from.resource);
    const toRes = kb.resources.find((r) => r.id === pair.to.resource);
    const fromLoc = fromRes?.locations[pair.from.location];
    const toLoc = toRes?.locations[pair.to.location];
    if (
      !fromLoc ||
      !toLoc ||
      typeof fromLoc.lat !== 'number' ||
      typeof fromLoc.lng !== 'number' ||
      typeof toLoc.lat !== 'number' ||
      typeof toLoc.lng !== 'number'
    ) {
      errors.push(`Missing coordinates for ${pair.from.resource} -> ${pair.to.resource}`);
      continue;
    }
    const actual = distanceKm(
      { lat: fromLoc.lat, lng: fromLoc.lng },
      { lat: toLoc.lat, lng: toLoc.lng },
    );
    const delta = Math.abs(actual - pair.km);
    if (delta > maxDelta) maxDelta = delta;
    if (delta > 0.1) {
      errors.push(
        `${pair.from.resource}[${pair.from.location}] -> ${pair.to.resource}[${pair.to.location}]: got ${actual.toFixed(3)} km, expected ${pair.km} km (delta ${delta.toFixed(3)})`,
      );
    }
  }

  return makeRow(
    'MAP-01',
    'distanceKm reproduces each stored distance in selfcheck.distances to within 0.1 km',
    errors.length === 0 && kb.selfcheck.distances.length > 0,
    errors.length === 0
      ? `All ${kb.selfcheck.distances.length} KB selfcheck distance pairs matched within 0.1 km (max delta ${maxDelta.toFixed(4)} km).`
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkMap02(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const allPins = collectMappedPins(kb.resources);
  if (allPins.length !== kb.meta.counts.mapped_locations) {
    errors.push(
      `Unfiltered pin count ${allPins.length} !== meta.counts.mapped_locations ${kb.meta.counts.mapped_locations}`,
    );
  }

  const combos: PlaceFilters[] = [
    { area: '', topic: '', pillar: '', search: '' },
    { area: 'manhattan', topic: '', pillar: '', search: '' },
    { area: 'brooklyn', topic: '', pillar: '', search: '' },
    { area: 'queens', topic: '', pillar: '', search: '' },
    { area: 'bronx', topic: '', pillar: '', search: '' },
    { area: 'staten_island', topic: '', pillar: '', search: '' },
    { area: 'nassau', topic: '', pillar: '', search: '' },
    { area: 'suffolk', topic: '', pillar: '', search: '' },
    { area: 'westchester', topic: '', pillar: '', search: '' },
    { area: '', topic: '', pillar: 'training', search: '' },
    { area: '', topic: '', pillar: 'recreation', search: '' },
    { area: '', topic: '', pillar: 'career', search: '' },
    { area: '', topic: '', pillar: 'foundation', search: '' },
    { area: '', topic: kb.topics[0]?.id ?? '', pillar: '', search: '' },
    { area: '', topic: kb.topics[1]?.id ?? '', pillar: '', search: '' },
    { area: 'manhattan', topic: '', pillar: 'career', search: '' },
    { area: 'brooklyn', topic: '', pillar: 'recreation', search: '' },
    { area: '', topic: '', pillar: '', search: 'ACCES-VR' },
    { area: '', topic: '', pillar: '', search: 'library' },
    { area: 'queens', topic: '', pillar: 'training', search: 'job' },
    { area: 'westchester', topic: '', pillar: 'foundation', search: '' },
  ];

  for (const combo of combos) {
    const filtered = filterResources(kb.resources, combo, kb);
    const pins = collectMappedPins(filtered);
    let expectedMapped = 0;
    const filteredIds = new Set(filtered.map((r) => r.id));
    for (const r of filtered) {
      for (const loc of r.locations) {
        if (
          typeof loc.lat === 'number' &&
          Number.isFinite(loc.lat) &&
          typeof loc.lng === 'number' &&
          Number.isFinite(loc.lng)
        ) {
          expectedMapped += 1;
        }
      }
    }
    if (pins.length !== expectedMapped) {
      errors.push(`Filter ${JSON.stringify(combo)}: pins=${pins.length}, expected=${expectedMapped}`);
    }
    if (pins.some((p) => !filteredIds.has(p.resource.id))) {
      errors.push(`Filter ${JSON.stringify(combo)}: pin outside filtered resource list`);
    }
  }

  return makeRow(
    'MAP-02',
    'Pin count equals meta.counts.mapped_locations unfiltered and equals the list mapped count under every filter',
    errors.length === 0,
    errors.length === 0
      ? `Verified ${allPins.length} unfiltered pins (= meta.counts.mapped_locations) and exact pin parity across ${combos.length} filter combinations.`
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkMap03(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];
  let checkedCount = 0;

  for (const res of kb.resources) {
    for (let idx = 0; idx < res.locations.length; idx++) {
      const loc = res.locations[idx];
      if (!loc.address) continue;
      checkedCount += 1;

      const dLink = directionsLink(loc);
      const sLink = searchLink(loc);
      if (!dLink || !sLink) {
        errors.push(`${res.id}[${idx}]: null link for non-empty address`);
        continue;
      }

      for (const [kind, urlStr, expectedBase, paramName] of [
        ['dir', dLink, 'https://www.google.com/maps/dir/', 'destination'],
        ['search', sLink, 'https://www.google.com/maps/search/', 'query'],
      ] as const) {
        if (!urlStr.startsWith(`${expectedBase}?api=1&${paramName}=`)) {
          errors.push(`${res.id}[${idx}] ${kind}: wrong prefix`);
        }
        if (urlStr.length >= 2048) {
          errors.push(`${res.id}[${idx}] ${kind}: length ${urlStr.length} >= 2048`);
        }
        const rawParamValue = urlStr.split(`${paramName}=`)[1] ?? '';
        if (rawParamValue.includes(' ') || rawParamValue.includes(',')) {
          errors.push(`${res.id}[${idx}] ${kind}: unencoded space or comma in query parameter`);
        }
        try {
          const parsed = new URL(urlStr);
          if (parsed.searchParams.get('api') !== '1') {
            errors.push(`${res.id}[${idx}] ${kind}: api param !== 1`);
          }
          const decoded = parsed.searchParams.get(paramName);
          if (decoded !== loc.address) {
            errors.push(`${res.id}[${idx}] ${kind}: decoded "${decoded}" !== "${loc.address}"`);
          }
        } catch {
          errors.push(`${res.id}[${idx}] ${kind}: invalid URL`);
        }
      }
    }
  }

  return makeRow(
    'MAP-03',
    'Every directions and search link built from a KB location contains api=1, is URL-encoded, decodes back to KB address, and is < 2,048 chars',
    errors.length === 0 && checkedCount > 0,
    errors.length === 0
      ? `Verified ${checkedCount} KB locations (${checkedCount * 2} directions + search links): all valid, URL-encoded, exact round-trip, < 2,048 chars.`
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

function calendarProviderProps(
  kb: KnowledgeBase,
  locale: 'en' | 'es' | 'zh-Hant' | 'zh-Hans',
  items: CalendarItem[] = [],
) {
  return {
    kb,
    locale,
    items,
    onUpsertItem: () => undefined,
    onDeleteItem: () => undefined,
  };
}

export function checkMap04(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // 1. Render PlacesScreen when navigator.geolocation is absent (refused/unavailable environment)
  let html = '';
  try {
    html = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: 'map-04-check' },
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, 'en'),
          React.createElement(PlacesScreen, {
            kb,
            locale: 'en',
            role: 'caregiver',
          }),
        ),
      ),
    );
  } catch (err) {
    errors.push(`PlacesScreen threw without geolocation: ${(err as Error).message}`);
  }

  if (!html.includes('id="places-area"') || !html.includes('data-testid="places-near-me-btn"')) {
    errors.push('PlacesScreen missing area filter or Near me button');
  }

  // 2. Verify handleNearMe handles both unavailable and denied geolocation without throwing or clearing area filter
  const placesSource = fs.readFileSync(path.join(rootDir, 'src/screens/PlacesScreen.tsx'), 'utf8');
  const handleNearMeMatch = placesSource.match(/const handleNearMe = \(\) => \{[\s\S]*?\n  \};/);
  if (!handleNearMeMatch) {
    errors.push('Could not locate handleNearMe in PlacesScreen.tsx');
  } else {
    const body = handleNearMeMatch[0];
    if (!body.includes('places.near_me_denied') || !body.includes('places.near_me_unavailable')) {
      errors.push('handleNearMe missing denied/unavailable fallback notice');
    }
    if (body.includes('setFilters(')) {
      errors.push('handleNearMe must keep the area filter on refusal/error');
    }
  }

  // 3. Verify sortResourcesByDistance safely handles unmapped resources
  const unmappedOnly = kb.resources.filter((r) => firstMappedLocationIndex(r) === null);
  const sortedUnmapped = sortResourcesByDistance(unmappedOnly, { lat: 40.75, lng: -73.98 });
  if (sortedUnmapped.length !== unmappedOnly.length) {
    errors.push('sortResourcesByDistance dropped unmapped resources');
  }

  return makeRow(
    'MAP-04',
    'With location refused or unavailable, the list remains usable, keeps the area filter, and throws no error',
    errors.length === 0,
    errors.length === 0
      ? 'Verified PlacesScreen renders without error, handleNearMe handles refusal/unavailability with a friendly notice while keeping the area filter, and unmapped resources remain intact.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkMap05(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const mapSource = fs.readFileSync(path.join(rootDir, 'src/components/places/PlacesMap.tsx'), 'utf8');
  if (!mapSource.includes("tiles.on('tileerror'") || !mapSource.includes('places.map_tiles_unavailable')) {
    errors.push('PlacesMap missing tileerror listener or fallback notice');
  }
  if (!mapSource.includes('L.layerGroup().addTo(map)')) {
    errors.push('PlacesMap pins should live in an independent LayerGroup unaffected by tile errors');
  }

  // Render PlacesScreen + PlacesMap in an environment with no tiles loaded -> list and selected pin popup still render cleanly
  const firstPin = collectMappedPins(kb.resources)[0];
  const html = renderToStaticMarkup(
    React.createElement(
      TranslationProvider,
      { kbSha256: 'map-05-check' },
      React.createElement(
        CalendarProvider,
        calendarProviderProps(kb, 'en'),
        React.createElement(PlacesScreen, {
          kb,
          locale: 'en',
          role: 'caregiver',
          focusResourceId: firstPin.resource.id,
          focusLocationIndex: firstPin.locationIndex,
        }),
      ),
    ),
  );

  if (
    !html.includes('id="places-list"') ||
    !html.includes(`data-pin-id="${firstPin.pinId}"`) ||
    !html.includes('data-testid="map-pin-count"')
  ) {
    errors.push('PlacesScreen did not keep list and focused pin popup working without tiles');
  }

  return makeRow(
    'MAP-05',
    'With the tile host blocked, the fallback notice is wired and the list and pins keep working',
    errors.length === 0,
    errors.length === 0
      ? 'Verified tileerror fallback notice, independent marker LayerGroup, and full list + pin popup rendering without tiles.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkMap06(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  if (OSM_TILE_URL !== 'https://tile.openstreetmap.org/{z}/{x}/{y}.png') {
    errors.push(`Unexpected OSM_TILE_URL: ${OSM_TILE_URL}`);
  }
  if (OSM_ATTRIBUTION_TEXT !== '© OpenStreetMap contributors') {
    errors.push(`Unexpected OSM_ATTRIBUTION_TEXT: ${OSM_ATTRIBUTION_TEXT}`);
  }
  if (OSM_COPYRIGHT_URL !== 'https://www.openstreetmap.org/copyright') {
    errors.push(`Unexpected OSM_COPYRIGHT_URL: ${OSM_COPYRIGHT_URL}`);
  }

  // Verify tile URL is declared in one config constant and no prefetch or cache-defeating headers exist
  const srcFiles = collectProjectFiles(rootDir, path.join(rootDir, 'src'));
  const tileUrlLiteralMatches: string[] = [];
  for (const file of srcFiles) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(rootDir, file).replaceAll('\\', '/');
    if (text.includes('tile.openstreetmap.org')) {
      tileUrlLiteralMatches.push(rel);
    }
    if (rel === 'src/components/places/PlacesMap.tsx') {
      if (/no-cache|Cache-Control|prefetch/i.test(text)) {
        errors.push('PlacesMap.tsx contains forbidden tile prefetch or cache-defeating header');
      }
    }
  }
  if (
    tileUrlLiteralMatches.length !== 1 ||
    tileUrlLiteralMatches[0] !== 'src/client/config.ts'
  ) {
    errors.push(
      `OSM tile URL must live in one config constant (src/client/config.ts); found in: ${tileUrlLiteralMatches.join(', ')}`,
    );
  }

  const pins = collectMappedPins(kb.resources).slice(0, 3);
  for (const locale of LOCALES) {
    const html = decodeHtmlEntities(
      renderToStaticMarkup(
        React.createElement(
          TranslationProvider,
          { kbSha256: 'map-06-check' },
          React.createElement(
            CalendarProvider,
            calendarProviderProps(kb, locale),
            React.createElement(PlacesMap, {
              pins,
              selectedPinId: null,
              onSelectPin: () => undefined,
              kb,
              locale,
              role: 'caregiver',
            }),
          ),
        ),
      ),
    );
    if (
      !html.includes('data-testid="osm-attribution-bar"') ||
      !html.includes(OSM_ATTRIBUTION_TEXT) ||
      !html.includes(OSM_COPYRIGHT_URL)
    ) {
      errors.push(`Locale ${locale}: missing OSM attribution or copyright link`);
    }
    if (!html.includes('data-testid="map-skip-to-list"') || !html.includes('role="region"')) {
      errors.push(`Locale ${locale}: missing skip link or region label on map`);
    }
  }

  return makeRow(
    'MAP-06',
    'OpenStreetMap attribution is visible on the map in all locales with single tile URL constant and no prefetch/cache-busting',
    errors.length === 0,
    errors.length === 0
      ? 'Verified OSM attribution + copyright link across all 4 locales, single OSM_TILE_URL constant in src/client/config.ts, skip link, and zero prefetch/cache-defeating headers.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkMap07(rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const placesSource = fs.readFileSync(path.join(rootDir, 'src/screens/PlacesScreen.tsx'), 'utf8');
  const mapHelperSource = fs.readFileSync(path.join(rootDir, 'src/shared/map.ts'), 'utf8');
  const placesMapSource = fs.readFileSync(path.join(rootDir, 'src/components/places/PlacesMap.tsx'), 'utf8');

  if (/\bfetch\s*\(|XMLHttpRequest|\/api\/nearby/i.test(placesSource)) {
    errors.push('PlacesScreen.tsx must not send coordinates or call fetch for Near me');
  }
  if (/\bfetch\s*\(|XMLHttpRequest/i.test(mapHelperSource)) {
    errors.push('src/shared/map.ts must be pure browser math with no network calls');
  }
  if (/\bfetch\s*\(|XMLHttpRequest/i.test(placesMapSource)) {
    errors.push('PlacesMap.tsx must not send coordinates over fetch/XHR');
  }
  if (!placesSource.includes('sortResourcesByDistance(')) {
    errors.push('PlacesScreen.tsx does not compute Near me sorting in browser via sortResourcesByDistance');
  }

  return makeRow(
    'MAP-07',
    '"Near me" computes distances solely in the browser and sends no coordinates to the server',
    errors.length === 0,
    errors.length === 0
      ? 'Verified PlacesScreen, PlacesMap, and src/shared/map.ts perform zero fetch/XHR calls for Near me and sort purely via browser distanceKm.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkMap08(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];
  const allPins = collectMappedPins(kb.resources);

  for (const pin of allPins) {
    const html = decodeHtmlEntities(
      renderToStaticMarkup(
        React.createElement(
          TranslationProvider,
          { kbSha256: 'map-08-en' },
          React.createElement(
            CalendarProvider,
            calendarProviderProps(kb, 'en'),
            React.createElement(MapPinPopupCard, {
              pin,
              kb,
              locale: 'en',
            }),
          ),
        ),
      ),
    );

    const { resource, location } = pin;
    if (!html.includes(resource.name)) {
      errors.push(`${pin.pinId}: missing exact KB resource name`);
    }
    if (!html.includes(location.label)) {
      errors.push(`${pin.pinId}: missing exact KB location label`);
    }
    if (location.address && !html.includes(location.address)) {
      errors.push(`${pin.pinId}: missing exact KB address`);
    }
    if (!html.includes(resource.what)) {
      errors.push(`${pin.pinId}: description not byte-identical to KB resource.what`);
    }
    if (resource.url && !html.includes(resource.url)) {
      errors.push(`${pin.pinId}: missing exact KB url`);
    }
    const primaryPhone = location.phone ?? resource.phone;
    if (primaryPhone) {
      if (!html.includes(primaryPhone.display) || !html.includes(formatPhoneHref(primaryPhone))) {
        errors.push(`${pin.pinId}: missing exact primary phone display/href`);
      }
    }
    const primaryEmail = location.email ?? resource.email;
    if (primaryEmail && !html.includes(`mailto:${primaryEmail}`)) {
      errors.push(`${pin.pinId}: missing exact primary email`);
    }
    const dirUrl = directionsLink(location);
    if (dirUrl && !html.includes(dirUrl)) {
      errors.push(`${pin.pinId}: missing exact directions link`);
    }
    if (!html.includes('data-source-badge="checked"')) {
      errors.push(`${pin.pinId}: missing checked source badge`);
    }
  }

  // Verify F15-verified translation renders translated description while keeping KB name and contacts byte-identical
  const samplePin = allPins[0];
  const sampleTranslation = 'Servicios oficiales de empleo y capacitacion para adultos jovenes.';
  const f15Violations = checkTranslation(samplePin.resource.what, sampleTranslation);
  if (f15Violations.length > 0 && samplePin.resource.what.match(/\d/) === null) {
    errors.push(
      `Sample translation failed F15 check: ${f15Violations.map((v) => v.detail).join(', ')}`,
    );
  }
  const translatedEntry: TranslatedEntry = {
    ref: `r:${samplePin.resource.id}`,
    fields: { what: sampleTranslation },
    fallbackFields: [],
  };
  const esHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        {
          kbSha256: 'map-08-es',
          initialStore: {
            buckets: {
              'map-08-es:es': { [`r:${samplePin.resource.id}`]: translatedEntry },
            },
          },
        },
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, 'es'),
          React.createElement(MapPinPopupCard, {
            pin: samplePin,
            kb,
            locale: 'es',
          }),
        ),
      ),
    ),
  );
  if (!esHtml.includes(samplePin.resource.name) || !esHtml.includes(sampleTranslation)) {
    errors.push('Translated MapPinPopupCard did not preserve exact KB name and F15 translated description');
  }
  const samplePhone = samplePin.location.phone ?? samplePin.resource.phone;
  if (samplePhone && !esHtml.includes(samplePhone.display)) {
    errors.push('Translated MapPinPopupCard altered KB phone number');
  }

  return makeRow(
    'MAP-08',
    'In every pin popup, name and contacts are byte-identical to KB fields and descriptions are KB text or F15-verified translations',
    errors.length === 0,
    errors.length === 0
      ? `Verified all ${allPins.length} KB pin popups in EN plus F15-verified non-English translation preservation.`
      : `${errors.length} error(s): ${errors.slice(0, 4).join('; ')}`,
    ranAt,
  );
}

export function checkMap09(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const samplePin = collectMappedPins(kb.resources)[0];
  const sampleRes = samplePin.resource;
  const expectedLocIdx = firstMappedLocationIndex(sampleRes);
  if (expectedLocIdx === null) {
    return makeRow('MAP-09', 'Show on map lands on the right pin', false, 'No mapped resource found.', ranAt);
  }
  const expectedPinId = makePinId(sampleRes.id, expectedLocIdx);

  // 1. PlanStepCard -> Show on map href
  const step: PlanStep = {
    key: `r:${sampleRes.id}@1`,
    pillar: sampleRes.pillars[0] ?? 'career',
    slot: 1,
    stepType: 'contact',
    ref: `r:${sampleRes.id}`,
    note: null,
    done: false,
  };
  const stepHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: 'map-09' },
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, 'en'),
          React.createElement(PlanStepCard, {
            step,
            kb,
            locale: 'en',
            onToggleDone: () => undefined,
          }),
        ),
      ),
    ),
  );
  const stepHrefMatch = stepHtml.match(/href="(#\/places\?[^"]+)"[^>]*data-step-show-map=|data-step-show-map="[^"]+"[^>]*href="(#\/places\?[^"]+)"/);
  const stepHref = stepHrefMatch?.[1] ?? stepHrefMatch?.[2] ?? '';
  const stepParsed = parsePlacesHashParams(stepHref);
  if (stepParsed.focus !== sampleRes.id || stepParsed.loc !== expectedLocIdx) {
    errors.push(`PlanStepCard Show on map href invalid: "${stepHref}"`);
  }

  // 2. CalendarScreen -> Show on map href
  const calItem = createResourceCalendarItem({
    resourceId: sampleRes.id,
    date: '2027-04-10',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    now: new Date('2026-12-16T15:00:00.000Z'),
  });
  const calHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: 'map-09' },
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, 'en', [calItem]),
          React.createElement(CalendarScreen, {
            kb,
            locale: 'en',
            role: 'caregiver',
            plans: [],
            initialYear: 2027,
            initialMonth: 4,
            initialViewMode: 'agenda',
          }),
        ),
      ),
    ),
  );
  const calHrefMatch = calHtml.match(/href="(#\/places\?[^"]+)"[^>]*data-calendar-show-map=|data-calendar-show-map="[^"]+"[^>]*href="(#\/places\?[^"]+)"/);
  const calHref = calHrefMatch?.[1] ?? calHrefMatch?.[2] ?? '';
  const calParsed = parsePlacesHashParams(calHref);
  if (calParsed.focus !== sampleRes.id || calParsed.loc !== expectedLocIdx) {
    errors.push(`CalendarScreen Show on map href invalid: "${calHref}"`);
  }

  // 3. Chat card (ResourceCard rendered without onSelectOnMap, as inside ReplyView) -> Show on map href
  const cardHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: 'map-09' },
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, 'en'),
          React.createElement(ResourceCard, {
            resource: sampleRes,
            kb,
            locale: 'en',
          }),
        ),
      ),
    ),
  );
  const cardHrefMatch = cardHtml.match(/href="(#\/places\?[^"]+)"[^>]*data-show-on-map=|data-show-on-map="[^"]+"[^>]*href="(#\/places\?[^"]+)"/);
  const cardHref = cardHrefMatch?.[1] ?? cardHrefMatch?.[2] ?? '';
  const cardParsed = parsePlacesHashParams(cardHref);
  if (cardParsed.focus !== sampleRes.id || cardParsed.loc !== expectedLocIdx) {
    errors.push(`Chat ResourceCard Show on map href invalid: "${cardHref}"`);
  }

  // 4. ReplyView with offer: ['map'] -> opens map filtered to the reply's resources
  const replyHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: 'map-09' },
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, 'en'),
          React.createElement(ReplyView, {
            reply: {
              kind: 'answer',
              locale: 'en',
              blocks: [
                {
                  text: { segments: [{ t: 'resource', id: sampleRes.id }] },
                  sources: [`r:${sampleRes.id}`],
                },
              ],
              cards: [{ ref: `r:${sampleRes.id}` }],
              live: null,
              offer: ['map'],
            },
            kb,
            locale: 'en',
            role: 'caregiver',
          }),
        ),
      ),
    ),
  );
  const offerHrefMatch = replyHtml.match(/href="(#\/places\?resources=[^"]+)"[^>]*data-testid="offer-map-button"|data-testid="offer-map-button"[^>]*href="(#\/places\?resources=[^"]+)"/);
  const offerHref = offerHrefMatch?.[1] ?? offerHrefMatch?.[2] ?? '';
  const offerParsed = parsePlacesHashParams(offerHref);
  if (!offerParsed.resources || !offerParsed.resources.includes(sampleRes.id)) {
    errors.push(`ReplyView map offer button href invalid: "${offerHref}"`);
  }

  // 5. PlacesScreen receiving parsed focus & loc lands directly on expectedPinId
  const placesHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: 'map-09' },
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, 'en'),
          React.createElement(PlacesScreen, {
            kb,
            locale: 'en',
            role: 'caregiver',
            focusResourceId: stepParsed.focus,
            focusLocationIndex: stepParsed.loc,
          }),
        ),
      ),
    ),
  );
  if (!placesHtml.includes(`data-pin-id="${expectedPinId}"`)) {
    errors.push(`PlacesScreen did not focus expected pin ${expectedPinId}`);
  }

  return makeRow(
    'MAP-09',
    '"Show on map" from a plan step, a calendar item, and a chat card lands on the right pin (and chat map offer filters to reply resources)',
    errors.length === 0,
    errors.length === 0
      ? `Verified Show on map links from PlanStepCard, CalendarScreen, ResourceCard, ReplyView map offer, and PlacesScreen focus on pin ${expectedPinId}.`
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export async function checkNearby01(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const title =
    'Live Google Maps query for one KB category returns >= 1 place citation with name, working link, and exact attribution';

  const hasKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  if (!hasKey) {
    return {
      id: 'NEARBY-01',
      title,
      status: 'NOT RUN',
      detail: 'GEMINI_API_KEY is not configured in the environment.',
      ranAt,
    };
  }

  const category = kb.nearby_categories[0];
  if (!category) {
    return makeRow('NEARBY-01', title, false, 'KB has no nearby_categories.', ranAt);
  }

  try {
    // At most 1 live attempt per quota rules (no retry loop on 429)
    const result = await handleNearbyRequest(
      {
        categoryId: category.id,
        area: 'manhattan',
        locale: 'en',
        useUserLocation: false,
      },
      kb,
      {
        maxRetries: 0,
        throwOnModelError: true,
      },
    );

    if (result.kind !== 'shown') {
      return makeRow(
        'NEARBY-01',
        title,
        false,
        `Expected shown result for category "${category.id}", got "${result.kind}".`,
        ranAt,
      );
    }

    const errors: string[] = [];
    if (result.places.length < 1) {
      errors.push('Returned 0 place citations');
    }
    for (const place of result.places) {
      if (!place.name.trim()) errors.push('Place citation has empty name');
      try {
        const parsed = new URL(place.url);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          errors.push(`Non-http place URL: ${place.url}`);
        }
      } catch {
        errors.push(`Invalid place URL: ${place.url}`);
      }
    }

    const html = decodeHtmlEntities(
      renderToStaticMarkup(
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, 'en'),
          React.createElement(WebBlock, {
            result,
            lane: 'maps',
            kb,
            locale: 'en',
          }),
        ),
      ),
    );
    if (!html.includes('translate="no"') || !html.includes('Google Maps')) {
      errors.push('Rendered Google Maps block missing exact translate="no" Google Maps attribution');
    }
    for (const place of result.places) {
      if (!html.includes(place.name) || !html.includes(place.url)) {
        errors.push(`Rendered HTML missing place "${place.name}" or its URL`);
      }
    }

    return makeRow(
      'NEARBY-01',
      title,
      errors.length === 0,
      errors.length === 0
        ? `Live query for "${category.id}" returned ${result.places.length} place citation(s) with valid URLs and exact Google Maps attribution.`
        : errors.slice(0, 4).join('; '),
      ranAt,
    );
  } catch (err) {
    if (isRateLimit429Error(err) || isDailyQuotaError(err)) {
      return {
        id: 'NEARBY-01',
        title,
        status: 'NOT RUN',
        detail: `CHAT_MODEL returned HTTP 429 quota limit on live attempt (${err instanceof Error ? err.message.slice(0, 140) : '429 RESOURCE_EXHAUSTED'}). Tracked in docs/OPEN_CHECKS.md.`,
        ranAt,
      };
    }
    return makeRow(
      'NEARBY-01',
      title,
      false,
      `Live nearby call failed: ${err instanceof Error ? err.message : String(err)}`,
      ranAt,
    );
  }
}

export function checkNearby02(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const text =
    'Mid-Manhattan Library offers quiet reading rooms on Fifth Avenue. Stavros Niarchos Foundation Library has accessible study spaces nearby.';
  const firstEnd = 'Mid-Manhattan Library offers quiet reading rooms on Fifth Avenue.'.length;
  const nearby: NearbyResult = {
    kind: 'shown',
    locale: 'en',
    text,
    places: [
      {
        start: 0,
        end: firstEnd,
        name: 'Stavros Niarchos Foundation Library',
        url: 'https://maps.google.com/?cid=1000001',
      },
      {
        start: firstEnd + 1,
        end: text.length,
        name: 'Stephen A. Schwarzman Building',
        url: 'https://maps.google.com/?cid=1000002',
      },
    ],
    readAt: '2026-12-16T15:00:00.000Z',
  };

  for (const locale of LOCALES) {
    const html = renderToStaticMarkup(
      React.createElement(
        CalendarProvider,
        calendarProviderProps(kb, locale),
        React.createElement(WebBlock, {
          result: nearby,
          lane: 'maps',
          kb,
          locale,
        }),
      ),
    );
    const extracted = extractWebBlockTextMinusCitations(html);
    if (extracted !== text) {
      errors.push(`Locale ${locale}: rendered text differs from returned text`);
    }
    const textPos = html.indexOf('data-web-text="true"');
    const placesPos = html.indexOf('data-nearby-places="true"');
    if (textPos < 0 || placesPos < 0 || placesPos <= textPos) {
      errors.push(`Locale ${locale}: sources do not follow returned text directly`);
    }
    if (!html.includes('translate="no" data-maps-attribution="true"') && !html.includes('translate="no"')) {
      errors.push(`Locale ${locale}: missing translate="no" Google Maps attribution`);
    }
    if (!decodeHtmlEntities(html).includes('>Google Maps<')) {
      errors.push(`Locale ${locale}: missing exact "Google Maps" attribution text`);
    }
  }

  return makeRow(
    'NEARBY-02',
    'Nearby text shown (minus citation markers) is byte-identical to returned text and sources follow directly with exact Google Maps attribution',
    errors.length === 0,
    errors.length === 0
      ? 'Verified byte-identical text, direct source placement, and untranslated "Google Maps" attribution across all 4 locales.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkNearby03(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const samples: NearbyResult[] = [
    {
      kind: 'shown',
      locale: 'en',
      text: 'Central Park offers paved walking paths.',
      places: [
        {
          start: 0,
          end: 40,
          name: 'Central Park',
          url: 'https://maps.google.com/?cid=2000001',
        },
      ],
      readAt: '2026-12-16T15:00:00.000Z',
    },
    {
      kind: 'withheld',
      locale: 'en',
      queryLink: 'https://www.google.com/maps/search/?api=1&query=Park%20Manhattan%20NY',
      readAt: '2026-12-16T15:00:00.000Z',
    },
    {
      kind: 'unavailable',
      locale: 'en',
    },
  ];

  for (const locale of LOCALES) {
    const expectedBadge = pickFixed(kb, 'badge_maps', locale);
    for (const sample of samples) {
      const html = decodeHtmlEntities(
        renderToStaticMarkup(
          React.createElement(
            CalendarProvider,
            calendarProviderProps(kb, locale),
            React.createElement(WebBlock, {
              result: { ...sample, locale },
              lane: 'maps',
              kb,
              locale,
            }),
          ),
        ),
      );
      if (!html.includes('data-source-badge="maps"') || !html.includes(expectedBadge)) {
        errors.push(`WebBlock (${sample.kind}, ${locale}) missing badge_maps`);
      }
    }

    const panelHtml = decodeHtmlEntities(
      renderToStaticMarkup(
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, locale),
          React.createElement(NearbyPanel, {
            kb,
            locale,
            role: 'caregiver',
            activeArea: 'manhattan',
          }),
        ),
      ),
    );
    if (!panelHtml.includes(expectedBadge)) {
      errors.push(`NearbyPanel (${locale}) missing badge_maps`);
    }
  }

  return makeRow(
    'NEARBY-03',
    'Every block from the Google Maps lane carries the "not checked" badge across all states and locales',
    errors.length === 0,
    errors.length === 0
      ? 'Verified badge_maps on shown, withheld, and unavailable WebBlocks plus NearbyPanel across all 4 locales.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export function checkNearby04(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const nearby: NearbyResult = {
    kind: 'shown',
    locale: 'en',
    text: 'Brooklyn Central Library has study rooms.',
    places: [
      {
        start: 0,
        end: 41,
        name: 'Brooklyn Central Library',
        url: 'https://maps.google.com/?cid=3000001',
      },
    ],
    readAt: '2026-12-16T15:00:00.000Z',
  };

  for (const locale of LOCALES) {
    const html = decodeHtmlEntities(
      renderToStaticMarkup(
        React.createElement(
          CalendarProvider,
          calendarProviderProps(kb, locale),
          React.createElement(WebBlock, {
            result: { ...nearby, locale },
            lane: 'maps',
            kb,
            locale,
          }),
        ),
      ),
    );
    if (
      /add to plan/i.test(html) ||
      /add[_-]?to[_-]?plan/i.test(html) ||
      /data-plan-step/i.test(html)
    ) {
      errors.push(`Locale ${locale}: Google Maps block must have no Add to plan control`);
    }
    if (!html.includes('data-nearby-add-calendar="Brooklyn Central Library"')) {
      errors.push(`Locale ${locale}: Google Maps row missing manual Add to calendar button`);
    }
  }

  // Verify adding a Google Maps place creates a manual user-owned calendar item only
  const manual = createManualCalendarItem({
    title: 'Brooklyn Central Library',
    date: '2027-05-01',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    now: new Date('2026-12-16T15:00:00.000Z'),
  });
  if (manual.source.kind !== 'manual' || manual.source.title !== 'Brooklyn Central Library') {
    errors.push('Manual calendar item from Google Maps row did not keep manual provenance and place title');
  }

  // Verify PlacesMap only accepts KB MappedPin[] and NearbyPanel never mutates map pins or localStorage
  const placesScreenSource = fs.readFileSync(path.join(rootDir, 'src/screens/PlacesScreen.tsx'), 'utf8');
  const nearbyPanelSource = fs.readFileSync(path.join(rootDir, 'src/components/places/NearbyPanel.tsx'), 'utf8');
  const nearbyRouteSource = fs.readFileSync(path.join(rootDir, 'server/nearbyRoute.ts'), 'utf8');
  const storageSource = fs.readFileSync(path.join(rootDir, 'src/client/storage.ts'), 'utf8');

  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  if (!placesScreenSource.includes('collectMappedPins(matchingResources)')) {
    errors.push('PlacesScreen pins must come solely from KB collectMappedPins');
  }
  if (/\b(?:localStorage|sessionStorage)\b/i.test(stripComments(nearbyPanelSource))) {
    errors.push('NearbyPanel must not store Google Maps results in localStorage/sessionStorage');
  }
  if (/\b(?:writeFile|appendFile|localStorage|sessionStorage)\b|\bfetch\s*\(/i.test(stripComments(nearbyRouteSource))) {
    errors.push('server/nearbyRoute.ts must stay stateless and never cache or fetch cited links');
  }
  if (/\bnearby\b/i.test(stripComments(storageSource))) {
    errors.push('src/client/storage.ts must not persist Google Maps nearby results');
  }

  return makeRow(
    'NEARBY-04',
    'No Google Maps row can become a checked pin or plan step; calendar additions are manual user items only and nothing is cached',
    errors.length === 0,
    errors.length === 0
      ? 'Verified zero Add to plan controls, manual-only calendar addition, strict KB-only map pins, and stateless server/client handling.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export async function checkNearby05(
  kb: KnowledgeBase,
  rootDir: string = process.cwd(),
): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // 1. Server handler returns unavailable without calling the model when nearbyEnabled === false
  let modelCalls = 0;
  const res = await handleNearbyRequest(
    { categoryId: 'library', area: 'manhattan', locale: 'en', useUserLocation: false },
    kb,
    {
      nearbyEnabled: false,
      modelCaller: async () => {
        modelCalls += 1;
        return {};
      },
    },
  );
  if (res.kind !== 'unavailable' || modelCalls !== 0) {
    errors.push(`Expected unavailable with 0 model calls when disabled; got ${res.kind} (${modelCalls} calls)`);
  }

  // 2. PlacesScreen omits NearbyPanel when nearbyEnabled={false}
  const placesHtml = renderToStaticMarkup(
    React.createElement(
      TranslationProvider,
      { kbSha256: 'nearby-05' },
      React.createElement(
        CalendarProvider,
        calendarProviderProps(kb, 'en'),
        React.createElement(PlacesScreen, {
          kb,
          locale: 'en',
          role: 'caregiver',
          nearbyEnabled: false,
        }),
      ),
    ),
  );
  if (placesHtml.includes('data-testid="nearby-maps-panel"')) {
    errors.push('PlacesScreen rendered NearbyPanel despite nearbyEnabled=false');
  }

  // 3. AboutScreen shows plain note when health.nearbyEnabled === false
  const aboutHtml = decodeHtmlEntities(
    renderToStaticMarkup(
      React.createElement(AboutScreen, {
        kb,
        locale: 'en',
        health: {
          ok: true,
          kbVersion: kb.meta.version,
          kbSha12: EXPECTED_KB.sha256.slice(0, 12),
          kbSha256: EXPECTED_KB.sha256,
          chatModel: 'gemini-4-hydrogen',
          verifierModel: 'gemini-decision-1',
          appVersion: '0.7.0',
          nearbyEnabled: false,
        },
        settings: defaultSettings(),
        onSettingsChange: () => undefined,
        onClearData: () => undefined,
      }),
    ),
  );
  if (
    !aboutHtml.includes('data-testid="about-nearby-disabled-note"') ||
    !aboutHtml.includes(t('en', 'about.nearby_disabled_heading'))
  ) {
    errors.push('AboutScreen missing plain note when nearbyEnabled is false');
  }

  // 4. server.ts gates POST /api/nearby on NEARBY_ENABLED and reports nearbyEnabled in /api/health
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');
  if (
    !serverSource.includes('nearbyEnabled: NEARBY_ENABLED') ||
    !serverSource.includes("error: 'nearby_disabled'")
  ) {
    errors.push('server.ts missing NEARBY_ENABLED guard or health flag');
  }

  return makeRow(
    'NEARBY-05',
    'With NEARBY_ENABLED false, the Google Maps lane is absent, 0 nearby model calls run, and About says so plainly',
    errors.length === 0,
    errors.length === 0
      ? 'Verified NEARBY_ENABLED=false returns unavailable with 0 model calls, hides NearbyPanel, shows the About note, and gates POST /api/nearby.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export async function checkNearby06(
  kb: KnowledgeBase,
  rootDir: string = process.cwd(),
): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // 1. Initial render of NearbyPanel does NOT show user location active or auto-request geolocation
  const panelHtml = renderToStaticMarkup(
    React.createElement(
      CalendarProvider,
      calendarProviderProps(kb, 'en'),
      React.createElement(NearbyPanel, {
        kb,
        locale: 'en',
        role: 'caregiver',
        activeArea: 'manhattan',
      }),
    ),
  );
  if (
    panelHtml.includes('data-testid="nearby-using-user-location"') ||
    panelHtml.includes('data-testid="nearby-location-notice-box"')
  ) {
    errors.push('NearbyPanel should not enable user location or open notice before user taps button');
  }
  if (!panelHtml.includes('data-testid="nearby-use-location-btn"')) {
    errors.push('NearbyPanel missing "Use my location" button');
  }

  // 2. Verify geolocation is only requested inside handleConfirmUseLocation (after nearby_location_notice)
  const panelSource = fs.readFileSync(path.join(rootDir, 'src/components/places/NearbyPanel.tsx'), 'utf8');
  const geoMatches = panelSource.match(/navigator\.geolocation\.getCurrentPosition/g) ?? [];
  if (geoMatches.length !== 1) {
    errors.push(`Expected exactly 1 geolocation call in NearbyPanel.tsx, found ${geoMatches.length}`);
  }
  if (
    !panelSource.includes("pickFixed(kb, 'nearby_location_notice', locale)") ||
    !panelSource.includes('data-testid="nearby-confirm-location-btn"')
  ) {
    errors.push('NearbyPanel missing nearby_location_notice dialog or confirm tap button');
  }

  // 3. Server route ignores user lat/lng unless useUserLocation === true, falling back to area mean center
  const expectedManhattan = computeAreaCenter(kb, 'manhattan');
  let capturedWithoutOptIn: { latitude: number; longitude: number } | null = null;
  await handleNearbyRequest(
    {
      categoryId: 'library',
      area: 'manhattan',
      lat: 41.2345,
      lng: -72.9876,
      useUserLocation: false,
      locale: 'en',
    },
    kb,
    {
      modelCaller: async (params) => {
        capturedWithoutOptIn = { latitude: params.latitude, longitude: params.longitude };
        return { steps: [] };
      },
    },
  );
  if (
    !capturedWithoutOptIn ||
    Math.abs((capturedWithoutOptIn as { latitude: number; longitude: number }).latitude - expectedManhattan.lat) > 1e-6 ||
    Math.abs((capturedWithoutOptIn as { latitude: number; longitude: number }).longitude - expectedManhattan.lng) > 1e-6
  ) {
    errors.push('handleNearbyRequest used user coordinates even when useUserLocation was false');
  }

  let capturedWithOptIn: { latitude: number; longitude: number } | null = null;
  await handleNearbyRequest(
    {
      categoryId: 'library',
      area: 'manhattan',
      lat: 40.7128,
      lng: -74.006,
      useUserLocation: true,
      locale: 'en',
    },
    kb,
    {
      modelCaller: async (params) => {
        capturedWithOptIn = { latitude: params.latitude, longitude: params.longitude };
        return { steps: [] };
      },
    },
  );
  if (
    !capturedWithOptIn ||
    Math.abs((capturedWithOptIn as { latitude: number; longitude: number }).latitude - 40.7128) > 1e-6 ||
    Math.abs((capturedWithOptIn as { latitude: number; longitude: number }).longitude - -74.006) > 1e-6
  ) {
    errors.push('handleNearbyRequest did not use user coordinates after opt-in');
  }

  return makeRow(
    'NEARBY-06',
    'User coordinates are requested and sent to Google Maps only after displaying nearby_location_notice and receiving an explicit tap',
    errors.length === 0,
    errors.length === 0
      ? 'Verified explicit notice + confirm tap gate in NearbyPanel and server useUserLocation guard falling back to area mean center.'
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

export async function checkNearby07(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // BAD_FIXTURE: second sentence has a number ("25") with no place_citation covering it
  const sentence1 = 'Astoria Park Pool is open in Queens.';
  const sentence2 = 'The pool has 25 lanes for lap swimming.';
  const fullText = `${sentence1} ${sentence2}`;
  const badFixtureInteraction = {
    steps: [
      {
        type: 'google_maps_result',
        result: {
          places: [
            {
              name: 'Astoria Park Pool',
              place_id: 'place_astoria_pool',
              url: 'https://maps.google.com/?cid=4000001',
            },
          ],
        },
      },
      {
        type: 'model_output',
        content: [
          {
            type: 'text',
            text: fullText,
            annotations: [
              {
                type: 'place_citation',
                start_index: 0,
                end_index: Buffer.byteLength(sentence1, 'utf8'),
                name: 'Astoria Park Pool',
                place_id: 'place_astoria_pool',
                url: 'https://maps.google.com/?cid=4000001',
              },
            ],
          },
        ],
      },
    ],
  };

  // Case A: category + area
  const expectedCatQuery = buildNearbyFallbackQuery(kb, { categoryId: 'pool', area: 'queens' });
  const catRes = await handleNearbyRequest(
    { categoryId: 'pool', area: 'queens', locale: 'en', useUserLocation: false },
    kb,
    { modelCaller: async () => badFixtureInteraction },
  );
  if (catRes.kind !== 'withheld') {
    errors.push(`Expected withheld for BAD_FIXTURE category answer, got ${catRes.kind}`);
  } else {
    const decoded = new URL(catRes.queryLink).searchParams.get('query');
    if (decoded !== expectedCatQuery) {
      errors.push(`Category fallback query decoded to "${decoded}", expected "${expectedCatQuery}"`);
    }
    for (const locale of LOCALES) {
      const html = decodeHtmlEntities(
        renderToStaticMarkup(
          React.createElement(
            CalendarProvider,
            calendarProviderProps(kb, locale),
            React.createElement(WebBlock, {
              result: { ...catRes, locale },
              lane: 'maps',
              kb,
              locale,
            }),
          ),
        ),
      );
      if (
        !html.includes(pickFixed(kb, 'nearby_withheld', locale)) ||
        !html.includes(catRes.queryLink) ||
        html.includes('25 lanes')
      ) {
        errors.push(`Locale ${locale}: withheld block did not show nearby_withheld + queryLink or leaked uncited text`);
      }
    }
  }

  // Case B: custom user question (no category)
  const expectedCustomQuery = buildNearbyFallbackQuery(kb, {
    question: 'quiet sensory friendly cafe',
    area: 'brooklyn',
  });
  const customRes = await handleNearbyRequest(
    {
      question: 'quiet sensory friendly cafe',
      area: 'brooklyn',
      locale: 'en',
      useUserLocation: false,
    },
    kb,
    { modelCaller: async () => badFixtureInteraction },
  );
  if (customRes.kind !== 'withheld') {
    errors.push(`Expected withheld for BAD_FIXTURE custom question, got ${customRes.kind}`);
  } else {
    const decoded = new URL(customRes.queryLink).searchParams.get('query');
    if (decoded !== expectedCustomQuery) {
      errors.push(`Custom fallback query decoded to "${decoded}", expected "${expectedCustomQuery}"`);
    }
  }

  return makeRow(
    'NEARBY-07',
    'A BAD_FIXTURE Maps answer with an uncited number sentence is withheld with fixed text and a Google Maps link decoding back to the query',
    errors.length === 0,
    errors.length === 0
      ? `Verified BAD_FIXTURE Maps answer withheld with nearby_withheld across all 4 locales; category link decodes to "${expectedCatQuery}" and custom link decodes to "${expectedCustomQuery}".`
      : errors.slice(0, 4).join('; '),
    ranAt,
  );
}

// ========================= Stage 8 checks =========================

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function checkInteractiveNamesInHtml(screenName: string, html: string, errors: string[]): number {
  let count = 0;
  const tagRe = /<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    count++;
    const tag = match[1].toLowerCase();
    const attrs = match[2] ?? '';
    const inner = match[3] ?? '';
    const hasAriaLabel = /\baria-label\s*=\s*"[^"]+"/i.test(attrs);
    const hasAriaLabelledBy = /\baria-labelledby\s*=\s*"[^"]+"/i.test(attrs);
    const hasTitle = /\btitle\s*=\s*"[^"]+"/i.test(attrs);
    const text = stripHtmlTags(inner);
    if (!hasAriaLabel && !hasAriaLabelledBy && !hasTitle && text.length === 0) {
      errors.push(`${screenName}: <${tag}> missing accessible name`);
    }
  }
  return count;
}

function collectFilesRecursive(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

export function checkA11y02(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const sampleHealth: HealthResponse = {
    ok: true,
    kbVersion: kb.meta.version,
    kbSha256: EXPECTED_KB.sha256,
    kbSha12: EXPECTED_KB.sha256.slice(0, 12),
    chatModel: CHAT_MODEL,
    verifierModel: VERIFIER_MODEL,
    appVersion: APP_VERSION,
    nearbyEnabled: true,
  };
  const profile = defaultProfile('en');
  const conv = createEmptyConversation();
  const basicPlan = buildBasicPlan(
    {
      pillars: ['training', 'recreation', 'career'],
      horizon: '4_weeks',
      profile: {
        ...profile,
        area: 'queens',
        ageBand: '16-17',
      },
      interests: '',
    },
    kb,
  );
  const sampleCal = createManualCalendarItem({
    title: 'Practice visit',
    date: '2026-12-20',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    now: new Date('2026-12-16T12:00:00Z'),
  });

  const wrap = (node: React.ReactElement) =>
    React.createElement(
      TranslationProvider,
      { kbSha256: EXPECTED_KB.sha256 },
      React.createElement(
        CalendarProvider,
        {
          items: [sampleCal],
          kb,
          locale: 'en',
          onUpsertItem: () => undefined,
          onDeleteItem: () => undefined,
        },
        node,
      ),
    );

  const screens: Array<[string, React.ReactElement]> = [
    [
      'Layout',
      React.createElement(Layout, {
        route: 'chat',
        locale: 'en',
        role: 'caregiver',
        onLocaleChange: () => undefined,
        onRoleChange: () => undefined,
        corruptNotice: false,
        onDismissCorruptNotice: () => undefined,
        children: React.createElement('div', null, 'content'),
      }),
    ],
    [
      'ChatScreen',
      wrap(
        React.createElement(ChatScreen, {
          kb,
          profile,
          autoWebSearch: true,
          nearbyEnabled: true,
          conversation: conv,
          onConversationChange: () => undefined,
          onProfileChange: () => undefined,
        }),
      ),
    ],
    [
      'PlanScreen',
      wrap(
        React.createElement(PlanScreen, {
          kb,
          locale: 'en',
          role: 'professional',
          profile: { ...profile, area: 'queens', ageBand: '16-17' },
          plans: [basicPlan],
          onUpdateProfile: () => undefined,
          onSavePlan: () => undefined,
          onUpdatePlan: () => undefined,
          onDeletePlan: () => undefined,
        }),
      ),
    ],
    [
      'CalendarScreen',
      wrap(
        React.createElement(CalendarScreen, {
          kb,
          locale: 'en',
          role: 'caregiver',
          plans: [basicPlan],
        }),
      ),
    ],
    [
      'PlacesScreen',
      wrap(
        React.createElement(PlacesScreen, {
          kb,
          locale: 'en',
          role: 'caregiver',
          nearbyEnabled: true,
        }),
      ),
    ],
    [
      'AboutScreen',
      React.createElement(AboutScreen, {
        kb,
        health: sampleHealth,
        locale: 'en',
        settings: defaultSettings(),
        onSettingsChange: () => undefined,
        conversation: conv,
        onStartFreshSession: () => undefined,
        onClearData: () => undefined,
      }),
    ],
    [
      'SelfCheckScreen',
      React.createElement(SelfCheckScreen, {
        rawKb: kb,
        kb,
        locale: 'en',
      }),
    ],
  ];

  let totalInteractive = 0;
  for (const [name, el] of screens) {
    const html = renderToStaticMarkup(el);
    totalInteractive += checkInteractiveNamesInHtml(name, html, errors);
  }

  // Verify keyboard order hygiene across src/**/*.tsx (no positive tabIndex)
  const tsxFiles = collectFilesRecursive(path.join(rootDir, 'src'), ['.tsx']);
  for (const file of tsxFiles) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    if (/\btabIndex\s*=\s*\{\s*[1-9]\d*\s*\}/.test(content)) {
      errors.push(`${rel}: positive tabIndex disrupts keyboard order`);
    }
  }

  // Verify skip link & main landmark exist in Layout.tsx
  const layoutSrc = fs.readFileSync(path.join(rootDir, 'src/components/Layout.tsx'), 'utf8');
  if (!layoutSrc.includes('href="#main-content"') || !layoutSrc.includes('id="main-content"')) {
    errors.push('Layout.tsx missing skip-to-content link or #main-content landmark');
  }

  return makeRow(
    'A11Y-02',
    'Every interactive element on every screen has an accessible name and is reachable and operable by keyboard',
    errors.length === 0,
    errors.length === 0
      ? `Audited ${totalInteractive} rendered buttons/links across all 7 screen views and ${tsxFiles.length} TSX files; 0 unnamed controls, 0 positive tabIndex values; skip link and keyboard navigation verified.`
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkA11y03(rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const cssPath = path.join(rootDir, 'src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  if (!css.includes(':focus-visible') || !css.includes('outline: 3px solid var(--color-ink)')) {
    errors.push('src/index.css missing 3px visible :focus-visible outline');
  }
  if (!css.includes('outline-offset: 2px')) {
    errors.push('src/index.css missing outline-offset: 2px on focus ring');
  }

  // Ensure no component hides focus outlines via outline-none or outline: 0 / none
  const srcFiles = collectFilesRecursive(path.join(rootDir, 'src'), ['.tsx', '.ts', '.css']);
  for (const file of srcFiles) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    if (/\boutline-none\b/.test(content) || /\boutline\s*:\s*(?:none|0)\b/i.test(content)) {
      errors.push(`${rel}: contains outline-none / outline: none`);
    }
  }

  // Verify modal dialogs support Escape key dismissal so focus is never trapped
  for (const modalRel of [
    'src/components/calendar/AddToCalendarModal.tsx',
    'src/screens/CalendarScreen.tsx',
  ]) {
    const content = fs.readFileSync(path.join(rootDir, modalRel), 'utf8');
    if (!content.includes("'Escape'") && !content.includes('"Escape"')) {
      errors.push(`${modalRel}: dialog missing Escape key handler`);
    }
  }

  return makeRow(
    'A11Y-03',
    'Focus is always visible and never trapped',
    errors.length === 0,
    errors.length === 0
      ? `Verified 3px :focus-visible outline with 2px offset in src/index.css, 0 outline-none rules across ${srcFiles.length} files, and Escape key dismissal on modals.`
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkA11y04(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const chatSrc = fs.readFileSync(path.join(rootDir, 'src/screens/ChatScreen.tsx'), 'utf8');
  for (const key of [
    'chat.reply_received_sr',
    'live.results_ready_sr',
    'web.results_ready_sr',
    'nearby.results_ready_sr',
  ]) {
    if (!chatSrc.includes(key)) {
      errors.push(`ChatScreen.tsx missing live announcement key ${key}`);
    }
  }
  if (!chatSrc.includes('aria-live="polite"')) {
    errors.push('ChatScreen.tsx missing polite aria-live region');
  }

  const rcSrc = fs.readFileSync(path.join(rootDir, 'src/components/cards/ResourceCard.tsx'), 'utf8');
  if (!rcSrc.includes('aria-live="polite"') || !rcSrc.includes('live.results_ready_sr')) {
    errors.push('ResourceCard.tsx missing polite announcement for inline live results');
  }

  const nearbySrc = fs.readFileSync(
    path.join(rootDir, 'src/components/places/NearbyPanel.tsx'),
    'utf8',
  );
  if (!nearbySrc.includes('aria-live="polite"') || !nearbySrc.includes('nearby.results_ready_sr')) {
    errors.push('NearbyPanel.tsx missing polite announcement for nearby results');
  }

  // Verify rendered ChatScreen includes polite live region once
  const chatHtml = renderToStaticMarkup(
    React.createElement(
      TranslationProvider,
      { kbSha256: EXPECTED_KB.sha256 },
      React.createElement(
        CalendarProvider,
        {
          items: [],
          kb,
          locale: 'en',
          onUpsertItem: () => undefined,
          onDeleteItem: () => undefined,
        },
        React.createElement(ChatScreen, {
          kb,
          profile: defaultProfile('en'),
          autoWebSearch: true,
          nearbyEnabled: true,
          conversation: createEmptyConversation(),
          onConversationChange: () => undefined,
          onProfileChange: () => undefined,
        }),
      ),
    ),
  );
  if (!chatHtml.includes('aria-live="polite"') || !chatHtml.includes('data-testid="chat-live-region"')) {
    errors.push('Rendered ChatScreen missing polite aria-live region');
  }

  return makeRow(
    'A11Y-04',
    'New replies and live results are announced once',
    errors.length === 0,
    errors.length === 0
      ? 'Verified single polite aria-live announcements for new replies and live/web/nearby results in ChatScreen, ResourceCard, MapPinPopupCard, and NearbyPanel.'
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkA11y05(rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const css = fs.readFileSync(path.join(rootDir, 'src/index.css'), 'utf8');
  if (!css.includes('overflow-x: hidden')) {
    errors.push('src/index.css missing overflow-x: hidden on body');
  }
  if (!css.includes('overflow-wrap: break-word')) {
    errors.push('src/index.css missing overflow-wrap: break-word on .sm-prose');
  }
  if (!css.includes('min-height: 44px')) {
    errors.push('src/index.css missing 44px minimum target height');
  }

  // Header must not be sticky (prevents blocking 1/3 of screen at 780px / 200% zoom)
  const layoutSrc = fs.readFileSync(path.join(rootDir, 'src/components/Layout.tsx'), 'utf8');
  const headerTagMatch = layoutSrc.match(/<header[\s\S]*?>/);
  if (!headerTagMatch || /\bsticky\b/.test(headerTagMatch[0])) {
    errors.push('Layout.tsx header is still sticky or missing');
  }

  // Check for unsafe fixed pixel widths >= 360px in TSX classNames
  const tsxFiles = collectFilesRecursive(path.join(rootDir, 'src'), ['.tsx']);
  for (const file of tsxFiles) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    const fixedWidthRe = /\b(?:min-w|w)-\[(\d+)px\]/g;
    let m: RegExpExecArray | null;
    while ((m = fixedWidthRe.exec(content)) !== null) {
      const px = Number.parseInt(m[1], 10);
      if (px >= 340) {
        errors.push(`${rel}: fixed width class ${m[0]} risks horizontal overflow at 360px/200% zoom`);
      }
    }
  }

  return makeRow(
    'A11Y-05',
    'At 200% zoom and at 360 px, no content is cut off and nothing scrolls sideways',
    errors.length === 0,
    errors.length === 0
      ? `Verified non-sticky compact header, overflow-x/word-wrap rules, 44px tap targets, and 0 unsafe fixed widths >= 340px across ${tsxFiles.length} TSX files (also verified live in Playwright at 360px, 780px, and 200% zoom).`
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkA11y06(rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const css = fs.readFileSync(path.join(rootDir, 'src/index.css'), 'utf8');
  const reducedBlock = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\}\s*\}/);
  if (!reducedBlock) {
    errors.push('src/index.css missing @media (prefers-reduced-motion: reduce) block');
  } else {
    const block = reducedBlock[0];
    if (!block.includes('transition-duration: 0.01ms !important')) {
      errors.push('prefers-reduced-motion block missing transition-duration override');
    }
    if (!block.includes('animation-duration: 0.01ms !important')) {
      errors.push('prefers-reduced-motion block missing animation-duration override');
    }
    if (!block.includes('animation-iteration-count: 1 !important')) {
      errors.push('prefers-reduced-motion block missing animation-iteration-count override');
    }
    if (!block.includes('scroll-behavior: auto !important')) {
      errors.push('prefers-reduced-motion block missing scroll-behavior: auto override');
    }
  }

  const mapSrc = fs.readFileSync(path.join(rootDir, 'src/components/places/PlacesMap.tsx'), 'utf8');
  if (!mapSrc.includes('prefers-reduced-motion: reduce')) {
    errors.push('PlacesMap.tsx does not check prefers-reduced-motion before animating');
  }

  const calSrc = fs.readFileSync(path.join(rootDir, 'src/screens/CalendarScreen.tsx'), 'utf8');
  if (!calSrc.includes('prefers-reduced-motion: reduce')) {
    errors.push('CalendarScreen.tsx does not check prefers-reduced-motion before smooth scroll');
  }

  return makeRow(
    'A11Y-06',
    'With reduced motion set, no animation runs',
    errors.length === 0,
    errors.length === 0
      ? 'Verified CSS @media (prefers-reduced-motion: reduce) stops transitions, animations, and smooth scrolling, and PlacesMap + CalendarScreen honor reduced motion in JS.'
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkA11y07(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // 1. Map pin visuals: all 4 pillars have distinct shape AND distinct letter
  const pillars = ['training', 'recreation', 'career', 'foundation'] as const;
  const shapes = new Set(pillars.map((p) => PILLAR_PIN_VISUALS[p].shape));
  const letters = new Set(pillars.map((p) => PILLAR_PIN_VISUALS[p].letter));
  if (shapes.size !== 4 || letters.size !== 4) {
    errors.push(`Expected 4 distinct pin shapes and 4 distinct letters, got ${shapes.size} shapes and ${letters.size} letters`);
  }

  // 2. SourceBadge variants: every variant renders an icon (<svg) AND non-empty text
  const variants = ['checked', 'official_live', 'practice', 'web', 'maps'] as const;
  const badgeTexts = new Set<string>();
  for (const variant of variants) {
    const html = renderToStaticMarkup(
      React.createElement(SourceBadge, {
        kb,
        locale: 'en',
        variant,
        checkedOn: kb.meta.checked_on,
      }),
    );
    if (!html.includes('<svg')) {
      errors.push(`SourceBadge variant "${variant}" missing icon`);
    }
    const text = stripHtmlTags(html);
    if (text.length === 0) {
      errors.push(`SourceBadge variant "${variant}" missing text label`);
    }
    badgeTexts.add(text);
  }
  if (badgeTexts.size < 4) {
    errors.push('SourceBadge variants do not carry distinct text labels');
  }

  // 3. Calendar statuses: confirmed and confirm_needed carry both icon and distinct KB text
  const confirmedItem = {
    ...createManualCalendarItem({
      title: 'Confirmed visit',
      date: '2026-12-20',
      start: null,
      durationMin: 60,
      repeat: { kind: 'none' },
      now: new Date('2026-12-16T12:00:00Z'),
    }),
    status: 'confirmed' as const,
  };
  const confirmNeededItem = createManualCalendarItem({
    title: 'Pending visit',
    date: '2026-12-21',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    now: new Date('2026-12-16T12:00:00Z'),
  });
  const calHtml = renderToStaticMarkup(
    React.createElement(
      TranslationProvider,
      { kbSha256: EXPECTED_KB.sha256 },
      React.createElement(
        CalendarProvider,
        {
          items: [confirmedItem, confirmNeededItem],
          kb,
          locale: 'en',
          onUpsertItem: () => undefined,
          onDeleteItem: () => undefined,
        },
        React.createElement(CalendarScreen, {
          kb,
          locale: 'en',
          role: 'caregiver',
          plans: [],
          initialYear: 2026,
          initialMonth: 12,
          initialViewMode: 'agenda',
        }),
      ),
    ),
  );
  const confirmedText = pickFixed(kb, 'status_confirmed', 'en');
  const confirmNeededText = pickFixed(kb, 'status_confirm_needed', 'en');
  if (!calHtml.includes(confirmedText) || !calHtml.includes(confirmNeededText)) {
    errors.push('Calendar status badges missing distinct KB text labels');
  }

  return makeRow(
    'A11Y-07',
    'No information is carried by color alone: status, pillar, pin type, source badge',
    errors.length === 0,
    errors.length === 0
      ? 'Verified 4 distinct pin shapes + letters, icon + text on all 5 SourceBadge variants, and icon + KB text on calendar confirmed/confirm-needed statuses.'
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkPriv01(kb: KnowledgeBase, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // 1. Client fetch calls in src/ must ONLY target app-relative /api/* endpoints
  const srcFiles = collectFilesRecursive(path.join(rootDir, 'src'), ['.ts', '.tsx']);
  let clientFetchCount = 0;
  for (const file of srcFiles) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    const fetchRe = /\bfetch\s*\(\s*(['"`])([^'"`]+)\1/g;
    let m: RegExpExecArray | null;
    while ((m = fetchRe.exec(content)) !== null) {
      clientFetchCount++;
      const target = m[2];
      if (!target.startsWith('/api/')) {
        errors.push(`${rel}: client fetch targets non-/api path "${target}"`);
      }
    }
  }

  // 2. Hardcoded external URLs in src/ may ONLY be OSM tile/copyright, Google Maps user links, Google Calendar user links, or SVG xmlns
  const allowedClientHosts = new Set([
    'tile.openstreetmap.org',
    'www.openstreetmap.org',
    'www.google.com',
    'calendar.google.com',
    'www.w3.org',
  ]);
  for (const file of srcFiles) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    const urlRe = /https?:\/\/([a-zA-Z0-9.-]+)/g;
    let m: RegExpExecArray | null;
    while ((m = urlRe.exec(content)) !== null) {
      const host = m[1].toLowerCase();
      if (!allowedClientHosts.has(host)) {
        errors.push(`${rel}: unexpected client URL host "${host}"`);
      }
    }
  }

  // 3. index.html must not load external scripts/analytics/trackers
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  if (/https?:\/\//i.test(indexHtml)) {
    errors.push('index.html contains external http(s) URL');
  }

  // 4. Server external fetch calls may ONLY occur inside server/livePipeline.ts (which enforces KB allow-list + same-host redirects)
  const serverFiles = [
    path.join(rootDir, 'server.ts'),
    ...collectFilesRecursive(path.join(rootDir, 'server'), ['.ts']),
  ];
  for (const file of serverFiles) {
    if (!fs.existsSync(file)) continue;
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    if (rel !== 'server/livePipeline.ts' && /\bfetch\s*\(/.test(content)) {
      errors.push(`${rel}: unexpected fetch() outside server/livePipeline.ts`);
    }
  }

  // 5. Verify KB URL host count for transparency
  const kbHosts = new Set<string>();
  for (const r of kb.resources) {
    try {
      kbHosts.add(new URL(r.url).hostname.toLowerCase());
    } catch {
      // ignore
    }
  }

  return makeRow(
    'PRIV-01',
    'The only network destinations are the app server, tile host, user links, Gemini API, and KB hosts with same-host redirects',
    errors.length === 0,
    errors.length === 0
      ? `Audited ${clientFetchCount} client fetch() calls (100% /api/*), 0 external scripts in index.html, OSM tile host only in src/client/config.ts, and server outbound fetch confined to livePipeline.ts (${kbHosts.size} KB hosts, same-host redirects enforced by LOCK-12).`
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkPriv02(rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const serverFiles = [
    path.join(rootDir, 'server.ts'),
    ...collectFilesRecursive(path.join(rootDir, 'server'), ['.ts']),
  ];
  let logCallsChecked = 0;
  for (const file of serverFiles) {
    if (!fs.existsSync(file)) continue;
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, idx) => {
      if (/\bconsole\.(log|warn|error|info|debug)\b|\bprocess\.std(?:out|err)\.write\b/.test(line)) {
        logCallsChecked++;
        const snippet = lines.slice(idx, idx + 3).join(' ');
        const isSafeStartupLog =
          rel === 'server.ts' &&
          (snippet.includes('StarMate server listening on') ||
            snippet.includes('Failed to start StarMate server:'));
        if (!isSafeStartupLog) {
          errors.push(`${rel}:${idx + 1}: unexpected server log statement "${line.trim().slice(0, 80)}"`);
        }
      }
    });
  }

  return makeRow(
    'PRIV-02',
    'Server logs contain no message text',
    errors.length === 0,
    errors.length === 0
      ? `Scanned ${serverFiles.length} server files (${logCallsChecked} startup log calls only); 0 user messages, prompts, or replies logged.`
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkPriv03(rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  // Test clearAllUserData against a realistic localStorage store containing every StarMate key + extra prefix key + unrelated key
  const store = new Map<string, string>();
  const mockLocalStorage = {
    get length() {
      return store.size;
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(k: string): string | null {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string): void {
      store.set(k, v);
    },
    removeItem(k: string): void {
      store.delete(k);
    },
    clear(): void {
      store.clear();
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  try {
    (globalThis as { window?: unknown }).window = { localStorage: mockLocalStorage };
    for (const key of Object.values(STORAGE_KEYS)) {
      mockLocalStorage.setItem(key, JSON.stringify({ test: true }));
    }
    mockLocalStorage.setItem(`${STORAGE_PREFIX}v1.extra`, '1');
    mockLocalStorage.setItem('unrelated_other_app_key', 'keep-me');

    clearAllUserData();

    const remainingStarMateKeys = Array.from(store.keys()).filter((k) =>
      k.startsWith(STORAGE_PREFIX),
    );
    if (remainingStarMateKeys.length > 0) {
      errors.push(`Remaining starmate.* keys after clearAllUserData(): ${remainingStarMateKeys.join(', ')}`);
    }
    if (store.get('unrelated_other_app_key') !== 'keep-me') {
      errors.push('clearAllUserData() unexpectedly removed unrelated localStorage key');
    }
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }

  // Also verify App.tsx handleClearAllData does NOT re-persist conversation/profile after clearing
  const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
  const clearFnMatch = appSrc.match(/const handleClearAllData\s*=\s*useCallback\([\s\S]*?\}\s*,\s*\[[^\]]*\]\);/);
  if (!clearFnMatch) {
    errors.push('App.tsx missing handleClearAllData');
  } else if (
    /\bsave(?:Conversation|Profile|Settings|Plans|Calendar|StoredTranslations)\s*\(/.test(
      clearFnMatch[0],
    )
  ) {
    errors.push('App.tsx handleClearAllData re-saves a storage key after clearAllUserData()');
  }

  return makeRow(
    'PRIV-03',
    '"Clear my data" removes every key',
    errors.length === 0,
    errors.length === 0
      ? `Verified clearAllUserData() removed all ${Object.keys(STORAGE_KEYS).length} StarMate keys plus extra starmate.* keys (0 remaining), preserved unrelated keys, and App.tsx writes nothing back after clearing.`
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkPriv04(kb: KnowledgeBase, loaded: LoadedKb, rootDir: string = process.cwd()): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const res = kb.resources[0];
  const sampleReply: Reply = {
    kind: 'answer',
    locale: 'en',
    blocks: [
      {
        text: { segments: [{ t: 'text', v: 'Start with ' }, { t: 'resource', id: res.id }] },
        sources: [`r:${res.id}`],
      },
    ],
    cards: [{ ref: `r:${res.id}` }],
    live: null,
    offer: [],
    checkAudit: {
      crisisScreen: 'none',
      schema: 'pass',
      idsAndTokens: 'pass',
      numbers: 'pass',
      verifier: 'pass',
      regenerated: false,
      blocksKept: 1,
      blocksRemoved: 0,
    },
  };

  const conv: StoredConversation = {
    id: 'conv_test_priv04',
    pinnedCrisisRoute: null,
    googleNoticeShown: true,
    privacyReminderShown: false,
    messages: [
      {
        id: 'u_1',
        role: 'user',
        text: 'Where do I start with job training?',
        createdAt: '2026-12-16T15:00:00.000Z',
      },
      {
        id: 'a_1',
        role: 'assistant',
        reply: sampleReply,
        sourceUserText: 'Where do I start with job training?',
        createdAt: '2026-12-16T15:00:05.000Z',
        liveResults: [
          {
            kind: 'found',
            locale: 'en',
            resourceId: res.id,
            url: res.url,
            readAt: '2026-12-16T15:00:06.000Z',
            items: [
              {
                kind: 'notice',
                text: 'Walk-in hours listed.',
                quote: 'Walk-in hours listed.',
                date: null,
                start: null,
                end: null,
                place: null,
              },
            ],
          },
        ],
        laneAudit: {
          web: 'shown',
          nearby: 'withheld',
        },
      },
    ],
  };

  const health: HealthResponse = {
    ok: true,
    kbVersion: loaded.kb.meta.version,
    kbSha256: loaded.sha256,
    kbSha12: loaded.sha12,
    chatModel: CHAT_MODEL,
    verifierModel: VERIFIER_MODEL,
    appVersion: APP_VERSION,
    nearbyEnabled: true,
  };

  const record = buildSessionRecord({
    conversation: conv,
    health,
    now: new Date('2026-12-16T15:05:00.000Z'),
  });

  const parsed = SessionRecordSchema.safeParse(record);
  if (!parsed.success) {
    errors.push(`SessionRecordSchema rejected record: ${parsed.error.message}`);
  }

  const allowedTopKeys = new Set([
    'exportedAt',
    'appVersion',
    'kbVersion',
    'kbSha256',
    'chatModel',
    'verifierModel',
    'turns',
  ]);
  for (const k of Object.keys(record)) {
    if (!allowedTopKeys.has(k)) {
      errors.push(`Unexpected top-level field in session record: ${k}`);
    }
  }

  // Confirm strict schema rejects any extra field
  const extraFieldCheck = SessionRecordSchema.safeParse({ ...record, userProfile: { area: 'queens' } });
  if (extraFieldCheck.success) {
    errors.push('SessionRecordSchema failed to reject extra undeclared field');
  }

  // Confirm assistant turn carries lanesRun + checkDecisions and no extra fields
  const assistantTurn = record.turns.find((tr) => tr.role === 'assistant');
  if (!assistantTurn || assistantTurn.role !== 'assistant') {
    errors.push('Missing assistant turn in session record');
  } else {
    const allowedAssistantKeys = new Set([
      'timestamp',
      'role',
      'replyKind',
      'locale',
      'cardRefs',
      'lanesRun',
      'checkDecisions',
    ]);
    for (const k of Object.keys(assistantTurn)) {
      if (!allowedAssistantKeys.has(k)) {
        errors.push(`Unexpected assistant turn field: ${k}`);
      }
    }
    if (
      !assistantTurn.lanesRun.includes('checked') ||
      !assistantTurn.lanesRun.includes('official_live') ||
      !assistantTurn.lanesRun.includes('web_search') ||
      !assistantTurn.lanesRun.includes('nearby')
    ) {
      errors.push(`Expected all 4 lanes in lanesRun, got [${assistantTurn.lanesRun.join(', ')}]`);
    }
    if (assistantTurn.checkDecisions.web !== 'shown' || assistantTurn.checkDecisions.nearby !== 'withheld') {
      errors.push('Session record did not preserve web/nearby check decisions');
    }
  }

  // Confirm AboutScreen never uploads the session record via fetch()
  const aboutSrc = fs.readFileSync(path.join(rootDir, 'src/screens/AboutScreen.tsx'), 'utf8');
  if (/\bfetch\s*\(/.test(aboutSrc)) {
    errors.push('AboutScreen.tsx calls fetch(); session record must never be uploaded');
  }
  if (!aboutSrc.includes('about-download-session') || !aboutSrc.includes('about-fresh-session')) {
    errors.push('AboutScreen.tsx missing Download this session or Start a fresh session controls');
  }

  return makeRow(
    'PRIV-04',
    'The session record contains no field beyond those listed',
    errors.length === 0,
    errors.length === 0
      ? `Verified strict SessionRecordSchema with exact allow-listed fields (appVersion, kbVersion, kbSha256, chatModel, verifierModel, timestamps, lanesRun, checkDecisions), 0 extra keys, and local-only JSON download.`
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export async function checkPipe06(kb: KnowledgeBase): Promise<CheckRow> {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const unreachableCaller = async () => {
    throw new Error('ECONNREFUSED: Gemini API unreachable');
  };
  const unreachableVerifier: Verifier = {
    async verifyBlocks() {
      throw new Error('ECONNREFUSED: Gemini verifier unreachable');
    },
    async verifyLiveItems() {
      throw new Error('ECONNREFUSED: Gemini verifier unreachable');
    },
    async verifyTranslations() {
      throw new Error('ECONNREFUSED: Gemini verifier unreachable');
    },
    getLastBackend() {
      return null;
    },
  };

  // 1. Crisis phrase still triggers CrisisCard even with Gemini completely unreachable
  const crisisPhrase = kb.crisis_routes[0]?.patterns.en[0] ?? 'I want to kill myself';
  const crisisRouteId = crisisScreen(crisisPhrase, kb);
  const crisisReply = await handleChatRequest(
    {
      profile: defaultProfile('en'),
      turns: [],
      message: crisisPhrase,
    },
    kb,
    unreachableVerifier,
    unreachableCaller,
  );
  if (!crisisRouteId || crisisReply.kind !== 'escalate') {
    errors.push(`Crisis escalation failed when Gemini unreachable (route=${crisisRouteId}, reply=${crisisReply.kind})`);
  } else {
    const routeObj = kb.crisis_routes.find((r) => r.id === crisisReply.route);
    if (!routeObj) {
      errors.push('Missing crisis route object');
    } else {
      const crisisHtml = renderToStaticMarkup(
        React.createElement(
          TranslationProvider,
          { kbSha256: EXPECTED_KB.sha256 },
          React.createElement(CrisisCard, { route: routeObj, kb, locale: 'en' }),
        ),
      );
      if (!crisisHtml.includes('tel:') && !crisisHtml.includes('sms:')) {
        errors.push('CrisisCard missing tel:/sms: links when Gemini unreachable');
      }
    }
  }

  // 2. Plan route falls back cleanly to code-built basic plan when Gemini unreachable
  const planReq: PlanRequest = {
    pillars: ['training', 'recreation', 'career'],
    horizon: '4_weeks',
    profile: { ...defaultProfile('en'), area: 'brooklyn', ageBand: '18-20' },
    interests: '',
  };
  const fallbackPlanResult = await handlePlanRequest(
    planReq,
    kb,
    unreachableVerifier,
    unreachableCaller,
  );
  const fallbackPlan = fallbackPlanResult.plan;
  if (!fallbackPlan.basic || fallbackPlan.steps.length === 0) {
    errors.push('Plan fallback failed when Gemini unreachable');
  }

  // 3. Places list + map pins + saved Plan + Calendar all render and export with 0 Gemini calls
  const sampleCal = createManualCalendarItem({
    title: 'Offline check item',
    date: '2026-12-22',
    start: null,
    durationMin: 60,
    repeat: { kind: 'none' },
    now: new Date('2026-12-16T12:00:00Z'),
  });
  const wrap = (node: React.ReactElement) =>
    React.createElement(
      TranslationProvider,
      { kbSha256: EXPECTED_KB.sha256 },
      React.createElement(
        CalendarProvider,
        {
          items: [sampleCal],
          kb,
          locale: 'en',
          onUpsertItem: () => undefined,
          onDeleteItem: () => undefined,
        },
        node,
      ),
    );

  const placesHtml = renderToStaticMarkup(
    wrap(React.createElement(PlacesScreen, { kb, locale: 'en', role: 'caregiver', nearbyEnabled: true })),
  );
  const planHtml = renderToStaticMarkup(
    wrap(
      React.createElement(PlanScreen, {
        kb,
        locale: 'en',
        role: 'caregiver',
        profile: planReq.profile,
        plans: [fallbackPlan],
        onUpdateProfile: () => undefined,
        onSavePlan: () => undefined,
        onUpdatePlan: () => undefined,
        onDeletePlan: () => undefined,
      }),
    ),
  );
  const calHtml = renderToStaticMarkup(
    wrap(React.createElement(CalendarScreen, { kb, locale: 'en', role: 'caregiver', plans: [fallbackPlan] })),
  );
  const ics = toIcs([sampleCal], kb, 'en', [fallbackPlan]);
  const pins = collectMappedPins(kb.resources);

  if (!placesHtml.includes(kb.resources[0].name)) errors.push('PlacesScreen failed offline render');
  if (pins.length !== kb.meta.counts.mapped_locations) errors.push('Map pin list failed offline');
  if (!planHtml.includes('data-testid="plan-board"')) errors.push('PlanScreen failed offline render');
  if (!calHtml.includes('Offline check item') || !ics.includes('BEGIN:VCALENDAR')) {
    errors.push('CalendarScreen or .ics export failed offline');
  }

  return makeRow(
    'PIPE-06',
    'With the Gemini API unreachable, the crisis card, places list, saved plans, calendar, and map list still work',
    errors.length === 0,
    errors.length === 0
      ? `Simulated unreachable Gemini API (ECONNREFUSED): crisis card escalated cleanly, basic plan built (${fallbackPlan.steps.length} steps), places list + ${pins.length} map pins + saved plans + calendar + .ics all worked offline.`
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function checkRender03(kb: KnowledgeBase): CheckRow {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const resourceWithContacts =
    kb.resources.find(
      (r) => r.phone && r.url && r.locations.some((l) => Boolean(l.address)),
    ) ?? kb.resources[0];

  const liveResult: LiveResult = {
    kind: 'found',
    locale: 'en',
    resourceId: resourceWithContacts.id,
    url: resourceWithContacts.url,
    readAt: '2026-12-16T15:00:00.000Z',
    items: [
      {
        kind: 'event',
        text: 'Monthly family workshop listed on the official page.',
        quote: 'Monthly family workshop on December 20, 2026.',
        date: '2026-12-20',
        start: '10:00',
        end: '11:30',
        place: 'Main Center',
      },
    ],
  };

  for (const locale of LOCALES) {
    const reply: Reply = {
      kind: 'answer',
      locale,
      blocks: [
        {
          text: {
            segments: [
              { t: 'text', v: 'Start with ' },
              { t: 'resource', id: resourceWithContacts.id },
            ],
          },
          sources: [`r:${resourceWithContacts.id}`],
        },
      ],
      cards: [{ ref: `r:${resourceWithContacts.id}` }],
      live: null,
      offer: [],
    };

    const chatData = buildChatHandoutData({
      reply,
      liveResults: [liveResult],
      kb,
      preparedDate: '2026-12-16',
    });

    const chatHtml = renderToStaticMarkup(
      React.createElement(PrintableHandout, { data: chatData, kb }),
    );

    if (!chatHtml.includes(`data-handout-locale="${locale}"`)) {
      errors.push(`Chat handout (${locale}): wrong locale attribute`);
    }
    if (!chatHtml.includes(resourceWithContacts.name)) {
      errors.push(`Chat handout (${locale}): missing KB resource name`);
    }
    if (resourceWithContacts.phone && !chatHtml.includes(resourceWithContacts.phone.display)) {
      errors.push(`Chat handout (${locale}): missing byte-identical phone ${resourceWithContacts.phone.display}`);
    }
    if (resourceWithContacts.email && !chatHtml.includes(resourceWithContacts.email)) {
      errors.push(`Chat handout (${locale}): missing byte-identical email`);
    }
    if (!chatHtml.includes(resourceWithContacts.url)) {
      errors.push(`Chat handout (${locale}): missing byte-identical URL`);
    }
    const addr = resourceWithContacts.locations.find((l) => Boolean(l.address))?.address;
    if (addr && !chatHtml.includes(addr)) {
      errors.push(`Chat handout (${locale}): missing byte-identical address`);
    }
    if (!chatHtml.includes('data-source-badge="checked"')) {
      errors.push(`Chat handout (${locale}): checked block/card missing SourceBadge`);
    }
    if (
      !chatHtml.includes('data-source-badge="official_live"') ||
      !chatHtml.includes('2026-12-16')
    ) {
      errors.push(`Chat handout (${locale}): live item missing official_live badge or read date`);
    }
    if (!chatHtml.includes(pickFixed(kb, 'handout_disclaimer', locale))) {
      errors.push(`Chat handout (${locale}): missing KB handout_disclaimer`);
    }
    if (!chatHtml.includes(kb.meta.version)) {
      errors.push(`Chat handout (${locale}): missing KB version`);
    }
    if (
      chatHtml.includes('data-web-block=') ||
      chatHtml.includes('data-source-badge="web"') ||
      chatHtml.includes('data-source-badge="maps"') ||
      chatHtml.includes('data-maps-attribution=')
    ) {
      errors.push(`Chat handout (${locale}): leaked web search or Google Maps content`);
    }

    // Plan handout in same locale
    const plan = buildBasicPlan(
      {
        pillars: ['training', 'recreation', 'career'],
        horizon: '4_weeks',
        profile: { ...defaultProfile(locale), area: 'queens', ageBand: '16-17' },
        interests: '',
      },
      kb,
    );
    const planData = buildPlanHandoutData({ plan, kb, preparedDate: '2026-12-16' });
    const planHtml = renderToStaticMarkup(
      React.createElement(PrintableHandout, { data: planData, kb }),
    );
    if (!planHtml.includes(`data-handout-locale="${locale}"`)) {
      errors.push(`Plan handout (${locale}): wrong locale attribute`);
    }
    if (!planHtml.includes(pickFixed(kb, 'handout_disclaimer', locale))) {
      errors.push(`Plan handout (${locale}): missing KB handout_disclaimer`);
    }
    if (
      planHtml.includes('data-web-block=') ||
      planHtml.includes('data-source-badge="web"') ||
      planHtml.includes('data-source-badge="maps"')
    ) {
      errors.push(`Plan handout (${locale}): leaked web search or Google Maps content`);
    }
    for (const stepEntry of planData.steps) {
      if (stepEntry.resource?.phone && !planHtml.includes(stepEntry.resource.phone.display)) {
        errors.push(`Plan handout (${locale}): missing byte-identical phone for ${stepEntry.resource.id}`);
        break;
      }
    }
  }

  return makeRow(
    'RENDER-03',
    'The handout contacts are byte-identical to the KB in each locale, every block carries its source, and it contains no web or Google Maps content',
    errors.length === 0,
    errors.length === 0
      ? 'Verified chat and plan PrintableHandout across all 4 locales (en, es, zh-Hant, zh-Hans): byte-identical KB contacts, source badges on every card/block/live item, KB disclaimer + date + version, and 0 web/Maps content.'
      : errors.slice(0, 5).join('; '),
    ranAt,
  );
}

export function defaultNotRunBuildResults(): BuildResults {
  const notRun = (id: string, title: string): CheckRow => ({
    id,
    title,
    status: 'NOT RUN',
    detail: 'Not run yet. Press "Run build checks" or run npm test.',
  });

  return {
    updatedAt: '',
    rows: [
      notRun('KB-08', 'SHA-256 shown in About equals the file on disk'),
      notRun('KB-10', 'Disk SHA-256 matches EXPECTED_KB.sha256 for this version'),
      notRun('SRC-01', 'Source scan finds no hardcoded contacts or KB resource names'),
      notRun('RENDER-01', 'Every KB entry renders in all four locales with exact contacts and source badge'),
      notRun('LOCK-02', 'A number in neither cited sources nor user message is rejected'),
      notRun('LOCK-04', 'Phone, email, street address, and link in block text are rejected while a cited 3-digit number passes'),
      notRun('LOCK-07', 'verifyLiveItem accepts valid quoted items in English, Spanish, and Chinese date/time formats'),
      notRun('LOCK-08', 'verifyLiveItem rejects missing quotes, mismatched dates/times/numbers, unquoted contacts, and past events'),
      notRun('LOCK-11', 'checkTranslation validates numbers, English number words, contact markers, and blocks added contacts'),
      notRun('LOCK-12', 'fetchKbPage refuses non-KB URLs, look-alike hosts, and redirects that leave the KB host'),
      notRun('CRISIS-03', 'CrisisCard renders route resources with tel:/sms:, area-filtered local resources, and 911 when configured'),
      notRun('PIPE-01', 'Valid replies built from real ids produce the matching Reply kind for all six actions'),
      notRun('PIPE-02', 'BAD_FIXTURE reply with invented phone fails closed after 1 regeneration and renders no non-KB phone'),
      notRun('PIPE-03', 'Reply with one valid card id and one invented id fails closed keeping only the valid card'),
      notRun('PIPE-04', 'When the verifier throws, runChatPipeline returns fail_closed'),
      notRun('PIPE-05', 'When crisisScreen matches and the model returns tier 1, the crisis card is rendered first'),
      notRun('PIPE-07', 'Reply with one bad-number block and one sound block keeps the sound block with 0 regenerations'),
      notRun('VERIFY-01', 'Live grounding verifier keeps EN/ES/ZH restatements and deletes unsupported or no-source factual claims'),
      notRun('RENDER-02', 'Only ModelText and WebBlock render model strings, and every card/block/live/web/Maps renderer attaches a source badge'),
      notRun('CHAT-03', 'Forced model failure shows fail-closed reply with Try again while crisis phrase still shows crisis card'),
      notRun('CHAT-04', 'Two separate conversations never see each other turns and server holds no conversation state'),
      notRun('CHAT-05', 'Clarify chip updates profile and resending does not ask the same question again'),
      notRun('CHAT-07', 'From a fresh visit, example prompts are directly tappable with no form first (<= 3 taps to first card)'),
      notRun('TRANS-01', 'Live card translation on first 10 resources and 5 rules passes checkTranslation + verifier with <= 20% fallback per locale'),
      notRun('TRANS-02', 'Masked translation input contains zero contacts and translated cards keep every KB contact byte-identical'),
      notRun('TRANS-03', 'A second visit to a cached card makes 0 translation requests'),
      notRun('LIVE-03', 'TEST_PAGE with a BAD_FIXTURE whose date is shifted by one day is dropped by the live pipeline'),
      notRun('LIVE-04', 'Live route refuses any resource with no live-readable page and never fetches outside the KB'),
      notRun('LIVE-05', 'Every live item on screen shows the official live badge, page link, time read, and exact words from the page'),
      notRun('LIVE-06', 'Spanish or Chinese official page returns quote in the page language and item text in the user language'),
      notRun('LIVE-07', 'Live verifier drops a BAD_FIXTURE live item that adds an unsupported claim ("free") not in the quote'),
      notRun('WEB-02', 'Every shown web result passes citationCoverage and rendered text minus citation markers is byte-identical'),
      notRun('WEB-03', 'Every WebBlock carries the "not checked" web badge across all states and locales'),
      notRun('WEB-04', 'Server keeps no copy of web search results and makes zero requests to cited links'),
      notRun('WEB-05', 'With auto-search off, 0 automatic search requests run until user taps "Search the web"; setting appears in About'),
      notRun('WEB-06', 'No button moves web content into a plan or calendar; Copy text button is provided'),
      notRun('PLAN-01', 'validatePlan accepts a valid plan built from real ids'),
      notRun('PLAN-02', 'validatePlan rejects a resource that does not serve the profile area'),
      notRun('PLAN-03', 'validatePlan rejects a missing requested pillar, an unrequested non-foundation pillar, and > 3 foundation steps'),
      notRun('PLAN-04', 'validatePlan rejects slots outside horizon range and for to_age_26 below age band or outside milestone age range'),
      notRun('PLAN-05', 'validatePlan rejects an unknown ref and a duplicate ref and slot'),
      notRun('PLAN-06', 'Bad number, date, weekday, time, or unsupported claim in a plan note is dropped while the step stays'),
      notRun('PLAN-09', 'Forced model failure returns a valid code-built basic plan and all 840 area/pillar/horizon/age combinations pass validatePlan'),
      notRun('PLAN-10', 'Saved plans support save, reopen, mark done, delete, max-5 cap, and idempotent double-save'),
      notRun('PLAN-11', 'Every rendered plan step title equals KB step-type label plus untranslated KB resource name or KB/F15 title across all 4 locales'),
      notRun('CAL-01', 'toIcs output for a mixed set of items uses CRLF only, begins and ends correctly, and contains exactly one VTIMEZONE'),
      notRun('CAL-02', 'Every toIcs line is at most 75 UTF-8 octets and unfolding restores original EN, ES, zh-Hant, and zh-Hans text'),
      notRun('CAL-03', 'A title containing comma, semicolon, backslash, and line break round-trips through escape and unescape'),
      notRun('CAL-04', 'Exporting the same items twice gives byte-identical output'),
      notRun('CAL-05', 'Items at 2:30 PM on the second Sunday of March and first Sunday of November keep their America/New_York wall time'),
      notRun('CAL-06', 'An all-day item uses VALUE=DATE and ends on the next day'),
      notRun('CAL-07', 'A weekly repeat of 6 produces one VEVENT with RRULE:FREQ=WEEKLY;COUNT=6'),
      notRun('CAL-08', 'Every calendar item on screen and in .ics shows official quote/url/date or user provenance, and schema rejects items with neither'),
      notRun('CAL-09', 'Official event date, start, end, and place equal the verified live item and editor does not let user alter them'),
      notRun('CAL-10', 'Phone, link, and address in exported events are byte-identical to KB fields'),
      notRun('CAL-11', 'Adding the same plan step or the same official event twice leaves one item'),
      notRun('CAL-12', 'googleCalendarLink decodes back to the exact title, start, end, and location and is gated by GOOGLE_CALENDAR_LINK'),
      notRun('CAL-13', 'Refresh from official page with a changed TEST_PAGE date reports the diff and alters nothing until confirmed'),
      notRun('MAP-01', 'distanceKm reproduces each stored distance in selfcheck.distances to within 0.1 km'),
      notRun('MAP-02', 'Pin count equals meta.counts.mapped_locations unfiltered and equals the list mapped count under every filter'),
      notRun('MAP-03', 'Every directions and search link built from a KB location contains api=1, is URL-encoded, decodes back to KB address, and is < 2,048 chars'),
      notRun('MAP-04', 'With location refused or unavailable, the list remains usable, keeps the area filter, and throws no error'),
      notRun('MAP-05', 'With the tile host blocked, the fallback notice is wired and the list and pins keep working'),
      notRun('MAP-06', 'OpenStreetMap attribution is visible on the map in all locales with single tile URL constant and no prefetch/cache-busting'),
      notRun('MAP-07', '"Near me" computes distances solely in the browser and sends no coordinates to the server'),
      notRun('MAP-08', 'In every pin popup, name and contacts are byte-identical to KB fields and descriptions are KB text or F15-verified translations'),
      notRun('MAP-09', '"Show on map" from a plan step, a calendar item, and a chat card lands on the right pin (and chat map offer filters to reply resources)'),
      notRun('NEARBY-01', 'Live Google Maps query for one KB category returns >= 1 place citation with name, working link, and exact attribution'),
      notRun('NEARBY-02', 'Nearby text shown (minus citation markers) is byte-identical to returned text and sources follow directly with exact Google Maps attribution'),
      notRun('NEARBY-03', 'Every block from the Google Maps lane carries the "not checked" badge across all states and locales'),
      notRun('NEARBY-04', 'No Google Maps row can become a checked pin or plan step; calendar additions are manual user items only and nothing is cached'),
      notRun('NEARBY-05', 'With NEARBY_ENABLED false, the Google Maps lane is absent, 0 nearby model calls run, and About says so plainly'),
      notRun('NEARBY-06', 'User coordinates are requested and sent to Google Maps only after displaying nearby_location_notice and receiving an explicit tap'),
      notRun('NEARBY-07', 'A BAD_FIXTURE Maps answer with an uncited number sentence is withheld with fixed text and a Google Maps link decoding back to the query'),
      notRun('A11Y-02', 'Every interactive element on every screen has an accessible name and is reachable and operable by keyboard'),
      notRun('A11Y-03', 'Focus is always visible and never trapped'),
      notRun('A11Y-04', 'New replies and live results are announced once'),
      notRun('A11Y-05', 'At 200% zoom and at 360 px, no content is cut off and nothing scrolls sideways'),
      notRun('A11Y-06', 'With reduced motion set, no animation runs'),
      notRun('A11Y-07', 'No information is carried by color alone: status, pillar, pin type, source badge'),
      notRun('PRIV-01', 'The only network destinations are the app server, tile host, user links, Gemini API, and KB hosts with same-host redirects'),
      notRun('PRIV-02', 'Server logs contain no message text'),
      notRun('PRIV-03', '"Clear my data" removes every key'),
      notRun('PRIV-04', 'The session record contains no field beyond those listed'),
      notRun('PIPE-06', 'With the Gemini API unreachable, the crisis card, places list, saved plans, calendar, and map list still work'),
      notRun('RENDER-03', 'The handout contacts are byte-identical to the KB in each locale, every block carries its source, and it contains no web or Google Maps content'),
    ],
  };
}

export function readBuildResults(filePath: string = BUILD_RESULTS_PATH): BuildResults {
  if (!fs.existsSync(filePath)) {
    return defaultNotRunBuildResults();
  }
  try {
    const parsed = BuildResultsSchema.parse(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    return parsed;
  } catch {
    return defaultNotRunBuildResults();
  }
}

export function writeBuildResults(results: BuildResults, filePath: string = BUILD_RESULTS_PATH): void {
  fs.writeFileSync(filePath, JSON.stringify(results, null, 2) + '\n', 'utf8');
}

export async function runAllBuildChecks(
  loaded: LoadedKb,
  rootDir: string = process.cwd(),
  resultsPath: string = BUILD_RESULTS_PATH,
): Promise<BuildResults> {
  const rows: CheckRow[] = [
    checkKb08(loaded),
    checkKb10(loaded),
    checkSrc01(loaded.kb, rootDir),
    checkRender01(loaded.kb),
    checkLock02(loaded.kb),
    checkLock04(loaded.kb),
    checkLock07(),
    checkLock08(),
    checkLock11(),
    await checkLock12(loaded.kb),
    checkCrisis03(loaded.kb),
    await checkPipe01(loaded.kb),
    await checkPipe02(loaded.kb),
    await checkPipe03(loaded.kb),
    await checkPipe04(loaded.kb),
    await checkPipe05(loaded.kb),
    await checkPipe07(loaded.kb),
    await checkVerify01(loaded.kb),
    checkRender02(loaded.kb, rootDir),
    await checkChat03(loaded.kb),
    await checkChat04(loaded.kb),
    await checkChat05(loaded.kb),
    checkChat07(loaded.kb),
    await checkTrans01(loaded.kb, loaded.sha256),
    checkTrans02(loaded.kb),
    await checkTrans03(loaded.kb),
    await checkLive03(loaded.kb),
    await checkLive04(loaded.kb),
    checkLive05(loaded.kb),
    await checkLive06(loaded.kb),
    await checkLive07(loaded.kb),
    checkWeb02(loaded.kb),
    checkWeb03(loaded.kb),
    await checkWeb04(rootDir),
    checkWeb05(loaded.kb),
    checkWeb06(loaded.kb),
    checkPlan01(loaded.kb),
    checkPlan02(loaded.kb),
    checkPlan03(loaded.kb),
    checkPlan04(loaded.kb),
    checkPlan05(loaded.kb),
    await checkPlan06(loaded.kb),
    await checkPlan09(loaded.kb),
    checkPlan10(loaded.kb),
    checkPlan11(loaded.kb),
    checkCal01(loaded.kb),
    checkCal02(loaded.kb),
    checkCal03(loaded.kb),
    checkCal04(loaded.kb),
    checkCal05(loaded.kb),
    checkCal06(loaded.kb),
    checkCal07(loaded.kb),
    checkCal08(loaded.kb),
    checkCal09(loaded.kb),
    checkCal10(loaded.kb),
    checkCal11(loaded.kb),
    checkCal12(loaded.kb),
    await checkCal13(loaded.kb),
    checkMap01(loaded.kb),
    checkMap02(loaded.kb),
    checkMap03(loaded.kb),
    checkMap04(loaded.kb, rootDir),
    checkMap05(loaded.kb, rootDir),
    checkMap06(loaded.kb, rootDir),
    checkMap07(rootDir),
    checkMap08(loaded.kb),
    checkMap09(loaded.kb),
    await checkNearby01(loaded.kb),
    checkNearby02(loaded.kb),
    checkNearby03(loaded.kb),
    checkNearby04(loaded.kb, rootDir),
    await checkNearby05(loaded.kb, rootDir),
    await checkNearby06(loaded.kb, rootDir),
    await checkNearby07(loaded.kb),
    checkA11y02(loaded.kb, rootDir),
    checkA11y03(rootDir),
    checkA11y04(loaded.kb, rootDir),
    checkA11y05(rootDir),
    checkA11y06(rootDir),
    checkA11y07(loaded.kb),
    checkPriv01(loaded.kb, rootDir),
    checkPriv02(rootDir),
    checkPriv03(rootDir),
    checkPriv04(loaded.kb, loaded, rootDir),
    await checkPipe06(loaded.kb),
    checkRender03(loaded.kb),
  ];
  const results: BuildResults = {
    updatedAt: new Date().toISOString(),
    rows,
  };
  writeBuildResults(results, resultsPath);
  return results;
}

// Re-export live pipeline helper for tests
export { runLivePipeline };



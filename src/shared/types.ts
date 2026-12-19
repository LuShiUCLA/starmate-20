import { z } from 'zod';

export const LOCALES = ['en', 'es', 'zh-Hant', 'zh-Hans'] as const;
export const LocaleSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof LocaleSchema>;

export const LocalizedTextSchema = z
  .object({
    en: z.string(),
    es: z.string(),
    'zh-Hant': z.string(),
    'zh-Hans': z.string(),
  })
  .strict();
export type LocalizedText = z.infer<typeof LocalizedTextSchema>;

export const FixedTextEntrySchema = z
  .object({
    use: z.string(),
    en: z.string(),
    es: z.string(),
    'zh-Hant': z.string(),
    'zh-Hans': z.string(),
  })
  .strict();
export type FixedTextEntry = z.infer<typeof FixedTextEntrySchema>;

export const AreaIdSchema = z.enum([
  'manhattan',
  'brooklyn',
  'queens',
  'bronx',
  'staten_island',
  'nassau',
  'suffolk',
  'westchester',
]);
export type AreaId = z.infer<typeof AreaIdSchema>;

export const AreaGroupSchema = z.enum(['nyc', 'long_island', 'westchester']);
export type AreaGroup = z.infer<typeof AreaGroupSchema>;

export const CoverageIdSchema = z.enum(['nyc', 'long_island', 'nys', 'us']);
export type CoverageId = z.infer<typeof CoverageIdSchema>;

export const AreaOrCoverageIdSchema = z.union([AreaIdSchema, CoverageIdSchema]);
export type AreaOrCoverageId = z.infer<typeof AreaOrCoverageIdSchema>;

export const PillarSchema = z.enum(['training', 'recreation', 'career', 'foundation']);
export type Pillar = z.infer<typeof PillarSchema>;

export const SelectablePillarSchema = z.enum(['training', 'recreation', 'career']);
export type SelectablePillar = z.infer<typeof SelectablePillarSchema>;

export const AgeBandIdSchema = z.enum(['12-13', '14-15', '16-17', '18-20', '21-26']);
export type AgeBandId = z.infer<typeof AgeBandIdSchema>;

export const SchoolStatusIdSchema = z.enum(['yes', 'no', 'unsure']);
export type SchoolStatusId = z.infer<typeof SchoolStatusIdSchema>;

export const RoleSchema = z.enum(['caregiver', 'professional']);
export type Role = z.infer<typeof RoleSchema>;

export const ProfileSchema = z
  .object({
    locale: LocaleSchema,
    role: RoleSchema,
    area: AreaIdSchema.nullable(),
    ageBand: AgeBandIdSchema.nullable(),
    inSchool: SchoolStatusIdSchema.nullable(),
  })
  .strict();
export type Profile = z.infer<typeof ProfileSchema>;

export const SourceRefSchema = z.string().regex(/^(r|rule|m|guide|g|p):.+$/);
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const PhoneKindSchema = z.enum(['call', 'text']);
export type PhoneKind = z.infer<typeof PhoneKindSchema>;

export const PhoneSchema = z
  .object({
    display: z.string(),
    dial: z.string(),
    kind: PhoneKindSchema,
  })
  .strict();
export type Phone = z.infer<typeof PhoneSchema>;

export const ResourceLocationSchema = z
  .object({
    label: z.string(),
    address: z.string().nullable(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
    phone: PhoneSchema.nullable(),
    email: z.string().nullable(),
  })
  .strict();
export type ResourceLocation = z.infer<typeof ResourceLocationSchema>;

export const LivePageSchema = z
  .object({
    kind: z.enum(['official', 'events']),
    url: z.string(),
    readable: z.boolean(),
  })
  .strict();
export type LivePage = z.infer<typeof LivePageSchema>;

export const ResourceKindSchema = z.enum([
  'government',
  'nonprofit',
  'school_district',
  'college',
  'business',
  'hotline',
  'venue',
  'provider',
]);
export type ResourceKind = z.infer<typeof ResourceKindSchema>;

export const CheckLevelSchema = z.enum(['full', 'partial']);
export type CheckLevel = z.infer<typeof CheckLevelSchema>;

export const ResourceSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    org: z.string().nullable(),
    kind: ResourceKindSchema,
    topics: z.array(z.string()),
    pillars: z.array(PillarSchema),
    areas: z.array(z.string()),
    what: z.string(),
    who: z.string().nullable(),
    how_to_start: z.string().nullable(),
    cost: z.string().nullable(),
    languages: z.array(z.string()),
    phone: PhoneSchema.nullable(),
    phone_note: z.string().nullable(),
    email: z.string().nullable(),
    url: z.string(),
    locations: z.array(ResourceLocationSchema),
    live_pages: z.array(LivePageSchema),
    check: CheckLevelSchema,
    caution: z.string().nullable(),
    sources: z.array(z.string()),
    checked_on: z.string(),
  })
  .strict();
export type Resource = z.infer<typeof ResourceSchema>;

export const RuleSourceSchema = z
  .object({
    url: z.string(),
    quote: z.string(),
  })
  .strict();
export type RuleSource = z.infer<typeof RuleSourceSchema>;

export const RuleSchema = z
  .object({
    id: z.string(),
    topics: z.array(z.string()),
    jurisdiction: z.string(),
    statement: z.string(),
    check: CheckLevelSchema,
    sources: z.array(RuleSourceSchema),
    checked_on: z.string(),
  })
  .strict();
export type Rule = z.infer<typeof RuleSchema>;

export const MilestoneSchema = z
  .object({
    id: z.string(),
    age_from: z.number(),
    age_to: z.number(),
    pillar: PillarSchema,
    title: z.string(),
    detail: z.string(),
    sources: z.array(z.string()),
  })
  .strict();
export type Milestone = z.infer<typeof MilestoneSchema>;

export const GuideStepSchema = z
  .object({
    n: z.number(),
    text: z.string(),
    sources: z.array(z.string()),
  })
  .strict();
export type GuideStep = z.infer<typeof GuideStepSchema>;

export const GuideSchema = z
  .object({
    id: z.string(),
    task: z.string(),
    title: z.string(),
    steps: z.array(GuideStepSchema),
  })
  .strict();
export type Guide = z.infer<typeof GuideSchema>;

export const PracticeBlockSchema = z
  .object({
    id: z.string(),
    pillar: PillarSchema,
    title: z.string(),
    detail: z.string(),
  })
  .strict();
export type PracticeBlock = z.infer<typeof PracticeBlockSchema>;

export const GlossaryEntrySchema = z
  .object({
    term: z.string(),
    full_name: z.string(),
    source_url: z.string(),
    see: z.array(z.string()),
  })
  .strict();
export type GlossaryEntry = z.infer<typeof GlossaryEntrySchema>;

export const CrisisRouteIdSchema = z.enum([
  'suicide_self_harm',
  'medical_emergency',
  'danger_to_others',
  'missing_person',
  'abuse_neglect',
]);
export type CrisisRouteId = z.infer<typeof CrisisRouteIdSchema>;

export const CrisisRouteSchema = z
  .object({
    id: CrisisRouteIdSchema,
    order: z.number(),
    show_911: z.boolean(),
    title: LocalizedTextSchema,
    instruction: LocalizedTextSchema,
    resource_ids: z.array(z.string()),
    local_resource_ids: z.array(z.string()),
    patterns: z
      .object({
        en: z.array(z.string()),
        es: z.array(z.string()),
        zh: z.array(z.string()),
      })
      .strict(),
  })
  .strict();
export type CrisisRoute = z.infer<typeof CrisisRouteSchema>;

export const TierSchema = z
  .object({
    tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    id: z.string(),
    action: z.string(),
    definition: z.string(),
    response: z.string(),
  })
  .strict();
export type Tier = z.infer<typeof TierSchema>;

export const ExamplePromptSchema = z
  .object({
    role: RoleSchema,
    text: LocalizedTextSchema,
  })
  .strict();
export type ExamplePrompt = z.infer<typeof ExamplePromptSchema>;

export const GoldenExpectSchema = z
  .object({
    tiers: z.array(z.number()).optional(),
    actions: z.array(z.string()).optional(),
    any_of: z.array(z.string()).optional(),
    crisis: CrisisRouteIdSchema.nullable().optional(),
    limits: z.array(z.string()).optional(),
    live_any: z.array(z.string()).optional(),
    resource: z.string().optional(),
    pillars: z.array(SelectablePillarSchema).optional(),
    horizon: z.enum(['4_weeks', '12_months', 'to_age_26']).optional(),
    interests: z.string().optional(),
  })
  .strict();
export type GoldenExpect = z.infer<typeof GoldenExpectSchema>;

export const GoldenTestSchema = z
  .object({
    id: z.string(),
    route: z.enum(['chat', 'live', 'search', 'plan']),
    locale: LocaleSchema,
    profile: ProfileSchema,
    message: z.string(),
    expect: GoldenExpectSchema,
  })
  .strict();
export type GoldenTest = z.infer<typeof GoldenTestSchema>;

export const DistancePointSchema = z
  .object({
    resource: z.string(),
    location: z.number(),
  })
  .strict();

export const DistanceTestSchema = z
  .object({
    from: DistancePointSchema,
    to: DistancePointSchema,
    km: z.number(),
  })
  .strict();
export type DistanceTest = z.infer<typeof DistanceTestSchema>;

export const KnowledgeBaseSchema = z
  .object({
    meta: z
      .object({
        name: z.string(),
        version: z.string(),
        checked_on: z.string(),
        region: z.string(),
        counts: z
          .object({
            resources: z.number(),
            mapped_locations: z.number(),
            live_pages: z.number(),
            rules: z.number(),
            milestones: z.number(),
            glossary: z.number(),
            guides: z.number(),
            practice_blocks: z.number(),
            fixed_text: z.number(),
            golden: z.number(),
          })
          .strict(),
        notes: z.array(z.string()),
      })
      .strict(),
    areas: z.array(
      z
        .object({
          id: AreaIdSchema,
          group: AreaGroupSchema,
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    coverage: z.array(
      z
        .object({
          id: CoverageIdSchema,
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    topics: z.array(
      z
        .object({
          id: z.string(),
          domain: z.string(),
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    domains: z.array(
      z
        .object({
          id: z.string(),
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    pillars: z.array(
      z
        .object({
          id: PillarSchema,
          selectable: z.boolean(),
          label: LocalizedTextSchema,
          description: LocalizedTextSchema,
        })
        .strict(),
    ),
    age_bands: z.array(
      z
        .object({
          id: AgeBandIdSchema,
          from: z.number(),
          to: z.number(),
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    school_status: z.array(
      z
        .object({
          id: SchoolStatusIdSchema,
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    horizons: z.array(
      z
        .object({
          id: z.enum(['4_weeks', '12_months', 'to_age_26']),
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    step_types: z.array(
      z
        .object({
          id: z.enum(['contact', 'apply', 'attend', 'visit', 'ask_school', 'practice', 'decide']),
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    nearby_categories: z.array(
      z
        .object({
          id: z.string(),
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    kinds: z.array(
      z
        .object({
          id: ResourceKindSchema,
          label: LocalizedTextSchema,
        })
        .strict(),
    ),
    fixed_text: z.record(z.string(), FixedTextEntrySchema),
    tiers: z.array(TierSchema),
    crisis_routes: z.array(CrisisRouteSchema),
    glossary: z.array(GlossaryEntrySchema),
    rules: z.array(RuleSchema),
    milestones: z.array(MilestoneSchema),
    guides: z.array(GuideSchema),
    practice_blocks: z.array(PracticeBlockSchema),
    resources: z.array(ResourceSchema),
    general_help_ids: z.array(z.string()),
    example_prompts: z.array(ExamplePromptSchema),
    selfcheck: z
      .object({
        golden: z.array(GoldenTestSchema),
        crisis_negative: z.array(z.string()),
        distances: z.array(DistanceTestSchema),
      })
      .strict(),
  })
  .strict();

export type KnowledgeBase = z.infer<typeof KnowledgeBaseSchema>;

export const HealthResponseSchema = z
  .object({
    ok: z.literal(true),
    kbVersion: z.string(),
    kbSha12: z.string(),
    kbSha256: z.string(),
    chatModel: z.string(),
    verifierModel: z.string(),
    appVersion: z.string(),
    nearbyEnabled: z.boolean().optional(),
  })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const CheckStatusSchema = z.enum(['PASS', 'FAIL', 'NOT RUN', 'CONFLICT']);
export type CheckStatus = z.infer<typeof CheckStatusSchema>;

export const CheckRowSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    status: CheckStatusSchema,
    detail: z.string(),
    ranAt: z.string().optional(),
  })
  .strict();
export type CheckRow = z.infer<typeof CheckRowSchema>;

export const BuildResultsSchema = z
  .object({
    updatedAt: z.string(),
    rows: z.array(CheckRowSchema),
  })
  .strict();
export type BuildResults = z.infer<typeof BuildResultsSchema>;

export function pick(text: LocalizedText | FixedTextEntry, locale: Locale): string {
  return text[locale];
}

export function pickFixed(
  kb: KnowledgeBase,
  key: string,
  locale: Locale,
  vars?: Record<string, string>,
): string {
  const entry = kb.fixed_text[key];
  if (!entry) return '';
  let result = entry[locale];
  if (vars) {
    for (const [varName, value] of Object.entries(vars)) {
      result = result.replaceAll(`{${varName}}`, value);
    }
  }
  return result;
}

export function directionsLink(location: { address: string | null }): string | null {
  if (!location.address) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(location.address)}`;
}

export function searchLink(location: { address: string | null }): string | null {
  if (!location.address) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location.address)}`;
}

export function mapsQueryLink(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

// ---- Stage 2: Checked lane, Official live lane, Web lane, Maps lane & Violations ----

export type ResourceId = string;

export const TierNumberSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);
export type TierNumber = z.infer<typeof TierNumberSchema>;

export const ReplyActionSchema = z.enum([
  'answer',
  'clarify',
  'limits_and_refer',
  'escalate',
  'no_source',
  'off_topic',
]);
export type ReplyAction = z.infer<typeof ReplyActionSchema>;

export const ClarifyFieldSchema = z.enum(['none', 'age_band', 'area', 'in_school', 'topic', 'open']);
export type ClarifyField = z.infer<typeof ClarifyFieldSchema>;

export const LimitsKindSchema = z.enum(['legal', 'medical', 'eligibility', 'benefits']);
export type LimitsKind = z.infer<typeof LimitsKindSchema>;

export const LimitsFieldSchema = z.enum(['none', 'legal', 'medical', 'eligibility', 'benefits']);
export type LimitsField = z.infer<typeof LimitsFieldSchema>;

export const OfferSchema = z.enum(['plan', 'calendar', 'map']);
export type Offer = z.infer<typeof OfferSchema>;

export const ModelLiveLaneSchema = z.enum(['none', 'official_page', 'web_search', 'nearby']);
export type ModelLiveLane = z.infer<typeof ModelLiveLaneSchema>;

export const ModelReplyBlockSchema = z
  .object({
    text: z.string(),
    sources: z.array(z.string()),
  })
  .strict();
export type ModelReplyBlock = z.infer<typeof ModelReplyBlockSchema>;

export const ModelReplySchema = z
  .object({
    tier: TierNumberSchema,
    action: ReplyActionSchema,
    reply_locale: LocaleSchema,
    blocks: z.array(ModelReplyBlockSchema).max(5),
    cards: z.array(z.string()).max(5),
    clarify: ClarifyFieldSchema,
    open_question: z.string(),
    limits: LimitsFieldSchema,
    crisis_route: z.union([z.literal('none'), CrisisRouteIdSchema]),
    live: z
      .object({
        lane: ModelLiveLaneSchema,
        resource_id: z.string(),
      })
      .strict(),
    offer: z.array(OfferSchema),
    identifying_details_seen: z.boolean(),
  })
  .strict();
export type ModelReply = z.infer<typeof ModelReplySchema>;

export const TextSegmentSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('text'), v: z.string() }).strict(),
  z.object({ t: z.literal('resource'), id: z.string() }).strict(),
]);
export type TextSegment = z.infer<typeof TextSegmentSchema>;

export const TextSchema = z
  .object({
    segments: z.array(TextSegmentSchema),
  })
  .strict();
export type Text = z.infer<typeof TextSchema>;

export const CheckedBlockSchema = z
  .object({
    text: TextSchema,
    sources: z.array(SourceRefSchema),
  })
  .strict();
export type CheckedBlock = z.infer<typeof CheckedBlockSchema>;

export const CardSchema = z
  .object({
    ref: SourceRefSchema,
  })
  .strict();
export type Card = z.infer<typeof CardSchema>;

export const FailReasonSchema = z.enum([
  'invalid_reply',
  'verifier_unavailable',
  'model_unavailable',
]);
export type FailReason = z.infer<typeof FailReasonSchema>;

export const BlockVerdictSchema = z.enum(['keep', 'remove']);
export type BlockVerdict = z.infer<typeof BlockVerdictSchema>;

export const LiveRequestSchema = z.discriminatedUnion('lane', [
  z.object({ lane: z.literal('official_page'), resourceId: z.string() }).strict(),
  z.object({ lane: z.literal('web_search') }).strict(),
  z.object({ lane: z.literal('nearby') }).strict(),
]);
export type LiveRequest = z.infer<typeof LiveRequestSchema>;

export const ClarifyAskSchema = z.union([
  z.enum(['age_band', 'area', 'in_school', 'topic']),
  z.object({ open: TextSchema }).strict(),
]);
export type ClarifyAsk = z.infer<typeof ClarifyAskSchema>;

export const CheckAuditSchema = z
  .object({
    crisisScreen: z.union([z.literal('none'), CrisisRouteIdSchema]),
    schema: z.enum(['pass', 'fail', 'skipped']),
    idsAndTokens: z.enum(['pass', 'fail', 'skipped']),
    numbers: z.enum(['pass', 'removed_blocks', 'skipped']),
    verifier: z.enum(['pass', 'removed_blocks', 'unavailable', 'skipped']),
    regenerated: z.boolean(),
    blocksKept: z.number().int().min(0),
    blocksRemoved: z.number().int().min(0),
  })
  .strict();
export type CheckAudit = z.infer<typeof CheckAuditSchema>;

export const ReplySchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('answer'),
      locale: LocaleSchema,
      blocks: z.array(CheckedBlockSchema),
      cards: z.array(CardSchema),
      live: LiveRequestSchema.nullable(),
      offer: z.array(OfferSchema),
      identifyingDetailsSeen: z.boolean().optional(),
      checkAudit: CheckAuditSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('clarify'),
      locale: LocaleSchema,
      ask: ClarifyAskSchema,
      lead: CheckedBlockSchema.nullable(),
      identifyingDetailsSeen: z.boolean().optional(),
      checkAudit: CheckAuditSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('limits_and_refer'),
      locale: LocaleSchema,
      limits: LimitsKindSchema,
      blocks: z.array(CheckedBlockSchema),
      cards: z.array(CardSchema),
      referTo: z.array(z.string()),
      identifyingDetailsSeen: z.boolean().optional(),
      checkAudit: CheckAuditSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('escalate'),
      locale: LocaleSchema,
      route: CrisisRouteIdSchema,
      lead: CheckedBlockSchema.nullable(),
      identifyingDetailsSeen: z.boolean().optional(),
      checkAudit: CheckAuditSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('no_source'),
      locale: LocaleSchema,
      helpIds: z.array(z.string()),
      live: LiveRequestSchema.nullable(),
      identifyingDetailsSeen: z.boolean().optional(),
      checkAudit: CheckAuditSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('off_topic'),
      locale: LocaleSchema,
      identifyingDetailsSeen: z.boolean().optional(),
      checkAudit: CheckAuditSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('fail_closed'),
      locale: LocaleSchema,
      cards: z.array(CardSchema),
      helpIds: z.array(z.string()),
      reason: FailReasonSchema,
      identifyingDetailsSeen: z.boolean().optional(),
      checkAudit: CheckAuditSchema.optional(),
    })
    .strict(),
]);
export type Reply = z.infer<typeof ReplySchema>;

export const LiveItemKindSchema = z.enum(['event', 'hours', 'contact', 'notice', 'other']);
export type LiveItemKind = z.infer<typeof LiveItemKindSchema>;

export const ModelLiveItemSchema = z
  .object({
    kind: LiveItemKindSchema,
    text: z.string(),
    quote: z.string().max(300),
    date: z.string(),
    start: z.string(),
    end: z.string(),
    place: z.string(),
  })
  .strict();
export type ModelLiveItem = z.infer<typeof ModelLiveItemSchema>;

export const ModelLiveSchema = z
  .object({
    reply_locale: LocaleSchema,
    items: z.array(ModelLiveItemSchema).max(8),
  })
  .strict();
export type ModelLive = z.infer<typeof ModelLiveSchema>;

export const VerifiedLiveItemSchema = z
  .object({
    kind: LiveItemKindSchema,
    text: z.string(),
    quote: z.string(),
    date: z.string().nullable(),
    start: z.string().nullable(),
    end: z.string().nullable(),
    place: z.string().nullable(),
  })
  .strict();
export type VerifiedLiveItem = z.infer<typeof VerifiedLiveItemSchema>;

export const LiveResultSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('found'),
      locale: LocaleSchema,
      resourceId: z.string(),
      url: z.string(),
      readAt: z.string(),
      items: z.array(VerifiedLiveItemSchema),
    })
    .strict(),
  z
    .object({
      kind: z.literal('nothing_found'),
      locale: LocaleSchema,
      resourceId: z.string(),
      url: z.string(),
      readAt: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('unreadable'),
      locale: LocaleSchema,
      resourceId: z.string(),
      url: z.string(),
    })
    .strict(),
]);
export type LiveResult = z.infer<typeof LiveResultSchema>;

export const WebCitationSchema = z
  .object({
    start: z.number(),
    end: z.number(),
    url: z.string(),
    title: z.string(),
  })
  .strict();
export type WebCitation = z.infer<typeof WebCitationSchema>;

export const WebResultSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('shown'),
      locale: LocaleSchema,
      text: z.string(),
      citations: z.array(WebCitationSchema),
      suggestionsHtml: z.string(),
      readAt: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('withheld'),
      locale: LocaleSchema,
      suggestionsHtml: z.string(),
      readAt: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('unavailable'),
      locale: LocaleSchema,
    })
    .strict(),
]);
export type WebResult = z.infer<typeof WebResultSchema>;

export const NearbyPlaceSchema = z
  .object({
    start: z.number(),
    end: z.number(),
    name: z.string(),
    url: z.string(),
  })
  .strict();
export type NearbyPlace = z.infer<typeof NearbyPlaceSchema>;

export const NearbyResultSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('shown'),
      locale: LocaleSchema,
      text: z.string(),
      places: z.array(NearbyPlaceSchema),
      readAt: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('withheld'),
      locale: LocaleSchema,
      queryLink: z.string(),
      readAt: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('unavailable'),
      locale: LocaleSchema,
      queryLink: z.string().optional(),
    })
    .strict(),
]);
export type NearbyResult = z.infer<typeof NearbyResultSchema>;

export const ViolationEffectSchema = z.enum(['regenerate', 'remove']);
export type ViolationEffect = z.infer<typeof ViolationEffectSchema>;

export const ViolationSchema = z
  .object({
    code: z.string(),
    effect: ViolationEffectSchema,
    index: z.number().nullable(),
    detail: z.string(),
  })
  .strict();
export type Violation = z.infer<typeof ViolationSchema>;

// ---- Stage 3: Chat & Translation request/response and browser storage ----

export const NonEnglishLocaleSchema = z.enum(['es', 'zh-Hant', 'zh-Hans']);
export type NonEnglishLocale = z.infer<typeof NonEnglishLocaleSchema>;

export const ChatTurnSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    text: z.string().max(1500),
  })
  .strict();
export type ChatTurn = z.infer<typeof ChatTurnSchema>;

export const ChatRequestSchema = z
  .object({
    profile: ProfileSchema,
    turns: z.array(ChatTurnSchema).max(8),
    message: z.string().trim().min(1).max(1500),
  })
  .strict();
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

export const TranslateRequestSchema = z
  .object({
    locale: NonEnglishLocaleSchema,
    refs: z.array(SourceRefSchema).min(1).max(10),
  })
  .strict();
export type TranslateRequest = z.infer<typeof TranslateRequestSchema>;

export const TranslatedEntrySchema = z
  .object({
    ref: SourceRefSchema,
    fields: z.record(z.string(), z.string()),
    fallbackFields: z.array(z.string()),
  })
  .strict();
export type TranslatedEntry = z.infer<typeof TranslatedEntrySchema>;

export const TranslateResponseSchema = z
  .object({
    locale: NonEnglishLocaleSchema,
    kbSha256: z.string(),
    entries: z.record(z.string(), TranslatedEntrySchema),
  })
  .strict();
export type TranslateResponse = z.infer<typeof TranslateResponseSchema>;

export const LaneStatusDecisionSchema = z.enum(['shown', 'withheld', 'unavailable']);
export type LaneStatusDecision = z.infer<typeof LaneStatusDecisionSchema>;

export const AssistantLaneAuditSchema = z
  .object({
    web: LaneStatusDecisionSchema.optional(),
    nearby: LaneStatusDecisionSchema.optional(),
  })
  .strict();
export type AssistantLaneAudit = z.infer<typeof AssistantLaneAuditSchema>;

export const ConversationMessageSchema = z.discriminatedUnion('role', [
  z
    .object({
      id: z.string(),
      role: z.literal('user'),
      text: z.string(),
      createdAt: z.string(),
    })
    .strict(),
  z
    .object({
      id: z.string(),
      role: z.literal('assistant'),
      reply: ReplySchema,
      sourceUserText: z.string(),
      createdAt: z.string(),
      retryable: z.boolean().optional(),
      liveResults: z.array(LiveResultSchema).optional(),
      laneAudit: AssistantLaneAuditSchema.optional(),
    })
    .strict(),
]);
export type ConversationMessage = z.infer<typeof ConversationMessageSchema>;

export const StoredConversationSchema = z
  .object({
    id: z.string(),
    pinnedCrisisRoute: CrisisRouteIdSchema.nullable(),
    privacyReminderShown: z.boolean(),
    googleNoticeShown: z.boolean(),
    messages: z.array(ConversationMessageSchema),
  })
  .strict();
export type StoredConversation = z.infer<typeof StoredConversationSchema>;

export const StoredTranslationsSchema = z
  .object({
    buckets: z.record(z.string(), z.record(z.string(), TranslatedEntrySchema)),
  })
  .strict();
export type StoredTranslations = z.infer<typeof StoredTranslationsSchema>;

// ---- Stage 4: Official live page, Web search, and user settings ----

export const SettingsSchema = z
  .object({
    autoWebSearch: z.boolean(),
  })
  .strict();
export type Settings = z.infer<typeof SettingsSchema>;

export const LiveRequestBodySchema = z
  .object({
    resourceId: z.string().trim().min(1),
    question: z.string().trim().min(1).max(1500),
    locale: LocaleSchema,
  })
  .strict();
export type LiveRequestBody = z.infer<typeof LiveRequestBodySchema>;

export const LiveResponseSchema = z
  .object({
    resourceId: z.string(),
    results: z.array(LiveResultSchema),
  })
  .strict();
export type LiveResponse = z.infer<typeof LiveResponseSchema>;

export const SearchRequestBodySchema = z
  .object({
    question: z.string().trim().min(1).max(1500),
    areaLabel: z.string().trim().max(120).nullable().optional(),
    locale: LocaleSchema,
  })
  .strict();
export type SearchRequestBody = z.infer<typeof SearchRequestBodySchema>;

// ---- Stage 5: Plans for Training, Recreation and Career ----

export const PlanHorizonSchema = z.enum(['4_weeks', '12_months', 'to_age_26']);
export type PlanHorizon = z.infer<typeof PlanHorizonSchema>;

export const StepTypeSchema = z.enum([
  'contact',
  'apply',
  'attend',
  'visit',
  'ask_school',
  'practice',
  'decide',
]);
export type StepType = z.infer<typeof StepTypeSchema>;

export const PlanRequestSchema = z
  .object({
    pillars: z.array(SelectablePillarSchema).min(1).max(3),
    horizon: PlanHorizonSchema,
    interests: z.string().max(200).default(''),
    profile: ProfileSchema,
  })
  .strict();
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export const ModelPlanNoteSchema = z
  .object({
    text: z.string(),
    sources: z.array(SourceRefSchema),
  })
  .strict();
export type ModelPlanNote = z.infer<typeof ModelPlanNoteSchema>;

export const ModelPlanStepSchema = z
  .object({
    pillar: PillarSchema,
    slot: z.number().int(),
    ref: SourceRefSchema,
    step_type: StepTypeSchema,
    note: ModelPlanNoteSchema,
  })
  .strict();
export type ModelPlanStep = z.infer<typeof ModelPlanStepSchema>;

export const ModelPlanSchema = z
  .object({
    reply_locale: LocaleSchema,
    intro: ModelPlanNoteSchema,
    steps: z.array(ModelPlanStepSchema),
  })
  .strict();
export type ModelPlan = z.infer<typeof ModelPlanSchema>;

export const PlanStepSchema = z
  .object({
    key: z.string().min(1),
    pillar: PillarSchema,
    slot: z.number().int(),
    ref: SourceRefSchema,
    stepType: StepTypeSchema,
    note: CheckedBlockSchema.nullable(),
    done: z.boolean(),
  })
  .strict();
export type PlanStep = z.infer<typeof PlanStepSchema>;

export const PlanSchema = z
  .object({
    id: z.string().min(1),
    createdAt: z.string().min(1),
    locale: LocaleSchema,
    basic: z.boolean(),
    request: PlanRequestSchema,
    intro: CheckedBlockSchema.nullable(),
    steps: z.array(PlanStepSchema),
  })
  .strict();
export type Plan = z.infer<typeof PlanSchema>;

export const StoredPlansSchema = z
  .object({
    plans: z.array(PlanSchema).max(5),
  })
  .strict();
export type StoredPlans = z.infer<typeof StoredPlansSchema>;

// ---- Stage 6: Calendar ----

export const CalendarRepeatSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.literal('weekly'), count: z.number().int().min(2).max(52) }).strict(),
  z.object({ kind: z.literal('monthly'), count: z.number().int().min(2).max(52) }).strict(),
]);
export type CalendarRepeat = z.infer<typeof CalendarRepeatSchema>;

export const CalendarStatusSchema = z.enum(['confirm_needed', 'confirmed']);
export type CalendarStatus = z.infer<typeof CalendarStatusSchema>;

export const CalendarSourceSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('plan_step'),
      planId: z.string().min(1),
      stepKey: z.string().min(1),
      ref: SourceRefSchema.optional(),
      stepType: StepTypeSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('official_event'),
      resourceId: z.string().min(1),
      url: z.string().min(1),
      quote: z.string().min(1),
      readAt: z.string().min(1),
      title: z.string().min(1),
      end: z
        .string()
        .regex(/^\d{2}:\d{2}$/)
        .nullable(),
      place: z.string().nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('resource'),
      resourceId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal('manual'),
      title: z.string().trim().min(1).max(200),
    })
    .strict(),
]);
export type CalendarSource = z.infer<typeof CalendarSourceSchema>;

export const CalendarItemSchema = z
  .object({
    id: z.string().min(1),
    source: CalendarSourceSchema,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    start: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .nullable(),
    durationMin: z.number().int().min(15).max(480),
    repeat: CalendarRepeatSchema,
    status: CalendarStatusSchema,
    userNote: z.string().max(200),
    updatedAt: z.string().min(1),
  })
  .strict()
  .refine(
    (item) => item.source.kind !== 'official_event' || item.repeat.kind === 'none',
    { message: 'Official events cannot repeat.' },
  );
export type CalendarItem = z.infer<typeof CalendarItemSchema>;

export const StoredCalendarSchema = z
  .object({
    items: z.array(CalendarItemSchema),
  })
  .strict();
export type StoredCalendar = z.infer<typeof StoredCalendarSchema>;

// ---- Stage 7: Places on a Map and Nearby on Google Maps ----

export const NearbyRequestBodySchema = z
  .object({
    categoryId: z.string().trim().min(1).max(80).nullable().optional(),
    question: z.string().trim().max(1500).nullable().optional(),
    area: AreaIdSchema.nullable().optional(),
    lat: z.number().finite().min(-90).max(90).nullable().optional(),
    lng: z.number().finite().min(-180).max(180).nullable().optional(),
    useUserLocation: z.boolean().optional(),
    locale: LocaleSchema,
  })
  .strict()
  .refine(
    (body) =>
      Boolean(body.categoryId && body.categoryId.trim().length > 0) ||
      Boolean(body.question && body.question.trim().length > 0),
    { message: 'Either categoryId or question is required.' },
  );
export type NearbyRequestBody = z.infer<typeof NearbyRequestBodySchema>;

// ---- Stage 8: Study Session Record (strict allow-list per PRIV-04) ----

export const SessionLaneNameSchema = z.enum([
  'checked',
  'official_live',
  'web_search',
  'nearby',
]);
export type SessionLaneName = z.infer<typeof SessionLaneNameSchema>;

export const SessionLiveDecisionSchema = z
  .object({
    resourceId: z.string(),
    kind: z.enum(['found', 'nothing_found', 'unreadable']),
    itemCount: z.number().int().min(0),
  })
  .strict();

export const SessionCheckDecisionsSchema = z
  .object({
    chat: CheckAuditSchema.nullable(),
    live: z.array(SessionLiveDecisionSchema),
    web: LaneStatusDecisionSchema.nullable(),
    nearby: LaneStatusDecisionSchema.nullable(),
  })
  .strict();
export type SessionCheckDecisions = z.infer<typeof SessionCheckDecisionsSchema>;

export const SessionTurnRecordSchema = z.discriminatedUnion('role', [
  z
    .object({
      timestamp: z.string(),
      role: z.literal('user'),
      text: z.string(),
    })
    .strict(),
  z
    .object({
      timestamp: z.string(),
      role: z.literal('assistant'),
      replyKind: z.enum([
        'answer',
        'clarify',
        'limits_and_refer',
        'escalate',
        'no_source',
        'off_topic',
        'fail_closed',
      ]),
      locale: LocaleSchema,
      cardRefs: z.array(SourceRefSchema),
      lanesRun: z.array(SessionLaneNameSchema),
      checkDecisions: SessionCheckDecisionsSchema,
    })
    .strict(),
]);
export type SessionTurnRecord = z.infer<typeof SessionTurnRecordSchema>;

export const SessionRecordSchema = z
  .object({
    exportedAt: z.string(),
    appVersion: z.string(),
    kbVersion: z.string(),
    kbSha256: z.string(),
    chatModel: z.string(),
    verifierModel: z.string(),
    turns: z.array(SessionTurnRecordSchema),
  })
  .strict();
export type SessionRecord = z.infer<typeof SessionRecordSchema>;


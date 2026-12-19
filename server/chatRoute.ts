import { crisisScreen, kbIndex } from '../src/shared/locks.ts';
import type {
  ChatRequest,
  ChatTurn,
  KnowledgeBase,
  Profile,
  Reply,
  Violation,
} from '../src/shared/types.ts';
import { runChatPipeline } from './chatPipeline.ts';
import { callStructuredInteraction, isRateLimit429Error } from './gemini.ts';
import { CHAT_INSTRUCTIONS } from './prompts.ts';
import type { Verifier } from './verifier.ts';

const cachedSystemInstructions = new WeakMap<KnowledgeBase, string>();
const cachedReplySchemas = new WeakMap<KnowledgeBase, Record<string, unknown>>();

export function getChatSystemInstruction(kb: KnowledgeBase): string {
  const existing = cachedSystemInstructions.get(kb);
  if (existing) return existing;
  const built = `${CHAT_INSTRUCTIONS}\n\nKNOWLEDGE BASE INDEX\n${kbIndex(kb)}`;
  cachedSystemInstructions.set(kb, built);
  return built;
}

export function getModelReplyJsonSchema(kb: KnowledgeBase): Record<string, unknown> {
  const existing = cachedReplySchemas.get(kb);
  if (existing) return existing;

  const crisisEnum = ['none', ...kb.crisis_routes.map((r) => r.id)];

  const schema: Record<string, unknown> = {
    type: 'object',
    properties: {
      tier: {
        type: 'integer',
        enum: [1, 2, 3, 4],
        description:
          '1 = routine/no_source/off_topic, 2 = clarify, 3 = limits_and_refer, 4 = escalate.',
      },
      action: {
        type: 'string',
        enum: ['answer', 'clarify', 'limits_and_refer', 'escalate', 'no_source', 'off_topic'],
      },
      reply_locale: {
        type: 'string',
        enum: ['en', 'es', 'zh-Hant', 'zh-Hans'],
        description:
          'Language of the user latest message if English, Spanish, or Chinese; otherwise profile locale. Keep Traditional vs Simplified Chinese script consistent.',
      },
      blocks: {
        type: 'array',
        maxItems: 5,
        items: {
          type: 'object',
          properties: {
            text: {
              type: 'string',
              description:
                'One or two short plain sentences in reply_locale (at most 45 words or 80 Chinese characters). Use {{r:resource-id}} to name a resource. Never write phone numbers, emails, street addresses, or links.',
            },
            sources: {
              type: 'array',
              items: { type: 'string' },
              description:
                'Exact KB entry ids (r:..., rule:..., m:..., guide:..., g:..., p:...) stating every fact in this block. Empty array only if block states zero facts.',
            },
          },
          required: ['text', 'sources'],
          additionalProperties: false,
        },
      },
      cards: {
        type: 'array',
        maxItems: 5,
        items: { type: 'string' },
        description:
          'Exact KB entry refs (r:..., rule:..., m:..., guide:..., g:..., p:...) to display as cards, most useful contact first, at most 5.',
      },
      clarify: {
        type: 'string',
        enum: ['none', 'age_band', 'area', 'in_school', 'topic', 'open'],
      },
      open_question: {
        type: 'string',
        description: 'Used only when clarify is "open" (at most 25 words, no facts); otherwise "".',
      },
      limits: {
        type: 'string',
        enum: ['none', 'legal', 'medical', 'eligibility', 'benefits'],
      },
      crisis_route: {
        type: 'string',
        enum: crisisEnum,
      },
      live: {
        type: 'object',
        properties: {
          lane: {
            type: 'string',
            enum: ['none', 'official_page', 'web_search', 'nearby'],
          },
          resource_id: {
            type: 'string',
            description:
              'Bare resource id (without r: prefix) with live_readable=yes when lane is "official_page"; otherwise "".',
          },
        },
        required: ['lane', 'resource_id'],
        additionalProperties: false,
      },
      offer: {
        type: 'array',
        items: {
          type: 'string',
          enum: ['plan', 'calendar', 'map'],
        },
      },
      identifying_details_seen: {
        type: 'boolean',
      },
    },
    required: [
      'tier',
      'action',
      'reply_locale',
      'blocks',
      'cards',
      'clarify',
      'open_question',
      'limits',
      'crisis_route',
      'live',
      'offer',
      'identifying_details_seen',
    ],
    additionalProperties: false,
  };

  cachedReplySchemas.set(kb, schema);
  return schema;
}

export function formatChatInput(
  profile: Profile,
  turns: readonly ChatTurn[],
  message: string,
): string {
  const lines: string[] = [
    'USER PROFILE',
    `role: ${profile.role}`,
    `locale: ${profile.locale}`,
    `area: ${profile.area ?? 'not provided'}`,
    `age_band: ${profile.ageBand ?? 'not provided'}`,
    `in_school: ${profile.inSchool ?? 'not provided'}`,
  ];

  const recentTurns = turns.slice(-8);
  if (recentTurns.length > 0) {
    lines.push('', 'RECENT CONVERSATION (last turns as plain text)');
    for (const turn of recentTurns) {
      const speaker = turn.role === 'user' ? 'User' : 'StarMate';
      lines.push(`${speaker}: ${turn.text}`);
    }
  }

  lines.push('', 'NEW USER MESSAGE', message);
  return lines.join('\n');
}

export type ChatModelCaller = (params: {
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
}) => Promise<unknown>;

const defaultChatModelCaller: ChatModelCaller = async ({ systemInstruction, input, schema }) =>
  callStructuredInteraction({
    systemInstruction,
    input,
    schema,
    thinkingLevel: 'medium',
  });

export interface HandleChatOptions {
  onQuota429?: () => void;
}

export async function handleChatRequest(
  request: ChatRequest,
  kb: KnowledgeBase,
  verifier: Verifier,
  modelCaller: ChatModelCaller = defaultChatModelCaller,
  options?: HandleChatOptions,
): Promise<Reply> {
  const systemInstruction = getChatSystemInstruction(kb);
  const schema = getModelReplyJsonSchema(kb);
  const baseInput = formatChatInput(request.profile, request.turns, request.message);
  const screen = crisisScreen(request.message, kb);

  let rawModelReply: unknown;
  try {
    rawModelReply = await modelCaller({ systemInstruction, input: baseInput, schema });
  } catch (err) {
    if (isRateLimit429Error(err)) {
      options?.onQuota429?.();
    }
    const audit = {
      crisisScreen: screen ?? ('none' as const),
      schema: 'skipped' as const,
      idsAndTokens: 'skipped' as const,
      numbers: 'skipped' as const,
      verifier: 'skipped' as const,
      regenerated: false,
      blocksKept: 0,
      blocksRemoved: 0,
    };
    if (screen !== null) {
      return {
        kind: 'escalate',
        locale: request.profile.locale,
        route: screen,
        lead: null,
        checkAudit: audit,
      };
    }
    return {
      kind: 'fail_closed',
      locale: request.profile.locale,
      cards: [],
      helpIds: [...kb.general_help_ids],
      reason: 'model_unavailable',
      checkAudit: audit,
    };
  }

  const regenerate = async (violations: Violation[]): Promise<unknown> => {
    const violationLines = violations
      .map((v) => `- [${v.code}] ${v.detail}`)
      .join('\n');
    const retryInput = [
      baseInput,
      '',
      'PREVIOUS RESPONSE VIOLATIONS (fix every item below and return a valid JSON reply):',
      violationLines,
    ].join('\n');

    try {
      return await modelCaller({ systemInstruction, input: retryInput, schema });
    } catch (err) {
      if (isRateLimit429Error(err)) {
        options?.onQuota429?.();
      }
      throw err;
    }
  };

  return runChatPipeline(
    rawModelReply,
    request.message,
    request.profile,
    kb,
    verifier,
    regenerate,
  );
}

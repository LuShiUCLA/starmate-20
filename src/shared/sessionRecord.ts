import {
  HealthResponse,
  SessionLaneName,
  SessionRecord,
  SessionRecordSchema,
  SessionTurnRecord,
  StoredConversation,
} from './types';

export interface BuildSessionRecordInput {
  conversation: StoredConversation;
  health: HealthResponse;
  now?: Date;
}

/**
 * Builds the strict study-use session record JSON (Stage 8 #5, PRIV-04).
 * Contains ONLY:
 *   - exportedAt, appVersion, kbVersion, kbSha256, chatModel, verifierModel
 *   - turns: timestamps, user text or assistant reply kind/locale/cardRefs,
 *     which lanes ran, and what each check decided.
 * Never includes profile details, web search prose, or Google Maps prose.
 */
export function buildSessionRecord(input: BuildSessionRecordInput): SessionRecord {
  const { conversation, health, now = new Date() } = input;

  const turns: SessionTurnRecord[] = conversation.messages.map((msg) => {
    if (msg.role === 'user') {
      return {
        timestamp: msg.createdAt,
        role: 'user',
        text: msg.text,
      };
    }

    const lanesRun: SessionLaneName[] = ['checked'];
    const liveDecisions = (msg.liveResults ?? []).map((lr) => ({
      resourceId: lr.resourceId,
      kind: lr.kind,
      itemCount: lr.kind === 'found' ? lr.items.length : 0,
    }));
    if (liveDecisions.length > 0) {
      lanesRun.push('official_live');
    }
    if (msg.laneAudit?.web) {
      lanesRun.push('web_search');
    }
    if (msg.laneAudit?.nearby) {
      lanesRun.push('nearby');
    }

    const cardRefs =
      msg.reply.kind === 'answer' ||
      msg.reply.kind === 'limits_and_refer' ||
      msg.reply.kind === 'fail_closed'
        ? msg.reply.cards.map((c) => c.ref)
        : [];

    return {
      timestamp: msg.createdAt,
      role: 'assistant',
      replyKind: msg.reply.kind,
      locale: msg.reply.locale,
      cardRefs,
      lanesRun,
      checkDecisions: {
        chat: msg.reply.checkAudit ?? null,
        live: liveDecisions,
        web: msg.laneAudit?.web ?? null,
        nearby: msg.laneAudit?.nearby ?? null,
      },
    };
  });

  const record: SessionRecord = {
    exportedAt: now.toISOString(),
    appVersion: health.appVersion,
    kbVersion: health.kbVersion,
    kbSha256: health.kbSha256,
    chatModel: health.chatModel,
    verifierModel: health.verifierModel,
    turns,
  };

  return SessionRecordSchema.parse(record);
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createEmptyConversation, saveConversation } from '../client/storage';
import { useTranslations } from '../client/TranslationContext';
import { CrisisCard } from '../components/cards';
import { PrintableHandout } from '../components/handout/PrintableHandout';
import { InfoIcon, PlusIcon, PrinterIcon, SearchIcon, SendIcon, XIcon } from '../components/Icons';
import { LiveResultView, ReplyView, WebBlock } from '../components/renderers';
import { StarCharacter } from '../components/StarCharacter';
import { t } from '../i18n';
import { todayNyYmd } from '../shared/calendar';
import { textSegmentsDisplay } from '../shared/goldenEval';
import { buildChatHandoutData } from '../shared/handout';
import { crisisScreen } from '../shared/locks';
import { buildNearbyFallbackQuery } from '../shared/map';
import {
  AgeBandId,
  AreaId,
  ChatTurn,
  ConversationMessage,
  KnowledgeBase,
  LaneStatusDecision,
  LiveResponseSchema,
  Locale,
  mapsQueryLink,
  NearbyResult,
  NearbyResultSchema,
  pick,
  pickFixed,
  Profile,
  Reply,
  ReplySchema,
  SchoolStatusId,
  SourceRef,
  StoredConversation,
  WebResult,
  WebResultSchema,
} from '../shared/types';

const MAX_MESSAGE_CHARS = 1500;
const CHAR_COUNTER_THRESHOLD = 1200;

export function getAutoLiveResourceId(reply: Reply): string | null {
  if (reply.kind === 'answer' && reply.live?.lane === 'official_page') {
    return reply.live.resourceId;
  }
  return null;
}

export function shouldAutoRunWebSearch(reply: Reply, autoWebSearch: boolean): boolean {
  if (!autoWebSearch) return false;
  if (reply.kind === 'no_source') return true;
  if (reply.kind === 'answer' && reply.live?.lane === 'web_search') return true;
  return false;
}

export function shouldAutoRunNearby(reply: Reply, nearbyEnabled: boolean): boolean {
  if (!nearbyEnabled) return false;
  return reply.kind === 'answer' && reply.live?.lane === 'nearby';
}

interface ChatScreenProps {
  kb: KnowledgeBase;
  profile: Profile;
  autoWebSearch?: boolean;
  nearbyEnabled?: boolean;
  conversation: StoredConversation;
  onConversationChange: (next: StoredConversation) => void;
  onProfileChange: (next: Profile) => void;
}

function makeMessageId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

function collectCardsToTranslate(reply: Reply, kb: KnowledgeBase): SourceRef[] {
  const refs: SourceRef[] = [];
  if (reply.kind === 'answer') {
    for (const c of reply.cards) refs.push(c.ref);
  } else if (reply.kind === 'limits_and_refer') {
    for (const c of reply.cards) refs.push(c.ref);
    for (const id of reply.referTo) refs.push(`r:${id}`);
  } else if (reply.kind === 'no_source') {
    for (const id of reply.helpIds) refs.push(`r:${id}`);
  } else if (reply.kind === 'fail_closed') {
    for (const c of reply.cards) refs.push(c.ref);
    for (const id of reply.helpIds) refs.push(`r:${id}`);
  } else if (reply.kind === 'escalate') {
    const route = kb.crisis_routes.find((r) => r.id === reply.route);
    if (route) {
      for (const id of [...route.resource_ids, ...route.local_resource_ids]) {
        refs.push(`r:${id}`);
      }
    }
  }
  return [...new Set(refs)];
}

function summarizeAssistantTurn(reply: Reply, kb: KnowledgeBase): string {
  if (reply.kind === 'answer' || reply.kind === 'limits_and_refer') {
    const parts = reply.blocks.map((b) => textSegmentsDisplay(b.text, kb));
    return parts.join(' ').slice(0, 1500);
  }
  if (reply.kind === 'clarify') {
    if (typeof reply.ask === 'string') {
      return pickFixed(kb, `clarify_${reply.ask}`, reply.locale).slice(0, 1500);
    }
    return textSegmentsDisplay(reply.ask.open, kb).slice(0, 1500);
  }
  if (reply.kind === 'escalate') {
    const route = kb.crisis_routes.find((r) => r.id === reply.route);
    return route ? pick(route.title, reply.locale).slice(0, 1500) : 'Crisis support resources shared.';
  }
  if (reply.kind === 'no_source') {
    return pickFixed(kb, 'no_source', reply.locale).slice(0, 1500);
  }
  if (reply.kind === 'off_topic') {
    return pickFixed(kb, 'off_topic', reply.locale).slice(0, 1500);
  }
  return pickFixed(kb, 'fail_closed', reply.locale).slice(0, 1500);
}

function buildTurnsHistory(messages: readonly ConversationMessage[], kb: KnowledgeBase): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      turns.push({ role: 'user', text: m.text.slice(0, 1500) });
    } else {
      const summary = summarizeAssistantTurn(m.reply, kb);
      if (summary.trim().length > 0) {
        turns.push({ role: 'assistant', text: summary });
      }
    }
  }
  return turns.slice(-8);
}

export const ChatScreen: React.FC<ChatScreenProps> = ({
  kb,
  profile,
  autoWebSearch = true,
  nearbyEnabled = true,
  conversation,
  onConversationChange,
  onProfileChange,
}) => {
  const locale = profile.locale;
  const { requestTranslationsNow } = useTranslations();

  const [draft, setDraft] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [rateLimitNotice, setRateLimitNotice] = useState<string | null>(null);

  // Stage 4: Live official page status per assistant message
  const [liveLoadingByMsgId, setLiveLoadingByMsgId] = useState<Record<string, boolean>>({});
  const [liveErrorByMsgId, setLiveErrorByMsgId] = useState<Record<string, string | null>>({});

  // Stage 4: Web search results live in React state ONLY (never saved to localStorage or server)
  const [webResultsByMsgId, setWebResultsByMsgId] = useState<Record<string, WebResult>>({});
  const [webLoadingByMsgId, setWebLoadingByMsgId] = useState<Record<string, boolean>>({});
  const [webErrorByMsgId, setWebErrorByMsgId] = useState<Record<string, string | null>>({});

  // Stage 7: Google Maps nearby results live in React state ONLY (never saved to localStorage or server)
  const [nearbyResultsByMsgId, setNearbyResultsByMsgId] = useState<Record<string, NearbyResult>>({});
  const [nearbyLoadingByMsgId, setNearbyLoadingByMsgId] = useState<Record<string, boolean>>({});
  const [nearbyErrorByMsgId, setNearbyErrorByMsgId] = useState<Record<string, string | null>>({});

  // Stage 8: Professional handout target reply & polite confirmation
  const [handoutMsgId, setHandoutMsgId] = useState<string | null>(null);
  const [handoutNoticeMsgId, setHandoutNoticeMsgId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const liveAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const webAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const nearbyAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;

  const profileRef = useRef(profile);
  profileRef.current = profile;

  const autoWebSearchRef = useRef(autoWebSearch);
  autoWebSearchRef.current = autoWebSearch;

  const nearbyEnabledRef = useRef(nearbyEnabled);
  nearbyEnabledRef.current = nearbyEnabled;

  const updateConversation = useCallback(
    (next: StoredConversation) => {
      conversationRef.current = next;
      saveConversation(next);
      onConversationChange(next);
    },
    [onConversationChange],
  );

  // Records only lane status (shown/withheld/unavailable) for PRIV-04 session record — never web/Maps text
  const recordLaneAudit = useCallback(
    (msgId: string, lane: 'web' | 'nearby', status: LaneStatusDecision) => {
      const latest = conversationRef.current;
      let changed = false;
      const updatedMessages = latest.messages.map((m) => {
        if (m.role !== 'assistant' || m.id !== msgId) return m;
        changed = true;
        return {
          ...m,
          laneAudit: {
            ...(m.laneAudit ?? {}),
            [lane]: status,
          },
        };
      });
      if (changed) {
        updateConversation({
          ...latest,
          messages: updatedMessages,
        });
      }
    },
    [updateConversation],
  );

  // Translate all cards in the current conversation when locale changes to non-English
  useEffect(() => {
    if (locale === 'en') return;
    const refs: SourceRef[] = [];
    if (conversation.pinnedCrisisRoute) {
      const route = kb.crisis_routes.find((r) => r.id === conversation.pinnedCrisisRoute);
      if (route) {
        for (const id of [...route.resource_ids, ...route.local_resource_ids]) {
          refs.push(`r:${id}`);
        }
      }
    }
    for (const msg of conversation.messages) {
      if (msg.role === 'assistant') {
        refs.push(...collectCardsToTranslate(msg.reply, kb));
      }
    }
    if (refs.length > 0) {
      void requestTranslationsNow(refs, locale);
    }
  }, [locale, conversation.id, conversation.messages.length, conversation.pinnedCrisisRoute, kb, requestTranslationsNow]);

  // Cancel in-flight requests if unmounted
  useEffect(() => {
    const liveControllers = liveAbortMapRef.current;
    const webControllers = webAbortMapRef.current;
    const nearbyControllers = nearbyAbortMapRef.current;
    return () => {
      abortRef.current?.abort();
      for (const c of liveControllers.values()) c.abort();
      liveControllers.clear();
      for (const c of webControllers.values()) c.abort();
      webControllers.clear();
      for (const c of nearbyControllers.values()) c.abort();
      nearbyControllers.clear();
    };
  }, []);

  const runLiveCheckForMessage = useCallback(
    async (msgId: string, resourceId: string, question: string, targetLocale: Locale) => {
      liveAbortMapRef.current.get(msgId)?.abort();
      const controller = new AbortController();
      liveAbortMapRef.current.set(msgId, controller);

      setLiveLoadingByMsgId((prev) => ({ ...prev, [msgId]: true }));
      setLiveErrorByMsgId((prev) => ({ ...prev, [msgId]: null }));

      try {
        const resp = await fetch('/api/live', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            resourceId,
            question,
            locale: targetLocale,
          }),
        });

        if (resp.status === 429) {
          setLiveErrorByMsgId((prev) => ({
            ...prev,
            [msgId]: t(targetLocale, 'live.rate_limited'),
          }));
          return;
        }

        if (!resp.ok) {
          setLiveErrorByMsgId((prev) => ({
            ...prev,
            [msgId]: t(targetLocale, 'live.error_message'),
          }));
          return;
        }

        const raw: unknown = await resp.json();
        const parsed = LiveResponseSchema.safeParse(raw);
        if (!parsed.success) {
          setLiveErrorByMsgId((prev) => ({
            ...prev,
            [msgId]: t(targetLocale, 'live.error_message'),
          }));
          return;
        }

        const latest = conversationRef.current;
        const updatedMessages = latest.messages.map((m) =>
          m.role === 'assistant' && m.id === msgId
            ? { ...m, liveResults: parsed.data.results }
            : m,
        );
        updateConversation({
          ...latest,
          messages: updatedMessages,
        });
        setLiveAnnouncement(t(targetLocale, 'live.results_ready_sr'));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setLiveErrorByMsgId((prev) => ({
          ...prev,
          [msgId]: t(targetLocale, 'live.error_message'),
        }));
      } finally {
        if (liveAbortMapRef.current.get(msgId) === controller) {
          liveAbortMapRef.current.delete(msgId);
        }
        setLiveLoadingByMsgId((prev) => ({ ...prev, [msgId]: false }));
      }
    },
    [updateConversation],
  );

  const runWebSearchForMessage = useCallback(
    async (msgId: string, question: string, area: AreaId | null, targetLocale: Locale) => {
      webAbortMapRef.current.get(msgId)?.abort();
      const controller = new AbortController();
      webAbortMapRef.current.set(msgId, controller);

      setWebLoadingByMsgId((prev) => ({ ...prev, [msgId]: true }));
      setWebErrorByMsgId((prev) => ({ ...prev, [msgId]: null }));
      setLiveAnnouncement(t(targetLocale, 'web.searching_sr'));

      const areaObj = area ? kb.areas.find((a) => a.id === area) : null;
      const areaLabel = areaObj ? pick(areaObj.label, targetLocale) : undefined;

      try {
        const resp = await fetch('/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            question,
            ...(areaLabel ? { areaLabel } : {}),
            locale: targetLocale,
          }),
        });

        if (resp.status === 429) {
          setWebErrorByMsgId((prev) => ({
            ...prev,
            [msgId]: t(targetLocale, 'web.rate_limited'),
          }));
          return;
        }

        if (!resp.ok) {
          setWebResultsByMsgId((prev) => ({
            ...prev,
            [msgId]: { kind: 'unavailable', locale: targetLocale },
          }));
          recordLaneAudit(msgId, 'web', 'unavailable');
          setLiveAnnouncement(t(targetLocale, 'web.results_ready_sr'));
          return;
        }

        const raw: unknown = await resp.json();
        const parsed = WebResultSchema.safeParse(raw);
        if (!parsed.success) {
          setWebResultsByMsgId((prev) => ({
            ...prev,
            [msgId]: { kind: 'unavailable', locale: targetLocale },
          }));
          recordLaneAudit(msgId, 'web', 'unavailable');
          setLiveAnnouncement(t(targetLocale, 'web.results_ready_sr'));
          return;
        }

        setWebResultsByMsgId((prev) => ({
          ...prev,
          [msgId]: parsed.data,
        }));
        recordLaneAudit(msgId, 'web', parsed.data.kind);
        setLiveAnnouncement(t(targetLocale, 'web.results_ready_sr'));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setWebResultsByMsgId((prev) => ({
          ...prev,
          [msgId]: { kind: 'unavailable', locale: targetLocale },
        }));
        recordLaneAudit(msgId, 'web', 'unavailable');
        setLiveAnnouncement(t(targetLocale, 'web.results_ready_sr'));
      } finally {
        if (webAbortMapRef.current.get(msgId) === controller) {
          webAbortMapRef.current.delete(msgId);
        }
        setWebLoadingByMsgId((prev) => ({ ...prev, [msgId]: false }));
      }
    },
    [kb.areas, recordLaneAudit],
  );

  const runNearbyForMessage = useCallback(
    async (msgId: string, question: string, area: AreaId | null, targetLocale: Locale) => {
      if (!nearbyEnabledRef.current) return;
      nearbyAbortMapRef.current.get(msgId)?.abort();
      const controller = new AbortController();
      nearbyAbortMapRef.current.set(msgId, controller);

      const fallbackQueryLink = mapsQueryLink(
        buildNearbyFallbackQuery(kb, { question, area }),
      );

      setNearbyLoadingByMsgId((prev) => ({ ...prev, [msgId]: true }));
      setNearbyErrorByMsgId((prev) => ({ ...prev, [msgId]: null }));
      setLiveAnnouncement(t(targetLocale, 'nearby.searching_sr'));

      try {
        // Chat nearby lane uses area center only; user coordinates are never sent without explicit notice
        const resp = await fetch('/api/nearby', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            question,
            area,
            useUserLocation: false,
            locale: targetLocale,
          }),
        });

        if (resp.status === 429) {
          setNearbyErrorByMsgId((prev) => ({
            ...prev,
            [msgId]: t(targetLocale, 'nearby.rate_limited'),
          }));
          recordLaneAudit(msgId, 'nearby', 'unavailable');
          return;
        }

        if (!resp.ok) {
          setNearbyResultsByMsgId((prev) => ({
            ...prev,
            [msgId]: { kind: 'unavailable', locale: targetLocale, queryLink: fallbackQueryLink },
          }));
          recordLaneAudit(msgId, 'nearby', 'unavailable');
          setLiveAnnouncement(t(targetLocale, 'nearby.results_ready_sr'));
          return;
        }

        const raw: unknown = await resp.json();
        const parsed = NearbyResultSchema.safeParse(raw);
        if (!parsed.success) {
          setNearbyResultsByMsgId((prev) => ({
            ...prev,
            [msgId]: { kind: 'unavailable', locale: targetLocale, queryLink: fallbackQueryLink },
          }));
          recordLaneAudit(msgId, 'nearby', 'unavailable');
          setLiveAnnouncement(t(targetLocale, 'nearby.results_ready_sr'));
          return;
        }

        const nextNearby: NearbyResult =
          parsed.data.kind === 'unavailable' && !parsed.data.queryLink
            ? { ...parsed.data, queryLink: fallbackQueryLink }
            : parsed.data;

        setNearbyResultsByMsgId((prev) => ({
          ...prev,
          [msgId]: nextNearby,
        }));
        recordLaneAudit(msgId, 'nearby', nextNearby.kind);
        setLiveAnnouncement(t(targetLocale, 'nearby.results_ready_sr'));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setNearbyResultsByMsgId((prev) => ({
          ...prev,
          [msgId]: { kind: 'unavailable', locale: targetLocale, queryLink: fallbackQueryLink },
        }));
        recordLaneAudit(msgId, 'nearby', 'unavailable');
        setLiveAnnouncement(t(targetLocale, 'nearby.results_ready_sr'));
      } finally {
        if (nearbyAbortMapRef.current.get(msgId) === controller) {
          nearbyAbortMapRef.current.delete(msgId);
        }
        setNearbyLoadingByMsgId((prev) => ({ ...prev, [msgId]: false }));
      }
    },
    [kb, recordLaneAudit],
  );

  const examplePrompts = useMemo(
    () => kb.example_prompts.filter((p) => p.role === profile.role).slice(0, 4),
    [kb.example_prompts, profile.role],
  );

  const pinnedCrisisRouteObj = useMemo(
    () =>
      conversation.pinnedCrisisRoute
        ? (kb.crisis_routes.find((r) => r.id === conversation.pinnedCrisisRoute) ?? null)
        : null,
    [conversation.pinnedCrisisRoute, kb.crisis_routes],
  );

  const sendMessage = useCallback(
    async (rawText: string, overrideProfile?: Profile, skipUserBubble = false) => {
      const trimmed = rawText.trim().slice(0, MAX_MESSAGE_CHARS);
      if (!trimmed || waiting) return;

      const activeProfile = overrideProfile ?? profileRef.current;
      const activeLocale: Locale = activeProfile.locale;
      setRateLimitNotice(null);

      // Step 1: Deterministic client-side crisisScreen BEFORE network call (Stage 3 #4)
      const matchedCrisis = crisisScreen(trimmed, kb);

      const prevConv = conversationRef.current;
      const priorTurns = buildTurnsHistory(prevConv.messages, kb);

      const userMsg: ConversationMessage = {
        id: makeMessageId('u'),
        role: 'user',
        text: trimmed,
        createdAt: new Date().toISOString(),
      };

      const nextConvWithUser: StoredConversation = {
        ...prevConv,
        pinnedCrisisRoute: prevConv.pinnedCrisisRoute ?? matchedCrisis,
        googleNoticeShown: true,
        messages: skipUserBubble ? prevConv.messages : [...prevConv.messages, userMsg],
      };

      updateConversation(nextConvWithUser);
      setDraft('');
      setWaiting(true);
      setLiveAnnouncement(t(activeLocale, 'chat.thinking_sr'));

      // Translate pinned crisis cards immediately if non-English
      if (matchedCrisis && activeLocale !== 'en') {
        const route = kb.crisis_routes.find((r) => r.id === matchedCrisis);
        if (route) {
          void requestTranslationsNow(
            [...route.resource_ids, ...route.local_resource_ids].map((id) => `r:${id}`),
            activeLocale,
          );
        }
      }

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            profile: activeProfile,
            turns: priorTurns,
            message: trimmed,
          }),
        });

        if (res.status === 429) {
          setRateLimitNotice(t(activeLocale, 'chat.rate_limited'));
          const fallbackReply: Reply = {
            kind: 'fail_closed',
            locale: activeLocale,
            cards: [],
            helpIds: [...kb.general_help_ids],
            reason: 'model_unavailable',
          };
          const assistantMsg: ConversationMessage = {
            id: makeMessageId('a'),
            role: 'assistant',
            reply: fallbackReply,
            sourceUserText: trimmed,
            createdAt: new Date().toISOString(),
            retryable: true,
          };
          updateConversation({
            ...conversationRef.current,
            messages: [...conversationRef.current.messages, assistantMsg],
          });
          setLiveAnnouncement(t(activeLocale, 'chat.reply_received_sr'));
          return;
        }

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const json = await res.json();
        const parsedReply = ReplySchema.parse(json);

        // Translate all cards in this reply in ONE batched request when locale !== 'en' (Stage 3 #5)
        const targetCardLocale = parsedReply.locale !== 'en' ? parsedReply.locale : activeLocale;
        if (targetCardLocale !== 'en') {
          const refs = collectCardsToTranslate(parsedReply, kb);
          if (refs.length > 0) {
            void requestTranslationsNow(refs, targetCardLocale);
          }
        }

        const latest = conversationRef.current;
        const newlyPinnedCrisis =
          latest.pinnedCrisisRoute ??
          (parsedReply.kind === 'escalate' ? parsedReply.route : null);

        const assistantMsg: ConversationMessage = {
          id: makeMessageId('a'),
          role: 'assistant',
          reply: parsedReply,
          sourceUserText: trimmed,
          createdAt: new Date().toISOString(),
          retryable: parsedReply.kind === 'fail_closed',
        };

        updateConversation({
          ...latest,
          pinnedCrisisRoute: newlyPinnedCrisis,
          privacyReminderShown:
            latest.privacyReminderShown || Boolean(parsedReply.identifyingDetailsSeen),
          messages: [...latest.messages, assistantMsg],
        });
        setLiveAnnouncement(t(activeLocale, 'chat.reply_received_sr'));

        // Stage 4 & Stage 7 follow-up lanes right after the reply appears
        const liveResourceId = getAutoLiveResourceId(parsedReply);
        if (liveResourceId) {
          void runLiveCheckForMessage(assistantMsg.id, liveResourceId, trimmed, targetCardLocale);
        } else if (shouldAutoRunNearby(parsedReply, nearbyEnabledRef.current)) {
          void runNearbyForMessage(
            assistantMsg.id,
            trimmed,
            activeProfile.area,
            targetCardLocale,
          );
        } else if (shouldAutoRunWebSearch(parsedReply, autoWebSearchRef.current)) {
          void runWebSearchForMessage(
            assistantMsg.id,
            trimmed,
            activeProfile.area,
            targetCardLocale,
          );
        }
      } catch (err) {
        if (controller.signal.aborted) {
          setLiveAnnouncement(t(activeLocale, 'chat.cancelled_sr'));
          return;
        }
        const failReply: Reply = {
          kind: 'fail_closed',
          locale: activeLocale,
          cards: [],
          helpIds: [...kb.general_help_ids],
          reason: 'model_unavailable',
        };
        const assistantMsg: ConversationMessage = {
          id: makeMessageId('a'),
          role: 'assistant',
          reply: failReply,
          sourceUserText: trimmed,
          createdAt: new Date().toISOString(),
          retryable: true,
        };
        updateConversation({
          ...conversationRef.current,
          messages: [...conversationRef.current.messages, assistantMsg],
        });
        setLiveAnnouncement(t(activeLocale, 'chat.reply_received_sr'));
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setWaiting(false);
        requestAnimationFrame(() => {
          threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }
    },
    [
      kb,
      requestTranslationsNow,
      runLiveCheckForMessage,
      runNearbyForMessage,
      runWebSearchForMessage,
      updateConversation,
      waiting,
    ],
  );

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setWaiting(false);
  };

  const handleNewConversation = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    for (const c of liveAbortMapRef.current.values()) c.abort();
    liveAbortMapRef.current.clear();
    for (const c of webAbortMapRef.current.values()) c.abort();
    webAbortMapRef.current.clear();
    for (const c of nearbyAbortMapRef.current.values()) c.abort();
    nearbyAbortMapRef.current.clear();
    setLiveLoadingByMsgId({});
    setLiveErrorByMsgId({});
    setWebResultsByMsgId({});
    setWebLoadingByMsgId({});
    setWebErrorByMsgId({});
    setNearbyResultsByMsgId({});
    setNearbyLoadingByMsgId({});
    setNearbyErrorByMsgId({});
    setWaiting(false);
    setRateLimitNotice(null);
    setDraft('');
    updateConversation(createEmptyConversation());
    inputRef.current?.focus();
  };

  const handleClarifySelect = (
    kind: 'age_band' | 'area' | 'in_school' | 'topic',
    value: string,
    label: string,
    originalQuestion: string,
  ) => {
    if (waiting) return;

    let nextProfile: Profile = profileRef.current;
    let resendText = originalQuestion;

    if (kind === 'age_band') {
      nextProfile = { ...nextProfile, ageBand: value as AgeBandId };
      onProfileChange(nextProfile);
    } else if (kind === 'area') {
      nextProfile = { ...nextProfile, area: value as AreaId };
      onProfileChange(nextProfile);
    } else if (kind === 'in_school') {
      nextProfile = { ...nextProfile, inSchool: value as SchoolStatusId };
      onProfileChange(nextProfile);
    } else if (kind === 'topic') {
      resendText = `${originalQuestion} (${label})`;
    }

    // Record the user's chip selection as a concise user bubble, then resend original question with updated profile
    const chipBubble: ConversationMessage = {
      id: makeMessageId('u'),
      role: 'user',
      text: label,
      createdAt: new Date().toISOString(),
    };
    updateConversation({
      ...conversationRef.current,
      messages: [...conversationRef.current.messages, chipBubble],
    });

    void sendMessage(resendText, nextProfile, true);
  };

  const handleRetryMessage = (originalText: string) => {
    if (waiting) return;
    void sendMessage(originalText, undefined, true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (draft.trim().length > 0 && !waiting) {
        void sendMessage(draft);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (draft.trim().length > 0 && !waiting) {
      void sendMessage(draft);
    }
  };

  // Profile context summary chips (quiet inline metadata, only shown if user saved details)
  const profileSummaryParts = useMemo(() => {
    const parts: string[] = [];
    if (profile.area) {
      const a = kb.areas.find((x) => x.id === profile.area);
      if (a) parts.push(pick(a.label, locale));
    }
    if (profile.ageBand) {
      const b = kb.age_bands.find((x) => x.id === profile.ageBand);
      if (b) parts.push(pick(b.label, locale));
    }
    if (profile.inSchool) {
      const s = kb.school_status.find((x) => x.id === profile.inSchool);
      if (s) parts.push(pick(s.label, locale));
    }
    return parts;
  }, [kb.age_bands, kb.areas, kb.school_status, locale, profile.ageBand, profile.area, profile.inSchool]);

  const handleResetProfileContext = () => {
    onProfileChange({
      ...profile,
      area: null,
      ageBand: null,
      inSchool: null,
    });
  };

  const isEmpty = conversation.messages.length === 0 && !pinnedCrisisRouteObj;
  const showCharCounter = draft.length >= CHAR_COUNTER_THRESHOLD;
  const nearCharLimit = draft.length >= MAX_MESSAGE_CHARS - 50;

  // Determine the index of the first message that triggered privacy_reminder
  const privacyReminderMsgId = useMemo(() => {
    if (!conversation.privacyReminderShown) return null;
    const found = conversation.messages.find(
      (m) => m.role === 'assistant' && m.reply.identifyingDetailsSeen,
    );
    return found ? found.id : null;
  }, [conversation.messages, conversation.privacyReminderShown]);

  const activeHandoutTarget = useMemo(() => {
    const assistantMsgs = conversation.messages.filter(
      (m): m is Extract<ConversationMessage, { role: 'assistant' }> =>
        m.role === 'assistant' && m.reply.kind !== 'clarify',
    );
    return (
      (handoutMsgId ? assistantMsgs.find((m) => m.id === handoutMsgId) : null) ??
      assistantMsgs[assistantMsgs.length - 1] ??
      null
    );
  }, [conversation.messages, handoutMsgId]);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      {/* Screen-reader live region for polite announcements (I6, I8, A11Y-04) */}
      <div className="sm-sr-only" aria-live="polite" aria-atomic="true" data-testid="chat-live-region">
        {liveAnnouncement}
      </div>

      <div className={activeHandoutTarget ? 'no-print flex flex-col gap-5' : 'flex flex-col gap-5'}>
      {/* Top conversation toolbar (visible once conversation starts or profile context is set) */}
      {(!isEmpty || profileSummaryParts.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] pb-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--color-muted)]">
            {profileSummaryParts.length > 0 ? (
              <>
                <span className="font-semibold text-[var(--color-ink)]">
                  {t(locale, 'chat.profile_context')}:
                </span>
                <span>{profileSummaryParts.join(' · ')}</span>
                <button
                  type="button"
                  onClick={handleResetProfileContext}
                  className="sm-transition inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]"
                >
                  {t(locale, 'chat.profile_reset')}
                </button>
              </>
            ) : (
              <span className="font-semibold text-[var(--color-ink)]">
                {t(locale, 'chat.conversation_title')}
              </span>
            )}
          </div>

          {!isEmpty && (
            <button
              type="button"
              onClick={handleNewConversation}
              className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold whitespace-nowrap"
            >
              <PlusIcon size={17} />
              <span>{t(locale, 'chat.new_conversation')}</span>
            </button>
          )}
        </div>
      )}

      {/* Pinned CrisisCard at the top of the conversation whenever triggered (Stage 3 #4) */}
      {pinnedCrisisRouteObj && (
        <section
          aria-live="assertive"
          aria-label={t(locale, 'chat.crisis_pinned_label')}
          data-testid="pinned-crisis-card"
        >
          <CrisisCard
            route={pinnedCrisisRouteObj}
            kb={kb}
            locale={locale}
            area={profile.area}
            role={profile.role}
          />
        </section>
      )}

      {/* First-visit Welcome state (Stage 3 #2, D2, D3, D5) */}
      {isEmpty && (
        <section className="space-y-6" aria-label={t(locale, 'chat.welcome_section_label')}>
          <div className="sm-card p-6 sm:p-8">
            <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-5">
              <StarCharacter expression="hello" size={68} className="shrink-0" />
              <div className="sm-prose space-y-2">
                <h1 className="m-0 text-xl font-extrabold leading-snug tracking-tight text-[var(--color-ink)] sm:text-2xl">
                  {pickFixed(kb, 'welcome', locale)}
                </h1>
                <p className="m-0 text-sm leading-relaxed text-[var(--color-muted)] sm:text-base">
                  {pickFixed(kb, 'what_starmate_is', locale)}
                </p>
                <div className="pt-1">
                  <a
                    href="#/about"
                    className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[var(--color-primary)] underline underline-offset-4"
                  >
                    <InfoIcon size={16} />
                    <span>{t(locale, 'about.how_checked_heading')}</span>
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* Four tappable example prompt cards for the current role */}
          <div>
            <h2 className="m-0 mb-3 text-base font-bold text-[var(--color-ink)]">
              {t(locale, 'chat.examples_heading')}
            </h2>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {examplePrompts.map((prompt, idx) => {
                const promptText = pick(prompt.text, locale);
                return (
                  <button
                    key={`${prompt.role}-${idx}`}
                    type="button"
                    disabled={waiting}
                    data-testid="example-prompt-card"
                    onClick={() => void sendMessage(promptText)}
                    className="sm-card sm-transition group flex min-h-[76px] w-full cursor-pointer items-center justify-between gap-3 p-4 text-left hover:border-[var(--color-primary)] hover:bg-[var(--color-starmate-bubble)] disabled:opacity-60 sm:p-5"
                  >
                    <span className="text-base font-medium leading-snug text-[var(--color-ink)]">
                      {promptText}
                    </span>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-page)] text-[var(--color-primary)] group-hover:bg-[var(--color-card)]">
                      <SendIcon size={17} />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Conversation thread */}
      {!isEmpty && (
        <section
          role="log"
          aria-label={t(locale, 'chat.messages_label')}
          className="space-y-6"
        >
          {/* First-send plain-language Google Gemini notice (J4a) */}
          {conversation.googleNoticeShown && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-4 py-2.5 text-xs text-[var(--color-muted)] sm:text-sm">
              <InfoIcon size={16} className="mt-0.5 shrink-0 text-[var(--color-primary)]" />
              <p className="sm-prose m-0">{pickFixed(kb, 'privacy_google', locale)}</p>
            </div>
          )}

          {conversation.messages.map((msg, idx) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div
                    data-message-role="user"
                    className="sm-prose max-w-[88%] rounded-2xl border border-[var(--color-border)] bg-[var(--color-user-bubble)] px-4 py-3 text-base text-[var(--color-ink)] sm:max-w-[78%]"
                  >
                    <p className="m-0 whitespace-pre-wrap break-words">{msg.text}</p>
                  </div>
                </div>
              );
            }

            const isLatestAssistant = idx === conversation.messages.length - 1;
            const suppressDuplicateCrisis =
              msg.reply.kind === 'escalate' &&
              pinnedCrisisRouteObj !== null &&
              pinnedCrisisRouteObj.id === msg.reply.route;
            const showPrivacyReminderHere = privacyReminderMsgId === msg.id;

            if (
              suppressDuplicateCrisis &&
              msg.reply.kind === 'escalate' &&
              !msg.reply.lead &&
              !showPrivacyReminderHere
            ) {
              return null;
            }

            return (
              <div
                key={msg.id}
                data-message-role="assistant"
                className="flex items-start gap-3 sm:gap-3.5"
              >
                <StarCharacter
                  expression={msg.reply.kind === 'answer' ? 'done' : 'hello'}
                  size={36}
                  className="mt-1 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-3">
                  {showPrivacyReminderHere && (
                    <div
                      role="note"
                      data-testid="privacy-reminder"
                      className="flex items-start gap-2.5 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-4 py-3 text-sm text-[var(--color-confirm-needed-text)]"
                    >
                      <InfoIcon size={18} className="mt-0.5 shrink-0" />
                      <p className="sm-prose m-0 font-medium">
                        {pickFixed(kb, 'privacy_reminder', locale)}
                      </p>
                    </div>
                  )}

                  <ReplyView
                    reply={msg.reply}
                    kb={kb}
                    locale={locale}
                    area={profile.area}
                    role={profile.role}
                    hidePinnedCrisisCard={suppressDuplicateCrisis}
                    clarifyDisabled={waiting || !isLatestAssistant}
                    onClarifySelect={(kind, value, label) =>
                      handleClarifySelect(kind, value, label, msg.sourceUserText)
                    }
                    onRetry={
                      msg.retryable || msg.reply.kind === 'fail_closed'
                        ? () => handleRetryMessage(msg.sourceUserText)
                        : undefined
                    }
                  />

                  {/* Stage 4: Live official page lane */}
                  {liveLoadingByMsgId[msg.id] && (
                    <div
                      role="status"
                      data-testid="live-reading-indicator"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] px-4 py-3"
                    >
                      <div className="flex items-center gap-3">
                        <StarCharacter expression="thinking" size={34} className="shrink-0" />
                        <span className="text-sm font-semibold text-[var(--color-ink)]">
                          {pickFixed(kb, 'live_reading', locale)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          liveAbortMapRef.current.get(msg.id)?.abort();
                          liveAbortMapRef.current.delete(msg.id);
                          setLiveLoadingByMsgId((prev) => ({ ...prev, [msg.id]: false }));
                        }}
                        className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                      >
                        {t(locale, 'chat.cancel')}
                      </button>
                    </div>
                  )}

                  {liveErrorByMsgId[msg.id] && !liveLoadingByMsgId[msg.id] && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-4 py-3 text-sm text-[var(--color-confirm-needed-text)]"
                    >
                      <span>{liveErrorByMsgId[msg.id]}</span>
                      {getAutoLiveResourceId(msg.reply) && (
                        <button
                          type="button"
                          onClick={() => {
                            const rid = getAutoLiveResourceId(msg.reply);
                            if (rid) {
                              void runLiveCheckForMessage(msg.id, rid, msg.sourceUserText, locale);
                            }
                          }}
                          className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold"
                        >
                          {t(locale, 'error.retry')}
                        </button>
                      )}
                    </div>
                  )}

                  {msg.liveResults && msg.liveResults.length > 0 && (
                    <div className="space-y-3" data-testid="chat-live-results">
                      {msg.liveResults.map((lr, lrIdx) => (
                        <LiveResultView
                          key={`${msg.id}-live-${lrIdx}`}
                          result={lr}
                          kb={kb}
                          locale={locale}
                          role={profile.role}
                        />
                      ))}
                    </div>
                  )}

                  {/* Stage 4: Web search lane (React state only, never saved to storage) */}
                  {webLoadingByMsgId[msg.id] && (
                    <div
                      role="status"
                      data-testid="web-searching-indicator"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-card)] px-4 py-3"
                    >
                      <div className="flex items-center gap-3">
                        <StarCharacter expression="thinking" size={34} className="shrink-0" />
                        <span className="text-sm font-semibold text-[var(--color-ink)]">
                          {t(locale, 'web.searching')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          webAbortMapRef.current.get(msg.id)?.abort();
                          webAbortMapRef.current.delete(msg.id);
                          setWebLoadingByMsgId((prev) => ({ ...prev, [msg.id]: false }));
                        }}
                        className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                      >
                        {t(locale, 'chat.cancel')}
                      </button>
                    </div>
                  )}

                  {webErrorByMsgId[msg.id] && !webLoadingByMsgId[msg.id] && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-4 py-3 text-sm text-[var(--color-confirm-needed-text)]"
                    >
                      <span>{webErrorByMsgId[msg.id]}</span>
                      <button
                        type="button"
                        onClick={() =>
                          void runWebSearchForMessage(
                            msg.id,
                            msg.sourceUserText,
                            profile.area,
                            locale,
                          )
                        }
                        className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold"
                      >
                        {t(locale, 'error.retry')}
                      </button>
                    </div>
                  )}

                  {webResultsByMsgId[msg.id] && !webLoadingByMsgId[msg.id] && (
                    <WebBlock
                      result={webResultsByMsgId[msg.id]}
                      lane="web"
                      kb={kb}
                      locale={locale}
                      role={profile.role}
                    />
                  )}

                  {/* Stage 7: Google Maps nearby lane (React state only, gated on nearbyEnabled) */}
                  {nearbyEnabled && nearbyLoadingByMsgId[msg.id] && (
                    <div
                      role="status"
                      data-testid="nearby-searching-indicator"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-card)] px-4 py-3"
                    >
                      <div className="flex items-center gap-3">
                        <StarCharacter expression="thinking" size={34} className="shrink-0" />
                        <span className="text-sm font-semibold text-[var(--color-ink)]">
                          {t(locale, 'nearby.searching')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          nearbyAbortMapRef.current.get(msg.id)?.abort();
                          nearbyAbortMapRef.current.delete(msg.id);
                          setNearbyLoadingByMsgId((prev) => ({ ...prev, [msg.id]: false }));
                        }}
                        className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                      >
                        {t(locale, 'chat.cancel')}
                      </button>
                    </div>
                  )}

                  {nearbyEnabled && nearbyErrorByMsgId[msg.id] && !nearbyLoadingByMsgId[msg.id] && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-4 py-3 text-sm text-[var(--color-confirm-needed-text)]"
                    >
                      <span>{nearbyErrorByMsgId[msg.id]}</span>
                      <button
                        type="button"
                        onClick={() =>
                          void runNearbyForMessage(
                            msg.id,
                            msg.sourceUserText,
                            profile.area,
                            locale,
                          )
                        }
                        className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold"
                      >
                        {t(locale, 'error.retry')}
                      </button>
                    </div>
                  )}

                  {nearbyEnabled &&
                    nearbyResultsByMsgId[msg.id] &&
                    !nearbyLoadingByMsgId[msg.id] && (
                      <WebBlock
                        result={nearbyResultsByMsgId[msg.id]}
                        lane="maps"
                        kb={kb}
                        locale={locale}
                        role={profile.role}
                      />
                    )}

                  {/* Stage 4: Manual "Search the web" button + Stage 8 Professional "Handout" button */}
                  {(msg.sourceUserText.trim().length > 0 || profile.role === 'professional') &&
                    !webLoadingByMsgId[msg.id] && (
                      <div className="no-print flex flex-wrap items-center gap-2 pt-0.5">
                        {msg.sourceUserText.trim().length > 0 && (
                          <button
                            type="button"
                            data-testid="search-web-button"
                            onClick={() =>
                              void runWebSearchForMessage(
                                msg.id,
                                msg.sourceUserText,
                                profile.area,
                                locale,
                              )
                            }
                            className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium"
                          >
                            <SearchIcon size={16} />
                            <span>{t(locale, 'web.search_button')}</span>
                          </button>
                        )}
                        {profile.role === 'professional' && msg.reply.kind !== 'clarify' && (
                          <button
                            type="button"
                            data-testid="chat-handout-button"
                            onClick={() => {
                              setHandoutMsgId(msg.id);
                              setHandoutNoticeMsgId(msg.id);
                              window.requestAnimationFrame(() => {
                                window.print();
                              });
                            }}
                            className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold"
                          >
                            <PrinterIcon size={16} />
                            <span>{t(locale, 'handout.button')}</span>
                          </button>
                        )}
                      </div>
                    )}

                  {handoutNoticeMsgId === msg.id && (
                    <div
                      role="status"
                      data-testid="chat-handout-ready"
                      className="no-print flex items-center gap-2.5 rounded-xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--color-confirmed-text)]"
                    >
                      <StarCharacter expression="done" size={28} className="shrink-0" />
                      <span>{t(locale, 'handout.ready')}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* Calm thinking state with Cancel option (Stage 3 #6, I6) */}
          {waiting && (
            <div
              role="status"
              data-testid="chat-thinking"
              className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] px-4 py-3.5"
            >
              <div className="flex items-center gap-3">
                <StarCharacter expression="thinking" size={38} className="shrink-0" />
                <span className="text-sm font-semibold text-[var(--color-ink)] sm:text-base">
                  {t(locale, 'chat.thinking')}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCancel}
                className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold"
              >
                <XIcon size={15} />
                <span>{t(locale, 'chat.cancel')}</span>
              </button>
            </div>
          )}

          {rateLimitNotice && (
            <div
              role="status"
              className="rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-4 py-3 text-sm font-medium text-[var(--color-confirm-needed-text)]"
            >
              {rateLimitNotice}
            </div>
          )}

          <div ref={threadEndRef} />
        </section>
      )}

      {/* Message composer (Stage 3 #6, J3, Stage 8 360px phone pass) */}
      <form
        onSubmit={handleSubmit}
        className="no-print sm-card mt-1 scroll-mb-24 p-3.5 sm:p-5"
      >
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor="sm-chat-input"
            className="block text-sm font-bold text-[var(--color-ink)]"
          >
            {t(locale, 'chat.input_label')}
          </label>
          {showCharCounter && (
            <span
              data-testid="char-counter"
              className={`font-mono text-xs font-semibold tabular-nums ${
                nearCharLimit
                  ? 'text-[var(--color-crisis-text)]'
                  : 'text-[var(--color-muted)]'
              }`}
            >
              {draft.length.toLocaleString()} / {MAX_MESSAGE_CHARS.toLocaleString()}
            </span>
          )}
        </div>

        <div className="mt-2 flex flex-col gap-2.5 sm:flex-row sm:items-end sm:gap-3">
          <textarea
            ref={inputRef}
            id="sm-chat-input"
            rows={2}
            maxLength={MAX_MESSAGE_CHARS}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_MESSAGE_CHARS))}
            onKeyDown={handleKeyDown}
            disabled={waiting}
            placeholder={t(locale, 'chat.input_placeholder')}
            aria-describedby="sm-chat-privacy-line"
            className="min-h-[52px] max-h-40 w-full min-w-0 resize-y rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3 py-2 text-base leading-relaxed text-[var(--color-ink)] placeholder:text-[var(--color-muted)] disabled:opacity-60 sm:px-3.5 sm:py-2.5"
          />

          <button
            type="submit"
            disabled={waiting || draft.trim().length === 0}
            className="sm-btn-primary sm-transition inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-base font-semibold disabled:opacity-50 sm:w-auto"
          >
            <SendIcon size={18} />
            <span>{t(locale, 'chat.send')}</span>
          </button>
        </div>

        <p
          id="sm-chat-privacy-line"
          className="mt-2.5 mb-0 text-xs text-[var(--color-muted)] sm:text-sm"
        >
          {pickFixed(kb, 'privacy_line', locale)}
        </p>
      </form>
      </div>

      {/* Printable one-page Professional Handout for the selected chat reply (Stage 8 #4, RENDER-03) */}
      {activeHandoutTarget && (
        <div className="print-only">
          <PrintableHandout
            data={buildChatHandoutData({
              reply: activeHandoutTarget.reply,
              liveResults: activeHandoutTarget.liveResults,
              kb,
              preparedDate: todayNyYmd(new Date()),
            })}
            kb={kb}
          />
        </div>
      )}
    </div>
  );
};

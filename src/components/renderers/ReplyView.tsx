import React from 'react';
import { t } from '../../i18n';
import { resolveSourceRef } from '../../shared/kbUtils';
import { buildMapResourcesHref, hasMappedLocation } from '../../shared/map';
import {
  AreaId,
  Card,
  KnowledgeBase,
  Locale,
  pick,
  pickFixed,
  Reply,
  Role,
  SelectablePillar,
} from '../../shared/types';
import {
  CrisisCard,
  GlossaryChip,
  GuideCard,
  MilestoneCard,
  PracticeCard,
  ResourceCard,
  RuleCard,
} from '../cards';
import { CalendarIcon, ClipboardListIcon, MapIcon, RefreshIcon } from '../Icons';
import { ModelText } from './ModelText';

export interface ReplyViewProps {
  reply: Reply;
  kb: KnowledgeBase;
  locale?: Locale;
  area?: AreaId | null;
  role?: Role;
  hidePinnedCrisisCard?: boolean;
  clarifyDisabled?: boolean;
  onClarifySelect?: (
    kind: 'age_band' | 'area' | 'in_school' | 'topic',
    value: string,
    label: string,
  ) => void;
  onRetry?: () => void;
}

const CardByRef: React.FC<{
  card: Card;
  kb: KnowledgeBase;
  locale: Locale;
  role: Role;
}> = ({ card, kb, locale, role }) => {
  const resolved = resolveSourceRef(card.ref, kb);
  if (!resolved) return null;

  switch (resolved.kind) {
    case 'resource':
      return <ResourceCard resource={resolved.entry} kb={kb} locale={locale} role={role} />;
    case 'rule':
      return <RuleCard rule={resolved.entry} kb={kb} locale={locale} role={role} />;
    case 'milestone':
      return <MilestoneCard milestone={resolved.entry} kb={kb} locale={locale} role={role} />;
    case 'guide':
      return <GuideCard guide={resolved.entry} kb={kb} locale={locale} role={role} />;
    case 'practice':
      return <PracticeCard practice={resolved.entry} kb={kb} locale={locale} role={role} />;
    case 'glossary':
      return (
        <GlossaryChip entry={resolved.entry} kb={kb} locale={locale} role={role} defaultOpen />
      );
  }
};

export const ReplyView: React.FC<ReplyViewProps> = ({
  reply,
  kb,
  locale,
  area = null,
  role = 'caregiver',
  hidePinnedCrisisCard = false,
  clarifyDisabled = false,
  onClarifySelect,
  onRetry,
}) => {
  const displayLocale = locale ?? reply.locale;

  switch (reply.kind) {
    case 'escalate': {
      const route =
        kb.crisis_routes.find((r) => r.id === reply.route) ?? kb.crisis_routes[0];
      return (
        <div data-reply-kind="escalate" className="space-y-3">
          {route && !hidePinnedCrisisCard && (
            <CrisisCard
              route={route}
              kb={kb}
              locale={displayLocale}
              area={area}
              role={role}
            />
          )}
          {reply.lead && (
            <div className="rounded-2xl bg-[var(--color-starmate-bubble)] p-4">
              <ModelText value={reply.lead} kb={kb} locale={reply.locale} role={role} />
            </div>
          )}
        </div>
      );
    }

    case 'off_topic': {
      return (
        <div
          data-reply-kind="off_topic"
          className="rounded-2xl bg-[var(--color-starmate-bubble)] p-4 text-[var(--color-ink)]"
        >
          <p className="sm-prose m-0 text-base">
            {pickFixed(kb, 'off_topic', displayLocale)}
          </p>
        </div>
      );
    }

    case 'no_source': {
      const helpResources = reply.helpIds
        .map((id) => kb.resources.find((r) => r.id === id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));
      return (
        <div data-reply-kind="no_source" className="space-y-3">
          <div className="rounded-2xl bg-[var(--color-starmate-bubble)] p-4 text-[var(--color-ink)] space-y-2">
            <p className="sm-prose m-0 text-base">
              {pickFixed(kb, 'no_source', displayLocale)}
            </p>
            <p className="sm-prose m-0 text-sm text-[var(--color-muted)]">
              {pickFixed(kb, 'no_source_help', displayLocale)}
            </p>
          </div>
          {helpResources.map((res) => (
            <ResourceCard
              key={res.id}
              resource={res}
              kb={kb}
              locale={displayLocale}
              role={role}
            />
          ))}
        </div>
      );
    }

    case 'fail_closed': {
      const shownResourceIds = new Set(
        reply.cards.filter((c) => c.ref.startsWith('r:')).map((c) => c.ref.slice(2)),
      );
      const helpResources = reply.helpIds
        .filter((id) => !shownResourceIds.has(id))
        .map((id) => kb.resources.find((r) => r.id === id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));

      return (
        <div
          data-reply-kind="fail_closed"
          data-fail-reason={reply.reason}
          className="space-y-3"
        >
          <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] p-4 text-[var(--color-ink)] space-y-2.5">
            <p className="sm-prose m-0 text-base font-medium">
              {pickFixed(kb, 'fail_closed', displayLocale)}
            </p>
            <p className="sm-prose m-0 text-sm text-[var(--color-muted)]">
              {pickFixed(kb, 'no_source_help', displayLocale)}
            </p>
            {onRetry && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onRetry}
                  className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
                >
                  <RefreshIcon size={16} />
                  <span>{t(displayLocale, 'error.retry')}</span>
                </button>
              </div>
            )}
          </div>

          {reply.cards.map((card) => (
            <CardByRef
              key={card.ref}
              card={card}
              kb={kb}
              locale={displayLocale}
              role={role}
            />
          ))}

          {helpResources.map((res) => (
            <ResourceCard
              key={res.id}
              resource={res}
              kb={kb}
              locale={displayLocale}
              role={role}
            />
          ))}
        </div>
      );
    }

    case 'clarify': {
      const chips: {
        id: string;
        label: string;
        kind: 'age_band' | 'area' | 'in_school' | 'topic';
      }[] = [];
      let promptNode: React.ReactNode = null;

      if (typeof reply.ask === 'string') {
        promptNode = (
          <p className="sm-prose m-0 text-base font-semibold text-[var(--color-ink)]">
            {pickFixed(kb, `clarify_${reply.ask}`, displayLocale)}
          </p>
        );
        if (reply.ask === 'age_band') {
          for (const b of kb.age_bands) {
            chips.push({ id: b.id, label: pick(b.label, displayLocale), kind: 'age_band' });
          }
        } else if (reply.ask === 'area') {
          for (const a of kb.areas) {
            chips.push({ id: a.id, label: pick(a.label, displayLocale), kind: 'area' });
          }
        } else if (reply.ask === 'in_school') {
          for (const s of kb.school_status) {
            chips.push({ id: s.id, label: pick(s.label, displayLocale), kind: 'in_school' });
          }
        } else if (reply.ask === 'topic') {
          for (const topic of kb.topics) {
            chips.push({ id: topic.id, label: pick(topic.label, displayLocale), kind: 'topic' });
          }
        }
      } else {
        promptNode = (
          <ModelText value={reply.ask.open} kb={kb} locale={reply.locale} role={role} />
        );
      }

      return (
        <div data-reply-kind="clarify" className="space-y-3">
          <div className="rounded-2xl bg-[var(--color-starmate-bubble)] p-4 sm:p-5 space-y-3">
            {reply.lead && (
              <ModelText value={reply.lead} kb={kb} locale={reply.locale} role={role} />
            )}
            {promptNode}
            {chips.length > 0 && (
              <div className="flex flex-wrap gap-3 pt-1">
                {chips.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    disabled={clarifyDisabled}
                    onClick={() => onClarifySelect?.(chip.kind, chip.id, chip.label)}
                    className="sm-chip sm-btn-secondary sm-transition cursor-pointer px-4 py-2 text-sm font-semibold disabled:opacity-50"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    case 'limits_and_refer': {
      // Per Stage 3 #3: fixed limit statement, then blocks, then referral cards
      const cardResourceIds = new Set(
        reply.cards.filter((c) => c.ref.startsWith('r:')).map((c) => c.ref.slice(2)),
      );
      const extraReferCards: Card[] = reply.referTo
        .filter((id) => !cardResourceIds.has(id))
        .map((id) => ({ ref: `r:${id}` }));

      return (
        <div data-reply-kind="limits_and_refer" className="space-y-3">
          <div className="rounded-2xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] p-4 text-[var(--color-confirm-needed-text)]">
            <p className="sm-prose m-0 text-base font-medium">
              {pickFixed(kb, `limits_${reply.limits}`, displayLocale)}
            </p>
          </div>

          {reply.blocks.map((block, idx) => (
            <div
              key={idx}
              className={
                block.sources.length === 0
                  ? 'rounded-2xl bg-[var(--color-starmate-bubble)] p-4'
                  : ''
              }
            >
              <ModelText value={block} kb={kb} locale={reply.locale} role={role} />
            </div>
          ))}

          {[...reply.cards, ...extraReferCards].map((card) => (
            <CardByRef
              key={card.ref}
              card={card}
              kb={kb}
              locale={displayLocale}
              role={role}
            />
          ))}
        </div>
      );
    }

    case 'answer': {
      // Per Stage 3 #3 & I7: first contact card comes first, then blocks via ModelText, then remaining cards
      const firstContactIdx = reply.cards.findIndex((c) => c.ref.startsWith('r:'));
      const leadIdx = firstContactIdx !== -1 ? firstContactIdx : reply.cards.length > 0 ? 0 : -1;
      const leadCard = leadIdx !== -1 ? reply.cards[leadIdx] : null;
      const remainingCards =
        leadIdx !== -1 ? reply.cards.filter((_, idx) => idx !== leadIdx) : [];

      return (
        <div data-reply-kind="answer" className="space-y-3">
          {leadCard && (
            <CardByRef
              key={leadCard.ref}
              card={leadCard}
              kb={kb}
              locale={displayLocale}
              role={role}
            />
          )}

          {reply.blocks.map((block, idx) => (
            <div
              key={idx}
              className={
                block.sources.length === 0
                  ? 'rounded-2xl bg-[var(--color-starmate-bubble)] p-4'
                  : ''
              }
            >
              <ModelText value={block} kb={kb} locale={reply.locale} role={role} />
            </div>
          ))}

          {remainingCards.map((card) => (
            <CardByRef
              key={card.ref}
              card={card}
              kb={kb}
              locale={displayLocale}
              role={role}
            />
          ))}

          {(reply.offer.includes('plan') ||
            reply.offer.includes('calendar') ||
            reply.offer.includes('map')) && (() => {
            const pillarSet = new Set<SelectablePillar>();
            const mappedResourceIds: string[] = [];
            const refs = [
              ...reply.cards.map((c) => c.ref),
              ...reply.blocks.flatMap((b) => b.sources),
            ];
            for (const ref of refs) {
              const resolved = resolveSourceRef(ref, kb);
              if (!resolved) continue;
              if (resolved.kind === 'resource') {
                if (hasMappedLocation(resolved.entry)) {
                  mappedResourceIds.push(resolved.entry.id);
                }
                for (const p of resolved.entry.pillars) {
                  if (p === 'training' || p === 'recreation' || p === 'career') {
                    pillarSet.add(p);
                  }
                }
              } else if (resolved.kind === 'milestone' || resolved.kind === 'practice') {
                const p = resolved.entry.pillar;
                if (p === 'training' || p === 'recreation' || p === 'career') {
                  pillarSet.add(p);
                }
              } else if (resolved.kind === 'guide') {
                for (const st of resolved.entry.steps) {
                  for (const src of st.sources) {
                    const sub = resolveSourceRef(src, kb);
                    if (sub && sub.kind === 'resource') {
                      if (hasMappedLocation(sub.entry)) {
                        mappedResourceIds.push(sub.entry.id);
                      }
                      for (const p of sub.entry.pillars) {
                        if (p === 'training' || p === 'recreation' || p === 'career') {
                          pillarSet.add(p);
                        }
                      }
                    }
                  }
                }
              }
            }
            const query =
              pillarSet.size > 0
                ? `?pillars=${Array.from(pillarSet).join(',')}`
                : '';
            const mapHref = buildMapResourcesHref(mappedResourceIds);
            return (
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {reply.offer.includes('plan') && (
                  <a
                    href={`#/plan${query}`}
                    data-testid="offer-plan-button"
                    className="sm-btn-secondary sm-transition inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold no-underline"
                  >
                    <ClipboardListIcon size={16} />
                    <span>{t(displayLocale, 'plan.offer_build_button')}</span>
                  </a>
                )}
                {reply.offer.includes('calendar') && (
                  <a
                    href="#/calendar"
                    data-testid="offer-calendar-button"
                    className="sm-btn-secondary sm-transition inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold no-underline"
                  >
                    <CalendarIcon size={16} />
                    <span>{t(displayLocale, 'calendar.offer_open_button')}</span>
                  </a>
                )}
                {reply.offer.includes('map') && (
                  <a
                    href={mapHref}
                    data-testid="offer-map-button"
                    className="sm-btn-secondary sm-transition inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold no-underline"
                  >
                    <MapIcon size={16} />
                    <span>{t(displayLocale, 'places.open_map_for_reply')}</span>
                  </a>
                )}
              </div>
            );
          })()}
        </div>
      );
    }
  }
};

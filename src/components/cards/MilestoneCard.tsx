import React from 'react';
import { useCardTranslation } from '../../client/TranslationContext';
import { t } from '../../i18n';
import { collectSourceUrls, earliestCheckedDate } from '../../shared/kbUtils';
import { KnowledgeBase, Locale, Milestone, pick, pickFixed, Role } from '../../shared/types';
import { CalendarClockIcon } from '../Icons';
import { CardTranslationBar, FallbackOriginalTag } from './CardTranslationBar';
import { SourceBadge } from './SourceBadge';

interface MilestoneCardProps {
  milestone: Milestone;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
}

export const MilestoneCard: React.FC<MilestoneCardProps> = ({
  milestone,
  kb,
  locale,
  role = 'caregiver',
}) => {
  const isPro = role === 'professional';
  const ref = `m:${milestone.id}`;
  const { hasTranslation, loading, showOriginal, toggleOriginal, resolveField } =
    useCardTranslation(ref, locale);

  const pillarObj = kb.pillars.find((p) => p.id === milestone.pillar);
  const pillarLabel = pillarObj ? pick(pillarObj.label, locale) : milestone.pillar;

  const checkedOn = earliestCheckedDate(milestone.sources, kb);
  const urls = collectSourceUrls(milestone.sources, kb);

  const titleField = resolveField('title', milestone.title);
  const detailField = resolveField('detail', milestone.detail);

  return (
    <article
      data-card="milestone"
      data-ref={ref}
      className={`sm-card ${isPro ? 'p-4' : 'p-5 sm:p-6'}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="sm-chip inline-flex items-center gap-1.5 bg-[var(--color-starmate-bubble)] px-3 py-0.5 font-semibold text-[var(--color-ink)]">
          <CalendarClockIcon size={15} />
          <span>
            {pickFixed(kb, 'suggested_timing', locale)}:{' '}
            {t(locale, 'card.age_range', { from: milestone.age_from, to: milestone.age_to })}
          </span>
        </span>
        <span className="sm-chip border border-[var(--color-border)] bg-[var(--color-page)] px-2.5 py-0.5 text-xs font-medium text-[var(--color-muted)]">
          {pillarLabel}
        </span>
      </div>

      <CardTranslationBar
        kb={kb}
        locale={locale}
        hasTranslation={hasTranslation}
        loading={loading}
        showOriginal={showOriginal}
        onToggleOriginal={toggleOriginal}
      />

      <h3 lang={titleField.lang} className="mt-3 text-lg font-bold text-[var(--color-ink)]">
        {titleField.text}
        {titleField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
      </h3>
      <p lang={detailField.lang} className="sm-prose mt-2 mb-0 text-base text-[var(--color-ink)]">
        {detailField.text}
        {detailField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
      </p>

      <SourceBadge
        kb={kb}
        locale={locale}
        checkedOn={checkedOn}
        urls={urls}
        role={role}
      />
    </article>
  );
};

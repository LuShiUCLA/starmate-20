import React from 'react';
import { useCardTranslation } from '../../client/TranslationContext';
import { KnowledgeBase, Locale, pick, PracticeBlock, Role } from '../../shared/types';
import { CardTranslationBar, FallbackOriginalTag } from './CardTranslationBar';
import { SourceBadge } from './SourceBadge';

interface PracticeCardProps {
  practice: PracticeBlock;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
}

export const PracticeCard: React.FC<PracticeCardProps> = ({
  practice,
  kb,
  locale,
  role = 'caregiver',
}) => {
  const isPro = role === 'professional';
  const ref = `p:${practice.id}`;
  const { hasTranslation, loading, showOriginal, toggleOriginal, resolveField } =
    useCardTranslation(ref, locale);

  const pillarObj = kb.pillars.find((p) => p.id === practice.pillar);
  const pillarLabel = pillarObj ? pick(pillarObj.label, locale) : practice.pillar;

  const titleField = resolveField('title', practice.title);
  const detailField = resolveField('detail', practice.detail);

  return (
    <article
      data-card="practice"
      data-ref={ref}
      className={`sm-card ${isPro ? 'p-4' : 'p-5 sm:p-6'}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="sm-chip border border-[var(--color-border)] bg-[var(--color-page)] px-3 py-0.5 font-medium text-[var(--color-ink)]">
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

      <SourceBadge kb={kb} locale={locale} variant="practice" role={role} />
    </article>
  );
};

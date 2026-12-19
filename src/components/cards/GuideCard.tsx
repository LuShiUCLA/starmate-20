import React from 'react';
import { useCardTranslation } from '../../client/TranslationContext';
import { t } from '../../i18n';
import { collectSourceUrls, earliestCheckedDate } from '../../shared/kbUtils';
import { Guide, KnowledgeBase, Locale, Role } from '../../shared/types';
import { CardTranslationBar, FallbackOriginalTag } from './CardTranslationBar';
import { SourceBadge } from './SourceBadge';

interface GuideCardProps {
  guide: Guide;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
}

export const GuideCard: React.FC<GuideCardProps> = ({
  guide,
  kb,
  locale,
  role = 'caregiver',
}) => {
  const isPro = role === 'professional';
  const ref = `guide:${guide.id}`;
  const { hasTranslation, loading, showOriginal, toggleOriginal, resolveField } =
    useCardTranslation(ref, locale);

  const allRefs = guide.steps.flatMap((s) => s.sources);
  const checkedOn = earliestCheckedDate(allRefs, kb);
  const urls = collectSourceUrls(allRefs, kb);
  const titleField = resolveField('title', guide.title);

  return (
    <article
      data-card="guide"
      data-ref={ref}
      className={`sm-card ${isPro ? 'p-4' : 'p-5 sm:p-6'}`}
    >
      <CardTranslationBar
        kb={kb}
        locale={locale}
        hasTranslation={hasTranslation}
        loading={loading}
        showOriginal={showOriginal}
        onToggleOriginal={toggleOriginal}
      />

      <h3 lang={titleField.lang} className="mt-2 mb-0 text-xl font-bold text-[var(--color-ink)]">
        {titleField.text}
        {titleField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
      </h3>

      <ol className="mt-4 space-y-3 pl-0 list-none">
        {guide.steps.map((step) => {
          const stepField = resolveField(`step_${step.n}`, step.text);
          return (
            <li
              key={step.n}
              className="flex items-start gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3.5"
            >
              <span
                aria-label={t(locale, 'card.step_number', { n: step.n })}
                className="sm-chip flex h-8 w-8 shrink-0 items-center justify-center bg-[var(--color-primary)] text-sm font-bold text-[var(--color-card)]"
              >
                {step.n}
              </span>
              <p lang={stepField.lang} className="sm-prose m-0 text-base text-[var(--color-ink)]">
                {stepField.text}
                {stepField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
              </p>
            </li>
          );
        })}
      </ol>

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

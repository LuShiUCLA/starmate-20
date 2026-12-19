import React from 'react';
import { useCardTranslation } from '../../client/TranslationContext';
import { t } from '../../i18n';
import { KnowledgeBase, Locale, pick, pickFixed, Role, Rule } from '../../shared/types';
import { ExternalLinkIcon, InfoIcon } from '../Icons';
import { CardTranslationBar, FallbackOriginalTag } from './CardTranslationBar';
import { SourceBadge } from './SourceBadge';

interface RuleCardProps {
  rule: Rule;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
}

export const RuleCard: React.FC<RuleCardProps> = ({
  rule,
  kb,
  locale,
  role = 'caregiver',
}) => {
  const isPro = role === 'professional';
  const ref = `rule:${rule.id}`;
  const { hasTranslation, loading, showOriginal, toggleOriginal, resolveField } =
    useCardTranslation(ref, locale);

  const jurisdictionObj =
    kb.areas.find((a) => a.id === rule.jurisdiction) ??
    kb.coverage.find((c) => c.id === rule.jurisdiction);
  const jurisdictionLabel = jurisdictionObj ? pick(jurisdictionObj.label, locale) : rule.jurisdiction;

  const topicLabels = rule.topics.map((id) => {
    const found = kb.topics.find((x) => x.id === id);
    return found ? pick(found.label, locale) : id;
  });

  const urls = rule.sources.map((s) => s.url);
  const statementField = resolveField('statement', rule.statement);

  return (
    <article
      data-card="rule"
      data-ref={ref}
      className={`sm-card ${isPro ? 'p-4' : 'p-5 sm:p-6'}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="sm-chip bg-[var(--color-starmate-bubble)] px-3 py-0.5 font-medium text-[var(--color-ink)]">
          {jurisdictionLabel}
        </span>
      </div>

      {rule.check === 'partial' && (
        <div
          role="note"
          className="mt-3 flex items-start gap-2 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-3.5 py-2 text-sm text-[var(--color-confirm-needed-text)]"
        >
          <InfoIcon size={18} className="mt-0.5 shrink-0" />
          <p className="m-0">{pickFixed(kb, 'partly_checked', locale)}</p>
        </div>
      )}

      <CardTranslationBar
        kb={kb}
        locale={locale}
        hasTranslation={hasTranslation}
        loading={loading}
        showOriginal={showOriginal}
        onToggleOriginal={toggleOriginal}
      />

      <p lang={statementField.lang} className="sm-prose mt-3 text-base font-semibold text-[var(--color-ink)]">
        {statementField.text}
        {statementField.isFallback && <FallbackOriginalTag kb={kb} locale={locale} />}
      </p>

      {rule.sources.length > 0 && (
        <div className="mt-3 space-y-2.5">
          <div className="text-sm font-semibold text-[var(--color-muted)]">
            {pickFixed(kb, 'official_source_says', locale)}
          </div>
          {rule.sources.map((src, idx) => (
            <blockquote
              key={`${src.url}-${idx}`}
              className="m-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] px-4 py-3 text-sm text-[var(--color-ink)]"
            >
              <p lang="en" className="sm-prose m-0">
                “{src.quote}”
              </p>
              <div className="mt-1.5">
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-primary)] underline underline-offset-2"
                >
                  <span>{t(locale, 'card.open_source')}</span>
                  <ExternalLinkIcon size={13} />
                </a>
              </div>
            </blockquote>
          ))}
        </div>
      )}

      {isPro && topicLabels.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-[var(--color-muted)]">
            {t(locale, 'card.topics')}:
          </span>
          {topicLabels.map((label, i) => (
            <span
              key={`${label}-${i}`}
              className="sm-chip border border-[var(--color-border)] bg-[var(--color-page)] px-2.5 py-0.5 text-[var(--color-ink)]"
            >
              {label}
            </span>
          ))}
        </div>
      )}

      <SourceBadge
        kb={kb}
        locale={locale}
        checkedOn={rule.checked_on}
        urls={urls}
        role={role}
      />
    </article>
  );
};

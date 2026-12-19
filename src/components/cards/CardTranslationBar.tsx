import React from 'react';
import { t } from '../../i18n';
import { KnowledgeBase, Locale, pickFixed } from '../../shared/types';
import { GlobeIcon } from '../Icons';

interface CardTranslationBarProps {
  kb: KnowledgeBase;
  locale: Locale;
  hasTranslation: boolean;
  loading: boolean;
  showOriginal: boolean;
  onToggleOriginal: () => void;
}

export const CardTranslationBar: React.FC<CardTranslationBarProps> = ({
  kb,
  locale,
  hasTranslation,
  loading,
  showOriginal,
  onToggleOriginal,
}) => {
  if (locale === 'en') return null;

  if (!hasTranslation) {
    return (
      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-[var(--color-muted)]">
        <span className="sm-chip inline-flex items-center gap-1 border border-[var(--color-border)] bg-[var(--color-page)] px-2.5 py-0.5 font-medium text-[var(--color-muted)]">
          {pickFixed(kb, 'english_original', locale)}
        </span>
        {loading && <span>{t(locale, 'card.translating')}</span>}
      </div>
    );
  }

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3 py-2 text-xs text-[var(--color-muted)]">
      <span className="inline-flex items-center gap-1.5 font-medium">
        <GlobeIcon size={14} className="shrink-0" />
        <span>
          {showOriginal
            ? pickFixed(kb, 'english_original', locale)
            : pickFixed(kb, 'translated_note', locale)}
        </span>
      </span>
      <button
        type="button"
        onClick={onToggleOriginal}
        aria-pressed={showOriginal}
        className="sm-btn-secondary sm-transition cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap"
      >
        {showOriginal
          ? t(locale, 'card.show_translation')
          : t(locale, 'card.show_english_original')}
      </button>
    </div>
  );
};

export const FallbackOriginalTag: React.FC<{
  kb: KnowledgeBase;
  locale: Locale;
}> = ({ kb, locale }) => (
  <span className="ml-1.5 inline-block rounded-full border border-[var(--color-border)] bg-[var(--color-page)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-muted)] align-middle">
    {pickFixed(kb, 'english_original', locale)}
  </span>
);

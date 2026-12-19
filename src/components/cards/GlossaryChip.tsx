import React from 'react';
import { t } from '../../i18n';
import { resolveSourceRef } from '../../shared/kbUtils';
import { GlossaryEntry, KnowledgeBase, Locale, pickFixed, Role } from '../../shared/types';
import { BookOpenIcon, ChevronDownIcon } from '../Icons';
import { SourceBadge } from './SourceBadge';

interface GlossaryChipProps {
  entry: GlossaryEntry;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
  defaultOpen?: boolean;
}

export const GlossaryChip: React.FC<GlossaryChipProps> = ({
  entry,
  kb,
  locale,
  role = 'caregiver',
  defaultOpen = false,
}) => {
  const showEnglishLabel = locale !== 'en';
  const relatedNames = entry.see
    .map((ref) => {
      const resolved = resolveSourceRef(ref, kb);
      if (!resolved) return null;
      if (resolved.kind === 'resource') return resolved.entry.name;
      if (resolved.kind === 'guide') return resolved.entry.title;
      if (resolved.kind === 'milestone') return resolved.entry.title;
      if (resolved.kind === 'rule') return resolved.entry.statement;
      if (resolved.kind === 'glossary') return resolved.entry.term;
      return resolved.entry.title;
    })
    .filter((v): v is string => Boolean(v));

  return (
    <details
      data-card="glossary"
      data-ref={`g:${entry.term}`}
      open={defaultOpen}
      className="group inline-block max-w-full align-top"
    >
      <summary className="sm-chip sm-transition inline-flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2 text-sm font-semibold text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]">
        <BookOpenIcon size={15} />
        <span lang="en">{entry.term}</span>
        <ChevronDownIcon size={14} className="group-open:rotate-180 sm-transition" />
      </summary>

      <div className="sm-card mt-2 p-4 text-sm">
        {showEnglishLabel && (
          <div className="mb-1.5">
            <span className="sm-chip border border-[var(--color-border)] bg-[var(--color-page)] px-2.5 py-0.5 text-xs font-medium text-[var(--color-muted)]">
              {pickFixed(kb, 'english_original', locale)}
            </span>
          </div>
        )}
        <div lang="en" className="font-bold text-[var(--color-ink)]">
          {entry.term} — {entry.full_name}
        </div>
        {relatedNames.length > 0 && (
          <div className="mt-2 text-xs text-[var(--color-muted)]">
            <span className="font-semibold text-[var(--color-ink)]">
              {t(locale, 'card.glossary_see')}:{' '}
            </span>
            <span lang="en">{relatedNames.join(', ')}</span>
          </div>
        )}
        <SourceBadge
          kb={kb}
          locale={locale}
          checkedOn={kb.meta.checked_on}
          urls={[entry.source_url]}
          role={role}
        />
      </div>
    </details>
  );
};

import React from 'react';
import { t } from '../../i18n';
import { formatSourceUrlLabels } from '../../shared/kbUtils';
import { KnowledgeBase, Locale, pickFixed, Role } from '../../shared/types';
import {
  CheckShieldIcon,
  ExternalLinkIcon,
  GlobeIcon,
  MapPinIcon,
  PracticeIdeaIcon,
  SearchIcon,
} from '../Icons';

export type SourceBadgeVariant = 'checked' | 'official_live' | 'web' | 'maps' | 'practice';

interface SourceBadgeProps {
  kb: KnowledgeBase;
  locale: Locale;
  checkedOn?: string;
  urls?: readonly string[];
  variant?: SourceBadgeVariant;
  role?: Role;
}

export const SourceBadge: React.FC<SourceBadgeProps> = ({
  kb,
  locale,
  checkedOn,
  urls = [],
  variant = 'checked',
  role = 'caregiver',
}) => {
  const uniqueUrls = Array.from(new Set(urls.filter((u) => u && u.trim().length > 0)));
  const compactLabels = formatSourceUrlLabels(uniqueUrls);
  const labelByUrl = new Map<string, string>();
  uniqueUrls.forEach((u, i) => labelByUrl.set(u, compactLabels[i] ?? u));

  if (variant === 'practice') {
    return (
      <div
        data-source-badge="practice"
        className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] pt-3 text-sm text-[var(--color-ink)]"
      >
        <span className="sm-chip inline-flex items-center gap-1.5 bg-[var(--color-starmate-bubble)] px-3 py-1 font-medium text-[var(--color-ink)]">
          <PracticeIdeaIcon size={16} />
          <span>{pickFixed(kb, 'practice_origin', locale)}</span>
        </span>
      </div>
    );
  }

  let badgeText: string;
  let badgeIcon: React.ReactNode;
  let badgeToneClass: string;

  switch (variant) {
    case 'official_live':
      badgeText = pickFixed(kb, 'badge_official_live', locale);
      badgeIcon = <GlobeIcon size={16} />;
      badgeToneClass =
        'bg-[var(--color-starmate-bubble)] text-[var(--color-ink)] border border-[var(--color-primary)]';
      break;
    case 'web':
      badgeText = pickFixed(kb, 'badge_web', locale);
      badgeIcon = <SearchIcon size={16} />;
      badgeToneClass =
        'bg-[var(--color-confirm-needed-bg)] text-[var(--color-confirm-needed-text)]';
      break;
    case 'maps':
      badgeText = pickFixed(kb, 'badge_maps', locale);
      badgeIcon = <MapPinIcon size={16} />;
      badgeToneClass =
        'bg-[var(--color-confirm-needed-bg)] text-[var(--color-confirm-needed-text)]';
      break;
    case 'checked':
    default:
      badgeText = pickFixed(kb, 'badge_checked', locale, {
        date: checkedOn ?? kb.meta.checked_on,
      });
      badgeIcon = <CheckShieldIcon size={16} />;
      badgeToneClass = 'bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]';
      break;
  }

  const expanded = role === 'professional';
  const visibleUrls = expanded ? uniqueUrls : uniqueUrls.slice(0, 2);
  const extraUrls = expanded ? [] : uniqueUrls.slice(2);

  return (
    <div
      data-source-badge={variant}
      className="mt-4 border-t border-[var(--color-border)] pt-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`sm-chip inline-flex items-center gap-1.5 px-3 py-1 font-medium ${badgeToneClass}`}
        >
          {badgeIcon}
          <span>{badgeText}</span>
        </span>

        {visibleUrls.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium text-[var(--color-muted)]">
              {pickFixed(kb, 'source', locale)}:
            </span>
            {visibleUrls.map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1 font-medium text-[var(--color-primary)] underline decoration-1 underline-offset-2 hover:text-[var(--color-primary-pressed)]"
              >
                <span className="break-all">
                  {expanded ? url : (labelByUrl.get(url) ?? url)}
                </span>
                <ExternalLinkIcon size={14} />
                <span className="sm-sr-only">({t(locale, 'card.new_tab_hint')})</span>
              </a>
            ))}
          </div>
        )}
      </div>

      {extraUrls.length > 0 && (
        <details className="mt-2">
          <summary className="inline-flex min-h-[44px] cursor-pointer items-center font-medium text-[var(--color-primary)] underline underline-offset-2">
            {t(locale, 'card.sources')} (+{extraUrls.length})
          </summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            {extraUrls.map((url) => (
              <li key={url}>
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1 break-all text-[var(--color-primary)] underline underline-offset-2 hover:text-[var(--color-primary-pressed)]"
                >
                  <span>{labelByUrl.get(url) ?? url}</span>
                  <ExternalLinkIcon size={14} />
                  <span className="sm-sr-only">({t(locale, 'card.new_tab_hint')})</span>
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
};

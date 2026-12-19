import React from 'react';
import { t } from '../../i18n';
import { formatPhoneHref, servesArea } from '../../shared/kbUtils';
import {
  AreaId,
  CrisisRoute,
  KnowledgeBase,
  Locale,
  pick,
  pickFixed,
  Resource,
  Role,
} from '../../shared/types';
import {
  AlertTriangleIcon,
  ExternalLinkIcon,
  GlobeIcon,
  MessageIcon,
  PhoneIcon,
} from '../Icons';
import { SourceBadge } from './SourceBadge';

interface CrisisCardProps {
  route: CrisisRoute;
  kb: KnowledgeBase;
  locale: Locale;
  area?: AreaId | null;
  role?: Role;
}

export const CrisisCard: React.FC<CrisisCardProps> = ({
  route,
  kb,
  locale,
  area = null,
  role = 'caregiver',
}) => {
  const resolveResources = (ids: readonly string[]): Resource[] =>
    ids
      .map((id) => kb.resources.find((r) => r.id === id))
      .filter((r): r is Resource => Boolean(r));

  const mainResources = resolveResources(route.resource_ids);
  const localResources = area
    ? resolveResources(route.local_resource_ids).filter((r) => servesArea(r, area, kb))
    : [];
  const allResources = [...mainResources, ...localResources];

  const dates = allResources.map((r) => r.checked_on).sort();
  const checkedOn = dates[0] ?? kb.meta.checked_on;
  const urls = allResources.flatMap((r) => [r.url, ...r.sources]);

  const renderLine = (res: Resource) => (
    <li
      key={res.id}
      className="rounded-xl border border-[var(--color-crisis-text)] bg-[var(--color-card)] p-3.5"
    >
      <div className="font-bold text-[var(--color-ink)]" lang="en">
        {res.name}
      </div>
      {res.phone_note && (
        <p lang="en" className="mt-1 mb-0 text-sm text-[var(--color-muted)]">
          {res.phone_note}
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {res.phone && (
          <a
            href={formatPhoneHref(res.phone)}
            className="sm-btn-crisis sm-transition inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold no-underline"
          >
            {res.phone.kind === 'text' ? <MessageIcon size={17} /> : <PhoneIcon size={17} />}
            <span>
              {res.phone.kind === 'text' ? t(locale, 'card.text') : t(locale, 'card.call')}{' '}
              {res.phone.display}
            </span>
          </a>
        )}
        {res.url && (
          <a
            href={res.url}
            target="_blank"
            rel="noopener noreferrer"
            className="sm-btn-secondary sm-transition inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium no-underline"
          >
            <GlobeIcon size={16} />
            <span>{t(locale, 'card.website')}</span>
            <ExternalLinkIcon size={14} />
          </a>
        )}
      </div>
    </li>
  );

  return (
    <section
      data-card="crisis"
      data-ref={`crisis:${route.id}`}
      aria-label={pick(route.title, locale)}
      className="rounded-2xl border-2 border-[var(--color-crisis-button)] bg-[var(--color-crisis-bg)] p-5 sm:p-6 text-[var(--color-crisis-text)]"
    >
      <div className="flex items-start gap-3">
        <AlertTriangleIcon size={24} className="mt-0.5 shrink-0 text-[var(--color-crisis-button)]" />
        <div>
          <h3 className="m-0 text-xl font-bold text-[var(--color-crisis-text)]">
            {pick(route.title, locale)}
          </h3>
          <p className="sm-prose mt-1.5 mb-0 text-base text-[var(--color-crisis-text)]">
            {pick(route.instruction, locale)}
          </p>
        </div>
      </div>

      {route.show_911 && (
        <div className="mt-4 rounded-xl border border-[var(--color-crisis-button)] bg-[var(--color-card)] p-3.5">
          <p className="m-0 text-base font-semibold text-[var(--color-crisis-text)]">
            {pickFixed(kb, 'emergency_911', locale)}
          </p>
          <a
            href="tel:911"
            className="sm-btn-crisis sm-transition mt-2.5 inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-base font-bold no-underline"
          >
            <PhoneIcon size={18} />
            <span>{t(locale, 'card.crisis_call_emergency')}</span>
          </a>
        </div>
      )}

      {mainResources.length > 0 && (
        <div className="mt-4">
          <h4 className="m-0 mb-2 text-sm font-bold text-[var(--color-crisis-text)]">
            {t(locale, 'card.crisis_national_help')}
          </h4>
          <ul className="m-0 space-y-2.5 p-0 list-none">{mainResources.map(renderLine)}</ul>
        </div>
      )}

      {localResources.length > 0 && (
        <div className="mt-4">
          <h4 className="m-0 mb-2 text-sm font-bold text-[var(--color-crisis-text)]">
            {t(locale, 'card.crisis_local_help')}
          </h4>
          <ul className="m-0 space-y-2.5 p-0 list-none">{localResources.map(renderLine)}</ul>
        </div>
      )}

      <SourceBadge
        kb={kb}
        locale={locale}
        checkedOn={checkedOn}
        urls={urls}
        role={role}
      />
    </section>
  );
};

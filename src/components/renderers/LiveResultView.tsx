import React, { useState } from 'react';
import { useCalendar } from '../../client/CalendarContext';
import { t } from '../../i18n';
import { detectTextLang, formatDomainHost } from '../../shared/kbUtils';
import {
  KnowledgeBase,
  LiveResult,
  Locale,
  pickFixed,
  Role,
} from '../../shared/types';
import { SourceBadge } from '../cards/SourceBadge';
import {
  CalendarClockIcon,
  CalendarIcon,
  CalendarPlusIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  MapPinIcon,
} from '../Icons';
import { ModelText } from './ModelText';

export interface LiveResultViewProps {
  result: LiveResult;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
  defaultQuoteOpen?: boolean;
}

function formatNyReadAt(iso: string): { date: string; time: string } {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
  }).format(dt);
  return { date, time };
}

export const LiveResultView: React.FC<LiveResultViewProps> = ({
  result,
  kb,
  locale,
  role = 'caregiver',
  defaultQuoteOpen,
}) => {
  const { findOfficialEventItem, addOfficialEvent, openItemOnCalendar } = useCalendar();
  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  const resource = kb.resources.find((r) => r.id === result.resourceId);
  const quoteInitiallyOpen = defaultQuoteOpen ?? role === 'professional';

  if (result.kind === 'unreadable') {
    return (
      <section
        data-live-result="unreadable"
        className="sm-card p-4 sm:p-5"
      >
        {resource && (
          <h3 className="m-0 mb-1.5 text-base font-bold text-[var(--color-ink)]" lang="en">
            {resource.name}
          </h3>
        )}
        <p className="sm-prose m-0 text-base text-[var(--color-ink)]">
          {pickFixed(kb, 'live_unreadable', locale)}
        </p>
        {result.url && (
          <div className="mt-3">
            <a
              href={result.url}
              target="_blank"
              rel="noopener noreferrer"
              className="sm-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium no-underline"
            >
              <span>{formatDomainHost(result.url)}</span>
              <ExternalLinkIcon size={14} />
            </a>
          </div>
        )}
        <SourceBadge
          kb={kb}
          locale={locale}
          variant="official_live"
          urls={result.url ? [result.url] : []}
          role={role}
        />
      </section>
    );
  }

  const readParts = formatNyReadAt(result.readAt);

  if (result.kind === 'nothing_found') {
    return (
      <section
        data-live-result="nothing_found"
        className="sm-card p-4 sm:p-5"
      >
        {resource && (
          <h3 className="m-0 mb-1.5 text-base font-bold text-[var(--color-ink)]" lang="en">
            {resource.name}
          </h3>
        )}
        <p className="sm-prose m-0 text-base text-[var(--color-ink)]">
          {pickFixed(kb, 'live_nothing', locale)}
        </p>
        <p className="mt-2 mb-0 text-xs text-[var(--color-muted)]">
          {pickFixed(kb, 'live_read_at', locale, readParts)}
        </p>
        {result.url && (
          <div className="mt-3">
            <a
              href={result.url}
              target="_blank"
              rel="noopener noreferrer"
              className="sm-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium no-underline"
            >
              <span>{t(locale, 'card.website')}</span>
              <ExternalLinkIcon size={14} />
            </a>
          </div>
        )}
        <SourceBadge
          kb={kb}
          locale={locale}
          variant="official_live"
          urls={result.url ? [result.url] : []}
          role={role}
        />
      </section>
    );
  }

  return (
    <section
      data-live-result="found"
      className="space-y-3"
    >
      {result.items.map((item, idx) => {
        const existingCalItem =
          item.kind === 'event' && item.date
            ? findOfficialEventItem(result.resourceId, item)
            : undefined;
        return (
          <article
            key={`${item.kind}-${item.date ?? 'nodate'}-${idx}`}
            data-live-item={item.kind}
            className="sm-card p-4 sm:p-5"
          >
            {resource && (
              <div className="mb-1 text-sm font-semibold text-[var(--color-muted)]" lang="en">
                {resource.name}
              </div>
            )}

            <ModelText
              value={{ segments: [{ t: 'text', v: item.text }] }}
              kb={kb}
              locale={result.locale}
              role={role}
            />

            {(item.date || item.start || item.place) && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-[var(--color-ink)]">
                {(item.date || item.start) && (
                  <span className="sm-chip inline-flex items-center gap-1.5 bg-[var(--color-confirmed-bg)] px-3 py-1 font-medium text-[var(--color-confirmed-text)]">
                    <CalendarClockIcon size={15} />
                    <span>
                      {[
                        item.date,
                        item.start ? (item.end ? `${item.start}–${item.end}` : item.start) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                )}
                {item.place && (
                  <span className="sm-chip inline-flex items-center gap-1.5 bg-[var(--color-starmate-bubble)] px-3 py-1 font-medium text-[var(--color-ink)]">
                    <MapPinIcon size={15} />
                    <span>{item.place}</span>
                  </span>
                )}
              </div>
            )}

            {item.date && (
              <p className="mt-2 mb-0 text-xs text-[var(--color-muted)]">
                {pickFixed(kb, 'date_from_official', locale, { date: readParts.date })}
              </p>
            )}

            {item.kind === 'event' && item.date && (
              <div className="no-print mt-3 flex flex-wrap items-center gap-2.5">
                {existingCalItem ? (
                  <button
                    type="button"
                    data-live-on-calendar={existingCalItem.id}
                    onClick={() => openItemOnCalendar(existingCalItem.id)}
                    className="sm-transition inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-3.5 py-2 text-sm font-semibold text-[var(--color-confirmed-text)]"
                  >
                    <CalendarIcon size={16} />
                    <span>{t(locale, 'calendar.open_on_calendar')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-live-add-calendar={`${result.resourceId}-${idx}`}
                    onClick={() => {
                      const saved = addOfficialEvent(result, item);
                      if (saved) setJustAddedId(saved.id);
                    }}
                    className="sm-btn-primary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
                  >
                    <CalendarPlusIcon size={16} />
                    <span>{t(locale, 'calendar.add_to_calendar')}</span>
                  </button>
                )}

                {existingCalItem && justAddedId === existingCalItem.id && (
                  <span className="text-xs font-semibold text-[var(--color-confirmed-text)]">
                    {t(locale, 'calendar.added_confirmation')}
                  </span>
                )}
              </div>
            )}

            <details
              open={quoteInitiallyOpen}
              data-live-quote-disclosure="true"
              className="group mt-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)]"
            >
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2 text-sm font-semibold text-[var(--color-primary)] hover:text-[var(--color-primary-pressed)]">
                <span>{pickFixed(kb, 'live_quote_label', locale)}</span>
                <ChevronDownIcon
                  size={16}
                  className="shrink-0 transition-transform group-open:rotate-180"
                />
              </summary>
              <blockquote
                lang={detectTextLang(item.quote, locale)}
                className="m-0 border-t border-[var(--color-border)] px-3.5 py-2.5 text-sm text-[var(--color-ink)]"
              >
                <p className="m-0 border-l-4 border-[var(--color-primary)] pl-3">{item.quote}</p>
              </blockquote>
            </details>

            <p className="mt-2.5 mb-0 text-xs text-[var(--color-muted)]">
              {pickFixed(kb, 'live_read_at', locale, readParts)}
            </p>

            <SourceBadge
              kb={kb}
              locale={locale}
              variant="official_live"
              urls={result.url ? [result.url] : []}
              role={role}
            />
          </article>
        );
      })}
    </section>
  );
};


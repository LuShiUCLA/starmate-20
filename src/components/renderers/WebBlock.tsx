import React, { useState } from 'react';
import { useCalendar } from '../../client/CalendarContext';
import { t } from '../../i18n';
import { formatDomainHost } from '../../shared/kbUtils';
import {
  KnowledgeBase,
  Locale,
  NearbyResult,
  pickFixed,
  Role,
  WebResult,
} from '../../shared/types';
import { SourceBadge } from '../cards/SourceBadge';
import {
  CalendarPlusIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  MapPinIcon,
} from '../Icons';

export interface WebBlockProps {
  result: WebResult | NearbyResult;
  lane?: 'web' | 'maps';
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
}

interface CitationIndexEntry {
  index: number;
  url: string;
  title: string;
}

function buildTextWithInlineCitations(
  text: string,
  spans: readonly { start: number; end: number; url: string; title: string }[],
): { nodes: React.ReactNode[]; sources: CitationIndexEntry[] } {
  const urlToEntry = new Map<string, CitationIndexEntry>();
  const sources: CitationIndexEntry[] = [];

  for (const sp of spans) {
    if (!urlToEntry.has(sp.url)) {
      const entry: CitationIndexEntry = {
        index: sources.length + 1,
        url: sp.url,
        title: sp.title || formatDomainHost(sp.url),
      };
      urlToEntry.set(sp.url, entry);
      sources.push(entry);
    }
  }

  // Group citation indices to insert immediately after each span.end without modifying text characters
  const insertions = new Map<number, CitationIndexEntry[]>();
  for (const sp of spans) {
    const pos = Math.max(0, Math.min(text.length, sp.end));
    const entry = urlToEntry.get(sp.url);
    if (!entry) continue;
    const list = insertions.get(pos) ?? [];
    if (!list.some((e) => e.index === entry.index)) {
      list.push(entry);
    }
    insertions.set(pos, list);
  }

  const sortedPositions = Array.from(insertions.keys()).sort((a, b) => a - b);
  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  for (const pos of sortedPositions) {
    if (pos > cursor) {
      nodes.push(<React.Fragment key={`t-${cursor}`}>{text.slice(cursor, pos)}</React.Fragment>);
    }
    const entries = insertions.get(pos) ?? [];
    for (const entry of entries) {
      nodes.push(
        <sup key={`c-${pos}-${entry.index}`} className="ml-0.5 font-semibold">
          <a
            href={entry.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${entry.title} [${entry.index}]`}
            className="text-[var(--color-primary)] underline underline-offset-2 hover:text-[var(--color-primary-pressed)]"
          >
            [{entry.index}]
          </a>
        </sup>,
      );
    }
    cursor = pos;
  }

  if (cursor < text.length) {
    nodes.push(<React.Fragment key={`t-${cursor}`}>{text.slice(cursor)}</React.Fragment>);
  }

  return { nodes, sources };
}

function isNearbyResult(result: WebResult | NearbyResult, lane?: 'web' | 'maps'): result is NearbyResult {
  if (lane === 'maps') return true;
  if (lane === 'web') return false;
  if (result.kind === 'shown') return 'places' in result;
  if (result.kind === 'withheld') return 'queryLink' in result;
  return false;
}

/**
 * The single component allowed to render Google Search (WebResult) and Google Maps (NearbyResult) text.
 * Text is shown unchanged with numbered inline citations, source list, sandboxed search suggestions frame,
 * and a visible "not checked" SourceBadge (Rule Zero Z2 & Z5).
 */
export const WebBlock: React.FC<WebBlockProps> = ({
  result,
  lane,
  kb,
  locale,
  role = 'caregiver',
}) => {
  const isMaps = isNearbyResult(result, lane);
  const { openAddManual } = useCalendar();
  const [copied, setCopied] = useState(false);

  const handleCopyWebText = async (textToCopy: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(textToCopy);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      // Clipboard access denied; fail quietly without altering web text
    }
  };

  if (isMaps) {
    const nearby = result as NearbyResult;

    if (nearby.kind === 'unavailable') {
      return (
        <section
          data-web-block="maps-unavailable"
          className="rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-card)] p-4 sm:p-5"
        >
          <p className="sm-prose m-0 text-base text-[var(--color-ink)]">
            {t(locale, 'nearby.unavailable')}
          </p>
          {nearby.queryLink && (
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <a
                href={nearby.queryLink}
                target="_blank"
                rel="noopener noreferrer"
                data-nearby-query-link="true"
                className="sm-btn-secondary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium no-underline"
              >
                <MapPinIcon size={16} />
                <span>{t(locale, 'renderer.open_google_maps')}</span>
                <ExternalLinkIcon size={14} />
              </a>
              <span
                translate="no"
                data-maps-attribution="true"
                className="text-xs font-semibold text-[var(--color-muted)]"
              >
                Google Maps
              </span>
            </div>
          )}
          <SourceBadge
            kb={kb}
            locale={locale}
            variant="maps"
            urls={nearby.queryLink ? [nearby.queryLink] : []}
            role={role}
          />
        </section>
      );
    }

    if (nearby.kind === 'withheld') {
      return (
        <section
          data-web-block="maps-withheld"
          className="rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-card)] p-4 sm:p-5"
        >
          <p className="sm-prose m-0 text-base text-[var(--color-ink)]">
            {pickFixed(kb, 'nearby_withheld', locale)}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <a
              href={nearby.queryLink}
              target="_blank"
              rel="noopener noreferrer"
              data-nearby-query-link="true"
              className="sm-btn-secondary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium no-underline"
            >
              <MapPinIcon size={16} />
              <span>{t(locale, 'renderer.open_google_maps')}</span>
              <ExternalLinkIcon size={14} />
            </a>
            <span
              translate="no"
              data-maps-attribution="true"
              className="text-xs font-semibold text-[var(--color-muted)]"
            >
              Google Maps
            </span>
          </div>
          <SourceBadge
            kb={kb}
            locale={locale}
            variant="maps"
            urls={[nearby.queryLink]}
            role={role}
          />
        </section>
      );
    }

    const { nodes, sources } = buildTextWithInlineCitations(
      nearby.text,
      nearby.places.map((p) => ({ start: p.start, end: p.end, url: p.url, title: p.name })),
    );

    return (
      <section
        data-web-block="maps-shown"
        className="rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-card)] p-4 sm:p-5"
      >
        {locale !== 'en' && (
          <p
            data-maps-english-notice="true"
            className="m-0 mb-2 text-sm font-medium text-[var(--color-confirm-needed-text)]"
          >
            {pickFixed(kb, 'maps_english_notice', locale)}
          </p>
        )}
        <p
          data-web-text="true"
          className="sm-prose m-0 whitespace-pre-wrap text-base text-[var(--color-ink)]"
          lang="en"
        >
          {nodes}
        </p>
        {sources.length > 0 && (
          <div className="mt-3.5" data-nearby-places="true">
            <h4 className="m-0 mb-2 text-sm font-semibold text-[var(--color-muted)]">
              {t(locale, 'nearby.places_heading')}
            </h4>
            <ol className="m-0 space-y-2 pl-5 text-sm">
              {sources.map((src) => (
                <li key={src.url} className="leading-snug">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[var(--color-primary)] underline underline-offset-2 hover:text-[var(--color-primary-pressed)]"
                        lang="en"
                      >
                        <span>{src.title}</span>
                        <ExternalLinkIcon size={14} />
                      </a>
                      <span
                        translate="no"
                        data-maps-attribution="true"
                        className="sm-chip border border-[var(--color-border)] bg-[var(--color-card)] px-2 py-0.5 text-xs font-medium text-[var(--color-muted)]"
                      >
                        Google Maps
                      </span>
                    </div>
                    <button
                      type="button"
                      data-nearby-add-calendar={src.title}
                      onClick={() => openAddManual(undefined, src.title)}
                      className="no-print sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                    >
                      <CalendarPlusIcon size={14} />
                      <span>{t(locale, 'nearby.add_to_calendar')}</span>
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
        <SourceBadge
          kb={kb}
          locale={locale}
          variant="maps"
          urls={sources.map((s) => s.url)}
          role={role}
        />
      </section>
    );
  }

  const web = result as WebResult;

  if (web.kind === 'unavailable') {
    return (
      <section
        data-web-block="unavailable"
        className="rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-card)] p-4 sm:p-5"
      >
        <p className="sm-prose m-0 text-base text-[var(--color-ink)]">
          {pickFixed(kb, 'web_unavailable', locale)}
        </p>
        <SourceBadge kb={kb} locale={locale} variant="web" role={role} />
      </section>
    );
  }

  if (web.kind === 'withheld') {
    return (
      <section
        data-web-block="withheld"
        className="rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-card)] p-4 sm:p-5"
      >
        <p className="sm-prose m-0 text-base text-[var(--color-ink)]">
          {pickFixed(kb, 'web_withheld', locale)}
        </p>
        {web.suggestionsHtml.trim().length > 0 && (
          <div className="mt-3">
            <iframe
              title={t(locale, 'renderer.search_suggestions_title')}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={web.suggestionsHtml}
              className="h-24 w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)]"
            />
          </div>
        )}
        <SourceBadge kb={kb} locale={locale} variant="web" role={role} />
      </section>
    );
  }

  const { nodes, sources } = buildTextWithInlineCitations(web.text, web.citations);

  return (
    <section
      data-web-block="shown"
      className="rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-card)] p-4 sm:p-5"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-sm font-medium text-[var(--color-confirm-needed-text)]">
          {pickFixed(kb, 'web_notice', locale)}
        </p>
        <button
          type="button"
          data-web-copy-button="true"
          onClick={() => void handleCopyWebText(web.text)}
          className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
        >
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          <span>{copied ? t(locale, 'web.copied') : t(locale, 'web.copy_text')}</span>
        </button>
      </div>

      <p
        data-web-text="true"
        className="sm-prose m-0 whitespace-pre-wrap text-base text-[var(--color-ink)]"
        lang={web.locale}
      >
        {nodes}
      </p>

      {sources.length > 0 && (
        <div className="mt-3.5">
          <h4 className="m-0 mb-1.5 text-sm font-semibold text-[var(--color-muted)]">
            {t(locale, 'card.sources')}
          </h4>
          <ol className="m-0 space-y-1 pl-5 text-sm">
            {sources.map((src) => (
              <li key={src.url}>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 break-all font-medium text-[var(--color-primary)] underline underline-offset-2 hover:text-[var(--color-primary-pressed)]"
                >
                  <span>{src.title}</span>
                  <ExternalLinkIcon size={14} />
                </a>
              </li>
            ))}
          </ol>
        </div>
      )}

      {web.suggestionsHtml.trim().length > 0 && (
        <div className="mt-3.5">
          <iframe
            title={t(locale, 'renderer.search_suggestions_title')}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            srcDoc={web.suggestionsHtml}
            className="h-24 w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)]"
          />
        </div>
      )}

      <SourceBadge
        kb={kb}
        locale={locale}
        variant="web"
        urls={sources.map((s) => s.url)}
        role={role}
      />
    </section>
  );
};

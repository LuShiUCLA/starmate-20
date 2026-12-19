import React from 'react';
import { t } from '../../i18n';
import {
  ChatHandoutData,
  PlanHandoutData,
  PlanHandoutStep,
  plainTextValue,
} from '../../shared/handout';
import {
  collectSourceUrls,
  detectTextLang,
  formatPhoneHref,
  resolveSourceRef,
} from '../../shared/kbUtils';
import { buildStepTitle } from '../../shared/plan';
import {
  KnowledgeBase,
  Locale,
  pickFixed,
  Resource,
  SourceRef,
} from '../../shared/types';
import { SourceBadge } from '../cards/SourceBadge';
import { ModelText } from '../renderers/ModelText';

export interface PrintableHandoutProps {
  data: ChatHandoutData | PlanHandoutData;
  kb: KnowledgeBase;
}

const ResourceContactsBlock: React.FC<{ resource: Resource; locale: Locale }> = ({
  resource,
  locale,
}) => {
  return (
    <div className="mt-1.5 space-y-1 text-xs text-[var(--color-ink)]">
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {resource.phone && (
          <span>
            <strong className="font-semibold">
              {resource.phone.kind === 'text' ? t(locale, 'card.text') : t(locale, 'card.call')}:
            </strong>{' '}
            <a href={formatPhoneHref(resource.phone)} className="text-[var(--color-primary)]">
              {resource.phone.display}
            </a>
          </span>
        )}
        {resource.email && (
          <span>
            <strong className="font-semibold">{t(locale, 'card.email')}:</strong>{' '}
            <a href={`mailto:${resource.email}`} className="text-[var(--color-primary)]">
              {resource.email}
            </a>
          </span>
        )}
        {resource.url && (
          <span className="break-all">
            <strong className="font-semibold">{t(locale, 'card.website')}:</strong>{' '}
            {resource.url}
          </span>
        )}
      </div>
      {resource.locations.length > 0 && (
        <ul className="m-0 list-none space-y-0.5 p-0 text-xs text-[var(--color-muted)]">
          {resource.locations.map((loc, i) => (
            <li key={`${resource.id}-hloc-${i}`} lang="en">
              <strong className="font-semibold text-[var(--color-ink)]">{loc.label}</strong>
              {loc.address ? ` — ${loc.address}` : ''}
              {loc.phone ? ` · ${loc.phone.display}` : ''}
              {loc.email ? ` · ${loc.email}` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const HandoutCardItem: React.FC<{
  sourceRef: SourceRef;
  kb: KnowledgeBase;
  locale: Locale;
}> = ({ sourceRef, kb, locale }) => {
  const resolved = resolveSourceRef(sourceRef, kb);
  if (!resolved) return null;

  if (resolved.kind === 'resource') {
    const r = resolved.entry;
    return (
      <article
        data-handout-card={sourceRef}
        className="sm-card break-inside-avoid p-3 text-xs text-[var(--color-ink)]"
      >
        <div className="font-bold text-sm" lang="en">
          {r.name}
        </div>
        {r.org && r.org !== r.name && (
          <div className="text-xs text-[var(--color-muted)]" lang="en">
            {r.org}
          </div>
        )}
        <p className="mt-1 mb-0 text-xs text-[var(--color-ink)]" lang="en">
          {r.what}
        </p>
        {r.how_to_start && (
          <p className="mt-1 mb-0 text-xs text-[var(--color-muted)]" lang="en">
            <strong className="font-semibold text-[var(--color-ink)]">
              {t(locale, 'card.how_to_start')}:
            </strong>{' '}
            {r.how_to_start}
          </p>
        )}
        <ResourceContactsBlock resource={r} locale={locale} />
        <SourceBadge
          kb={kb}
          locale={locale}
          checkedOn={r.checked_on}
          urls={[r.url, ...r.sources]}
          role="professional"
        />
      </article>
    );
  }

  if (resolved.kind === 'rule') {
    const rule = resolved.entry;
    return (
      <article
        data-handout-card={sourceRef}
        className="sm-card break-inside-avoid p-3 text-xs text-[var(--color-ink)]"
      >
        <div className="font-bold text-sm" lang="en">
          {rule.jurisdiction}
        </div>
        <p className="mt-1 mb-0 text-xs text-[var(--color-ink)]" lang="en">
          {rule.statement}
        </p>
        <SourceBadge
          kb={kb}
          locale={locale}
          checkedOn={rule.checked_on}
          urls={rule.sources.map((s) => s.url)}
          role="professional"
        />
      </article>
    );
  }

  if (resolved.kind === 'milestone') {
    const m = resolved.entry;
    return (
      <article
        data-handout-card={sourceRef}
        className="sm-card break-inside-avoid p-3 text-xs text-[var(--color-ink)]"
      >
        <div className="font-bold text-sm" lang="en">
          {m.age_from === m.age_to ? `${m.age_from}` : `${m.age_from}–${m.age_to}`} — {m.title}
        </div>
        <p className="mt-1 mb-0 text-xs text-[var(--color-ink)]" lang="en">
          {m.detail}
        </p>
        <SourceBadge
          kb={kb}
          locale={locale}
          checkedOn={kb.meta.checked_on}
          urls={m.sources}
          role="professional"
        />
      </article>
    );
  }

  if (resolved.kind === 'guide') {
    const g = resolved.entry;
    return (
      <article
        data-handout-card={sourceRef}
        className="sm-card break-inside-avoid p-3 text-xs text-[var(--color-ink)]"
      >
        <div className="font-bold text-sm" lang="en">
          {g.title}
        </div>
        <ol className="mt-1.5 mb-0 space-y-0.5 pl-4 text-xs text-[var(--color-ink)]" lang="en">
          {g.steps.map((st) => (
            <li key={st.n}>{st.text}</li>
          ))}
        </ol>
        <SourceBadge
          kb={kb}
          locale={locale}
          checkedOn={kb.meta.checked_on}
          urls={collectSourceUrls([sourceRef], kb)}
          role="professional"
        />
      </article>
    );
  }

  if (resolved.kind === 'practice') {
    const p = resolved.entry;
    return (
      <article
        data-handout-card={sourceRef}
        className="sm-card break-inside-avoid p-3 text-xs text-[var(--color-ink)]"
      >
        <div className="font-bold text-sm" lang="en">
          {p.title}
        </div>
        <p className="mt-1 mb-0 text-xs text-[var(--color-ink)]" lang="en">
          {p.detail}
        </p>
        <SourceBadge kb={kb} locale={locale} variant="practice" role="professional" />
      </article>
    );
  }

  const gl = resolved.entry;
  return (
    <article
      data-handout-card={sourceRef}
      className="sm-card break-inside-avoid p-3 text-xs text-[var(--color-ink)]"
    >
      <div className="font-bold text-sm" lang="en">
        {gl.term} — {gl.full_name}
      </div>
      <SourceBadge
        kb={kb}
        locale={locale}
        checkedOn={kb.meta.checked_on}
        urls={[gl.source_url]}
        role="professional"
      />
    </article>
  );
};

const PlanHandoutStepRow: React.FC<{
  entry: PlanHandoutStep;
  kb: KnowledgeBase;
  locale: Locale;
}> = ({ entry, kb, locale }) => {
  const title = buildStepTitle(entry.step, kb, locale, null, false);
  return (
    <li
      data-handout-step={entry.step.key}
      className="sm-card break-inside-avoid p-3 text-xs text-[var(--color-ink)]"
    >
      <div className="text-sm font-bold" lang={title.entryLang}>
        [{entry.step.done ? 'x' : ' '}] {title.fullTitle}
      </div>
      {entry.step.note && (
        <div className="mt-1.5">
          <ModelText
            value={entry.step.note}
            kb={kb}
            locale={locale}
            role="professional"
            className="text-xs"
          />
        </div>
      )}
      {entry.resource && <ResourceContactsBlock resource={entry.resource} locale={locale} />}
      <SourceBadge
        kb={kb}
        locale={locale}
        variant={entry.isPractice ? 'practice' : 'checked'}
        checkedOn={entry.isPractice ? undefined : entry.checkedOn}
        urls={entry.urls}
        role="professional"
      />
    </li>
  );
};

/**
 * One-page printable handout for Professional view on Chat replies and Plans (Stage 8 #4, RENDER-03).
 * Always rendered in the conversation's or plan's language (data.locale).
 * Strictly excludes any web search or Google Maps content.
 */
export const PrintableHandout: React.FC<PrintableHandoutProps> = ({ data, kb }) => {
  const loc = data.locale;

  if (data.kind === 'chat') {
    return (
      <section
        lang={loc}
        data-printable-handout="chat"
        data-handout-locale={loc}
        aria-label={t(loc, 'handout.chat_title')}
        className="space-y-3.5 text-[var(--color-ink)]"
      >
        <header className="border-b border-[var(--color-border)] pb-2.5">
          <h1 className="m-0 text-xl font-bold text-[var(--color-ink)]">
            {t(loc, 'handout.chat_title')}
          </h1>
          <p className="mt-1 mb-0 text-xs text-[var(--color-muted)]">
            {t(loc, 'places.handout_prepared', { date: data.preparedDate })} ·{' '}
            {t(loc, 'places.handout_kb_version')}: {data.kbVersion}
          </p>
        </header>

        {data.blocks.length > 0 && (
          <div className="space-y-2">
            <h2 className="m-0 text-sm font-bold text-[var(--color-ink)]">
              {t(loc, 'handout.checked_notes_heading')}
            </h2>
            <div className="space-y-2">
              {data.blocks.map((blk, idx) => (
                <ModelText
                  key={`hb-${idx}`}
                  value={blk}
                  kb={kb}
                  locale={loc}
                  role="professional"
                  className="text-xs"
                />
              ))}
            </div>
          </div>
        )}

        {data.cardRefs.length > 0 && (
          <div className="space-y-2">
            <h2 className="m-0 text-sm font-bold text-[var(--color-ink)]">
              {t(loc, 'handout.cards_heading')}
            </h2>
            <div className="space-y-2">
              {data.cardRefs.map((ref) => (
                <HandoutCardItem key={ref} sourceRef={ref} kb={kb} locale={loc} />
              ))}
            </div>
          </div>
        )}

        {data.liveItems.length > 0 && (
          <div className="space-y-2" data-handout-live-section="true">
            <h2 className="m-0 text-sm font-bold text-[var(--color-ink)]">
              {t(loc, 'handout.live_items_heading')}
            </h2>
            <div className="space-y-2">
              {data.liveItems.map((entry, idx) => (
                <article
                  key={`${entry.resourceId}-live-${idx}`}
                  data-handout-live-item="true"
                  className="sm-card break-inside-avoid p-3 text-xs text-[var(--color-ink)]"
                >
                  <div className="font-bold text-sm" lang="en">
                    {entry.resourceName}
                  </div>
                  <div className="mt-1">
                    <ModelText
                      value={plainTextValue(entry.item.text)}
                      kb={kb}
                      locale={loc}
                      role="professional"
                      className="text-xs"
                    />
                  </div>
                  {(entry.item.date || entry.item.start || entry.item.place) && (
                    <p className="mt-1 mb-0 text-xs font-semibold text-[var(--color-ink)]">
                      {[
                        entry.item.date,
                        entry.item.start
                          ? entry.item.end
                            ? `${entry.item.start}–${entry.item.end}`
                            : entry.item.start
                          : null,
                        entry.item.place,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  <p className="mt-1 mb-0 text-xs text-[var(--color-muted)]">
                    {t(loc, 'handout.live_read_on', { date: entry.readDateNy })} ·{' '}
                    <span className="break-all">{entry.url}</span>
                  </p>
                  <blockquote
                    lang={detectTextLang(entry.item.quote, loc)}
                    className="mt-1.5 mb-0 border-l-2 border-[var(--color-primary)] pl-2 text-xs text-[var(--color-ink)]"
                  >
                    {entry.item.quote}
                  </blockquote>
                  <SourceBadge
                    kb={kb}
                    locale={loc}
                    variant="official_live"
                    urls={[entry.url]}
                    role="professional"
                  />
                </article>
              ))}
            </div>
          </div>
        )}

        {data.nextSteps.length > 0 && (
          <div className="space-y-1.5">
            <h2 className="m-0 text-sm font-bold text-[var(--color-ink)]">
              {t(loc, 'handout.next_steps_heading')}
            </h2>
            <ol className="m-0 space-y-1 pl-5 text-xs text-[var(--color-ink)]">
              {data.nextSteps.map((step, idx) => (
                <li key={`ns-${idx}`} lang="en">
                  <strong className="font-semibold">{step.label}</strong>
                  {step.detail ? ` — ${step.detail}` : ''}
                </li>
              ))}
            </ol>
          </div>
        )}

        <footer className="border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-muted)]">
          <p className="m-0">{data.disclaimer}</p>
          <p className="mt-1 mb-0">
            {t(loc, 'places.handout_prepared', { date: data.preparedDate })} ·{' '}
            {t(loc, 'places.handout_kb_version')}: {data.kbVersion}
          </p>
        </footer>
      </section>
    );
  }

  return (
    <section
      lang={loc}
      data-printable-handout="plan"
      data-handout-locale={loc}
      aria-label={t(loc, 'handout.plan_title')}
      className="space-y-3.5 text-[var(--color-ink)]"
    >
      <header className="border-b border-[var(--color-border)] pb-2.5">
        <h1 className="m-0 text-xl font-bold text-[var(--color-ink)]">
          {t(loc, 'handout.plan_title')} — {data.horizonLabel}
        </h1>
        <p className="mt-1 mb-0 text-xs text-[var(--color-muted)]">
          {[data.areaLabel, data.ageBandLabel].filter(Boolean).join(' · ')}
          {data.areaLabel || data.ageBandLabel ? ' · ' : ''}
          {t(loc, 'places.handout_prepared', { date: data.preparedDate })} ·{' '}
          {t(loc, 'places.handout_kb_version')}: {data.kbVersion}
        </p>
        {data.basic && (
          <p className="mt-1.5 mb-0 text-xs text-[var(--color-ink)]">
            {pickFixed(kb, 'basic_plan_notice', loc)}
          </p>
        )}
      </header>

      {data.intro && (
        <ModelText
          value={data.intro}
          kb={kb}
          locale={loc}
          role="professional"
          className="text-xs"
        />
      )}

      {data.steps.length > 0 && (
        <ul className="m-0 list-none space-y-2 p-0">
          {data.steps.map((entry) => (
            <PlanHandoutStepRow key={entry.step.key} entry={entry} kb={kb} locale={loc} />
          ))}
        </ul>
      )}

      {data.foundationSteps.length > 0 && (
        <div className="space-y-2 border-t border-[var(--color-border)] pt-2">
          <h2 className="m-0 text-sm font-bold text-[var(--color-ink)]">
            {t(loc, 'plan.foundations_heading')}
          </h2>
          <p className="m-0 text-xs text-[var(--color-muted)]">
            {pickFixed(kb, 'foundation_notice', loc)}
          </p>
          <ul className="m-0 list-none space-y-2 p-0">
            {data.foundationSteps.map((entry) => (
              <PlanHandoutStepRow key={entry.step.key} entry={entry} kb={kb} locale={loc} />
            ))}
          </ul>
        </div>
      )}

      <footer className="border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-muted)]">
        <p className="m-0">{data.disclaimer}</p>
        <p className="mt-1 mb-0">
          {t(loc, 'places.handout_prepared', { date: data.preparedDate })} ·{' '}
          {t(loc, 'places.handout_kb_version')}: {data.kbVersion}
        </p>
      </footer>
    </section>
  );
};

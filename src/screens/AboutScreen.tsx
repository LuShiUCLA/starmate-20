import React, { useState } from 'react';
import { CheckShieldIcon, CompassIcon, DownloadIcon, RefreshIcon } from '../components/Icons';
import { StarCharacter } from '../components/StarCharacter';
import { t } from '../i18n';
import { buildSessionRecord } from '../shared/sessionRecord';
import {
  HealthResponse,
  KnowledgeBase,
  Locale,
  pickFixed,
  Settings,
  StoredConversation,
} from '../shared/types';

interface AboutScreenProps {
  kb: KnowledgeBase;
  health: HealthResponse;
  locale: Locale;
  settings?: Settings;
  onSettingsChange?: (next: Settings) => void;
  conversation?: StoredConversation;
  onStartFreshSession?: () => void;
  onClearData: () => void;
}

function triggerJsonDownload(content: string, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const AboutScreen: React.FC<AboutScreenProps> = ({
  kb,
  health,
  locale,
  settings = { autoWebSearch: true },
  onSettingsChange = () => undefined,
  conversation,
  onStartFreshSession,
  onClearData,
}) => {
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [sessionDownloaded, setSessionDownloaded] = useState(false);
  const [freshSessionDone, setFreshSessionDone] = useState(false);

  const handleConfirmClear = () => {
    onClearData();
    setConfirmingClear(false);
    setCleared(true);
    setSessionDownloaded(false);
    setFreshSessionDone(false);
  };

  const handleDownloadSession = () => {
    if (!conversation) return;
    const record = buildSessionRecord({
      conversation,
      health,
      now: new Date(),
    });
    const dateStamp = record.exportedAt.slice(0, 10);
    triggerJsonDownload(
      `${JSON.stringify(record, null, 2)}\n`,
      `starmate-session-${dateStamp}.json`,
    );
    setSessionDownloaded(true);
    setFreshSessionDone(false);
  };

  const handleStartFresh = () => {
    onStartFreshSession?.();
    setFreshSessionDone(true);
    setSessionDownloaded(false);
  };

  const hasConversationTurns = (conversation?.messages.length ?? 0) > 0;

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="sm-prose">
          <h1 className="m-0 text-2xl font-extrabold tracking-tight text-[var(--color-ink)] sm:text-3xl">
            {t(locale, 'about.title')}
          </h1>
          <p className="mt-2 mb-0 text-base text-[var(--color-muted)]">
            {t(locale, 'about.subtitle')}
          </p>
        </div>

        <a
          href="#/places"
          className="sm-btn-primary sm-transition inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold no-underline"
        >
          <CompassIcon size={18} />
          <span>{t(locale, 'about.back_to_places')}</span>
        </a>
      </div>

      {/* What StarMate is and is not (fixed text from KB) */}
      <section className="sm-card p-5 sm:p-6">
        <div className="flex items-start gap-3.5">
          <StarCharacter expression="hello" size={44} className="shrink-0" />
          <div className="sm-prose space-y-3">
            <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
              {t(locale, 'about.what_heading')}
            </h2>
            <p className="m-0 text-base text-[var(--color-ink)]">
              {pickFixed(kb, 'what_starmate_is', locale)}
            </p>
            <p className="m-0 text-base text-[var(--color-muted)]">
              {pickFixed(kb, 'who_it_is_for', locale)}
            </p>
          </div>
        </div>
      </section>

      {/* How StarMate checks sources (D3) */}
      <section className="sm-card p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="sm-chip flex h-10 w-10 shrink-0 items-center justify-center bg-[var(--color-confirmed-bg)] text-[var(--color-confirmed-text)]">
            <CheckShieldIcon size={20} />
          </span>
          <div className="sm-prose">
            <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
              {t(locale, 'about.how_checked_heading')}
            </h2>
            <p className="mt-2 mb-0 text-base text-[var(--color-ink)]">
              {t(locale, 'about.how_checked_body')}
            </p>
          </div>
        </div>
      </section>

      {/* Privacy points from KB */}
      <section className="sm-card p-5 sm:p-6">
        <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
          {t(locale, 'about.privacy_heading')}
        </h2>
        <ul className="sm-prose mt-3 mb-0 space-y-2.5 pl-5 text-base text-[var(--color-ink)]">
          <li>{pickFixed(kb, 'privacy_line', locale)}</li>
          <li>{pickFixed(kb, 'privacy_storage', locale)}</li>
          <li>{pickFixed(kb, 'privacy_google', locale)}</li>
        </ul>
      </section>

      {/* Settings (Stage 4 #6, J4a) */}
      <section className="sm-card p-5 sm:p-6">
        <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
          {t(locale, 'about.settings_heading')}
        </h2>

        <div className="mt-4 flex items-start justify-between gap-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-4">
          <div className="sm-prose space-y-1.5">
            <div
              id="sm-auto-web-search-label"
              className="text-base font-semibold text-[var(--color-ink)]"
            >
              {t(locale, 'about.auto_web_search_label')}
            </div>
            <p className="m-0 text-sm text-[var(--color-muted)]">
              {pickFixed(kb, 'search_setting_note', locale)}
            </p>
            <p className="m-0 text-xs text-[var(--color-muted)]">
              {pickFixed(kb, 'privacy_google', locale)}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.autoWebSearch}
            aria-labelledby="sm-auto-web-search-label"
            data-testid="auto-web-search-toggle"
            onClick={() =>
              onSettingsChange({
                ...settings,
                autoWebSearch: !settings.autoWebSearch,
              })
            }
            className={`sm-transition relative inline-flex h-11 w-16 shrink-0 cursor-pointer items-center rounded-full border-2 p-1 ${
              settings.autoWebSearch
                ? 'border-[var(--color-primary)] bg-[var(--color-primary)]'
                : 'border-[var(--color-border)] bg-[var(--color-card)]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-7 w-7 rounded-full transition-transform ${
                settings.autoWebSearch
                  ? 'translate-x-5 bg-white'
                  : 'translate-x-0 bg-[var(--color-muted)]'
              }`}
            />
          </button>
        </div>

        {health.nearbyEnabled === false && (
          <div
            role="note"
            data-testid="about-nearby-disabled-note"
            className="mt-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-4"
          >
            <h3 className="m-0 text-base font-semibold text-[var(--color-ink)]">
              {t(locale, 'about.nearby_disabled_heading')}
            </h3>
            <p className="sm-prose mt-1.5 mb-0 text-sm text-[var(--color-muted)]">
              {t(locale, 'about.nearby_disabled_body')}
            </p>
          </div>
        )}
      </section>

      {/* Session record (for study use) — Stage 8 #5, PRIV-04 */}
      <section className="sm-card p-5 sm:p-6" data-testid="about-session-record">
        <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
          {t(locale, 'about.session_heading')}
        </h2>
        <p className="sm-prose mt-2 mb-0 text-base text-[var(--color-muted)]">
          {t(locale, 'about.session_desc')}
        </p>

        {sessionDownloaded && (
          <div
            role="status"
            data-testid="about-session-downloaded"
            className="mt-4 flex items-center gap-3 rounded-xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-4 py-3 text-sm font-medium text-[var(--color-confirmed-text)]"
          >
            <StarCharacter expression="done" size={32} className="shrink-0" />
            <span>{t(locale, 'about.session_downloaded')}</span>
          </div>
        )}

        {freshSessionDone && (
          <div
            role="status"
            data-testid="about-session-fresh-done"
            className="mt-4 flex items-center gap-3 rounded-xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-4 py-3 text-sm font-medium text-[var(--color-confirmed-text)]"
          >
            <StarCharacter expression="done" size={32} className="shrink-0" />
            <span>{t(locale, 'about.session_fresh_done')}</span>
          </div>
        )}

        {!hasConversationTurns && !freshSessionDone && (
          <p className="mt-3 mb-0 text-sm text-[var(--color-muted)]">
            {t(locale, 'about.session_empty')}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDownloadSession}
            disabled={!conversation}
            data-testid="about-download-session"
            className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50"
          >
            <DownloadIcon size={16} />
            <span>{t(locale, 'about.session_download')}</span>
          </button>

          {onStartFreshSession && (
            <button
              type="button"
              onClick={handleStartFresh}
              data-testid="about-fresh-session"
              className="sm-btn-secondary sm-transition inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
            >
              <RefreshIcon size={16} />
              <span>{t(locale, 'about.session_fresh')}</span>
            </button>
          )}
        </div>
      </section>

      {/* Clear my data (F10, D5, PRIV-03) */}
      <section className="sm-card p-5 sm:p-6">
        <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
          {t(locale, 'about.clear_data_heading')}
        </h2>
        <p className="sm-prose mt-2 mb-0 text-base text-[var(--color-muted)]">
          {t(locale, 'about.clear_data_help')}
        </p>

        {cleared && (
          <div
            role="status"
            className="mt-4 flex items-center gap-3 rounded-xl border border-[var(--color-confirmed-text)] bg-[var(--color-confirmed-bg)] px-4 py-3 text-sm font-medium text-[var(--color-confirmed-text)]"
          >
            <StarCharacter expression="done" size={32} className="shrink-0" />
            <span>{t(locale, 'about.clear_data_done')}</span>
          </div>
        )}

        {!confirmingClear ? (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => {
                setCleared(false);
                setConfirmingClear(true);
              }}
              className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold"
            >
              {t(locale, 'about.clear_data_button')}
            </button>
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] p-4 text-sm text-[var(--color-confirm-needed-text)]">
            <p className="m-0 font-semibold">{t(locale, 'about.clear_data_confirm')}</p>
            <div className="mt-3 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleConfirmClear}
                className="sm-btn-crisis sm-transition cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold"
              >
                {t(locale, 'about.clear_data_confirm_yes')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingClear(false)}
                className="sm-btn-secondary sm-transition cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold"
              >
                {t(locale, 'about.clear_data_cancel')}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Version panel */}
      <section className="sm-card p-5 sm:p-6">
        <h2 className="m-0 text-xl font-bold text-[var(--color-ink)]">
          {t(locale, 'about.version_heading')}
        </h2>
        <dl className="mt-4 mb-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3">
            <dt className="text-xs font-semibold text-[var(--color-muted)]">
              {t(locale, 'about.version_kb')}
            </dt>
            <dd
              data-testid="about-kb-version"
              className="mt-1 ml-0 font-mono text-sm font-bold text-[var(--color-ink)]"
            >
              {health.kbVersion}
            </dd>
          </div>

          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3">
            <dt className="text-xs font-semibold text-[var(--color-muted)]">
              {t(locale, 'about.version_sha')}
            </dt>
            <dd
              data-testid="about-kb-sha12"
              className="mt-1 ml-0 font-mono text-sm font-bold text-[var(--color-ink)]"
            >
              {health.kbSha12}
            </dd>
          </div>

          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3">
            <dt className="text-xs font-semibold text-[var(--color-muted)]">
              {t(locale, 'about.version_chat_model')}
            </dt>
            <dd className="mt-1 ml-0 font-mono text-sm font-bold text-[var(--color-ink)]">
              {health.chatModel}
            </dd>
          </div>

          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3">
            <dt className="text-xs font-semibold text-[var(--color-muted)]">
              {t(locale, 'about.version_verifier_model')}
            </dt>
            <dd className="mt-1 ml-0 font-mono text-sm font-bold text-[var(--color-ink)]">
              {health.verifierModel}
            </dd>
          </div>

          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-3 sm:col-span-2">
            <dt className="text-xs font-semibold text-[var(--color-muted)]">
              {t(locale, 'about.version_app')}
            </dt>
            <dd className="mt-1 ml-0 font-mono text-sm font-bold text-[var(--color-ink)]">
              {health.appVersion}
            </dd>
          </div>
        </dl>
        <p className="sm-prose mt-4 mb-0 text-xs text-[var(--color-muted)]">
          {t(locale, 'about.translation_draft_note')}
        </p>
        <div className="mt-3 border-t border-[var(--color-border)]/30 pt-3">
          <a
            href="#/selfcheck"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[var(--color-primary)] underline underline-offset-2"
          >
            <CheckShieldIcon size={16} />
            <span>{t(locale, 'nav.selfcheck')}</span>
          </a>
        </div>
      </section>
    </div>
  );
};

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LOCALE_LABELS, t } from '../i18n';
import { LOCALES, Locale, Role } from '../shared/types';
import {
  CalendarIcon,
  ClipboardListIcon,
  CompassIcon,
  InfoIcon,
  ListChecksIcon,
  MessageIcon,
} from './Icons';
import { StarCharacter } from './StarCharacter';

export type AppRoute = 'chat' | 'plan' | 'calendar' | 'places' | 'about' | 'selfcheck';

interface RoleSlidingSwitchProps {
  locale: Locale;
  role: Role;
  onRoleChange: (role: Role) => void;
  className?: string;
}

const RoleSlidingSwitch: React.FC<RoleSlidingSwitchProps> = ({
  locale,
  role,
  onRoleChange,
  className = '',
}) => {
  const groupRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const caregiverRef = useRef<HTMLButtonElement>(null);
  const professionalRef = useRef<HTMLButtonElement>(null);
  const hasMeasuredRef = useRef(false);
  const prevRoleRef = useRef<Role>(role);
  const [isMeasured, setIsMeasured] = useState(false);

  const updatePill = useCallback((targetRole: Role, animate: boolean) => {
    const group = groupRef.current;
    const pill = pillRef.current;
    const activeBtn = targetRole === 'professional' ? professionalRef.current : caregiverRef.current;
    if (!group || !pill || !activeBtn) return;

    const btnRect = activeBtn.getBoundingClientRect();
    if (btnRect.width === 0) return;

    const groupRect = group.getBoundingClientRect();
    const offsetX = btnRect.left - groupRect.left - group.clientLeft;

    if (!animate || !hasMeasuredRef.current) {
      pill.style.transitionDuration = '0ms';
      pill.style.transform = `translate3d(${offsetX}px, 0, 0)`;
      pill.style.width = `${btnRect.width}px`;
      void pill.offsetWidth;
      pill.style.transitionDuration = '';
    } else {
      pill.style.transform = `translate3d(${offsetX}px, 0, 0)`;
      pill.style.width = `${btnRect.width}px`;
    }

    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      setIsMeasured(true);
    }
  }, []);

  useLayoutEffect(() => {
    const roleChanged = prevRoleRef.current !== role;
    prevRoleRef.current = role;
    updatePill(role, roleChanged);
  }, [role, locale, updatePill]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;

    const sync = () => {
      const btn = role === 'professional' ? professionalRef.current : caregiverRef.current;
      if (!btn || btn.getBoundingClientRect().width === 0) {
        hasMeasuredRef.current = false;
        return;
      }
      updatePill(role, false);
    };

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (observer) {
      observer.observe(group);
      if (caregiverRef.current) observer.observe(caregiverRef.current);
      if (professionalRef.current) observer.observe(professionalRef.current);
    }
    window.addEventListener('resize', sync);

    let active = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (active) sync();
      });
    }

    return () => {
      active = false;
      observer?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [role, locale, updatePill]);

  const selectRole = (nextRole: Role, moveFocus = false) => {
    if (nextRole !== role) {
      onRoleChange(nextRole);
    }
    if (moveFocus) {
      if (nextRole === 'caregiver') {
        caregiverRef.current?.focus();
      } else {
        professionalRef.current?.focus();
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'Home') {
      e.preventDefault();
      selectRole('caregiver', true);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'End') {
      e.preventDefault();
      selectRole('professional', true);
    }
  };

  const isProfessional = role === 'professional';

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label={t(locale, 'header.view_label')}
      onKeyDown={handleKeyDown}
      data-testid="role-sliding-switch"
      className={`relative items-center rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] p-0.5 ${className}`}
    >
      {/* Inner radius = outer rounded-xl (12px) - border (1px) - p-0.5 padding (2px) = 9px */}
      <span
        ref={pillRef}
        aria-hidden="true"
        className={`sm-transition pointer-events-none absolute bottom-0.5 left-0 top-0.5 rounded-[9px] bg-[var(--color-primary)] transition-[transform,width] duration-200 ease-out will-change-[transform,width] ${
          isMeasured ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <button
        ref={caregiverRef}
        type="button"
        role="radio"
        aria-checked={!isProfessional}
        tabIndex={!isProfessional ? 0 : -1}
        onClick={() => selectRole('caregiver')}
        className={`sm-transition relative z-10 inline-flex flex-auto min-h-[44px] cursor-pointer items-center justify-center rounded-[9px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
          !isProfessional
            ? isMeasured
              ? 'text-[var(--color-card)]'
              : 'bg-[var(--color-primary)] text-[var(--color-card)]'
            : 'text-[var(--color-ink)] hover:text-[var(--color-primary)]'
        }`}
      >
        {t(locale, 'header.role_caregiver')}
      </button>
      <button
        ref={professionalRef}
        type="button"
        role="radio"
        aria-checked={isProfessional}
        tabIndex={isProfessional ? 0 : -1}
        onClick={() => selectRole('professional')}
        className={`sm-transition relative z-10 inline-flex flex-auto min-h-[44px] cursor-pointer items-center justify-center rounded-[9px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
          isProfessional
            ? isMeasured
              ? 'text-[var(--color-card)]'
              : 'bg-[var(--color-primary)] text-[var(--color-card)]'
            : 'text-[var(--color-ink)] hover:text-[var(--color-primary)]'
        }`}
      >
        {t(locale, 'header.role_professional')}
      </button>
    </div>
  );
};

interface LayoutProps {
  route: AppRoute;
  locale: Locale;
  role: Role;
  onLocaleChange: (locale: Locale) => void;
  onRoleChange: (role: Role) => void;
  corruptNotice: boolean;
  onDismissCorruptNotice: () => void;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({
  route,
  locale,
  role,
  onLocaleChange,
  onRoleChange,
  corruptNotice,
  onDismissCorruptNotice,
  children,
}) => {
  const primaryNavItems: { id: AppRoute; href: string; label: string; icon: React.ReactNode }[] = [
    {
      id: 'chat',
      href: '#/chat',
      label: t(locale, 'nav.chat'),
      icon: <MessageIcon size={20} />,
    },
    {
      id: 'plan',
      href: '#/plan',
      label: t(locale, 'nav.plan'),
      icon: <ClipboardListIcon size={20} />,
    },
    {
      id: 'calendar',
      href: '#/calendar',
      label: t(locale, 'nav.calendar'),
      icon: <CalendarIcon size={20} />,
    },
    {
      id: 'places',
      href: '#/places',
      label: t(locale, 'nav.places'),
      icon: <CompassIcon size={20} />,
    },
  ];

  const desktopNavItems: { id: AppRoute; href: string; label: string; icon: React.ReactNode }[] = [
    ...primaryNavItems,
    {
      id: 'about',
      href: '#/about',
      label: t(locale, 'nav.about'),
      icon: <InfoIcon size={20} />,
    },
    {
      id: 'selfcheck',
      href: '#/selfcheck',
      label: t(locale, 'nav.selfcheck'),
      icon: <ListChecksIcon size={20} />,
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--color-page)] text-[var(--color-ink)] pb-20 sm:pb-8">
      <a
        href="#main-content"
        className="sm-sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[var(--color-card)] focus:px-4 focus:py-2 focus:text-[var(--color-ink)]"
      >
        {t(locale, 'header.skip_to_content')}
      </a>

      <header
        data-testid="app-header"
        className="no-print border-b border-[var(--color-border)] bg-[var(--color-card)]"
      >
        <div className="mx-auto max-w-7xl px-3 py-2 sm:px-5 sm:py-2.5">
          <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
            {/* Row 1: Brand + controls (compact on 360px and 780px; single row with nav on xl) */}
            <div className="flex items-center justify-between gap-2">
              <a
                href="#/chat"
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 text-[var(--color-ink)] no-underline sm:gap-2"
              >
                <StarCharacter expression="hello" size={32} className="shrink-0 sm:h-9 sm:w-9" />
                <div className="leading-tight">
                  <div className="text-sm font-extrabold tracking-tight text-[var(--color-ink)] whitespace-nowrap sm:text-base">
                    StarMate 星伴
                  </div>
                  <div className="hidden text-xs text-[var(--color-muted)] 2xl:block">
                    {t(locale, 'app.tagline')}
                  </div>
                </div>
              </a>

              {/* Compact right controls: About (mobile), Language, Role toggle (sm+) */}
              <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                <a
                  href="#/about"
                  aria-current={route === 'about' ? 'page' : undefined}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap no-underline sm:hidden ${
                    route === 'about'
                      ? 'border-[var(--color-primary)] bg-[var(--color-starmate-bubble)] text-[var(--color-primary)]'
                      : 'border-[var(--color-border)] bg-[var(--color-page)] text-[var(--color-ink)]'
                  }`}
                >
                  <InfoIcon size={15} />
                  <span>{t(locale, 'nav.about')}</span>
                </a>

                <label htmlFor="sm-locale-select" className="sm-sr-only">
                  {t(locale, 'header.language_label')}
                </label>
                <select
                  id="sm-locale-select"
                  value={locale}
                  onChange={(e) => onLocaleChange(e.target.value as Locale)}
                  aria-label={t(locale, 'header.language_label')}
                  className="min-h-[44px] max-w-[104px] rounded-xl border border-[var(--color-border)] bg-[var(--color-page)] px-2 py-1.5 text-xs font-semibold text-[var(--color-ink)] sm:max-w-none sm:text-sm"
                >
                  {LOCALES.map((loc) => (
                    <option key={loc} value={loc}>
                      {LOCALE_LABELS[loc]}
                    </option>
                  ))}
                </select>

                {/* Role sliding switch on sm+ sits inline on Row 1 to avoid wrapping onto a 3rd row */}
                <RoleSlidingSwitch
                  locale={locale}
                  role={role}
                  onRoleChange={onRoleChange}
                  className="hidden sm:inline-flex"
                />
              </div>
            </div>

            {/* Row 2 (mobile only): Role sliding switch full-width */}
            <RoleSlidingSwitch
              locale={locale}
              role={role}
              onRoleChange={onRoleChange}
              className="flex w-full sm:hidden"
            />

            {/* Desktop & tablet navigation: single clean row on sm..lg, inline on xl */}
            <nav
              aria-label={t(locale, 'nav.main_label')}
              className="hidden sm:flex flex-wrap items-center gap-1 xl:order-none"
            >
              {desktopNavItems.map((item) => {
                const active = route === item.id;
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={`sm-transition inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-semibold whitespace-nowrap no-underline ${
                      active
                        ? 'bg-[var(--color-starmate-bubble)] text-[var(--color-primary)] border border-[var(--color-primary)]'
                        : 'text-[var(--color-ink)] border border-transparent hover:bg-[var(--color-page)]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </a>
                );
              })}
            </nav>
          </div>
        </div>
      </header>

      {corruptNotice && (
        <div
          role="status"
          className="no-print mx-auto mt-4 max-w-6xl px-4 sm:px-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-confirm-needed-text)] bg-[var(--color-confirm-needed-bg)] px-4 py-3 text-sm text-[var(--color-confirm-needed-text)]">
            <span>{t(locale, 'storage.corrupt_notice')}</span>
            <button
              type="button"
              onClick={onDismissCorruptNotice}
              className="sm-btn-secondary rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer"
            >
              {t(locale, 'storage.dismiss')}
            </button>
          </div>
        </div>
      )}

      <main id="main-content" className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>

      {/* Mobile bottom navigation: four items per Section I5 (Ask, Plan, Calendar, Places) */}
      <nav
        aria-label={t(locale, 'nav.main_label')}
        className="no-print fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--color-border)] bg-[var(--color-card)] sm:hidden"
      >
        <ul className="m-0 grid grid-cols-4 p-0 list-none">
          {primaryNavItems.map((item) => {
            const active = route === item.id;
            return (
              <li key={item.id}>
                <a
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1.5 py-1.5 text-xs font-semibold no-underline ${
                    active
                      ? 'bg-[var(--color-starmate-bubble)] text-[var(--color-primary)]'
                      : 'text-[var(--color-ink)]'
                  }`}
                >
                  {item.icon}
                  <span className="truncate max-w-full">{item.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
};

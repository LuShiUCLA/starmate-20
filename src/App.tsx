import React, { useCallback, useEffect, useState } from 'react';
import { CalendarProvider, useCalendar } from './client/CalendarContext';
import {
  clearAllUserData,
  createEmptyConversation,
  defaultProfile,
  defaultSettings,
  loadCalendar,
  loadConversation,
  loadPlans,
  loadProfile,
  loadSettings,
  saveCalendar,
  saveConversation,
  savePlans,
  saveProfile,
  saveSettings,
} from './client/storage';
import { TranslationProvider, useTranslations } from './client/TranslationContext';
import { AddToCalendarModal } from './components/calendar/AddToCalendarModal';
import { AppRoute, Layout } from './components/Layout';
import { StarCharacter } from './components/StarCharacter';
import { t } from './i18n';
import { AboutScreen } from './screens/AboutScreen';
import { CalendarScreen } from './screens/CalendarScreen';
import { ChatScreen } from './screens/ChatScreen';
import { PlacesScreen } from './screens/PlacesScreen';
import { PlanScreen } from './screens/PlanScreen';
import { SelfCheckScreen } from './screens/SelfCheckScreen';
import { deleteCalendarItem, upsertCalendarItem } from './shared/calendar';
import { parsePlacesHashParams } from './shared/map';
import { deleteSavedPlan, upsertSavedPlan } from './shared/plan';
import {
  CalendarItem,
  HealthResponse,
  HealthResponseSchema,
  KnowledgeBase,
  KnowledgeBaseSchema,
  Locale,
  Plan,
  Profile,
  Role,
  SelectablePillar,
  SelectablePillarSchema,
  Settings,
  StoredConversation,
} from './shared/types';

interface ParsedLocation {
  route: AppRoute;
  planPillars: SelectablePillar[] | null;
  calendarItemId: string | null;
  placesFocus: string | null;
  placesLoc: number | null;
  placesResources: string[] | null;
}

const EMPTY_PLACES = {
  placesFocus: null,
  placesLoc: null,
  placesResources: null,
} as const;

function parseHashLocation(): ParsedLocation {
  if (typeof window === 'undefined') {
    return { route: 'chat', planPillars: null, calendarItemId: null, ...EMPTY_PLACES };
  }
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const path = pathPart ?? '';

  if (path === 'plan') {
    let planPillars: SelectablePillar[] | null = null;
    if (queryPart) {
      const params = new URLSearchParams(queryPart);
      const rawPillars = params.get('pillars');
      if (rawPillars) {
        const valid = rawPillars
          .split(',')
          .map((s) => s.trim())
          .filter((s): s is SelectablePillar => SelectablePillarSchema.safeParse(s).success);
        if (valid.length > 0) {
          planPillars = Array.from(new Set(valid));
        }
      }
    }
    return { route: 'plan', planPillars, calendarItemId: null, ...EMPTY_PLACES };
  }
  if (path === 'calendar') {
    let calendarItemId: string | null = null;
    if (queryPart) {
      const params = new URLSearchParams(queryPart);
      const itemParam = params.get('item');
      if (itemParam && itemParam.trim().length > 0) {
        calendarItemId = itemParam.trim();
      }
    }
    return { route: 'calendar', planPillars: null, calendarItemId, ...EMPTY_PLACES };
  }
  if (path === 'places') {
    const parsed = parsePlacesHashParams(queryPart);
    return {
      route: 'places',
      planPillars: null,
      calendarItemId: null,
      placesFocus: parsed.focus,
      placesLoc: parsed.loc,
      placesResources: parsed.resources,
    };
  }
  if (path === 'about') {
    return { route: 'about', planPillars: null, calendarItemId: null, ...EMPTY_PLACES };
  }
  if (path === 'selfcheck') {
    return { route: 'selfcheck', planPillars: null, calendarItemId: null, ...EMPTY_PLACES };
  }
  return { route: 'chat', planPillars: null, calendarItemId: null, ...EMPTY_PLACES };
}

interface AppShellProps {
  profile: Profile;
  onProfileChange: (next: Profile) => void;
  settings: Settings;
  onSettingsChange: (next: Settings) => void;
  conversation: StoredConversation;
  onConversationChange: (next: StoredConversation) => void;
  plans: readonly Plan[];
  onSavePlan: (plan: Plan) => void;
  onUpdatePlan: (plan: Plan) => void;
  onDeletePlan: (planId: string) => void;
  planPillars: SelectablePillar[] | null;
  calendarItemId: string | null;
  placesFocus: string | null;
  placesLoc: number | null;
  placesResources: string[] | null;
  corruptNotice: boolean;
  onDismissCorruptNotice: () => void;
  onStartFreshSession: () => void;
  onClearAllData: () => void;
  route: AppRoute;
  loading: boolean;
  loadError: boolean;
  rawKb: unknown;
  kb: KnowledgeBase | null;
  health: HealthResponse | null;
  onRetryLoad: () => void;
}

const AppShell: React.FC<AppShellProps> = ({
  profile,
  onProfileChange,
  settings,
  onSettingsChange,
  conversation,
  onConversationChange,
  plans,
  onSavePlan,
  onUpdatePlan,
  onDeletePlan,
  planPillars,
  calendarItemId,
  placesFocus,
  placesLoc,
  placesResources,
  corruptNotice,
  onDismissCorruptNotice,
  onStartFreshSession,
  onClearAllData,
  route,
  loading,
  loadError,
  rawKb,
  kb,
  health,
  onRetryLoad,
}) => {
  const { clearTranslationCache } = useTranslations();
  const { modalRequest, closeAddModal, upsertItem, openItemOnCalendar } = useCalendar();

  const handleLocaleChange = (locale: Locale) => {
    const next = { ...profile, locale };
    saveProfile(next);
    onProfileChange(next);
  };

  const handleRoleChange = (role: Role) => {
    const next = { ...profile, role };
    saveProfile(next);
    onProfileChange(next);
  };

  const handleClearData = () => {
    clearTranslationCache();
    onClearAllData();
  };

  return (
    <Layout
      route={route}
      locale={profile.locale}
      role={profile.role}
      onLocaleChange={handleLocaleChange}
      onRoleChange={handleRoleChange}
      corruptNotice={corruptNotice}
      onDismissCorruptNotice={onDismissCorruptNotice}
    >
      {loading && (
        <div className="space-y-5" aria-busy="true">
          <div className="sm-card flex items-center gap-4 p-6">
            <StarCharacter expression="thinking" size={52} className="shrink-0" />
            <div>
              <h1 className="m-0 text-xl font-bold text-[var(--color-ink)]">
                {t(profile.locale, 'loading.title')}
              </h1>
              <p className="mt-1 mb-0 text-sm text-[var(--color-muted)]">
                {t(profile.locale, 'loading.message')}
              </p>
            </div>
          </div>
          <div className="sm-card h-32 p-5" aria-hidden="true">
            <div className="h-4 w-40 rounded-lg bg-[var(--color-starmate-bubble)]" />
            <div className="mt-3 h-4 w-full max-w-md rounded-lg bg-[var(--color-page)]" />
            <div className="mt-2 h-4 w-3/4 max-w-sm rounded-lg bg-[var(--color-page)]" />
          </div>
          <div className="sm-card h-32 p-5" aria-hidden="true">
            <div className="h-4 w-48 rounded-lg bg-[var(--color-starmate-bubble)]" />
            <div className="mt-3 h-4 w-full max-w-lg rounded-lg bg-[var(--color-page)]" />
            <div className="mt-2 h-4 w-2/3 max-w-sm rounded-lg bg-[var(--color-page)]" />
          </div>
        </div>
      )}

      {!loading && (loadError || !kb || !health) && (
        <div className="sm-card mx-auto max-w-xl p-6 text-center">
          <div className="flex justify-center">
            <StarCharacter expression="hello" size={56} />
          </div>
          <h1 className="mt-4 mb-0 text-xl font-bold text-[var(--color-ink)]">
            {t(profile.locale, 'error.kb_title')}
          </h1>
          <p className="sm-prose mx-auto mt-2 mb-0 text-base text-[var(--color-muted)]">
            {t(profile.locale, 'error.kb_message')}
          </p>
          <button
            type="button"
            onClick={onRetryLoad}
            className="sm-btn-primary sm-transition mt-5 cursor-pointer rounded-xl px-5 py-2.5 text-sm font-semibold"
          >
            {t(profile.locale, 'error.retry')}
          </button>
        </div>
      )}

      {!loading && !loadError && kb && health && (
        <>
          {route === 'chat' && (
            <ChatScreen
              kb={kb}
              profile={profile}
              autoWebSearch={settings.autoWebSearch}
              nearbyEnabled={health.nearbyEnabled !== false}
              conversation={conversation}
              onConversationChange={onConversationChange}
              onProfileChange={(next) => {
                saveProfile(next);
                onProfileChange(next);
              }}
            />
          )}
          {route === 'plan' && (
            <PlanScreen
              kb={kb}
              locale={profile.locale}
              role={profile.role}
              profile={profile}
              plans={plans}
              initialPillars={planPillars}
              onUpdateProfile={(next) => {
                saveProfile(next);
                onProfileChange(next);
              }}
              onSavePlan={onSavePlan}
              onUpdatePlan={onUpdatePlan}
              onDeletePlan={onDeletePlan}
            />
          )}
          {route === 'calendar' && (
            <CalendarScreen
              kb={kb}
              locale={profile.locale}
              role={profile.role}
              plans={plans}
              initialItemId={calendarItemId}
            />
          )}
          {route === 'places' && (
            <PlacesScreen
              kb={kb}
              locale={profile.locale}
              role={profile.role}
              focusResourceId={placesFocus}
              focusLocationIndex={placesLoc}
              filterResourceIds={placesResources}
              profileArea={profile.area}
              nearbyEnabled={health.nearbyEnabled !== false}
            />
          )}
          {route === 'about' && (
            <AboutScreen
              kb={kb}
              health={health}
              locale={profile.locale}
              settings={settings}
              onSettingsChange={(next) => {
                saveSettings(next);
                onSettingsChange(next);
              }}
              conversation={conversation}
              onStartFreshSession={onStartFreshSession}
              onClearData={handleClearData}
            />
          )}
          {route === 'selfcheck' && (
            <SelfCheckScreen rawKb={rawKb} kb={kb} locale={profile.locale} />
          )}

          {modalRequest && (
            <AddToCalendarModal
              request={modalRequest}
              kb={kb}
              locale={profile.locale}
              onSave={upsertItem}
              onOpenOnCalendar={openItemOnCalendar}
              onClose={closeAddModal}
            />
          )}
        </>
      )}
    </Layout>
  );
};

export default function App() {
  const [initialProfile] = useState(() => loadProfile());
  const [initialSettings] = useState(() => loadSettings());
  const [initialConv] = useState(() => loadConversation());
  const [initialPlans] = useState(() => loadPlans());
  const [initialCalendar] = useState(() => loadCalendar());
  const [profile, setProfile] = useState<Profile>(initialProfile.profile);
  const [settings, setSettings] = useState<Settings>(initialSettings.settings);
  const [conversation, setConversation] = useState<StoredConversation>(initialConv.conversation);
  const [plans, setPlans] = useState<Plan[]>(initialPlans.plans);
  const [calendarItems, setCalendarItems] = useState<CalendarItem[]>(initialCalendar.items);
  const [corruptNotice, setCorruptNotice] = useState<boolean>(
    initialProfile.corrupted ||
      initialSettings.corrupted ||
      initialConv.corrupted ||
      initialPlans.corrupted ||
      initialCalendar.corrupted,
  );
  const [locationState, setLocationState] = useState<ParsedLocation>(() => parseHashLocation());

  const [rawKb, setRawKb] = useState<unknown>(null);
  const [kb, setKb] = useState<KnowledgeBase | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const loadAppData = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [kbRes, healthRes] = await Promise.all([
        fetch('/api/kb'),
        fetch('/api/health'),
      ]);
      if (!kbRes.ok || !healthRes.ok) {
        throw new Error('Request failed');
      }
      const [kbJson, healthJson] = await Promise.all([kbRes.json(), healthRes.json()]);
      const parsedKb = KnowledgeBaseSchema.parse(kbJson);
      const parsedHealth = HealthResponseSchema.parse(healthJson);
      setRawKb(kbJson);
      setKb(parsedKb);
      setHealth(parsedHealth);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAppData();
  }, [loadAppData]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = profile.locale;
    }
  }, [profile.locale]);

  useEffect(() => {
    const onHashChange = () => {
      setLocationState(parseHashLocation());
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('hashchange', onHashChange);
    if (!window.location.hash) {
      window.location.hash = '#/chat';
    }
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handleSavePlan = useCallback((plan: Plan) => {
    setPlans((prev) => {
      const next = upsertSavedPlan(prev, plan);
      savePlans(next);
      return next;
    });
  }, []);

  const handleUpdatePlan = useCallback((plan: Plan) => {
    setPlans((prev) => {
      const next = upsertSavedPlan(prev, plan);
      savePlans(next);
      return next;
    });
  }, []);

  const handleDeletePlan = useCallback((planId: string) => {
    setPlans((prev) => {
      const next = deleteSavedPlan(prev, planId);
      savePlans(next);
      return next;
    });
  }, []);

  const handleUpsertCalendarItem = useCallback((item: CalendarItem) => {
    setCalendarItems((prev) => {
      const next = upsertCalendarItem(prev, item);
      saveCalendar(next);
      return next;
    });
  }, []);

  const handleDeleteCalendarItem = useCallback((id: string) => {
    setCalendarItems((prev) => {
      const next = deleteCalendarItem(prev, id);
      saveCalendar(next);
      return next;
    });
  }, []);

  const handleStartFreshSession = useCallback(() => {
    const freshConv = createEmptyConversation();
    setConversation(freshConv);
    saveConversation(freshConv);
  }, []);

  const handleClearAllData = useCallback(() => {
    clearAllUserData();
    const freshProfile = defaultProfile(profile.locale);
    const freshSettings = defaultSettings();
    const freshConv = createEmptyConversation();
    setProfile(freshProfile);
    setSettings(freshSettings);
    setConversation(freshConv);
    setPlans([]);
    setCalendarItems([]);
    setCorruptNotice(false);
  }, [profile.locale]);

  return (
    <TranslationProvider
      kbSha256={health?.kbSha256 ?? ''}
      onCorruptStorage={() => setCorruptNotice(true)}
    >
      <CalendarProvider
        items={calendarItems}
        kb={kb}
        locale={profile.locale}
        onUpsertItem={handleUpsertCalendarItem}
        onDeleteItem={handleDeleteCalendarItem}
      >
        <AppShell
          profile={profile}
          onProfileChange={setProfile}
          settings={settings}
          onSettingsChange={setSettings}
          conversation={conversation}
          onConversationChange={setConversation}
          plans={plans}
          onSavePlan={handleSavePlan}
          onUpdatePlan={handleUpdatePlan}
          onDeletePlan={handleDeletePlan}
          planPillars={locationState.planPillars}
          calendarItemId={locationState.calendarItemId}
          placesFocus={locationState.placesFocus}
          placesLoc={locationState.placesLoc}
          placesResources={locationState.placesResources}
          corruptNotice={corruptNotice}
          onDismissCorruptNotice={() => setCorruptNotice(false)}
          onStartFreshSession={handleStartFreshSession}
          onClearAllData={handleClearAllData}
          route={locationState.route}
          loading={loading}
          loadError={loadError}
          rawKb={rawKb}
          kb={kb}
          health={health}
          onRetryLoad={loadAppData}
        />
      </CalendarProvider>
    </TranslationProvider>
  );
}

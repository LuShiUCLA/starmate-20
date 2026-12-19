import { detectBrowserLocale } from '../shared/kbUtils';
import {
  CalendarItem,
  Locale,
  Plan,
  Profile,
  ProfileSchema,
  Settings,
  SettingsSchema,
  StoredCalendarSchema,
  StoredConversation,
  StoredConversationSchema,
  StoredPlansSchema,
  StoredTranslations,
  StoredTranslationsSchema,
} from '../shared/types';

export const STORAGE_KEYS = {
  profile: 'starmate.v1.profile',
  settings: 'starmate.v1.settings',
  conversation: 'starmate.v1.conversation',
  plans: 'starmate.v1.plans',
  calendar: 'starmate.v1.calendar',
  translated: 'starmate.v1.translated',
} as const;

export const STORAGE_PREFIX = 'starmate.';

export function defaultProfile(locale?: Locale): Profile {
  const browserLangs =
    typeof navigator !== 'undefined'
      ? navigator.languages && navigator.languages.length > 0
        ? navigator.languages
        : [navigator.language]
      : ['en'];
  return {
    locale: locale ?? detectBrowserLocale(browserLangs),
    role: 'caregiver',
    area: null,
    ageBand: null,
    inSchool: null,
  };
}

export function createEmptyConversation(): StoredConversation {
  const randomSuffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return {
    id: `conv_${Date.now()}_${randomSuffix}`,
    pinnedCrisisRoute: null,
    privacyReminderShown: false,
    googleNoticeShown: false,
    messages: [],
  };
}

export interface LoadProfileResult {
  profile: Profile;
  corrupted: boolean;
}

export function loadProfile(): LoadProfileResult {
  const fallback = defaultProfile();
  if (typeof window === 'undefined' || !window.localStorage) {
    return { profile: fallback, corrupted: false };
  }
  const raw = window.localStorage.getItem(STORAGE_KEYS.profile);
  if (raw === null) {
    return { profile: fallback, corrupted: false };
  }
  try {
    const parsed = ProfileSchema.parse(JSON.parse(raw));
    return { profile: parsed, corrupted: false };
  } catch {
    try {
      window.localStorage.setItem(`${STORAGE_KEYS.profile}.corrupt`, raw);
      window.localStorage.removeItem(STORAGE_KEYS.profile);
    } catch {
      // Ignore storage quota/security errors during recovery
    }
    return { profile: fallback, corrupted: true };
  }
}

export function saveProfile(profile: Profile): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export interface LoadConversationResult {
  conversation: StoredConversation;
  corrupted: boolean;
}

export function loadConversation(): LoadConversationResult {
  const fallback = createEmptyConversation();
  if (typeof window === 'undefined' || !window.localStorage) {
    return { conversation: fallback, corrupted: false };
  }
  const raw = window.localStorage.getItem(STORAGE_KEYS.conversation);
  if (raw === null) {
    return { conversation: fallback, corrupted: false };
  }
  try {
    const parsed = StoredConversationSchema.parse(JSON.parse(raw));
    return { conversation: parsed, corrupted: false };
  } catch {
    try {
      window.localStorage.setItem(`${STORAGE_KEYS.conversation}.corrupt`, raw);
      window.localStorage.removeItem(STORAGE_KEYS.conversation);
    } catch {
      // Ignore storage errors during recovery
    }
    return { conversation: fallback, corrupted: true };
  }
}

export function saveConversation(conversation: StoredConversation): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.conversation, JSON.stringify(conversation));
  } catch {
    // Ignore storage quota errors
  }
}

export interface LoadPlansResult {
  plans: Plan[];
  corrupted: boolean;
}

export function loadPlans(): LoadPlansResult {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { plans: [], corrupted: false };
  }
  const raw = window.localStorage.getItem(STORAGE_KEYS.plans);
  if (raw === null) {
    return { plans: [], corrupted: false };
  }
  try {
    const parsed = StoredPlansSchema.parse(JSON.parse(raw));
    return { plans: parsed.plans, corrupted: false };
  } catch {
    try {
      window.localStorage.setItem(`${STORAGE_KEYS.plans}.corrupt`, raw);
      window.localStorage.removeItem(STORAGE_KEYS.plans);
    } catch {
      // Ignore storage errors during recovery
    }
    return { plans: [], corrupted: true };
  }
}

export function savePlans(plans: readonly Plan[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const capped = StoredPlansSchema.parse({ plans: plans.slice(0, 5) });
    window.localStorage.setItem(STORAGE_KEYS.plans, JSON.stringify(capped));
  } catch {
    // Ignore storage quota errors
  }
}

export interface LoadCalendarResult {
  items: CalendarItem[];
  corrupted: boolean;
}

export function loadCalendar(): LoadCalendarResult {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { items: [], corrupted: false };
  }
  const raw = window.localStorage.getItem(STORAGE_KEYS.calendar);
  if (raw === null) {
    return { items: [], corrupted: false };
  }
  try {
    const parsed = StoredCalendarSchema.parse(JSON.parse(raw));
    return { items: parsed.items, corrupted: false };
  } catch {
    try {
      window.localStorage.setItem(`${STORAGE_KEYS.calendar}.corrupt`, raw);
      window.localStorage.removeItem(STORAGE_KEYS.calendar);
    } catch {
      // Ignore storage errors during recovery
    }
    return { items: [], corrupted: true };
  }
}

export function saveCalendar(items: readonly CalendarItem[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const validated = StoredCalendarSchema.parse({ items: [...items] });
    window.localStorage.setItem(STORAGE_KEYS.calendar, JSON.stringify(validated));
  } catch {
    // Ignore storage quota errors
  }
}

export interface LoadTranslationsResult {
  store: StoredTranslations;
  corrupted: boolean;
}

export function loadStoredTranslations(): LoadTranslationsResult {
  const fallback: StoredTranslations = { buckets: {} };
  if (typeof window === 'undefined' || !window.localStorage) {
    return { store: fallback, corrupted: false };
  }
  const raw = window.localStorage.getItem(STORAGE_KEYS.translated);
  if (raw === null) {
    return { store: fallback, corrupted: false };
  }
  try {
    const parsed = StoredTranslationsSchema.parse(JSON.parse(raw));
    return { store: parsed, corrupted: false };
  } catch {
    try {
      window.localStorage.setItem(`${STORAGE_KEYS.translated}.corrupt`, raw);
      window.localStorage.removeItem(STORAGE_KEYS.translated);
    } catch {
      // Ignore storage errors during recovery
    }
    return { store: fallback, corrupted: true };
  }
}

export function saveStoredTranslations(store: StoredTranslations): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.translated, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

export function defaultSettings(): Settings {
  return { autoWebSearch: true };
}

export interface LoadSettingsResult {
  settings: Settings;
  corrupted: boolean;
}

export function loadSettings(): LoadSettingsResult {
  const fallback = defaultSettings();
  if (typeof window === 'undefined' || !window.localStorage) {
    return { settings: fallback, corrupted: false };
  }
  const raw = window.localStorage.getItem(STORAGE_KEYS.settings);
  if (raw === null) {
    return { settings: fallback, corrupted: false };
  }
  try {
    const parsed = SettingsSchema.parse(JSON.parse(raw));
    return { settings: parsed, corrupted: false };
  } catch {
    try {
      window.localStorage.setItem(`${STORAGE_KEYS.settings}.corrupt`, raw);
      window.localStorage.removeItem(STORAGE_KEYS.settings);
    } catch {
      // Ignore storage errors during recovery
    }
    return { settings: fallback, corrupted: true };
  }
}

export function saveSettings(settings: Settings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAllUserData(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const toRemove: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    if (key && key.startsWith(STORAGE_PREFIX)) {
      toRemove.push(key);
    }
  }
  for (const key of toRemove) {
    window.localStorage.removeItem(key);
  }
}


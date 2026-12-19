import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { loadStoredTranslations, saveStoredTranslations } from './storage';
import {
  Locale,
  NonEnglishLocale,
  SourceRef,
  StoredTranslations,
  TranslatedEntry,
  TranslateResponseSchema,
} from '../shared/types';

export interface TranslationContextValue {
  getTranslation: (ref: SourceRef, locale: Locale) => TranslatedEntry | null;
  isTranslating: (ref: SourceRef, locale: Locale) => boolean;
  requestTranslationsNow: (refs: readonly SourceRef[], locale: Locale) => Promise<void>;
  queueTranslation: (ref: SourceRef, locale: Locale) => void;
  clearTranslationCache: () => void;
}

const noopContext: TranslationContextValue = {
  getTranslation: () => null,
  isTranslating: () => false,
  requestTranslationsNow: async () => {},
  queueTranslation: () => {},
  clearTranslationCache: () => {},
};

const TranslationContext = createContext<TranslationContextValue>(noopContext);

function bucketKey(kbSha256: string, locale: NonEnglishLocale): string {
  return `${kbSha256}:${locale}`;
}

export interface TranslationProviderProps {
  kbSha256: string;
  initialStore?: StoredTranslations;
  onCorruptStorage?: () => void;
  children?: React.ReactNode;
}

export const TranslationProvider: React.FC<TranslationProviderProps> = ({
  kbSha256,
  initialStore,
  onCorruptStorage,
  children,
}) => {
  const [store, setStore] = useState<StoredTranslations>(() => {
    if (initialStore) return initialStore;
    const loaded = loadStoredTranslations();
    if (loaded.corrupted) {
      queueMicrotask(() => onCorruptStorage?.());
    }
    return loaded.store;
  });

  const storeRef = useRef(store);
  storeRef.current = store;

  const [inFlightKeys, setInFlightKeys] = useState<Set<string>>(() => new Set());
  const inFlightRef = useRef<Set<string>>(new Set());
  const queuedRef = useRef<Map<NonEnglishLocale, Set<SourceRef>>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    };
  }, []);

  const getTranslation = useCallback(
    (ref: SourceRef, locale: Locale): TranslatedEntry | null => {
      if (locale === 'en' || !kbSha256) return null;
      const bucket = store.buckets[bucketKey(kbSha256, locale)];
      return bucket?.[ref] ?? null;
    },
    [store, kbSha256],
  );

  const isTranslating = useCallback(
    (ref: SourceRef, locale: Locale): boolean => {
      if (locale === 'en' || !kbSha256) return false;
      return inFlightKeys.has(`${bucketKey(kbSha256, locale)}::${ref}`);
    },
    [inFlightKeys, kbSha256],
  );

  const fetchBatch = useCallback(
    async (refs: SourceRef[], locale: NonEnglishLocale) => {
      if (!kbSha256 || refs.length === 0) return;
      const bKey = bucketKey(kbSha256, locale);

      // Filter out any already cached or already in-flight
      const existingBucket = storeRef.current.buckets[bKey] ?? {};
      const needed = refs.filter((ref) => {
        if (existingBucket[ref]) return false;
        const fKey = `${bKey}::${ref}`;
        if (inFlightRef.current.has(fKey)) return false;
        return true;
      });

      if (needed.length === 0) return;

      // Chunk at most 10 refs per request (F15)
      for (let i = 0; i < needed.length; i += 10) {
        const chunk = needed.slice(i, i + 10);
        const chunkKeys = chunk.map((r) => `${bKey}::${r}`);
        for (const k of chunkKeys) inFlightRef.current.add(k);
        setInFlightKeys(new Set(inFlightRef.current));

        try {
          const res = await fetch('/api/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ locale, refs: chunk }),
          });
          if (!res.ok) continue;
          const json = await res.json();
          const parsed = TranslateResponseSchema.safeParse(json);
          if (!parsed.success) continue;

          const responseBucketKey = bucketKey(parsed.data.kbSha256, parsed.data.locale);
          setStore((prev) => {
            const nextBucket = {
              ...(prev.buckets[responseBucketKey] ?? {}),
              ...parsed.data.entries,
            };
            const next: StoredTranslations = {
              buckets: {
                ...prev.buckets,
                [responseBucketKey]: nextBucket,
              },
            };
            storeRef.current = next;
            saveStoredTranslations(next);
            return next;
          });
        } catch {
          // Fail closed: cards continue displaying English originals
        } finally {
          for (const k of chunkKeys) inFlightRef.current.delete(k);
          setInFlightKeys(new Set(inFlightRef.current));
        }
      }
    },
    [kbSha256],
  );

  const requestTranslationsNow = useCallback(
    async (refs: readonly SourceRef[], locale: Locale) => {
      if (locale === 'en' || refs.length === 0) return;
      const unique = [...new Set(refs)];
      await fetchBatch(unique, locale);
    },
    [fetchBatch],
  );

  const flushQueue = useCallback(() => {
    flushTimerRef.current = null;
    const entries = [...queuedRef.current.entries()];
    queuedRef.current.clear();
    for (const [locale, set] of entries) {
      const refs = [...set];
      if (refs.length > 0) {
        void fetchBatch(refs, locale);
      }
    }
  }, [fetchBatch]);

  const queueTranslation = useCallback(
    (ref: SourceRef, locale: Locale) => {
      if (locale === 'en' || !kbSha256) return;
      const bKey = bucketKey(kbSha256, locale);
      if (storeRef.current.buckets[bKey]?.[ref]) return;
      if (inFlightRef.current.has(`${bKey}::${ref}`)) return;

      let set = queuedRef.current.get(locale);
      if (!set) {
        set = new Set();
        queuedRef.current.set(locale, set);
      }
      set.add(ref);

      if (set.size >= 10) {
        if (flushTimerRef.current) {
          clearTimeout(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        flushQueue();
      } else if (!flushTimerRef.current) {
        flushTimerRef.current = setTimeout(flushQueue, 90);
      }
    },
    [kbSha256, flushQueue],
  );

  const clearTranslationCache = useCallback(() => {
    const empty: StoredTranslations = { buckets: {} };
    storeRef.current = empty;
    setStore(empty);
  }, []);

  return (
    <TranslationContext.Provider
      value={{
        getTranslation,
        isTranslating,
        requestTranslationsNow,
        queueTranslation,
        clearTranslationCache,
      }}
    >
      {children}
    </TranslationContext.Provider>
  );
};

export function useTranslations(): TranslationContextValue {
  return useContext(TranslationContext);
}

export function useCardTranslation(ref: SourceRef, locale: Locale) {
  const { getTranslation, isTranslating } = useTranslations();
  const [showOriginal, setShowOriginal] = useState(false);

  // Reset toggle whenever locale changes
  useEffect(() => {
    setShowOriginal(false);
  }, [locale]);

  const entry = getTranslation(ref, locale);
  const loading = isTranslating(ref, locale);
  const translatedFieldCount = entry ? Object.keys(entry.fields).length : 0;
  const hasTranslation = locale !== 'en' && translatedFieldCount > 0;

  const resolveField = (
    fieldName: string,
    englishText: string,
  ): { text: string; lang: string; isFallback: boolean } => {
    if (locale === 'en' || showOriginal) {
      return { text: englishText, lang: 'en', isFallback: false };
    }
    if (!entry) {
      return { text: englishText, lang: 'en', isFallback: false };
    }
    const translated = entry.fields[fieldName];
    if (typeof translated === 'string' && translated.length > 0) {
      return { text: translated, lang: locale, isFallback: false };
    }
    return { text: englishText, lang: 'en', isFallback: hasTranslation };
  };

  return {
    entry,
    loading,
    hasTranslation,
    showOriginal,
    toggleOriginal: () => setShowOriginal((prev) => !prev),
    resolveField,
  };
}

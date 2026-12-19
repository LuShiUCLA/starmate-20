import en from './en.json';
import es from './es.json';
import zhHans from './zh-Hans.json';
import zhHant from './zh-Hant.json';
import type { I18nBundle } from '../shared/checks';
import type { Locale } from '../shared/types';

export type I18nKey = keyof typeof en;

export const I18N_BUNDLE: I18nBundle = {
  en,
  es,
  'zh-Hant': zhHant,
  'zh-Hans': zhHans,
};

export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'English',
  es: 'Español',
  'zh-Hant': '繁體中文',
  'zh-Hans': '简体中文',
};

export function t(
  locale: Locale,
  key: I18nKey,
  vars?: Record<string, string | number>,
): string {
  const dict = I18N_BUNDLE[locale];
  let value = dict[key] ?? en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      value = value.replaceAll(`{${k}}`, String(v));
    }
  }
  return value;
}

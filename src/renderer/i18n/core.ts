import { DetachablePaneId } from '@shared/ipc/channels';
import { ChartKind } from '@shared/schema/project';
import { en } from './en';
import { ja, TranslationKey } from './ja';
import { Locale, TranslationParams } from './types';

export type { Locale, TranslationKey, TranslationParams };

export const LOCALE_STORAGE_KEY = 'slivie-locale';
export const DEFAULT_LOCALE: Locale = 'ja';

export const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = {
  ja,
  en,
};

export function isSupportedLocale(value: unknown): value is Locale {
  return value === 'ja' || value === 'en';
}

export function getInitialLocale(): Locale {
  if (typeof window !== 'undefined' && window.localStorage) {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isSupportedLocale(saved)) {
      return saved;
    }
  }
  return DEFAULT_LOCALE;
}

export function persistLocale(locale: Locale): void {
  if (typeof window !== 'undefined') {
    window.localStorage?.setItem(LOCALE_STORAGE_KEY, locale);
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

export function interpolate(
  template: string,
  params?: TranslationParams,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const val = params[key];
    return val !== undefined ? String(val) : match;
  });
}

export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const dict = DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE];
  const raw = dict[key] ?? DICTIONARIES.ja[key] ?? key;
  return interpolate(raw, params);
}

export function translateAnimGroup(locale: Locale, group: string): string {
  const key = `animGroup.${group}` as TranslationKey;
  if (key in DICTIONARIES[locale]) {
    return translate(locale, key);
  }
  return group;
}

export function translateAnimProp(
  locale: Locale,
  path: string,
  fallback: string,
): string {
  const key = `animProp.${path}` as TranslationKey;
  if (key in DICTIONARIES[locale]) {
    return translate(locale, key);
  }
  return fallback;
}

export function translateChartKind(
  locale: Locale,
  kind: ChartKind,
  fallback?: string,
): string {
  const key = `chartKind.${kind}` as TranslationKey;
  if (key in DICTIONARIES[locale]) {
    return translate(locale, key);
  }
  return fallback ?? kind;
}

export function translateTransitionType(
  locale: Locale,
  type: string,
): string {
  const key = `transition.${type}` as TranslationKey;
  if (key in DICTIONARIES[locale]) {
    return translate(locale, key);
  }
  return type;
}

export function translateWindowTitle(
  locale: Locale,
  mode: 'main' | 'audience' | 'presenter' | 'floating',
  pane?: DetachablePaneId | null,
): string {
  if (mode === 'audience') return translate(locale, 'window.title.audience');
  if (mode === 'presenter') return translate(locale, 'window.title.presenter');
  if (mode === 'floating' && pane) {
    const key = `window.title.floating.${pane}` as TranslationKey;
    return translate(locale, key);
  }
  return translate(locale, 'window.title.main');
}

import { useCallback } from 'react';
import { useUIStore } from '@renderer/store/uiStore';
import {
  DEFAULT_LOCALE,
  DICTIONARIES,
  getInitialLocale,
  interpolate,
  isSupportedLocale,
  LOCALE_STORAGE_KEY,
  Locale,
  persistLocale,
  translate,
  translateAnimGroup,
  translateAnimProp,
  translateChartKind,
  translateTransitionType,
  translateWindowTitle,
  TranslationKey,
  TranslationParams,
} from './core';

export {
  DEFAULT_LOCALE,
  DICTIONARIES,
  getInitialLocale,
  interpolate,
  isSupportedLocale,
  LOCALE_STORAGE_KEY,
  persistLocale,
  translate,
  translateAnimGroup,
  translateAnimProp,
  translateChartKind,
  translateTransitionType,
  translateWindowTitle,
};
export type { Locale, TranslationKey, TranslationParams };

/**
 * Imperative translation helper reading the current locale from UIStore.
 * Useful in non-React callbacks, store actions, and BroadcastChannel handlers.
 */
export function t(key: TranslationKey, params?: TranslationParams): string {
  const locale = useUIStore.getState().locale;
  return translate(locale, key, params);
}

/**
 * React hook subscribing to the active locale in UIStore.
 * Re-renders automatically whenever locale switches locally or via BroadcastChannel.
 */
export function useI18n(): {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
} {
  const locale = useUIStore((s) => s.locale);
  const setLocale = useUIStore((s) => s.setLocale);
  const toggleLocale = useUIStore((s) => s.toggleLocale);

  const boundT = useCallback(
    (key: TranslationKey, params?: TranslationParams) =>
      translate(locale, key, params),
    [locale],
  );

  return {
    locale,
    setLocale,
    toggleLocale,
    t: boundT,
  };
}

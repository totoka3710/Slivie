import { beforeEach, describe, expect, it } from 'vitest';
import { ja, TranslationKey } from '@renderer/i18n/ja';
import { en } from '@renderer/i18n/en';
import {
  DEFAULT_LOCALE,
  getInitialLocale,
  interpolate,
  LOCALE_STORAGE_KEY,
  persistLocale,
  translate,
  translateAnimGroup,
  translateAnimProp,
  translateChartKind,
  translateTransitionType,
  translateWindowTitle,
} from '@renderer/i18n/core';
import { useUIStore } from '@renderer/store/uiStore';

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe('i18n Localization & Dictionary Integrity', () => {
  beforeEach(() => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    useUIStore.getState().setLocale('ja');
  });

  it('maintains 100% key parity, non-empty translations, and identical interpolation placeholders across ja and en', () => {
    const jaKeys = Object.keys(ja).sort() as TranslationKey[];
    const enKeys = Object.keys(en).sort() as TranslationKey[];

    expect(jaKeys.length).toBeGreaterThan(300);
    expect(enKeys).toEqual(jaKeys);

    for (const key of jaKeys) {
      expect(ja[key].trim().length, `ja[${key}] must be non-empty`).toBeGreaterThan(0);
      expect(en[key].trim().length, `en[${key}] must be non-empty`).toBeGreaterThan(0);

      const jaPlaceholders = extractPlaceholders(ja[key]);
      const enPlaceholders = extractPlaceholders(en[key]);
      expect(
        enPlaceholders,
        `Placeholder mismatch for key "${key}": ja=${jaPlaceholders.join(',')} vs en=${enPlaceholders.join(',')}`,
      ).toEqual(jaPlaceholders);
    }
  });

  it('defaults to Japanese (ja) and persists / restores locale from localStorage safely', () => {
    expect(DEFAULT_LOCALE).toBe('ja');
    expect(getInitialLocale()).toBe('ja');

    persistLocale('en');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(getInitialLocale()).toBe('en');

    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'invalid-locale');
    expect(getInitialLocale()).toBe('ja');
  });

  it('interpolates parameters and translates domain enums cleanly in both locales', () => {
    expect(interpolate('Hello {name} ({count})', { name: 'Slivie', count: 3 })).toBe(
      'Hello Slivie (3)',
    );
    expect(translate('ja', 'toolbar.export')).toBe('書き出し');
    expect(translate('en', 'toolbar.export')).toBe('Export');

    expect(translateAnimGroup('ja', 'Transform')).toBe('変形');
    expect(translateAnimGroup('en', 'Transform')).toBe('Transform');
    expect(translateAnimProp('ja', 'transform.x', 'Position X')).toBe('位置 X');
    expect(translateAnimProp('en', 'transform.x', 'Position X')).toBe('Position X');

    expect(translateChartKind('ja', 'bar_vertical')).toBe('縦棒グラフ');
    expect(translateChartKind('en', 'bar_vertical')).toBe('Vertical Bar');

    expect(translateTransitionType('ja', 'spatial3d')).toBe('3D 空間移動');
    expect(translateTransitionType('en', 'spatial3d')).toBe('3D Spatial Flight');

    expect(translateWindowTitle('ja', 'audience')).toContain('投影出力');
    expect(translateWindowTitle('en', 'audience')).toContain('Presentation Output');
    expect(translateWindowTitle('ja', 'floating', 'inspector')).toContain('インスペクタ');
    expect(translateWindowTitle('en', 'floating', 'inspector')).toContain('Inspector');
  });

  it('switches locale via uiStore and persists choice to localStorage', () => {
    expect(useUIStore.getState().locale).toBe('ja');

    useUIStore.getState().toggleLocale();
    expect(useUIStore.getState().locale).toBe('en');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(useUIStore.getState().statusMessage).toContain('English');

    useUIStore.getState().setLocale('ja');
    expect(useUIStore.getState().locale).toBe('ja');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ja');
    expect(useUIStore.getState().statusMessage).toContain('日本語');
  });
});

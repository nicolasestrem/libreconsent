// SPDX-License-Identifier: MIT
import type { Dictionary, NormalizedCmpConfig } from "@libreconsent/core";
import { uiDictionaries, uiEn } from "./dictionaries";

/** Locale codes the core normalized into complete dictionaries. */
function availableLocales(config: NormalizedCmpConfig): string[] {
  return Object.keys(config.i18n.translations);
}

/** Internal own-property check compatible with ES2020 lib and null prototypes. */
export function hasOwn(record: object, key: PropertyKey): boolean {
  return Reflect.apply(Object.prototype.hasOwnProperty, record, [
    key,
  ]) as boolean;
}

/** Lowercased base language of a locale tag (`fr-CA` becomes `fr`). */
function baseLanguage(locale: string): string {
  return (locale.split("-")[0] ?? locale).toLowerCase();
}

function uiReference(locale: string): Readonly<Dictionary> | undefined {
  if (hasOwn(uiDictionaries, locale)) {
    return uiDictionaries[locale];
  }
  const base = baseLanguage(locale);
  return hasOwn(uiDictionaries, base) ? uiDictionaries[base] : undefined;
}

/**
 * Finds the configured locale matching `wanted`, preferring an exact
 * case-insensitive tag match over a base-language match.
 */
function matchLocale(available: string[], wanted: string): string | null {
  const target = wanted.toLowerCase();
  const exact = available.find((locale) => locale.toLowerCase() === target);
  if (exact !== undefined) {
    return exact;
  }
  const language = baseLanguage(wanted);
  return available.find((locale) => baseLanguage(locale) === language) ?? null;
}

/**
 * Resolves the locale the renderer should use.
 *
 * An explicit `locale` option wins and must match a configured locale — a
 * typo there is a setup error, not a silent fallback. Otherwise browser
 * languages are consulted when `i18n.autoDetect` is on (the core defers that
 * behavior to this package), and the configured default is the last resort.
 */
export function resolveLocale(
  config: NormalizedCmpConfig,
  override: string | null,
): string {
  const available = availableLocales(config);
  if (override !== null) {
    const matched = matchLocale(available, override);
    if (matched === null) {
      throw new Error(
        `options.locale: "${override}" is not a configured locale`,
      );
    }
    return matched;
  }
  if (config.i18n.autoDetect) {
    const preferred =
      typeof navigator === "undefined" ? [] : (navigator.languages ?? []);
    for (const candidate of preferred) {
      const matched = matchLocale(available, candidate);
      if (matched !== null) {
        return matched;
      }
    }
  }
  return config.i18n.default;
}

/**
 * Builds the effective dictionary for `locale`.
 *
 * Renderer reference strings fill the gaps the core does not ship, and the
 * host's configured translations win over both so any string stays overridable.
 */
export function buildDictionary(
  config: NormalizedCmpConfig,
  locale: string,
): Dictionary {
  const defaultReference = uiReference(config.i18n.default);
  const localeReference = uiReference(locale);
  const configured = hasOwn(config.i18n.translations, locale)
    ? config.i18n.translations[locale]
    : undefined;
  return {
    ...uiEn,
    ...defaultReference,
    ...localeReference,
    ...configured,
  };
}

/**
 * Looks up a translation key, returning the key itself when it is missing so
 * the gap is visible rather than silent (matching the core's behavior).
 */
export function translate(dictionary: Dictionary, key: string): string {
  return hasOwn(dictionary, key) ? (dictionary[key] ?? key) : key;
}

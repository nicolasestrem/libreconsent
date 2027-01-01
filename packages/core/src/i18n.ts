// SPDX-License-Identifier: MIT
import { hasOwn } from "./config";
import { en } from "./dictionaries";
import type { NormalizedCmpConfig } from "./types";

/**
 * Resolves a translation key against the effective default locale.
 *
 * Normalized dictionaries already have default-locale fallbacks merged in, so a
 * single lookup is enough. A built-in key the host's default locale omits falls
 * back to the shipped English text, so a key added in a later release never
 * surfaces raw. Any other unknown key returns the key itself rather than an empty
 * string, which keeps a missing translation visible instead of silent.
 * Browser-language selection (`i18n.autoDetect`) arrives with the UI package.
 */
export function translate(
  i18n: NormalizedCmpConfig["i18n"],
  key: string,
): string {
  const dictionary = hasOwn(i18n.translations, i18n.default)
    ? i18n.translations[i18n.default]
    : undefined;
  for (const source of [dictionary, en]) {
    if (source && hasOwn(source, key)) {
      return source[key] ?? key;
    }
  }
  return key;
}

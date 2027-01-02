// SPDX-License-Identifier: MIT
import type {
  ConsentApi,
  I18nConfig,
  NormalizedCmpConfig,
} from "@libreconsent/core";
import { init } from "@libreconsent/core";
import { afterEach, describe, expect, test, vi } from "vitest";
import { uiEn, uiFr } from "./dictionaries";
import { buildDictionary, resolveLocale, translate } from "./i18n";

const labels = {
  "category.analytics.label": "Analytics",
  "category.analytics.description": "Analytics description",
};

const activeApis = new Set<ConsentApi>();

/**
 * Normalizes `i18n` through the real core so the locale list under test is the
 * one the renderer actually receives, including the always-present `en` and
 * `fr` reference dictionaries.
 */
function normalizedConfig(i18n: I18nConfig): NormalizedCmpConfig {
  const api = init({
    categories: [
      {
        id: "analytics",
        label: "category.analytics.label",
        description: "category.analytics.description",
      },
    ],
    i18n,
  });
  activeApis.add(api);
  return api.getConfig();
}

function stubLanguages(languages: string[]): void {
  vi.stubGlobal("navigator", { languages });
}

afterEach(() => {
  for (const api of activeApis) {
    api.reset();
  }
  activeApis.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("locale resolution (UI-8)", () => {
  test("prefers an explicit locale override over the browser languages", () => {
    const config = normalizedConfig({
      default: "en",
      autoDetect: true,
      translations: { en: labels, de: labels },
    });
    stubLanguages(["de"]);

    expect(resolveLocale(config, "fr")).toBe("fr");
  });

  test("matches a locale override case-insensitively", () => {
    const config = normalizedConfig({
      default: "en",
      translations: { en: labels },
    });

    expect(resolveLocale(config, "FR")).toBe("fr");
  });

  test("throws when the locale override is not a configured locale", () => {
    const config = normalizedConfig({
      default: "en",
      translations: { en: labels },
    });

    expect(() => resolveLocale(config, "zz")).toThrow(
      'options.locale: "zz" is not a configured locale',
    );
  });

  test("ignores the browser languages when autoDetect is off", () => {
    const config = normalizedConfig({
      default: "en",
      autoDetect: false,
      translations: { en: labels },
    });
    stubLanguages(["fr-FR", "fr"]);

    expect(resolveLocale(config, null)).toBe("en");
  });

  test("picks the first exactly matching browser language when autoDetect is on", () => {
    const config = normalizedConfig({
      default: "en",
      autoDetect: true,
      translations: { en: labels, de: labels },
    });
    stubLanguages(["de", "fr"]);

    expect(resolveLocale(config, null)).toBe("de");
  });

  test("falls a regional browser language back to its base language", () => {
    const config = normalizedConfig({
      default: "en",
      autoDetect: true,
      translations: { en: labels },
    });
    stubLanguages(["fr-CA"]);

    expect(resolveLocale(config, null)).toBe("fr");
  });

  test("falls back to the configured default when no browser language matches", () => {
    const config = normalizedConfig({
      default: "en",
      autoDetect: true,
      translations: { en: labels },
    });
    stubLanguages(["ja", "ko"]);

    expect(resolveLocale(config, null)).toBe("en");
  });
});

describe("dictionary building (UI-8)", () => {
  test("lets a host translation override the renderer reference string", () => {
    const config = normalizedConfig({
      default: "en",
      translations: { en: { ...labels, "ui.title": "Your privacy choices" } },
    });

    expect(buildDictionary(config, "en")["ui.title"]).toBe(
      "Your privacy choices",
    );
  });

  test("fills the renderer-only keys the core does not ship", () => {
    const config = normalizedConfig({
      default: "en",
      translations: { en: labels },
    });

    const dictionary = buildDictionary(config, "en");

    expect(dictionary["ui.cookies.purpose"]).toBe(uiEn["ui.cookies.purpose"]);
    expect(dictionary["ui.alwaysOn"]).toBe(uiEn["ui.alwaysOn"]);
    expect(dictionary["ui.acceptAll"]).toBe("Accept all");
    expect(dictionary["category.analytics.label"]).toBe("Analytics");
  });

  test("uses the renderer reference dictionary matching the locale", () => {
    const config = normalizedConfig({
      default: "en",
      translations: { en: labels },
    });

    const dictionary = buildDictionary(config, "fr");

    expect(dictionary["ui.title"]).toBe(uiFr["ui.title"]);
    expect(dictionary["ui.acceptAll"]).toBe("Tout accepter");
  });

  test("resolves English renderer strings for a locale with no reference dictionary", () => {
    const config = normalizedConfig({
      default: "en",
      translations: {
        en: labels,
        de: { "category.analytics.label": "Analyse" },
      },
    });

    const dictionary = buildDictionary(config, "de");

    expect(dictionary["ui.title"]).toBe(uiEn["ui.title"]);
    expect(dictionary["ui.cookies.name"]).toBe(uiEn["ui.cookies.name"]);
    expect(dictionary["category.analytics.label"]).toBe("Analyse");
  });

  test("falls back to the configured default locale UI dictionary before English", () => {
    const frDefault = normalizedConfig({
      default: "fr",
      translations: {
        fr: labels,
        es: { "category.analytics.label": "Analítica" },
        "es-MX": { "category.analytics.label": "Analítica MX" },
      },
    });

    const esDict = buildDictionary(frDefault, "es");
    const esMxDict = buildDictionary(frDefault, "es-MX");

    expect(esDict["ui.title"]).toBe(uiFr["ui.title"]);
    expect(esDict["ui.optOut.gpcHonored"]).toBe(uiFr["ui.optOut.gpcHonored"]);
    expect(esDict["ui.settings.gpcHonored"]).toBe(
      uiFr["ui.settings.gpcHonored"],
    );
    expect(esDict["category.analytics.label"]).toBe("Analítica");
    expect(esMxDict["ui.title"]).toBe(uiFr["ui.title"]);
    expect(esMxDict["category.analytics.label"]).toBe("Analítica MX");
  });

  test("matches the base language of a regional default locale for UI fallback", () => {
    const config = normalizedConfig({
      default: "fr-CA",
      translations: {
        "fr-CA": {
          ...labels,
          "category.necessary.label": "Nécessaires",
          "category.necessary.description": "Cookies nécessaires",
        },
        es: { "category.analytics.label": "Analítica" },
      },
    });

    expect(buildDictionary(config, "es")["ui.title"]).toBe(uiFr["ui.title"]);
  });

  test("falls back to English UI strings when neither locale nor default has a reference dictionary", () => {
    const config = normalizedConfig({
      default: "de",
      translations: {
        de: {
          ...labels,
          "category.necessary.label": "Notwendig",
          "category.necessary.description": "Notwendige Cookies",
          "ui.title": "Datenschutz",
        },
        es: { "category.analytics.label": "Analítica" },
      },
    });

    const dictionary = buildDictionary(config, "es");

    expect(dictionary["ui.title"]).toBe("Datenschutz");
    expect(dictionary["ui.cookies.name"]).toBe(uiEn["ui.cookies.name"]);
  });

  test("prefers the visitor locale UI reference dictionary over the default locale", () => {
    const config = normalizedConfig({
      default: "fr",
      translations: { fr: labels },
    });

    expect(buildDictionary(config, "en")["ui.title"]).toBe(uiEn["ui.title"]);
  });

  test("ignores prototype-chain locale names when building dictionaries", () => {
    const config = normalizedConfig({
      default: "fr",
      translations: { fr: labels },
    });

    for (const locale of ["toString", "constructor", "__proto__"]) {
      const dictionary = buildDictionary(config, locale);
      expect(dictionary["ui.title"]).toBe(uiFr["ui.title"]);
      expect(typeof dictionary.toString).not.toBe("string");
    }

    // The built-in names above resolve to objects with nothing enumerable to
    // spread, so only an inherited dictionary proves the lookups are guarded.
    Object.defineProperty(Object.prototype, "inherited", {
      configurable: true,
      value: { "ui.title": "Inherited title" },
    });
    try {
      for (const locale of ["inherited", "inherited-XX"]) {
        expect(buildDictionary(config, locale)["ui.title"]).toBe(
          uiFr["ui.title"],
        );
      }
    } finally {
      Reflect.deleteProperty(Object.prototype, "inherited");
    }
  });

  test("keeps uiEn and uiFr dictionaries in exact key parity", () => {
    expect(Object.keys(uiEn).sort()).toEqual(Object.keys(uiFr).sort());
  });
});

describe("translation lookup (UI-8)", () => {
  test("returns the key itself when the dictionary has no entry", () => {
    expect(translate({ "ui.title": "Title" }, "ui.missing")).toBe("ui.missing");
    expect(translate({ "ui.title": "Title" }, "ui.title")).toBe("Title");
  });

  test("ignores inherited prototype keys during translation lookup", () => {
    expect(translate({}, "toString")).toBe("toString");
    expect(translate({}, "constructor")).toBe("constructor");
    expect(translate({}, "__proto__")).toBe("__proto__");
  });
});

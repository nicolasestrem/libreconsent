// SPDX-License-Identifier: MIT
import { describe, expect, test } from "vitest";
import { installConsentModeDefaults } from "./head-bootstrap";

interface TestWindow {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  libreconsentConsentMode?: unknown;
}

function commands(target: TestWindow): unknown[][] {
  return (target.dataLayer ?? []).map((command) =>
    Array.from(command as ArrayLike<unknown>),
  );
}

describe("Consent Mode head bootstrap (CM-1, CM-3)", () => {
  test("is side-effect-free when bootstrap input is absent, omitted, or disabled", () => {
    const target: TestWindow = {};
    const omitted: TestWindow = {
      libreconsentConsentMode: {},
    };
    const disabled: TestWindow = {
      libreconsentConsentMode: { enabled: false },
    };

    installConsentModeDefaults(target);
    installConsentModeDefaults(omitted);
    installConsentModeDefaults(disabled);

    expect(target).toEqual({});
    expect(omitted).toEqual({ libreconsentConsentMode: {} });
    expect(disabled).toEqual({ libreconsentConsentMode: { enabled: false } });
  });

  test("queues a denied default as the first data-layer command", () => {
    const target: TestWindow = {
      libreconsentConsentMode: { enabled: true },
    };

    installConsentModeDefaults(target);

    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
        },
      ],
    ]);
  });

  test("queues regional denial, global grant, and configured settings in order", () => {
    const target: TestWindow = {
      dataLayer: [],
      libreconsentConsentMode: {
        enabled: true,
        defaults: { deniedRegions: ["fr", "US-CA"] },
        mapping: {
          ad_storage: { mode: "fixed", value: "denied" },
          ad_user_data: { mode: "fixed", value: "denied" },
          ad_personalization: { mode: "fixed", value: "denied" },
        },
        waitForUpdate: 750,
        adsDataRedaction: true,
        urlPassthrough: true,
      },
    };

    installConsentModeDefaults(target);

    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 750,
          region: ["FR", "US-CA"],
        },
      ],
      [
        "consent",
        "default",
        {
          analytics_storage: "granted",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
        },
      ],
      ["set", "ads_data_redaction", true],
      ["set", "url_passthrough", true],
    ]);
  });

  test("fails closed for invalid standalone bootstrap values", () => {
    const target: TestWindow = {
      libreconsentConsentMode: { enabled: true, waitForUpdate: 0 },
    };

    installConsentModeDefaults(target);

    expect(commands(target)[0]).toEqual([
      "consent",
      "default",
      {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
        wait_for_update: 500,
      },
    ]);
  });

  test.each([
    null,
    [],
    {},
    { mode: "fixed" },
    { value: "denied" },
    { mode: "dynamic", value: "denied" },
    { mode: "fixed", value: "granted" },
    { mode: "fixed", value: "denied", extra: true },
    Object.assign(Object.create({ inheritedExtra: true }), {
      mode: "fixed",
      value: "denied",
    }),
    { unknown_storage: "analytics" },
  ])("fails closed for malformed fixed mappings (%j)", (mapping) => {
    const target: TestWindow = {
      libreconsentConsentMode: {
        enabled: true,
        defaults: { deniedRegions: ["FR"] },
        mapping: { ad_storage: mapping },
      },
    };

    installConsentModeDefaults(target);

    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
        },
      ],
    ]);
  });

  test.each([
    {},
    Object.create({ deniedRegions: ["FR"] }),
    { deniedRegions: undefined },
    { deniedRegions: [] },
    { deniedRegions: ["FR"], extra: true },
    { deniedRegions: ["FR"], [Symbol("x")]: true },
    Object.assign(Object.create({ inheritedExtra: true }), {
      deniedRegions: ["FR"],
    }),
    { deniedRegions: ["fr", "FR"] },
    { deniedRegions: new Array(1) },
    { deniedRegions: ["  "] },
    { deniedRegions: "FR" },
  ])("fails closed for malformed regional defaults (%j)", (defaults) => {
    const target: TestWindow = {
      libreconsentConsentMode: {
        enabled: true,
        defaults,
      },
    };

    installConsentModeDefaults(target);

    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
        },
      ],
    ]);
  });

  test("ignores inherited signal entries in standalone mapping", () => {
    const mapping = Object.create({ ad_storage: { mode: "bad" } });
    const target: TestWindow = {
      libreconsentConsentMode: {
        enabled: true,
        defaults: { deniedRegions: ["FR"] },
        mapping,
      },
    };

    installConsentModeDefaults(target);

    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
          region: ["FR"],
        },
      ],
      [
        "consent",
        "default",
        {
          analytics_storage: "granted",
          ad_storage: "granted",
          ad_user_data: "granted",
          ad_personalization: "granted",
        },
      ],
    ]);
  });

  test.each([
    { name: "empty array on second read", secondRead: [] as unknown },
    { name: "undefined on second read", secondRead: undefined },
  ])(
    "reads deniedRegions getter once ($name) without TOCTOU drift",
    ({ secondRead }) => {
      let reads = 0;
      const defaults: Record<string, unknown> = {};
      Object.defineProperty(defaults, "deniedRegions", {
        enumerable: true,
        get() {
          reads += 1;
          return reads === 1 ? ["fr"] : secondRead;
        },
      });
      const target: TestWindow = {
        libreconsentConsentMode: {
          enabled: true,
          defaults,
        },
      };

      installConsentModeDefaults(target);

      expect(reads).toBe(1);
      expect(commands(target)).toEqual([
        [
          "consent",
          "default",
          {
            analytics_storage: "denied",
            ad_storage: "denied",
            ad_user_data: "denied",
            ad_personalization: "denied",
            wait_for_update: 500,
            region: ["FR"],
          },
        ],
        [
          "consent",
          "default",
          {
            analytics_storage: "granted",
            ad_storage: "granted",
            ad_user_data: "granted",
            ad_personalization: "granted",
          },
        ],
      ]);
    },
  );

  test("reads deniedRegions element getter once without TOCTOU drift", () => {
    let elementReads = 0;
    const regions: unknown[] = [];
    Object.defineProperty(regions, "0", {
      enumerable: true,
      get() {
        elementReads += 1;
        return elementReads === 1 ? "fr" : "   ";
      },
    });
    const target: TestWindow = {
      libreconsentConsentMode: {
        enabled: true,
        defaults: { deniedRegions: regions },
      },
    };

    installConsentModeDefaults(target);

    expect(elementReads).toBe(1);
    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
          region: ["FR"],
        },
      ],
      [
        "consent",
        "default",
        {
          analytics_storage: "granted",
          ad_storage: "granted",
          ad_user_data: "granted",
          ad_personalization: "granted",
        },
      ],
    ]);
  });

  test("reads enabled getter once in standalone bootstrap config", () => {
    let enabledReads = 0;
    const config: Record<string, unknown> = {};
    Object.defineProperty(config, "enabled", {
      enumerable: true,
      get() {
        enabledReads += 1;
        return enabledReads === 1;
      },
    });
    const target: TestWindow = { libreconsentConsentMode: config };

    installConsentModeDefaults(target);

    expect(enabledReads).toBe(1);
    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
        },
      ],
    ]);
  });

  test("ignores custom Symbol.iterator on deniedRegions array", () => {
    const regions = ["fr"];
    Object.defineProperty(regions, Symbol.iterator, {
      *value() {
        // Intentionally yield nothing to verify Symbol.iterator is bypassed.
      },
    });
    const target: TestWindow = {
      libreconsentConsentMode: {
        enabled: true,
        defaults: { deniedRegions: regions },
      },
    };

    installConsentModeDefaults(target);

    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
          region: ["FR"],
        },
      ],
      [
        "consent",
        "default",
        {
          analytics_storage: "granted",
          ad_storage: "granted",
          ad_user_data: "granted",
          ad_personalization: "granted",
        },
      ],
    ]);
  });

  test("reads deniedRegions.length once when Proxy changes length between reads", () => {
    let lengthReads = 0;
    const regions = new Proxy(["fr"], {
      get(targetObj, prop, receiver) {
        if (prop === "length") {
          lengthReads += 1;
          return lengthReads === 1 ? 1 : 0;
        }
        return Reflect.get(targetObj, prop, receiver);
      },
    });
    const target: TestWindow = {
      libreconsentConsentMode: {
        enabled: true,
        defaults: { deniedRegions: regions },
      },
    };

    installConsentModeDefaults(target);

    expect(lengthReads).toBe(1);
    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
          region: ["FR"],
        },
      ],
      [
        "consent",
        "default",
        {
          analytics_storage: "granted",
          ad_storage: "granted",
          ad_user_data: "granted",
          ad_personalization: "granted",
        },
      ],
    ]);
  });

  test("fails closed for sparse deniedRegions even when Array.prototype is polluted", () => {
    const prev = Object.getOwnPropertyDescriptor(Array.prototype, "1");
    Object.defineProperty(Array.prototype, "1", {
      value: "DE",
      configurable: true,
      writable: true,
    });
    try {
      const regions: unknown[] = ["FR"];
      regions[2] = "ES";
      const target: TestWindow = {
        libreconsentConsentMode: {
          enabled: true,
          defaults: { deniedRegions: regions },
        },
      };

      installConsentModeDefaults(target);

      expect(commands(target)).toEqual([
        [
          "consent",
          "default",
          {
            analytics_storage: "denied",
            ad_storage: "denied",
            ad_user_data: "denied",
            ad_personalization: "denied",
            wait_for_update: 500,
          },
        ],
      ]);
    } finally {
      if (prev === undefined) {
        delete (Array.prototype as unknown[])[1];
      } else {
        Object.defineProperty(Array.prototype, "1", prev);
      }
    }
  });

  test("reads mapping signal getter once without TOCTOU drift", () => {
    let adStorageReads = 0;
    const mapping: Record<string, unknown> = {};
    Object.defineProperty(mapping, "ad_storage", {
      enumerable: true,
      get() {
        adStorageReads += 1;
        return adStorageReads === 1
          ? { mode: "fixed", value: "denied" }
          : "marketing";
      },
    });
    const target: TestWindow = {
      libreconsentConsentMode: {
        enabled: true,
        defaults: { deniedRegions: ["FR"] },
        mapping,
      },
    };

    installConsentModeDefaults(target);

    expect(adStorageReads).toBe(1);
    expect(commands(target)).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
          region: ["FR"],
        },
      ],
      [
        "consent",
        "default",
        {
          analytics_storage: "granted",
          ad_storage: "denied",
          ad_user_data: "granted",
          ad_personalization: "granted",
        },
      ],
    ]);
  });
});

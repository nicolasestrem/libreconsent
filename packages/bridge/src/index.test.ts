// SPDX-License-Identifier: MIT
import type { ConsentApi } from "@libreconsent/core";
import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import {
  type BridgeApi,
  type BridgeConfig,
  type BridgeEvents,
  type BridgeFallbackApi,
  type BridgeFallbackConsentState,
  type BridgeFallbackReadyEvent,
  DEFAULT_PURPOSE_MAPPING,
  initBridge,
} from "./index";

type TcfApi = NonNullable<Window["__tcfapi"]>;
type TcfApiCallback = Parameters<TcfApi>[2];

interface StubTcData {
  eventStatus?: string;
  gdprApplies?: boolean;
  listenerId?: number;
  purpose?: {
    consents?: unknown;
  };
}

let activeApi: BridgeApi | undefined;

function setTcfApi(api: TcfApi): void {
  Object.defineProperty(window, "__tcfapi", {
    configurable: true,
    value: api,
    writable: true,
  });
}

function invokeTcfCallback(
  callback: TcfApiCallback,
  data: StubTcData,
  success = true,
): void {
  (callback as (data: StubTcData, successful: boolean) => void)(data, success);
}

function start(config: Parameters<typeof initBridge>[0] = {}): BridgeApi {
  activeApi = initBridge(config);
  return activeApi;
}

function tcfData(
  consents: Record<number, boolean>,
  overrides: Partial<StubTcData> = {},
): StubTcData {
  return {
    eventStatus: "tcloaded",
    gdprApplies: true,
    listenerId: 41,
    purpose: { consents },
    ...overrides,
  };
}

/** Runs `body` while `Object.prototype` carries `pollution`, then cleans up. */
function withPollutedPrototype<T>(
  pollution: Record<string, unknown>,
  body: () => T,
): T {
  const keys = Object.keys(pollution);
  for (const key of keys) {
    Object.defineProperty(Object.prototype, key, {
      configurable: true,
      value: pollution[key],
      writable: true,
    });
  }
  try {
    return body();
  } finally {
    for (const key of keys) {
      Reflect.deleteProperty(Object.prototype, key);
    }
  }
}

class FallbackStub implements BridgeFallbackApi {
  readonly reset = vi.fn();

  private readonly listeners = {
    ready: new Set<(payload: BridgeFallbackReadyEvent) => void>(),
    consent: new Set<(payload: BridgeFallbackConsentState) => void>(),
    change: new Set<(payload: BridgeFallbackConsentState) => void>(),
  };

  private active: BridgeFallbackConsentState | null = null;

  getConsent(): BridgeFallbackConsentState | null {
    return this.active;
  }

  on(
    event: "ready",
    callback: (payload: BridgeFallbackReadyEvent) => void,
  ): () => void;
  on(
    event: "consent" | "change",
    callback: (payload: BridgeFallbackConsentState) => void,
  ): () => void;
  on(
    event: keyof typeof this.listeners,
    callback:
      | ((payload: BridgeFallbackReadyEvent) => void)
      | ((payload: BridgeFallbackConsentState) => void),
  ): () => void {
    const listeners = this.listeners[event] as Set<typeof callback>;
    listeners.add(callback);
    return () => listeners.delete(callback);
  }

  off(
    event: "ready",
    callback: (payload: BridgeFallbackReadyEvent) => void,
  ): void;
  off(
    event: "consent" | "change",
    callback: (payload: BridgeFallbackConsentState) => void,
  ): void;
  off(
    event: keyof typeof this.listeners,
    callback:
      | ((payload: BridgeFallbackReadyEvent) => void)
      | ((payload: BridgeFallbackConsentState) => void),
  ): void {
    const listeners = this.listeners[event] as Set<typeof callback>;
    listeners.delete(callback);
  }

  emitReady(consent: BridgeFallbackConsentState | null): void {
    for (const callback of this.listeners.ready) {
      callback({ consent });
    }
  }

  emit(event: "consent" | "change", consent: BridgeFallbackConsentState): void {
    this.active = consent;
    for (const callback of this.listeners[event]) {
      callback(consent);
    }
  }

  listenerCount(): number {
    return Object.values(this.listeners).reduce(
      (count, listeners) => count + listeners.size,
      0,
    );
  }
}

afterEach(() => {
  activeApi?.reset();
  activeApi = undefined;
  Reflect.deleteProperty(window, "__tcfapi");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("configuration", () => {
  test("accepts a core ConsentApi factory structurally without a runtime import", () => {
    expectTypeOf<() => ConsentApi>().toMatchTypeOf<
      NonNullable<BridgeConfig["fallback"]>
    >();
  });

  test("ships a deeply frozen strict default mapping", () => {
    expect(DEFAULT_PURPOSE_MAPPING).toEqual({
      analytics: { purposes: [1, 7, 8, 9, 10], match: "all" },
      marketing: { purposes: [1, 2, 3, 4], match: "all" },
    });
    const analytics = DEFAULT_PURPOSE_MAPPING.analytics;
    if (!analytics) {
      throw new Error("default analytics mapping is missing");
    }
    expect(Object.isFrozen(DEFAULT_PURPOSE_MAPPING)).toBe(true);
    expect(Object.isFrozen(analytics)).toBe(true);
    expect(Object.isFrozen(analytics.purposes)).toBe(true);
    expect(() => (analytics.purposes as number[]).push(11)).toThrow();
  });

  test.each([
    [{ timeoutMs: 0 }, "timeoutMs"],
    [{ timeoutMs: -1 }, "timeoutMs"],
    [{ timeoutMs: 1.5 }, "timeoutMs"],
    [{ timeoutMs: Number.NaN }, "timeoutMs"],
    [{ timeoutMs: Number.POSITIVE_INFINITY }, "timeoutMs"],
    [{ timeoutMs: Number.NEGATIVE_INFINITY }, "timeoutMs"],
    [{ timeoutMs: 2_147_483_648 }, "timeoutMs"],
    [{ timeoutMs: Number.MAX_SAFE_INTEGER }, "timeoutMs"],
    [{ timeoutMs: "10" as never }, "timeoutMs"],
    [{ timeoutMs: null as never }, "timeoutMs"],
    [{ purposeMapping: null as never }, "purposeMapping"],
    [
      {
        purposeMapping: {
          necessary: { purposes: [1], match: "all" as const },
        },
      },
      "purposeMapping.necessary",
    ],
    [
      {
        purposeMapping: {
          " analytics": { purposes: [1], match: "all" as const },
        },
      },
      "purposeMapping. analytics",
    ],
    [
      {
        purposeMapping: {
          analytics: { purposes: [], match: "all" as const },
        },
      },
      "purposeMapping.analytics.purposes",
    ],
    [
      {
        purposeMapping: {
          analytics: { purposes: [0], match: "all" as const },
        },
      },
      "purposeMapping.analytics.purposes[0]",
    ],
    [
      {
        purposeMapping: {
          analytics: { purposes: [1, 1], match: "all" as const },
        },
      },
      "purposeMapping.analytics.purposes[1]",
    ],
    [
      {
        purposeMapping: {
          analytics: {
            purposes: [1],
            match: "some" as "all",
          },
        },
      },
      "purposeMapping.analytics.match",
    ],
    [{ fallback: 1 as never }, "fallback"],
  ])("rejects invalid config at its exact path", (config, path) => {
    expect(() => initBridge(config)).toThrow(path);
  });

  test("reads each config option once so the validated value is the one used", () => {
    vi.useFakeTimers();
    const reads = { timeoutMs: 0, purposeMapping: 0, fallback: 0 };
    start({
      get timeoutMs() {
        reads.timeoutMs += 1;
        return 50;
      },
      get purposeMapping() {
        reads.purposeMapping += 1;
        return { analytics: { purposes: [1], match: "all" as const } };
      },
      get fallback() {
        reads.fallback += 1;
        return () => new FallbackStub();
      },
    });

    expect(reads).toEqual({ timeoutMs: 1, purposeMapping: 1, fallback: 1 });
  });

  test("normalizes equivalent configs for singleton compatibility", () => {
    vi.useFakeTimers();
    const fallback = () => new FallbackStub();
    const first = start({
      timeoutMs: 50,
      purposeMapping: {
        analytics: { purposes: [1, 7], match: "all" },
      },
      fallback,
    });
    const second = initBridge({
      timeoutMs: 50,
      purposeMapping: {
        analytics: { purposes: [1, 7], match: "all" },
      },
      fallback,
    });

    expect(second).toBe(first);
    expect(() =>
      initBridge({
        timeoutMs: 51,
        purposeMapping: {
          analytics: { purposes: [1, 7], match: "all" },
        },
        fallback,
      }),
    ).toThrow("materially different");
  });

  test("accepts the maximum 32-bit signed integer timeoutMs", () => {
    vi.useFakeTimers();
    const ready = vi.fn();
    const api = start({ timeoutMs: 2_147_483_647 });
    api.on("ready", ready);

    expect(initBridge({ timeoutMs: 2_147_483_647 })).toBe(api);
    vi.advanceTimersByTime(1000);
    expect(ready).not.toHaveBeenCalled();
  });

  test("compares purposeMapping keys in deterministic code-unit order without localeCompare", () => {
    vi.useFakeTimers();
    const localeCompare = vi.spyOn(String.prototype, "localeCompare");
    const first = start({
      timeoutMs: 50,
      purposeMapping: {
        a: { purposes: [1], match: "all" },
        "a,": { purposes: [2], match: "any" },
        "a!": { purposes: [3], match: "any" },
        A: { purposes: [4], match: "all" },
        b: { purposes: [5], match: "all" },
        ä: { purposes: [6], match: "all" },
        z: { purposes: [7], match: "all" },
        // Distinct keys that locale collation treats as equal.
        ab: { purposes: [8], match: "all" },
        "a\u00adb": { purposes: [9], match: "all" },
      },
    });
    const second = initBridge({
      timeoutMs: 50,
      purposeMapping: {
        "a\u00adb": { purposes: [9], match: "all" },
        ab: { purposes: [8], match: "all" },
        z: { purposes: [7], match: "all" },
        ä: { purposes: [6], match: "all" },
        b: { purposes: [5], match: "all" },
        A: { purposes: [4], match: "all" },
        "a!": { purposes: [3], match: "any" },
        "a,": { purposes: [2], match: "any" },
        a: { purposes: [1], match: "all" },
      },
    });

    expect(second).toBe(first);
    expect(localeCompare).not.toHaveBeenCalled();
    expect(() =>
      initBridge({
        timeoutMs: 50,
        purposeMapping: {
          "a\u00adb": { purposes: [9], match: "all" },
          ab: { purposes: [8], match: "all" },
          z: { purposes: [7], match: "all" },
          ä: { purposes: [6], match: "all" },
          b: { purposes: [5], match: "all" },
          A: { purposes: [4], match: "all" },
          "a!": { purposes: [3], match: "all" },
          "a,": { purposes: [2], match: "any" },
          a: { purposes: [1], match: "all" },
        },
      }),
    ).toThrow("materially different");
  });

  test("reset releases the singleton for a different configuration", () => {
    vi.useFakeTimers();
    const first = start({ timeoutMs: 10 });
    first.reset();

    const second = start({ timeoutMs: 20 });
    expect(second).not.toBe(first);
  });
});

describe("TCF observation", () => {
  test("emits ready before consent for an initial loaded state", () => {
    const order: string[] = [];
    setTcfApi((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(
          callback,
          tcfData({
            1: true,
            2: true,
            3: true,
            4: true,
            7: true,
            8: true,
            9: true,
            10: true,
          }),
        );
      }
    });

    const api = start();
    api.on("ready", (payload) => {
      order.push(`ready:${payload.source}`);
      expect(payload.consent?.categories).toEqual({
        necessary: true,
        analytics: true,
        marketing: true,
      });
    });
    api.on("consent", (payload) => {
      order.push(`consent:${payload.source}`);
    });

    expect(order).toEqual(["ready:tcf", "consent:tcf"]);
    expect(api.getConsent()).toMatchObject({
      source: "tcf",
      gdprApplies: true,
      services: {},
    });
  });

  test("supports complete replacement mappings with all and any aggregation", () => {
    let callback: TcfApiCallback | undefined;
    setTcfApi((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    const api = start({
      purposeMapping: {
        measurement: { purposes: [1, 7], match: "all" },
        personalization: { purposes: [3, 4], match: "any" },
      },
    });

    invokeTcfCallback(
      callback as TcfApiCallback,
      tcfData({ 1: true, 7: false, 3: false, 4: true }),
    );

    expect(api.getConsent()?.categories).toEqual({
      necessary: true,
      measurement: false,
      personalization: true,
    });
    expect(api.getConsent()?.categories).not.toHaveProperty("analytics");
  });

  test("grants every mapped category when GDPR does not apply", () => {
    setTcfApi((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(callback, {
          gdprApplies: false,
          listenerId: 12,
        });
      }
    });

    const consent = start().getConsent();
    expect(consent).toMatchObject({
      source: "tcf",
      gdprApplies: false,
      categories: {
        necessary: true,
        analytics: true,
        marketing: true,
      },
    });
  });

  test("does not accept a silent queued stub without callback confirmation", () => {
    vi.useFakeTimers();
    const ready = vi.fn();
    const consent = vi.fn();
    setTcfApi(() => {});

    const api = start({ timeoutMs: 10 });
    api.on("ready", ready);
    api.on("consent", consent);

    expect(ready).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10);
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
    expect(consent).not.toHaveBeenCalled();
    expect(api.getConsent()).toBeNull();
  });

  test("removes a queued CMP listener whose first callback arrives after reset", () => {
    let callback: TcfApiCallback | undefined;
    const stub = vi.fn<TcfApi>((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    const cmp = vi.fn<TcfApi>((command, _version, _registered, listenerId) => {
      expect(command).toBe("removeEventListener");
      expect(listenerId).toBe(92);
    });
    setTcfApi(stub);
    const api = start();
    const ready = vi.fn();
    const consent = vi.fn();
    const change = vi.fn();
    api.on("ready", ready);
    api.on("consent", consent);
    api.on("change", change);
    expect(ready).not.toHaveBeenCalled();

    api.reset();
    setTcfApi(cmp);
    invokeTcfCallback(
      callback as TcfApiCallback,
      tcfData(
        {
          1: true,
          2: true,
          3: true,
          4: true,
          7: true,
          8: true,
          9: true,
          10: true,
        },
        { listenerId: 92 },
      ),
    );

    expect(stub.mock.calls.map(([command]) => command)).toEqual([
      "addEventListener",
    ]);
    expect(cmp).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalled();
    expect(consent).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    expect(api.getConsent()).toBeNull();
  });

  test("does not treat initial cmpuishown false values as a decision", () => {
    let callback: TcfApiCallback | undefined;
    setTcfApi((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
        invokeTcfCallback(
          registered,
          tcfData(
            {
              1: false,
              2: false,
              3: false,
              4: false,
              7: false,
              8: false,
              9: false,
              10: false,
            },
            { eventStatus: "cmpuishown" },
          ),
        );
      }
    });
    const consent = vi.fn();
    const api = start();
    api.on("consent", consent);

    expect(api.getConsent()).toBeNull();
    expect(consent).not.toHaveBeenCalled();

    invokeTcfCallback(
      callback as TcfApiCallback,
      tcfData(
        {
          1: true,
          2: false,
          3: false,
          4: false,
          7: true,
          8: true,
          9: true,
          10: true,
        },
        { eventStatus: "useractioncomplete" },
      ),
    );
    expect(consent).toHaveBeenCalledOnce();
    expect(api.getConsent()?.categories.analytics).toBe(true);
    expect(api.getConsent()?.categories.marketing).toBe(false);
  });

  test("ignores unsuccessful and malformed callbacks", () => {
    let callback: TcfApiCallback | undefined;
    setTcfApi((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    const api = start();
    const consent = vi.fn();
    api.on("consent", consent);

    invokeTcfCallback(callback as TcfApiCallback, tcfData({ 1: true }), false);
    invokeTcfCallback(callback as TcfApiCallback, {
      eventStatus: "tcloaded",
      gdprApplies: true,
      purpose: { consents: { 1: "yes" } },
    });
    invokeTcfCallback(callback as TcfApiCallback, {
      eventStatus: "loading",
      gdprApplies: true,
      purpose: { consents: { 1: true } },
    });

    expect(consent).not.toHaveBeenCalled();
    expect(api.getConsent()).toBeNull();
  });

  test("never reads a purpose grant inherited from a polluted Object.prototype", () => {
    // A CMP may omit refused purposes instead of reporting them as `false`.
    Object.defineProperty(Object.prototype, "2", {
      configurable: true,
      value: true,
      writable: true,
    });
    let categories: Record<string, boolean> | undefined;
    try {
      setTcfApi((_command, _version, callback) => {
        invokeTcfCallback(callback, tcfData({ 1: true, 3: true, 4: true }));
      });
      const api = start({
        purposeMapping: {
          all: { purposes: [1, 2, 3, 4], match: "all" },
          any: { purposes: [2], match: "any" },
          granted: { purposes: [1, 3], match: "all" },
        },
      });

      categories = api.getConsent()?.categories;
    } finally {
      Reflect.deleteProperty(Object.prototype, "2");
    }
    expect(categories).toEqual({
      necessary: true,
      all: false,
      any: false,
      granted: true,
    });
  });

  test.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    [
      "gdprApplies false",
      { gdprApplies: false },
      { eventStatus: "tcloaded", purpose: { consents: { 1: false } } },
    ],
    [
      "gdprApplies true",
      { gdprApplies: true },
      { eventStatus: "tcloaded", purpose: { consents: { 1: true } } },
    ],
    [
      "eventStatus",
      { eventStatus: "tcloaded" },
      { gdprApplies: true, purpose: { consents: { 1: true } } },
    ],
    [
      "purpose",
      { purpose: { consents: { 1: true } } },
      { eventStatus: "tcloaded", gdprApplies: true },
    ],
    [
      "purpose.consents",
      { consents: { 1: true } },
      { eventStatus: "tcloaded", gdprApplies: true, purpose: {} },
    ],
  ])(
    "never derives consent from %s inherited from a polluted Object.prototype",
    (_name, pollution, data) => {
      const observed = withPollutedPrototype(pollution, () => {
        setTcfApi((_command, _version, callback) => {
          invokeTcfCallback(callback, data as StubTcData);
        });
        return start({
          purposeMapping: { analytics: { purposes: [1], match: "all" } },
        }).getConsent();
      });

      expect(observed).toBeNull();
    },
  );

  test("ignores a purposeMapping inherited from a polluted Object.prototype", () => {
    const observed = withPollutedPrototype(
      { purposeMapping: { marketing: { purposes: [1], match: "any" } } },
      () => {
        setTcfApi((_command, _version, callback) => {
          invokeTcfCallback(callback, tcfData({ 1: true }));
        });
        return start().getConsent();
      },
    );

    expect(observed?.categories).toEqual({
      necessary: true,
      analytics: false,
      marketing: false,
    });
  });

  test.each([
    [
      "match",
      { match: "any" },
      { purposes: [1, 2] },
      "purposeMapping.analytics.match",
    ],
    [
      "purposes",
      { purposes: [1] },
      { match: "all" },
      "purposeMapping.analytics.purposes",
    ],
  ])(
    "rejects a mapping entry whose %s is only inherited from a polluted Object.prototype",
    (_name, pollution, entry, path) => {
      const attempt = withPollutedPrototype(pollution, () => {
        try {
          start({ purposeMapping: { analytics: entry as never } });
          return "accepted";
        } catch (error) {
          return String(error);
        }
      });

      expect(attempt).toContain(path);
    },
  );

  test("still reads CMP data exposed through a class prototype", () => {
    class TcData {
      get eventStatus() {
        return "tcloaded";
      }
      get gdprApplies() {
        return true;
      }
      get purpose() {
        return { consents: { 1: true } };
      }
    }
    setTcfApi((_command, _version, callback) => {
      invokeTcfCallback(callback, new TcData());
    });
    const api = start({
      purposeMapping: { analytics: { purposes: [1], match: "all" } },
    });

    expect(api.getConsent()?.categories).toEqual({
      necessary: true,
      analytics: true,
    });
  });

  test("suppresses duplicates and emits change only for later material state", () => {
    let callback: TcfApiCallback | undefined;
    setTcfApi((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    const api = start();
    const consent = vi.fn();
    const change = vi.fn();
    api.on("consent", consent);
    api.on("change", change);
    const first = tcfData({
      1: true,
      2: false,
      3: false,
      4: false,
      7: true,
      8: true,
      9: true,
      10: true,
    });

    invokeTcfCallback(callback as TcfApiCallback, first);
    invokeTcfCallback(callback as TcfApiCallback, {
      ...first,
      listenerId: 99,
      eventStatus: "useractioncomplete",
    });
    expect(consent).toHaveBeenCalledOnce();
    expect(change).not.toHaveBeenCalled();

    invokeTcfCallback(
      callback as TcfApiCallback,
      tcfData(
        {
          1: true,
          2: true,
          3: true,
          4: true,
          7: true,
          8: true,
          9: true,
          10: true,
        },
        { eventStatus: "useractioncomplete" },
      ),
    );
    expect(change).toHaveBeenCalledOnce();
    expect(change.mock.calls[0]?.[0].categories.marketing).toBe(true);
  });

  test("replays ready and consent, never change, with defensive callback copies", () => {
    let callback: TcfApiCallback | undefined;
    setTcfApi((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    const api = start();
    invokeTcfCallback(
      callback as TcfApiCallback,
      tcfData({
        1: true,
        2: false,
        3: false,
        4: false,
        7: true,
        8: true,
        9: true,
        10: true,
      }),
    );

    api.on("consent", (state) => {
      state.categories.analytics = false;
      throw new Error("consumer");
    });
    const replay = vi.fn();
    const noReplay = vi.fn();
    api.on("consent", replay);
    api.on("change", noReplay);

    expect(replay).toHaveBeenCalledOnce();
    expect(replay.mock.calls[0]?.[0].categories.analytics).toBe(true);
    expect(noReplay).not.toHaveBeenCalled();
    expect(api.getConsent()?.categories.analytics).toBe(true);
  });

  test("gives replayed ready callbacks defensive state copies", () => {
    setTcfApi((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(
          callback,
          tcfData({
            1: true,
            2: false,
            3: false,
            4: false,
            7: true,
            8: true,
            9: true,
            10: true,
          }),
        );
      }
    });
    const api = start();
    api.on("ready", (payload) => {
      if (payload.consent) {
        payload.consent.categories.analytics = false;
      }
    });
    const replay = vi.fn();
    api.on("ready", replay);

    expect(replay.mock.calls[0]?.[0].consent?.categories.analytics).toBe(true);
    expect(api.getConsent()?.categories.analytics).toBe(true);
  });

  test("supports off and unsubscribe without affecting other listeners", () => {
    let callback: TcfApiCallback | undefined;
    setTcfApi((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    const api = start();
    const removedByOff = vi.fn();
    const removedByUnsubscribe = vi.fn();
    const survivor = vi.fn();
    api.on("consent", removedByOff);
    api.off("consent", removedByOff);
    const unsubscribe = api.on("consent", removedByUnsubscribe);
    unsubscribe();
    api.on("consent", survivor);

    invokeTcfCallback(
      callback as TcfApiCallback,
      tcfData({
        1: true,
        2: true,
        3: true,
        4: true,
        7: true,
        8: true,
        9: true,
        10: true,
      }),
    );

    expect(removedByOff).not.toHaveBeenCalled();
    expect(removedByUnsubscribe).not.toHaveBeenCalled();
    expect(survivor).toHaveBeenCalledOnce();
  });

  test("isolates a throwing emitted callback from later callbacks", () => {
    let callback: TcfApiCallback | undefined;
    setTcfApi((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    const api = start();
    api.on("consent", () => {
      throw new Error("consumer");
    });
    const survivor = vi.fn();
    api.on("consent", survivor);

    expect(() =>
      invokeTcfCallback(
        callback as TcfApiCallback,
        tcfData({
          1: true,
          2: true,
          3: true,
          4: true,
          7: true,
          8: true,
          9: true,
          10: true,
        }),
      ),
    ).not.toThrow();
    expect(survivor).toHaveBeenCalledOnce();
  });
});

describe("discovery and teardown", () => {
  test("polls with exponential backoff capped at 250 ms", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-27T12:00:00.000Z"));
    const reads: number[] = [];
    Object.defineProperty(window, "__tcfapi", {
      configurable: true,
      get: () => {
        reads.push(Date.now());
        return undefined;
      },
    });

    start({ timeoutMs: 1000 });
    vi.advanceTimersByTime(560);

    const firstRead = reads[0] ?? 0;
    expect(reads.map((time) => time - firstRead)).toEqual([
      0, 10, 30, 70, 150, 310, 560,
    ]);
  });

  test("discovers a CMP that appears after initialization", () => {
    vi.useFakeTimers();
    const ready = vi.fn();
    const api = start({ timeoutMs: 100 });
    api.on("ready", ready);

    vi.advanceTimersByTime(9);
    setTcfApi((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(callback, {
          eventStatus: "cmpuishown",
          gdprApplies: true,
          listenerId: 40,
        });
      }
    });
    vi.advanceTimersByTime(1);

    expect(ready).toHaveBeenCalledWith({ source: "tcf", consent: null });
  });

  test("removes a delayed CMP listener when synchronous ready resets the bridge", () => {
    vi.useFakeTimers();
    const external = vi.fn<TcfApi>(
      (command, _version, callback, listenerId) => {
        if (command === "addEventListener") {
          invokeTcfCallback(
            callback,
            tcfData(
              {
                1: true,
                2: true,
                3: true,
                4: true,
                7: true,
                8: true,
                9: true,
                10: true,
              },
              { listenerId: 88 },
            ),
          );
        } else {
          expect(listenerId).toBe(88);
        }
      },
    );
    const api = start({ timeoutMs: 100 });
    api.on("ready", () => api.reset());
    setTcfApi(external);

    vi.advanceTimersByTime(10);

    expect(external.mock.calls.map(([command]) => command)).toEqual([
      "addEventListener",
      "removeEventListener",
    ]);
    expect(api.getConsent()).toBeNull();
  });

  test("emits one replayable none outcome at the deadline", () => {
    vi.useFakeTimers();
    const ready = vi.fn();
    const api = start({ timeoutMs: 25 });
    api.on("ready", ready);

    vi.advanceTimersByTime(24);
    expect(ready).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ready).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });

    const replay = vi.fn();
    api.on("ready", replay);
    vi.advanceTimersByTime(1000);
    expect(replay).toHaveBeenCalledOnce();
  });

  test("does not accept a CMP discovered after a delayed polling deadline", () => {
    vi.useFakeTimers();
    const startedAt = new Date("2026-07-27T00:00:00.000Z");
    vi.setSystemTime(startedAt);
    const ready = vi.fn();
    const api = start({ timeoutMs: 10 });
    api.on("ready", ready);

    vi.setSystemTime(new Date(startedAt.getTime() + 11));
    const late = vi.fn<TcfApi>();
    setTcfApi(late);
    vi.runOnlyPendingTimers();

    expect(late).not.toHaveBeenCalled();
    expect(ready).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
  });

  test("retries a throwing CMP API until it becomes callable", () => {
    vi.useFakeTimers();
    let throws = true;
    const external = vi.fn<TcfApi>(() => {
      if (throws) {
        throw new Error("loading");
      }
    });
    setTcfApi(external);
    const ready = vi.fn();
    const api = start({ timeoutMs: 50 });
    api.on("ready", ready);
    expect(ready).not.toHaveBeenCalled();

    throws = false;
    external.mockImplementation((_command, _version, callback) => {
      invokeTcfCallback(callback, {
        eventStatus: "cmpuishown",
        gdprApplies: true,
        listenerId: 42,
      });
    });
    vi.advanceTimersByTime(10);
    expect(external).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledWith({ source: "tcf", consent: null });
  });

  test("keeps polling when CMP listener registration fails synchronously", () => {
    vi.useFakeTimers();
    const failing = vi.fn<TcfApi>((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(callback, {}, false);
      }
    });
    setTcfApi(failing);
    const ready = vi.fn();
    const api = start({ timeoutMs: 50 });
    api.on("ready", ready);

    expect(ready).not.toHaveBeenCalled();

    const replacement = vi.fn<TcfApi>((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(callback, {
          eventStatus: "cmpuishown",
          gdprApplies: true,
          listenerId: 43,
        });
      }
    });
    setTcfApi(replacement);
    vi.advanceTimersByTime(10);

    expect(failing).toHaveBeenCalledOnce();
    expect(replacement).toHaveBeenCalledWith(
      "addEventListener",
      2,
      expect.any(Function),
    );
    expect(ready).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "tcf", consent: null });
  });

  test("activates fallback after synchronous registration failures reach the deadline", () => {
    vi.useFakeTimers();
    const failing = vi.fn<TcfApi>((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(callback, {}, false);
      }
    });
    setTcfApi(failing);
    const fallback = new FallbackStub();
    const factory = vi.fn(() => fallback);
    const ready = vi.fn();
    const api = start({ timeoutMs: 10, fallback: factory });
    api.on("ready", ready);

    expect(ready).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10);
    expect(factory).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalled();

    fallback.emitReady(null);

    expect(failing).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "fallback", consent: null });
  });

  test("keeps polling when CMP listener registration fails asynchronously", () => {
    vi.useFakeTimers();
    let rejectRegistration: (() => void) | undefined;
    const failing = vi.fn<TcfApi>((command, _version, callback) => {
      if (command === "addEventListener") {
        rejectRegistration = () => invokeTcfCallback(callback, {}, false);
      }
    });
    setTcfApi(failing);
    const ready = vi.fn();
    const api = start({ timeoutMs: 50 });
    api.on("ready", ready);

    rejectRegistration?.();
    expect(ready).not.toHaveBeenCalled();

    const replacement = vi.fn<TcfApi>((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(callback, {
          eventStatus: "cmpuishown",
          gdprApplies: true,
          listenerId: 44,
        });
      }
    });
    setTcfApi(replacement);
    vi.advanceTimersByTime(20);

    expect(replacement).toHaveBeenCalledWith(
      "addEventListener",
      2,
      expect.any(Function),
    );
    expect(ready).toHaveBeenCalledWith({ source: "tcf", consent: null });
  });

  test("ignores unsuccessful callbacks after listener registration succeeds", () => {
    vi.useFakeTimers();
    let callback: TcfApiCallback | undefined;
    const external = vi.fn<TcfApi>((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
        invokeTcfCallback(registered, {
          eventStatus: "cmpuishown",
          gdprApplies: true,
          listenerId: 47,
        });
      }
    });
    setTcfApi(external);
    const ready = vi.fn();
    const api = start({ timeoutMs: 50 });
    api.on("ready", ready);

    invokeTcfCallback(callback as TcfApiCallback, {}, false);
    vi.advanceTimersByTime(50);

    expect(external).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "tcf", consent: null });
  });

  test("keeps confirmed listener updates active after the discovery deadline", () => {
    vi.useFakeTimers();
    const startedAt = new Date("2026-07-27T00:00:00.000Z");
    vi.setSystemTime(startedAt);
    let callback: TcfApiCallback | undefined;
    const external = vi.fn<TcfApi>((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
        invokeTcfCallback(registered, {
          eventStatus: "cmpuishown",
          gdprApplies: true,
          listenerId: 48,
        });
      }
    });
    setTcfApi(external);
    const fallback = new FallbackStub();
    const factory = vi.fn(() => fallback);
    const api = start({ timeoutMs: 10, fallback: factory });
    const ready = vi.fn();
    const consent = vi.fn();
    api.on("ready", ready);
    api.on("consent", consent);

    expect(ready).toHaveBeenCalledWith({ source: "tcf", consent: null });
    vi.setSystemTime(new Date(startedAt.getTime() + 11));
    invokeTcfCallback(
      callback as TcfApiCallback,
      tcfData(
        {
          1: true,
          2: false,
          3: false,
          4: false,
          7: true,
          8: true,
          9: true,
          10: true,
        },
        { eventStatus: "useractioncomplete", listenerId: 48 },
      ),
    );

    expect(factory).not.toHaveBeenCalled();
    expect(consent).toHaveBeenCalledOnce();
    expect(api.getConsent()).toMatchObject({
      source: "tcf",
      categories: {
        necessary: true,
        analytics: true,
        marketing: false,
      },
    });
    expect(external.mock.calls.map(([command]) => command)).toEqual([
      "addEventListener",
    ]);
  });

  test("discovers a replacement without registering a silent stub twice", () => {
    vi.useFakeTimers();
    const silent = vi.fn<TcfApi>();
    setTcfApi(silent);
    const ready = vi.fn();
    const api = start({ timeoutMs: 100 });
    api.on("ready", ready);

    vi.advanceTimersByTime(10);
    expect(silent).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalled();

    const replacement = vi.fn<TcfApi>((command, _version, callback) => {
      if (command === "addEventListener") {
        invokeTcfCallback(callback, {
          eventStatus: "cmpuishown",
          gdprApplies: true,
          listenerId: 46,
        });
      }
    });
    setTcfApi(replacement);
    vi.advanceTimersByTime(20);

    expect(silent).toHaveBeenCalledOnce();
    expect(replacement).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "tcf", consent: null });
  });

  test("activates fallback after asynchronous registration rejection", () => {
    vi.useFakeTimers();
    let rejectRegistration: (() => void) | undefined;
    const failing = vi.fn<TcfApi>((command, _version, callback) => {
      if (command === "addEventListener") {
        rejectRegistration = () => invokeTcfCallback(callback, {}, false);
      }
    });
    setTcfApi(failing);
    const fallback = new FallbackStub();
    const factory = vi.fn(() => fallback);
    const ready = vi.fn();
    const api = start({ timeoutMs: 10, fallback: factory });
    api.on("ready", ready);

    rejectRegistration?.();
    vi.advanceTimersByTime(10);

    expect(factory).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalled();
    fallback.emitReady(null);
    expect(ready).toHaveBeenCalledWith({ source: "fallback", consent: null });
  });

  test("rejects and removes listener confirmation delivered after the deadline", () => {
    vi.useFakeTimers();
    const startedAt = new Date("2026-07-27T00:00:00.000Z");
    vi.setSystemTime(startedAt);
    let callback: TcfApiCallback | undefined;
    const external = vi.fn<TcfApi>(
      (command, _version, registered, listenerId) => {
        if (command === "addEventListener") {
          callback = registered;
        } else {
          expect(command).toBe("removeEventListener");
          expect(listenerId).toBe(45);
        }
      },
    );
    setTcfApi(external);
    const ready = vi.fn();
    const consent = vi.fn();
    const api = start({ timeoutMs: 10 });
    api.on("ready", ready);
    api.on("consent", consent);

    vi.setSystemTime(new Date(startedAt.getTime() + 11));
    invokeTcfCallback(callback as TcfApiCallback, {
      eventStatus: "cmpuishown",
      gdprApplies: true,
      listenerId: 45,
    });

    expect(external.mock.calls.map(([command]) => command)).toEqual([
      "addEventListener",
      "removeEventListener",
    ]);
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
    expect(consent).not.toHaveBeenCalled();
  });

  test("removes the exact CMP listener during teardown", () => {
    let callback: TcfApiCallback | undefined;
    const external = vi.fn<TcfApi>(
      (command, _version, registered, parameter) => {
        if (command === "addEventListener") {
          callback = registered;
        } else {
          expect(parameter).toBe(73);
        }
      },
    );
    setTcfApi(external);
    const api = start();
    invokeTcfCallback(callback as TcfApiCallback, {
      eventStatus: "cmpuishown",
      gdprApplies: true,
      listenerId: 73,
      purpose: { consents: {} },
    });

    api.reset();

    expect(external.mock.calls.map(([command]) => command)).toEqual([
      "addEventListener",
      "removeEventListener",
    ]);
  });

  test("removes the listener through a CMP that replaced the queued stub", () => {
    let callback: TcfApiCallback | undefined;
    const stub = vi.fn<TcfApi>((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    const cmp = vi.fn<TcfApi>((command, _version, _registered, listenerId) => {
      expect(command).toBe("removeEventListener");
      expect(listenerId).toBe(74);
    });
    setTcfApi(stub);
    const api = start();
    setTcfApi(cmp);
    invokeTcfCallback(callback as TcfApiCallback, {
      eventStatus: "cmpuishown",
      gdprApplies: true,
      listenerId: 74,
      purpose: { consents: {} },
    });

    api.reset();

    expect(stub.mock.calls.map(([command]) => command)).toEqual([
      "addEventListener",
    ]);
    expect(cmp).toHaveBeenCalledOnce();
  });

  test("retains the CMP that confirmed the listener for teardown", () => {
    let callback: TcfApiCallback | undefined;
    const owner = vi.fn<TcfApi>((command, _version, registered, listenerId) => {
      if (command === "addEventListener") {
        callback = registered;
      } else {
        expect(command).toBe("removeEventListener");
        expect(listenerId).toBe(75);
      }
    });
    const replacement = vi.fn<TcfApi>();
    setTcfApi(owner);
    const api = start();
    invokeTcfCallback(callback as TcfApiCallback, {
      eventStatus: "cmpuishown",
      gdprApplies: true,
      listenerId: 75,
      purpose: { consents: {} },
    });
    setTcfApi(replacement);

    api.reset();

    expect(owner.mock.calls.map(([command]) => command)).toEqual([
      "addEventListener",
      "removeEventListener",
    ]);
    expect(replacement).not.toHaveBeenCalled();
  });

  test("ignores a non-numeric listener ID instead of removing the wrong listener", () => {
    let callback: TcfApiCallback | undefined;
    const external = vi.fn<TcfApi>((command, _version, registered) => {
      if (command === "addEventListener") {
        callback = registered;
      }
    });
    setTcfApi(external);
    const api = start();
    invokeTcfCallback(
      callback as TcfApiCallback,
      {
        eventStatus: "cmpuishown",
        gdprApplies: true,
        listenerId: "not-a-v2-listener",
        purpose: { consents: {} },
      } as unknown as StubTcData,
    );

    api.reset();

    expect(external.mock.calls.map(([command]) => command)).toEqual([
      "addEventListener",
    ]);
  });

  test("reset cancels polling and clears all bridge memory", () => {
    vi.useFakeTimers();
    const ready = vi.fn();
    const api = start({ timeoutMs: 50 });
    api.on("ready", ready);
    api.reset();
    vi.advanceTimersByTime(100);

    expect(ready).not.toHaveBeenCalled();
    expect(api.getConsent()).toBeNull();
    expect(api.on("ready", ready)).toEqual(expect.any(Function));
    expect(ready).not.toHaveBeenCalled();
  });
});

describe("fallback handoff", () => {
  test("makes non-null fallback ready consent active before ready callbacks", () => {
    vi.useFakeTimers();
    const fallback = new FallbackStub();
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    const readyConsent = vi.fn();
    const consent = vi.fn();
    api.on("ready", (payload) => {
      readyConsent(api.getConsent());
      expect(payload.consent).toEqual(api.getConsent());
      if (payload.consent) {
        payload.consent.categories.analytics = false;
      }
    });
    api.on("consent", consent);
    vi.advanceTimersByTime(10);

    fallback.emitReady({
      categories: { necessary: true, analytics: true },
      services: { ga: true },
    });

    expect(readyConsent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "fallback",
        categories: { necessary: true, analytics: true },
        services: { ga: true },
      }),
    );
    expect(consent).toHaveBeenCalledOnce();
    const replay = vi.fn();
    api.on("ready", replay);
    expect(replay.mock.calls[0]?.[0].consent?.categories.analytics).toBe(true);
    expect(api.getConsent()?.categories.analytics).toBe(true);
  });

  test("proxies fallback ready, consent, change, and service choices", () => {
    vi.useFakeTimers();
    const fallback = new FallbackStub();
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    const events: Array<keyof BridgeEvents> = [];
    const ready = vi.fn(() => events.push("ready"));
    const consent = vi.fn(() => events.push("consent"));
    const change = vi.fn(() => events.push("change"));
    api.on("ready", ready);
    api.on("consent", consent);
    api.on("change", change);

    vi.advanceTimersByTime(10);
    expect(ready).not.toHaveBeenCalled();
    fallback.emitReady(null);
    expect(ready).toHaveBeenCalledWith({ source: "fallback", consent: null });

    fallback.emit("consent", {
      categories: { necessary: true, analytics: true },
      services: { ga: true },
    });
    fallback.emit("change", {
      categories: { necessary: true, analytics: false },
      services: { ga: false },
    });

    expect(events).toEqual(["ready", "consent", "change"]);
    expect(api.getConsent()).toMatchObject({
      source: "fallback",
      gdprApplies: null,
      categories: { necessary: true, analytics: false },
      services: { ga: false },
    });
  });

  test("does not emit none before a fallback establishes ready", () => {
    vi.useFakeTimers();
    const fallback = new FallbackStub();
    const ready = vi.fn();
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    api.on("ready", ready);

    vi.advanceTimersByTime(10);
    expect(ready).not.toHaveBeenCalled();
    fallback.emitReady(null);
    expect(ready.mock.calls.map(([payload]) => payload.source)).toEqual([
      "fallback",
    ]);
  });

  test.each([
    ["returns", false],
    ["then throws", true],
  ])(
    "activates the fallback once when a synchronous confirmation arrives after the deadline and the CMP %s",
    (_name, throws) => {
      vi.useFakeTimers();
      const startedAt = new Date("2026-07-27T00:00:00.000Z");
      vi.setSystemTime(startedAt);
      const external = vi.fn<TcfApi>((command, _version, callback) => {
        if (command !== "addEventListener") {
          return;
        }
        // Registration itself blocks past the deadline before confirming.
        vi.setSystemTime(new Date(startedAt.getTime() + 11));
        invokeTcfCallback(callback, {
          eventStatus: "cmpuishown",
          gdprApplies: true,
          listenerId: 49,
        });
        if (throws) {
          throw new Error("late CMP failure");
        }
      });
      setTcfApi(external);
      const fallbacks: FallbackStub[] = [];
      const factory = vi.fn(() => {
        const fallback = new FallbackStub();
        fallbacks.push(fallback);
        return fallback;
      });
      const api = start({ timeoutMs: 10, fallback: factory });
      const ready = vi.fn();
      const consent = vi.fn();
      const change = vi.fn();
      api.on("ready", ready);
      api.on("consent", consent);
      api.on("change", change);
      vi.advanceTimersByTime(1000);

      expect(external.mock.calls.map(([command]) => command)).toEqual([
        "addEventListener",
        "removeEventListener",
      ]);
      expect(factory).toHaveBeenCalledOnce();
      expect(fallbacks[0]?.listenerCount()).toBe(3);

      fallbacks[0]?.emitReady(null);
      fallbacks[0]?.emit("consent", {
        categories: { necessary: true, analytics: true },
        services: {},
      });
      expect(ready).toHaveBeenCalledOnce();
      expect(ready).toHaveBeenCalledWith({ source: "fallback", consent: null });
      expect(consent).toHaveBeenCalledOnce();
      expect(change).not.toHaveBeenCalled();
    },
  );

  test("does not call an inherited fallback from a polluted Object.prototype", () => {
    vi.useFakeTimers();
    const inherited = vi.fn(() => new FallbackStub());
    const ready = vi.fn();
    withPollutedPrototype({ fallback: inherited }, () => {
      const api = start({ timeoutMs: 10 });
      api.on("ready", ready);
      vi.advanceTimersByTime(10);
    });

    expect(inherited).not.toHaveBeenCalled();
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
  });

  test.each<[string, Record<string, unknown>, unknown]>([
    ["consent", { consent: { categories: { a: true }, services: {} } }, {}],
    ["categories", { categories: { a: true } }, { consent: { services: {} } }],
    [
      "services",
      { services: { a: true } },
      { consent: { categories: { a: true } } },
    ],
  ])(
    "ignores a fallback ready payload whose %s is only inherited from a polluted Object.prototype",
    (_name, pollution, payload) => {
      vi.useFakeTimers();
      let forward: ((payload: unknown) => void) | undefined;
      const fallback = {
        getConsent: () => null,
        on: (event: string, callback: (payload: unknown) => void) => {
          if (event === "ready") {
            forward = callback;
          }
          return () => {};
        },
        off: () => {},
      } as unknown as BridgeFallbackApi;
      const api = start({ timeoutMs: 10, fallback: () => fallback });
      vi.advanceTimersByTime(10);

      const observed = withPollutedPrototype(pollution, () => {
        forward?.(payload);
        return api.getConsent();
      });

      expect(forward).toBeDefined();
      expect(observed).toBeNull();
    },
  );

  test("fails closed to none when the fallback factory throws", () => {
    vi.useFakeTimers();
    const api = start({
      timeoutMs: 10,
      fallback: () => {
        throw new Error("factory");
      },
    });
    const ready = vi.fn();
    api.on("ready", ready);

    expect(() => vi.advanceTimersByTime(10)).not.toThrow();
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
  });

  test("fails closed when the fallback API is malformed", () => {
    vi.useFakeTimers();
    const api = start({
      timeoutMs: 10,
      fallback: () => ({}) as BridgeFallbackApi,
    });
    const ready = vi.fn();
    api.on("ready", ready);

    vi.advanceTimersByTime(10);
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
  });

  test("cleans an earlier fallback subscription when a later one throws", () => {
    vi.useFakeTimers();
    const unsubscribeReady = vi.fn();
    const fallback = {
      getConsent: () => null,
      on: vi.fn((event: string) => {
        if (event === "ready") {
          return unsubscribeReady;
        }
        throw new Error("subscription");
      }),
      off: vi.fn(),
    } as unknown as BridgeFallbackApi;
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    const ready = vi.fn();
    api.on("ready", ready);

    vi.advanceTimersByTime(10);

    expect(unsubscribeReady).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
  });

  test("does not publish synchronous fallback replay before every subscription succeeds", () => {
    vi.useFakeTimers();
    const unsubscribeReady = vi.fn();
    const fallback = {
      getConsent: () => null,
      on: vi.fn(
        (
          event: string,
          callback: (payload: BridgeFallbackReadyEvent) => void,
        ) => {
          if (event === "ready") {
            callback({
              consent: {
                categories: { necessary: true, analytics: true },
                services: { ga: true },
              },
            });
            return unsubscribeReady;
          }
          throw new Error("subscription");
        },
      ),
      off: vi.fn(),
    } as unknown as BridgeFallbackApi;
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    const ready = vi.fn();
    const consent = vi.fn();
    api.on("ready", ready);
    api.on("consent", consent);

    vi.advanceTimersByTime(10);

    expect(unsubscribeReady).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
    expect(consent).not.toHaveBeenCalled();
    expect(api.getConsent()).toBeNull();
  });

  test("discards staged fallback events when a subscription is not removable", () => {
    vi.useFakeTimers();
    const unsubscribeReady = vi.fn();
    const unsubscribeConsent = vi.fn();
    const fallback = {
      getConsent: () => null,
      on: vi.fn(
        (
          event: string,
          callback:
            | ((payload: BridgeFallbackReadyEvent) => void)
            | ((payload: BridgeFallbackConsentState) => void),
        ) => {
          if (event === "ready") {
            (callback as (payload: BridgeFallbackReadyEvent) => void)({
              consent: null,
            });
            return unsubscribeReady;
          }
          if (event === "consent") {
            (callback as (payload: BridgeFallbackConsentState) => void)({
              categories: { necessary: true, analytics: true },
              services: { ga: true },
            });
            return unsubscribeConsent;
          }
          return undefined;
        },
      ),
      off: vi.fn(),
    } as unknown as BridgeFallbackApi;
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    const ready = vi.fn();
    const consent = vi.fn();
    api.on("ready", ready);
    api.on("consent", consent);

    vi.advanceTimersByTime(10);

    expect(unsubscribeReady).toHaveBeenCalledOnce();
    expect(unsubscribeConsent).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith({ source: "none", consent: null });
    expect(consent).not.toHaveBeenCalled();
    expect(api.getConsent()).toBeNull();
  });

  test("ignores captured fallback callbacks invoked after reset", () => {
    vi.useFakeTimers();
    const callbacks = new Map<string, (payload: unknown) => void>();
    const fallback = {
      getConsent: () => null,
      on: vi.fn((event: string, callback: (payload: unknown) => void) => {
        callbacks.set(event, callback);
        return vi.fn();
      }),
      off: vi.fn(),
    } as unknown as BridgeFallbackApi;
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    vi.advanceTimersByTime(10);
    api.reset();

    callbacks.get("ready")?.({
      consent: {
        categories: { necessary: true, analytics: true },
        services: { ga: true },
      },
    });
    callbacks.get("consent")?.({
      categories: { necessary: true, analytics: true },
      services: { ga: true },
    });
    callbacks.get("change")?.({
      categories: { necessary: true, analytics: false },
      services: { ga: false },
    });

    expect(api.getConsent()).toBeNull();
  });

  test("tears down every subscription when staged fallback replay resets", () => {
    vi.useFakeTimers();
    const unsubscribeReady = vi.fn();
    const unsubscribeConsent = vi.fn();
    const unsubscribeChange = vi.fn();
    const subscribedEvents: string[] = [];
    const fallback = {
      getConsent: () => null,
      on: vi.fn(
        (
          event: string,
          callback: (payload: BridgeFallbackReadyEvent) => void,
        ) => {
          subscribedEvents.push(event);
          if (event === "ready") {
            callback({ consent: null });
            return unsubscribeReady;
          }
          return event === "consent" ? unsubscribeConsent : unsubscribeChange;
        },
      ),
      off: vi.fn(),
    } as unknown as BridgeFallbackApi;
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    api.on("ready", () => api.reset());

    vi.advanceTimersByTime(10);

    expect(unsubscribeReady).toHaveBeenCalledOnce();
    expect(unsubscribeConsent).toHaveBeenCalledOnce();
    expect(unsubscribeChange).toHaveBeenCalledOnce();
    expect(subscribedEvents).toEqual(["ready", "consent", "change"]);
    expect(api.getConsent()).toBeNull();
  });

  test("unsubscribes forwarding without calling the fallback reset", () => {
    vi.useFakeTimers();
    const fallback = new FallbackStub();
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    vi.advanceTimersByTime(10);
    expect(fallback.listenerCount()).toBe(3);

    api.reset();

    expect(fallback.listenerCount()).toBe(0);
    expect(fallback.reset).not.toHaveBeenCalled();
  });

  test("fingerprints categories and services in deterministic code-unit order without localeCompare", () => {
    vi.useFakeTimers();
    const localeCompare = vi.spyOn(String.prototype, "localeCompare");
    const fallback = new FallbackStub();
    const api = start({ timeoutMs: 10, fallback: () => fallback });
    const consent = vi.fn();
    const change = vi.fn();
    api.on("consent", consent);
    api.on("change", change);

    vi.advanceTimersByTime(10);
    fallback.emitReady(null);
    fallback.emit("consent", {
      categories: {
        necessary: true,
        ab: false,
        "a\u00adb": true,
        ä: true,
        z: false,
        A: true,
        a: false,
        "a,": true,
      },
      services: {
        ab: false,
        "a\u00adb": true,
        ä: true,
        z: false,
        A: true,
        a: false,
        "a,": true,
      },
    });
    fallback.emit("change", {
      categories: {
        "a,": true,
        a: false,
        A: true,
        z: false,
        ä: true,
        "a\u00adb": true,
        ab: false,
        necessary: true,
      },
      services: {
        "a,": true,
        a: false,
        A: true,
        z: false,
        ä: true,
        "a\u00adb": true,
        ab: false,
      },
    });

    expect(consent).toHaveBeenCalledOnce();
    expect(change).not.toHaveBeenCalled();
    expect(localeCompare).not.toHaveBeenCalled();

    fallback.emit("change", {
      categories: {
        "a,": true,
        a: false,
        A: true,
        z: false,
        ä: true,
        "a\u00adb": false,
        ab: false,
        necessary: true,
      },
      services: {
        "a,": true,
        a: false,
        A: true,
        z: false,
        ä: true,
        "a\u00adb": true,
        ab: false,
      },
    });

    expect(change).toHaveBeenCalledOnce();
  });
});

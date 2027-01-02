// SPDX-License-Identifier: MIT
/**
 * Determines how TCF purpose grants become one libreconsent category grant.
 */
export interface PurposeMapping {
  /** TCF purpose IDs inspected for this category. */
  purposes: readonly number[];
  /** Whether every purpose or at least one purpose must be granted. */
  match: "all" | "any";
}

/**
 * A core-compatible consent shape accepted from an injected fallback.
 *
 * The bridge intentionally reads only categories and services. Identifiers,
 * revisions, timestamps, and other core-only metadata never become fabricated
 * bridge state.
 */
export interface BridgeFallbackConsentState {
  /** Effective fallback category choices. */
  categories: Record<string, boolean>;
  /** Effective fallback service choices. */
  services: Record<string, boolean>;
}

/**
 * The part of a fallback `ready` payload the bridge consumes.
 */
export interface BridgeFallbackReadyEvent {
  /** Active fallback consent, or null while the fallback awaits a decision. */
  consent: BridgeFallbackConsentState | null;
}

/**
 * Read and event surface required from a dependency-free fallback factory.
 *
 * `@libreconsent/core`'s `ConsentApi` satisfies this structure, but the bridge
 * does not import or bundle core. Write methods remain owned by the returned
 * core API and are deliberately not exposed through `BridgeApi`.
 */
export interface BridgeFallbackApi {
  /** Returns the fallback's active consent state. */
  getConsent(): BridgeFallbackConsentState | null;
  /** Subscribes to a core-compatible lifecycle event. */
  on(
    event: "ready",
    callback: (payload: BridgeFallbackReadyEvent) => void,
  ): () => void;
  /** Subscribes to a core-compatible consent event. */
  on(
    event: "consent" | "change",
    callback: (payload: BridgeFallbackConsentState) => void,
  ): () => void;
  /** Removes a core-compatible lifecycle event callback. */
  off(
    event: "ready",
    callback: (payload: BridgeFallbackReadyEvent) => void,
  ): void;
  /** Removes a core-compatible consent event callback. */
  off(
    event: "consent" | "change",
    callback: (payload: BridgeFallbackConsentState) => void,
  ): void;
}

/**
 * Public bridge initialization configuration.
 */
export interface BridgeConfig {
  /**
   * Positive integer deadline for successful listener confirmation
   * (1 to 2147483647 ms).
   *
   * The deadline is absolute from initialization and defaults to 3000 ms.
   */
  timeoutMs?: number;
  /**
   * Complete replacement for `DEFAULT_PURPOSE_MAPPING`.
   *
   * `necessary` is always granted and cannot be configured here.
   */
  purposeMapping?: Record<string, PurposeMapping>;
  /**
   * Creates a full libreconsent API only after CMP discovery times out.
   *
   * The bridge proxies its read/events surface and never calls its destructive
   * `reset()`. The host still owns the full API returned by this factory.
   */
  fallback?: () => BridgeFallbackApi;
}

/**
 * A truthful consent observation exposed by the read-only bridge.
 */
export interface BridgeConsentState {
  /** System that supplied this observation. */
  source: "tcf" | "fallback";
  /** Effective libreconsent category choices. */
  categories: Record<string, boolean>;
  /** Fallback service choices, or an empty record for purpose-only TCF data. */
  services: Record<string, boolean>;
  /** CMP GDPR applicability, or null for a non-TCF fallback. */
  gdprApplies: boolean | null;
  /** UTC time at which this material state was observed. */
  observedAt: string;
}

/**
 * Replayable bridge initialization payload.
 */
export interface BridgeReadyEvent {
  /** Discovery outcome or active fallback source. */
  source: "tcf" | "none" | "fallback";
  /** Consent available at initialization, or null while undecided. */
  consent: BridgeConsentState | null;
}

/**
 * Events emitted by the bridge.
 */
export interface BridgeEvents {
  /** Emitted once after a source is established or discovery times out. */
  ready: BridgeReadyEvent;
  /** Emitted for the first usable consent observation. */
  consent: BridgeConsentState;
  /** Emitted for later material consent changes. */
  change: BridgeConsentState;
}

/**
 * Read-only bridge API.
 */
export interface BridgeApi {
  /** Returns the latest observed consent, or null when none is active. */
  getConsent(): BridgeConsentState | null;
  /** Subscribes to an event and returns an unsubscribe function. */
  on<K extends keyof BridgeEvents>(
    event: K,
    callback: (payload: BridgeEvents[K]) => void,
  ): () => void;
  /** Removes an event callback. */
  off<K extends keyof BridgeEvents>(
    event: K,
    callback: (payload: BridgeEvents[K]) => void,
  ): void;
  /**
   * Tears down bridge observation and releases the singleton.
   *
   * This never resets or otherwise writes through to an injected fallback.
   */
  reset(): void;
}

interface NormalizedBridgeConfig {
  timeoutMs: number;
  purposeMapping: Readonly<Record<string, PurposeMapping>>;
  fallback: (() => BridgeFallbackApi) | undefined;
}

interface TcfData {
  eventStatus?: unknown;
  gdprApplies?: unknown;
  listenerId?: unknown;
  purpose?: {
    consents?: unknown;
  };
}

type TcfCallback = (data: TcfData, success: boolean) => void;
type TcfApi = (
  command: "addEventListener" | "removeEventListener",
  version: 2,
  callback: TcfCallback | ((success: boolean) => void),
  parameter?: number,
) => void;

declare global {
  interface Window {
    /** External CMP API observed by the read-only bridge. */
    __tcfapi?: TcfApi;
  }
}

const MAX_TIMEOUT_MS = 2_147_483_647;

const DEFAULT_MAPPING_DATA: Record<string, PurposeMapping> = {
  analytics: { purposes: [1, 7, 8, 9, 10], match: "all" },
  marketing: { purposes: [1, 2, 3, 4], match: "all" },
};

function freezeMapping(
  mapping: Record<string, PurposeMapping>,
): Readonly<Record<string, PurposeMapping>> {
  for (const value of Object.values(mapping)) {
    Object.freeze(value.purposes);
    Object.freeze(value);
  }
  return Object.freeze(mapping);
}

/**
 * Strict, deeply frozen category mapping shipped with the bridge.
 */
export const DEFAULT_PURPOSE_MAPPING = freezeMapping(DEFAULT_MAPPING_DATA);

function invalid(path: string, detail: string): never {
  throw new TypeError(`Invalid bridge config at ${path}: ${detail}`);
}

function hasOwn(record: object, key: PropertyKey): boolean {
  return Reflect.apply(Object.prototype.hasOwnProperty, record, [
    key,
  ]) as boolean;
}

/**
 * Reads a property while ignoring any value planted on `Object.prototype`.
 *
 * Omitted optional fields must read as absent, never as a polluted grant.
 * Values exposed through a genuine class prototype stay readable.
 */
function readField<T extends object, K extends keyof T>(
  record: T,
  key: K,
): T[K] | undefined {
  return hasOwn(record, key) || !hasOwn(Object.prototype, key)
    ? record[key]
    : undefined;
}

function normalizeConfig(config: BridgeConfig): NormalizedBridgeConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    invalid("config", "expected an object");
  }

  // Each option is read once, and only `undefined` selects its default.
  const {
    timeoutMs = 3000,
    purposeMapping = DEFAULT_PURPOSE_MAPPING,
    fallback,
  } = {
    timeoutMs: readField(config, "timeoutMs"),
    purposeMapping: readField(config, "purposeMapping"),
    fallback: readField(config, "fallback"),
  };
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs <= 0 ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    invalid("timeoutMs", `expected an integer from 1 to ${MAX_TIMEOUT_MS}`);
  }
  if (fallback !== undefined && typeof fallback !== "function") {
    invalid("fallback", "expected a function");
  }

  if (
    !purposeMapping ||
    typeof purposeMapping !== "object" ||
    Array.isArray(purposeMapping)
  ) {
    invalid("purposeMapping", "expected an object");
  }

  const normalized: Record<string, PurposeMapping> = Object.create(null);
  for (const [rawId, value] of Object.entries(purposeMapping)) {
    const id = rawId.trim();
    if (!id) {
      invalid("purposeMapping", "category IDs must not be empty");
    }
    if (id === "necessary") {
      invalid("purposeMapping.necessary", "necessary cannot be remapped");
    }
    if (id !== rawId) {
      invalid(
        `purposeMapping.${rawId}`,
        "category IDs must not contain padding",
      );
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      invalid(`purposeMapping.${id}`, "expected an object");
    }
    const match = readField(value, "match");
    if (match !== "all" && match !== "any") {
      invalid(`purposeMapping.${id}.match`, 'expected "all" or "any"');
    }
    const suppliedPurposes = readField(value, "purposes");
    if (!Array.isArray(suppliedPurposes) || suppliedPurposes.length === 0) {
      invalid(
        `purposeMapping.${id}.purposes`,
        "expected a non-empty purpose array",
      );
    }
    const purposes: number[] = [];
    for (const [index, purpose] of suppliedPurposes.entries()) {
      if (!Number.isInteger(purpose) || purpose <= 0) {
        invalid(
          `purposeMapping.${id}.purposes[${index}]`,
          "expected a positive integer",
        );
      }
      if (purposes.includes(purpose)) {
        invalid(
          `purposeMapping.${id}.purposes[${index}]`,
          "purpose IDs must be unique",
        );
      }
      purposes.push(purpose);
    }
    normalized[id] = { purposes, match };
  }

  return Object.freeze({
    timeoutMs,
    purposeMapping: freezeMapping(normalized),
    // Always an own key, so a later read cannot reach a polluted prototype.
    fallback,
  });
}

function compareKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sameConfig(
  first: NormalizedBridgeConfig,
  second: NormalizedBridgeConfig,
): boolean {
  if (
    first.timeoutMs !== second.timeoutMs ||
    first.fallback !== second.fallback
  ) {
    return false;
  }
  const firstEntries = Object.entries(first.purposeMapping).sort(([a], [b]) =>
    compareKeys(a, b),
  );
  const secondEntries = Object.entries(second.purposeMapping).sort(([a], [b]) =>
    compareKeys(a, b),
  );
  return (
    firstEntries.length === secondEntries.length &&
    firstEntries.every(([id, mapping], index) => {
      const compared = secondEntries[index];
      return (
        compared?.[0] === id &&
        compared[1].match === mapping.match &&
        compared[1].purposes.length === mapping.purposes.length &&
        mapping.purposes.every(
          (purpose, purposeIndex) =>
            compared[1].purposes[purposeIndex] === purpose,
        )
      );
    })
  );
}

function emptyRecord(): Record<string, boolean> {
  return Object.create(null) as Record<string, boolean>;
}

function cloneState(state: BridgeConsentState): BridgeConsentState {
  return {
    ...state,
    categories: { ...state.categories },
    services: { ...state.services },
  };
}

function cloneReady(payload: BridgeReadyEvent): BridgeReadyEvent {
  return {
    source: payload.source,
    consent: payload.consent ? cloneState(payload.consent) : null,
  };
}

function validBooleanRecord(value: unknown): value is Record<string, boolean> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "boolean")
  );
}

function stateFingerprint(state: BridgeConsentState): string {
  const categories = Object.entries(state.categories).sort(([a], [b]) =>
    compareKeys(a, b),
  );
  const services = Object.entries(state.services).sort(([a], [b]) =>
    compareKeys(a, b),
  );
  return JSON.stringify([
    state.source,
    state.gdprApplies,
    categories,
    services,
  ]);
}

class BridgeLifecycle implements BridgeApi {
  private readonly listeners: {
    [K in keyof BridgeEvents]: Set<(payload: BridgeEvents[K]) => void>;
  } = {
    ready: new Set(),
    consent: new Set(),
    change: new Set(),
  };

  private active: BridgeConsentState | null = null;
  private activeFingerprint: string | null = null;
  private readyPayload: BridgeReadyEvent | null = null;
  private consentHasFired = false;
  private invalidated = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly startedAt = Date.now();
  private backoffMs = 10;
  private tcfApi: TcfApi | null = null;
  private listenerId: number | null = null;
  private listenerApi: TcfApi | null = null;
  private fallbackActivated = false;
  private fallbackUnsubscribes: Array<() => void> = [];

  constructor(
    private readonly config: NormalizedBridgeConfig,
    private readonly release: (lifecycle: BridgeLifecycle) => void,
  ) {
    this.poll();
  }

  getConsent(): BridgeConsentState | null {
    return this.active ? cloneState(this.active) : null;
  }

  on<K extends keyof BridgeEvents>(
    event: K,
    callback: (payload: BridgeEvents[K]) => void,
  ): () => void {
    if (this.invalidated) {
      return () => {};
    }
    this.listeners[event].add(callback);
    try {
      if (event === "ready" && this.readyPayload) {
        callback(cloneReady(this.readyPayload) as BridgeEvents[K]);
      } else if (event === "consent" && this.consentHasFired && this.active) {
        callback(cloneState(this.active) as BridgeEvents[K]);
      }
    } catch {
      // Consumer callbacks cannot interrupt bridge observation.
    }
    return () => this.off(event, callback);
  }

  off<K extends keyof BridgeEvents>(
    event: K,
    callback: (payload: BridgeEvents[K]) => void,
  ): void {
    this.listeners[event].delete(callback);
  }

  reset(): void {
    if (this.invalidated) {
      return;
    }
    this.invalidated = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.listenerId !== null) {
      this.removeTcfListener(this.listenerId, this.listenerApi ?? this.tcfApi);
    }
    this.tcfApi = null;
    this.listenerId = null;
    this.listenerApi = null;
    for (const unsubscribe of this.fallbackUnsubscribes.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // External fallback teardown failures stay isolated.
      }
    }
    this.active = null;
    this.activeFingerprint = null;
    this.readyPayload = null;
    for (const listeners of Object.values(this.listeners)) {
      listeners.clear();
    }
    this.release(this);
  }

  getNormalizedConfig(): NormalizedBridgeConfig {
    return this.config;
  }

  private poll(): void {
    if (this.invalidated) {
      return;
    }
    const elapsed = Date.now() - this.startedAt;
    const remaining = this.config.timeoutMs - elapsed;
    if (remaining <= 0) {
      this.tcfApi = null;
      this.activateFallback();
      return;
    }
    let candidate: TcfApi | undefined;
    try {
      const externalApi =
        typeof window !== "undefined"
          ? Reflect.get(window, "__tcfapi")
          : undefined;
      candidate = typeof externalApi === "function" ? externalApi : undefined;
    } catch {
      candidate = undefined;
    }

    if (candidate && candidate === this.tcfApi) {
      this.schedulePoll();
      return;
    }

    if (candidate) {
      this.tcfApi = candidate;
      try {
        let registrationReturned = false;
        let registrationConfirmed = false;
        let synchronousRegistrationFailed = false;
        candidate("addEventListener", 2, (data, success) => {
          if (!registrationReturned && success === false) {
            synchronousRegistrationFailed = true;
            return;
          }
          if (synchronousRegistrationFailed) {
            return;
          }
          if (this.invalidated) {
            if (success === true && data && typeof data === "object") {
              try {
                const lateListenerId = data.listenerId;
                if (typeof lateListenerId === "number") {
                  this.removeTcfListener(
                    lateListenerId,
                    this.resolveTcfApi(candidate),
                  );
                }
              } catch {
                // A late CMP callback may only attempt to remove its own listener.
              }
            }
            return;
          }
          if (this.tcfApi !== candidate) {
            if (success === true && data && typeof data === "object") {
              const staleListenerId = data.listenerId;
              if (typeof staleListenerId === "number") {
                this.removeTcfListener(
                  staleListenerId,
                  this.resolveTcfApi(candidate),
                );
              }
            }
            return;
          }
          if (
            !registrationConfirmed &&
            Date.now() - this.startedAt >= this.config.timeoutMs
          ) {
            if (success === true && data && typeof data === "object") {
              const lateListenerId = data.listenerId;
              if (typeof lateListenerId === "number") {
                this.removeTcfListener(
                  lateListenerId,
                  this.resolveTcfApi(candidate),
                );
              }
            }
            this.tcfApi = null;
            if (this.timer !== null) {
              clearTimeout(this.timer);
              this.timer = null;
            }
            this.activateFallback();
            return;
          }
          if (success === false) {
            if (registrationConfirmed) {
              return;
            }
            this.tcfApi = null;
            if (this.timer !== null) {
              clearTimeout(this.timer);
              this.timer = null;
            }
            this.schedulePoll();
            return;
          }
          registrationConfirmed = true;
          if (
            data &&
            typeof data === "object" &&
            typeof data.listenerId === "number" &&
            this.listenerId === null
          ) {
            this.listenerApi = this.resolveTcfApi(candidate);
            this.listenerId = data.listenerId;
          }
          this.handleTcf(data, success);
          if (success === true) {
            this.emitReady("tcf", this.active);
            if (this.timer !== null) {
              clearTimeout(this.timer);
              this.timer = null;
            }
          }
        });
        registrationReturned = true;
        if (this.readyPayload) {
          return;
        }
        if (synchronousRegistrationFailed) {
          if (this.tcfApi === candidate) {
            this.tcfApi = null;
          }
        } else {
          this.schedulePoll();
          return;
        }
        if (this.tcfApi === candidate) {
          this.tcfApi = null;
        }
      } catch {
        if (this.tcfApi === candidate) {
          this.tcfApi = null;
        }
        // A present but unusable API remains eligible for retry until timeout.
      }
    }
    if (this.invalidated) {
      return;
    }

    this.schedulePoll();
  }

  private schedulePoll(): void {
    if (this.invalidated || this.readyPayload || this.timer !== null) {
      return;
    }
    const elapsed = Date.now() - this.startedAt;
    const remaining = this.config.timeoutMs - elapsed;
    if (remaining <= 0) {
      this.activateFallback();
      return;
    }
    const delay = Math.min(this.backoffMs, remaining);
    this.backoffMs = Math.min(this.backoffMs * 2, 250);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.poll();
    }, delay);
  }

  private resolveTcfApi(fallback: TcfApi | null): TcfApi | null {
    try {
      const activeApi =
        typeof window !== "undefined"
          ? Reflect.get(window, "__tcfapi")
          : undefined;
      if (typeof activeApi === "function") {
        return activeApi;
      }
    } catch {
      // Fall back to the provider used for registration when lookup is blocked.
    }
    return fallback;
  }

  private removeTcfListener(
    listenerId: number,
    teardownApi: TcfApi | null,
  ): void {
    if (!teardownApi) {
      return;
    }
    try {
      teardownApi("removeEventListener", 2, () => {}, listenerId);
    } catch {
      // External CMP teardown failures must not escape host cleanup.
    }
  }

  private readonly handleTcf: TcfCallback = (data, success) => {
    if (
      this.invalidated ||
      success !== true ||
      !data ||
      typeof data !== "object"
    ) {
      return;
    }
    const gdprApplies = readField(data, "gdprApplies");
    if (gdprApplies === false) {
      this.observeTcf(false, null);
      return;
    }
    const eventStatus = readField(data, "eventStatus");
    if (
      gdprApplies !== true ||
      (eventStatus !== "tcloaded" && eventStatus !== "useractioncomplete")
    ) {
      return;
    }
    const purpose = readField(data, "purpose");
    const consents = purpose && readField(purpose, "consents");
    if (!validBooleanRecord(consents)) {
      return;
    }
    this.observeTcf(true, consents);
  };

  private observeTcf(
    gdprApplies: boolean,
    purposeConsents: Record<string, boolean> | null,
  ): void {
    // Own properties only: a CMP may omit refused purposes, and an inherited
    // value on a polluted prototype must never read as a grant.
    const purposeGranted = (purpose: number): boolean =>
      purposeConsents !== null &&
      hasOwn(purposeConsents, purpose) &&
      purposeConsents[purpose] === true;
    const categories = emptyRecord();
    categories.necessary = true;
    for (const [id, mapping] of Object.entries(this.config.purposeMapping)) {
      categories[id] =
        !gdprApplies ||
        (mapping.match === "all"
          ? mapping.purposes.every(purposeGranted)
          : mapping.purposes.some(purposeGranted));
    }
    const state: BridgeConsentState = {
      source: "tcf",
      categories,
      services: emptyRecord(),
      gdprApplies,
      observedAt: new Date().toISOString(),
    };
    this.observe(state);
  }

  private observe(state: BridgeConsentState): void {
    if (this.invalidated) {
      return;
    }
    const fingerprint = stateFingerprint(state);
    if (fingerprint === this.activeFingerprint) {
      return;
    }
    const wasActive = this.active !== null;
    this.active = cloneState(state);
    this.activeFingerprint = fingerprint;
    this.emitReady(state.source, state);
    if (this.invalidated) {
      return;
    }
    if (!this.consentHasFired) {
      this.consentHasFired = true;
      this.emit("consent", state);
    } else if (wasActive) {
      this.emit("change", state);
    }
  }

  private emitReady(
    source: BridgeReadyEvent["source"],
    consent: BridgeConsentState | null,
  ): void {
    if (this.readyPayload || this.invalidated) {
      return;
    }
    this.readyPayload = {
      source,
      consent: consent ? cloneState(consent) : null,
    };
    this.emit("ready", this.readyPayload);
  }

  private activateFallback(): void {
    // A confirmation delivered synchronously but past the deadline activates
    // the fallback inside poll(), which then reaches the deadline itself.
    if (this.invalidated || this.fallbackActivated) {
      return;
    }
    this.fallbackActivated = true;
    const factory = this.config.fallback;
    if (!factory) {
      this.emitReady("none", null);
      return;
    }

    const subscriptions: Array<() => void> = [];
    const pendingObservations: Array<() => void> = [];
    let setupComplete = false;
    const forward = (observation: () => void) => {
      if (setupComplete) {
        observation();
      } else {
        pendingObservations.push(observation);
      }
    };
    const cleanupSubscriptions = () => {
      for (const unsubscribe of subscriptions.splice(0)) {
        try {
          unsubscribe();
        } catch {
          // Partial fallback subscription cleanup remains isolated.
        }
      }
    };

    try {
      const fallback = factory();
      if (
        !fallback ||
        typeof fallback.getConsent !== "function" ||
        typeof fallback.on !== "function" ||
        typeof fallback.off !== "function"
      ) {
        throw new TypeError("fallback did not return a compatible API");
      }
      const onReady = (payload: BridgeFallbackReadyEvent) => {
        if (!payload || typeof payload !== "object") {
          return;
        }
        const supplied = readField(payload, "consent");
        if (supplied !== null && !this.validFallbackState(supplied)) {
          return;
        }
        const state = supplied ? this.fromFallback(supplied) : null;
        forward(() => {
          if (state) {
            this.observe(state);
          } else {
            this.emitReady("fallback", null);
          }
        });
      };
      const onConsent = (state: BridgeFallbackConsentState) => {
        if (this.validFallbackState(state)) {
          const observation = this.fromFallback(state);
          forward(() => this.observe(observation));
        }
      };
      const onChange = (state: BridgeFallbackConsentState) => {
        if (this.validFallbackState(state)) {
          const observation = this.fromFallback(state);
          forward(() => this.observe(observation));
        }
      };
      if (
        !this.registerFallbackSubscription(
          () => fallback.on("ready", onReady),
          "ready",
          subscriptions,
        )
      ) {
        cleanupSubscriptions();
        return;
      }
      if (
        !this.registerFallbackSubscription(
          () => fallback.on("consent", onConsent),
          "consent",
          subscriptions,
        )
      ) {
        cleanupSubscriptions();
        return;
      }
      if (
        !this.registerFallbackSubscription(
          () => fallback.on("change", onChange),
          "change",
          subscriptions,
        )
      ) {
        cleanupSubscriptions();
        return;
      }
      this.fallbackUnsubscribes.push(...subscriptions.splice(0));
    } catch {
      cleanupSubscriptions();
      this.emitReady("none", null);
      return;
    }

    setupComplete = true;
    for (const observation of pendingObservations) {
      if (this.invalidated) {
        return;
      }
      observation();
    }
  }

  private registerFallbackSubscription(
    subscribe: () => () => void,
    event: keyof BridgeEvents,
    subscriptions: Array<() => void>,
  ): boolean {
    const unsubscribe = subscribe();
    if (typeof unsubscribe !== "function") {
      throw new TypeError(`fallback ${event} subscription is not removable`);
    }
    if (this.invalidated) {
      try {
        unsubscribe();
      } catch {
        // A replay-triggered reset still owns and attempts this late teardown.
      }
      return false;
    }
    subscriptions.push(unsubscribe);
    return true;
  }

  private validFallbackState(
    state: BridgeFallbackConsentState | null | undefined,
  ): state is BridgeFallbackConsentState {
    return (
      !!state &&
      typeof state === "object" &&
      validBooleanRecord(readField(state, "categories")) &&
      validBooleanRecord(readField(state, "services"))
    );
  }

  private fromFallback(state: BridgeFallbackConsentState): BridgeConsentState {
    return {
      source: "fallback",
      categories: { ...state.categories },
      services: { ...state.services },
      gdprApplies: null,
      observedAt: new Date().toISOString(),
    };
  }

  private emit<K extends keyof BridgeEvents>(
    event: K,
    payload: BridgeEvents[K],
  ): void {
    for (const callback of [...this.listeners[event]]) {
      try {
        callback(
          (event === "ready"
            ? cloneReady(payload as BridgeReadyEvent)
            : cloneState(payload as BridgeConsentState)) as BridgeEvents[K],
        );
      } catch {
        // Consumer callbacks cannot interrupt bridge or fallback lifecycles.
      }
    }
  }
}

let singleton: BridgeLifecycle | null = null;

/**
 * Initializes the read-only external-CMP bridge.
 *
 * Validation is synchronous. Discovery begins immediately and becomes
 * observable through replayable `ready` and `consent` events.
 */
export function initBridge(config: BridgeConfig = {}): BridgeApi {
  const normalized = normalizeConfig(config);
  if (singleton) {
    if (!sameConfig(singleton.getNormalizedConfig(), normalized)) {
      throw new TypeError(
        "Invalid bridge config at config: initBridge() was already called with a materially different configuration",
      );
    }
    return singleton;
  }
  singleton = new BridgeLifecycle(normalized, (released) => {
    if (singleton === released) {
      singleton = null;
    }
  });
  return singleton;
}

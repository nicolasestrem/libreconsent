// SPDX-License-Identifier: MIT
import type {
  ConsentModeDefaults,
  ConsentModeMappingValue,
  GoogleSignal,
} from "./types";

/** Browser globals consumed by the inline Consent Mode head artifact. */
export interface ConsentModeHeadWindow {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  libreconsentConsentMode?: unknown;
}

interface HeadConsentModeConfig {
  defaults: ConsentModeDefaults;
  mapping: Record<GoogleSignal, ConsentModeMappingValue>;
  waitForUpdate: number;
  adsDataRedaction: boolean;
  urlPassthrough: boolean;
}

const SIGNALS: GoogleSignal[] = [
  "analytics_storage",
  "ad_storage",
  "ad_user_data",
  "ad_personalization",
];

const DEFAULT_MAPPING: Record<GoogleSignal, ConsentModeMappingValue> = {
  analytics_storage: "analytics",
  ad_storage: "marketing",
  ad_user_data: "marketing",
  ad_personalization: "marketing",
};

const deniedEverywhere: HeadConsentModeConfig = {
  defaults: "denied-everywhere",
  mapping: DEFAULT_MAPPING,
  waitForUpdate: 500,
  adsDataRedaction: false,
  urlPassthrough: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(target: object, key: PropertyKey): boolean {
  return Reflect.apply(Object.prototype.hasOwnProperty, target, [key]);
}

function normalizeRegionalDefaults(value: unknown): string[] | null {
  if (!isRecord(value)) {
    return null;
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 1 || keys[0] !== "deniedRegions") {
    return null;
  }
  for (const key in value) {
    if (key !== "deniedRegions") {
      return null;
    }
  }
  const regions = value.deniedRegions;
  if (!Array.isArray(regions)) {
    return null;
  }
  const length = regions.length;
  if (!Number.isInteger(length) || length < 1) {
    return null;
  }
  const seen = new Set<string>();
  for (let index = 0; index < length; index += 1) {
    if (!hasOwn(regions, index)) {
      return null;
    }
    const region: unknown = regions[index];
    if (typeof region !== "string") {
      return null;
    }
    const normalized = region.trim().toUpperCase();
    if (!normalized || seen.has(normalized)) {
      return null;
    }
    seen.add(normalized);
  }
  return [...seen];
}

function normalizeMappingValue(value: unknown): ConsentModeMappingValue | null {
  if (typeof value === "string") {
    return value.trim() === "" ? null : value;
  }
  if (!isRecord(value)) {
    return null;
  }
  const keys = Reflect.ownKeys(value);
  if (
    keys.length !== 2 ||
    !keys.includes("mode") ||
    !keys.includes("value") ||
    value.mode !== "fixed" ||
    value.value !== "denied"
  ) {
    return null;
  }
  for (const key in value) {
    if (key !== "mode" && key !== "value") {
      return null;
    }
  }
  return { mode: "fixed", value: "denied" };
}

function normalizeMapping(
  value: unknown,
): Record<GoogleSignal, ConsentModeMappingValue> | null {
  if (value === undefined) {
    return { ...DEFAULT_MAPPING };
  }
  if (!isRecord(value)) {
    return null;
  }
  for (const signal of Object.keys(value)) {
    if (!SIGNALS.includes(signal as GoogleSignal)) {
      return null;
    }
  }

  const mapping: Record<GoogleSignal, ConsentModeMappingValue> = {
    ...DEFAULT_MAPPING,
  };
  for (const signal of SIGNALS) {
    if (!hasOwn(value, signal)) {
      continue;
    }
    const raw: unknown = value[signal];
    if (raw === undefined) {
      continue;
    }
    const normalized = normalizeMappingValue(raw);
    if (normalized === null) {
      return null;
    }
    mapping[signal] = normalized;
  }
  return mapping;
}

function normalizeStandaloneConfig(
  value: unknown,
): HeadConsentModeConfig | null {
  if (value === undefined) {
    return null;
  }
  if (!isRecord(value)) {
    return deniedEverywhere;
  }
  const enabled = value.enabled;
  if (enabled === undefined || enabled === false) {
    return null;
  }
  if (enabled !== true) {
    return deniedEverywhere;
  }

  const rawDefaults = value.defaults ?? "denied-everywhere";
  const defaults =
    rawDefaults === "denied-everywhere"
      ? rawDefaults
      : normalizeRegionalDefaults(rawDefaults);
  const waitForUpdate = value.waitForUpdate ?? 500;
  const adsDataRedaction = value.adsDataRedaction ?? false;
  const urlPassthrough = value.urlPassthrough ?? false;
  const mapping = normalizeMapping(value.mapping);

  if (
    defaults === null ||
    typeof waitForUpdate !== "number" ||
    !Number.isInteger(waitForUpdate) ||
    waitForUpdate < 1 ||
    mapping === null ||
    typeof adsDataRedaction !== "boolean" ||
    typeof urlPassthrough !== "boolean"
  ) {
    return deniedEverywhere;
  }

  return {
    defaults:
      defaults === "denied-everywhere" ? defaults : { deniedRegions: defaults },
    mapping,
    waitForUpdate,
    adsDataRedaction,
    urlPassthrough,
  };
}

function consentDefault(
  value: "denied" | "granted",
  mapping: Record<GoogleSignal, ConsentModeMappingValue>,
  waitForUpdate?: number,
  regions?: string[],
): Record<string, unknown> {
  return {
    ...Object.fromEntries(
      SIGNALS.map((signal) => [
        signal,
        value === "granted" && typeof mapping[signal] !== "string"
          ? "denied"
          : value,
      ]),
    ),
    ...(waitForUpdate === undefined ? {} : { wait_for_update: waitForUpdate }),
    ...(regions === undefined ? {} : { region: regions }),
  };
}

/**
 * Queues Consent Mode defaults before Google configuration commands.
 *
 * This is intentionally internal: the IIFE head artifact invokes it directly.
 */
export function installConsentModeDefaults(
  target: ConsentModeHeadWindow,
): void {
  const config = normalizeStandaloneConfig(target.libreconsentConsentMode);
  if (config === null) {
    return;
  }

  const dataLayer = target.dataLayer ?? [];
  target.dataLayer = dataLayer;
  if (typeof target.gtag !== "function") {
    target.gtag = function gtag(): void {
      // biome-ignore lint/complexity/noArguments: Google’s standard gtag stub queues its arguments object.
      dataLayer.push(arguments);
    } as (...args: unknown[]) => void;
  }

  if (config.defaults === "denied-everywhere") {
    target.gtag(
      "consent",
      "default",
      consentDefault("denied", config.mapping, config.waitForUpdate),
    );
  } else {
    target.gtag(
      "consent",
      "default",
      consentDefault(
        "denied",
        config.mapping,
        config.waitForUpdate,
        config.defaults.deniedRegions,
      ),
    );
    target.gtag(
      "consent",
      "default",
      consentDefault("granted", config.mapping),
    );
  }
  if (config.adsDataRedaction) {
    target.gtag("set", "ads_data_redaction", true);
  }
  if (config.urlPassthrough) {
    target.gtag("set", "url_passthrough", true);
  }
}

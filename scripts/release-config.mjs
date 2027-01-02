// SPDX-License-Identifier: MIT
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_VERSION = "1.2.0";
export const repositoryRoot = path.dirname(
  path.dirname(fileURLToPath(import.meta.url)),
);

const commonFiles = ["LICENSE", "README.md", "package.json"];

export const releasePackages = [
  {
    directory: "packages/core",
    name: "@libreconsent/core",
    files: [
      ...commonFiles,
      "dist/head-snippet.d.ts",
      "dist/head-snippet.global.js",
      "dist/head-snippet.global.js.map",
      "dist/head-snippet.js",
      "dist/head-snippet.js.map",
      "dist/index.d.ts",
      "dist/index.global.js",
      "dist/index.global.js.map",
      "dist/index.js",
      "dist/index.js.map",
    ],
  },
  {
    directory: "packages/ui",
    name: "@libreconsent/ui",
    peerDependencies: {
      "@libreconsent/core": "^1.0.0",
    },
    files: [
      ...commonFiles,
      "dist/index.d.ts",
      "dist/index.global.js",
      "dist/index.global.js.map",
      "dist/index.js",
      "dist/index.js.map",
    ],
  },
  {
    directory: "packages/bridge",
    name: "@libreconsent/bridge",
    files: [
      ...commonFiles,
      "dist/index.d.ts",
      "dist/index.global.js",
      "dist/index.global.js.map",
      "dist/index.js",
      "dist/index.js.map",
    ],
  },
  {
    directory: "packages/worker-log",
    name: "@libreconsent/worker-log",
    files: [
      ...commonFiles,
      "dist/index.d.ts",
      "dist/index.js",
      "dist/index.js.map",
      "migrations/0001_create_consent_receipts.sql",
      "migrations/0002_lowercase_consent_id.sql",
      "wrangler.example.jsonc",
    ],
  },
];

export function sorted(values) {
  return [...values].sort((left, right) => left.localeCompare(right));
}

export function isPlainObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Parse npm's trailing JSON payload, skipping any preceding lifecycle output
 * (for example `tsup` progress lines containing inline JSON fragments).
 *
 * Scans backwards over column-0 `{` / `[` starts after a direct full-string
 * fast path, rejecting empty output, inline warning-only fragments, and
 * trailing non-JSON text.
 *
 * @param {string} output Captured stdout/combined output from npm.
 * @param {string} label Package or step label used in error messages.
 * @param {string} [messageSuffix] Optional failure message suffix.
 * @returns {unknown} Parsed JSON payload.
 */
export function parseTrailingJson(
  output,
  label,
  messageSuffix = "npm output did not end with valid JSON",
) {
  const trimmed = typeof output === "string" ? output.trim() : "";
  if (trimmed === "") {
    throw new Error(`${label}: ${messageSuffix}`);
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    // Lifecycle scripts may write progress lines before npm's trailing JSON.
  }
  for (let index = trimmed.length - 1; index >= 0; index -= 1) {
    const character = trimmed[index];
    if (character !== "{" && character !== "[") {
      continue;
    }
    if (index !== 0 && trimmed[index - 1] !== "\n") {
      continue;
    }
    try {
      return JSON.parse(trimmed.slice(index));
    } catch {
      // Keep scanning upwards for the start of the trailing JSON payload.
    }
  }
  throw new Error(`${label}: ${messageSuffix}`);
}

/**
 * Parse and validate a single-package `npm pack --json` result across both
 * npm <= 11 (`[packObj]`) and npm >= 12 (`{ [expectedName]: packObj }`).
 *
 * @param {string} output Output from `npm pack --json`.
 * @param {string} expectedName Expected package name.
 * @param {string} [expectedVersion] Expected package version.
 * @returns {Record<string, unknown>} Validated pack metadata object.
 */
export function parseNpmPackResult(
  output,
  expectedName,
  expectedVersion = RELEASE_VERSION,
) {
  const parsed = parseTrailingJson(output, expectedName);
  let pack;
  if (Array.isArray(parsed)) {
    if (parsed.length !== 1 || !isPlainObject(parsed[0])) {
      throw new Error(
        `${expectedName}: npm pack did not return one JSON result`,
      );
    }
    pack = parsed[0];
  } else if (isPlainObject(parsed)) {
    const keys = Object.keys(parsed);
    if (
      keys.length !== 1 ||
      !Object.hasOwn(parsed, expectedName) ||
      !isPlainObject(parsed[expectedName])
    ) {
      throw new Error(
        `${expectedName}: npm pack did not return one JSON result`,
      );
    }
    pack = parsed[expectedName];
  } else {
    throw new Error(`${expectedName}: npm pack did not return one JSON result`);
  }

  const hasSafeFilename =
    typeof pack.filename === "string" &&
    pack.filename.trim() !== "" &&
    pack.filename.trim() === pack.filename &&
    pack.filename !== "." &&
    pack.filename !== ".." &&
    !pack.filename.includes("\0") &&
    !pack.filename.includes(":") &&
    !pack.filename.includes("/") &&
    !pack.filename.includes("\\") &&
    path.basename(pack.filename) === pack.filename;
  const hasValidFiles =
    Array.isArray(pack.files) &&
    pack.files.every(
      (file) => isPlainObject(file) && typeof file.path === "string",
    );

  if (
    pack.name !== expectedName ||
    pack.version !== expectedVersion ||
    !hasSafeFilename ||
    !hasValidFiles
  ) {
    throw new Error(`${expectedName}: malformed npm pack result`);
  }

  return pack;
}

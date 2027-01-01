// SPDX-License-Identifier: MIT

/**
 * Validate what `npm publish` would upload for every release package.
 *
 * This is deliberately not part of `pnpm check` or of CI. `npm publish
 * --dry-run` asks the public registry whether the version is publishable, so
 * it fails with "cannot publish over the previously published versions" for
 * any version that is already on npm. Run it while preparing a version that
 * has not been published yet; `pnpm release:check` covers the packaged
 * contents at every other time, without contacting the registry.
 */

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { npmInvocation } from "./npm-invocation.mjs";
import {
  isPlainObject,
  parseTrailingJson,
  RELEASE_VERSION,
  releasePackages,
  repositoryRoot,
  sorted,
} from "./release-config.mjs";

/**
 * Parse and validate an `npm publish --dry-run --json` result across both
 * npm <= 11 (flat object) and npm >= 12 (`{ [releasePackage.name]: obj }`).
 *
 * @param {string} output Captured stdout from `npm publish --dry-run --json`.
 * @param {{ name: string, files: string[] }} releasePackage Expected release contract entry.
 * @param {string} [expectedVersion] Expected package version.
 * @returns {Record<string, unknown>} Validated publish dry-run payload.
 */
export function parseNpmPublishDryRunResult(
  output,
  releasePackage,
  expectedVersion = RELEASE_VERSION,
) {
  const errorMessage = `${releasePackage.name}: npm publish dry-run JSON was incomplete or inconsistent`;
  const parsed = parseTrailingJson(
    output,
    releasePackage.name,
    "npm publish output was not JSON",
  );
  if (!isPlainObject(parsed)) {
    throw new Error(errorMessage);
  }

  let result = parsed;
  if (Object.hasOwn(parsed, releasePackage.name)) {
    const keys = Object.keys(parsed);
    if (keys.length !== 1 || !isPlainObject(parsed[releasePackage.name])) {
      throw new Error(errorMessage);
    }
    result = parsed[releasePackage.name];
  }

  const hasValidFiles =
    Array.isArray(result.files) &&
    result.files.every(
      (file) =>
        isPlainObject(file) &&
        typeof file.path === "string" &&
        Number.isSafeInteger(file.size) &&
        file.size > 0,
    );
  if (
    result.name !== releasePackage.name ||
    result.version !== expectedVersion ||
    !hasValidFiles
  ) {
    throw new Error(errorMessage);
  }

  const actualFiles = sorted(result.files.map((file) => file.path));
  const expectedFiles = sorted(releasePackage.files);
  if (
    actualFiles.length !== expectedFiles.length ||
    actualFiles.some((filePath, index) => filePath !== expectedFiles[index])
  ) {
    throw new Error(errorMessage);
  }

  return result;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  for (const releasePackage of releasePackages) {
    const packageRoot = path.join(repositoryRoot, releasePackage.directory);
    const invocation = npmInvocation([
      "publish",
      "--dry-run",
      "--access",
      "public",
      "--json",
    ]);
    const output = execFileSync(invocation.command, invocation.args, {
      cwd: packageRoot,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const result = parseNpmPublishDryRunResult(output, releasePackage);
    console.log(
      `${releasePackage.name}@${RELEASE_VERSION}: npm publish dry-run validated (${result.files.length} files).`,
    );
  }
}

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
import { npmInvocation } from "./npm-invocation.mjs";
import {
  isPlainObject,
  parseTrailingJson,
  RELEASE_VERSION,
  releasePackages,
  repositoryRoot,
  sorted,
} from "./release-config.mjs";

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
  const parsed = parseTrailingJson(
    output,
    releasePackage.name,
    "npm publish output was not JSON",
  );
  const result =
    isPlainObject(parsed) &&
    Object.hasOwn(parsed, releasePackage.name) &&
    isPlainObject(parsed[releasePackage.name])
      ? parsed[releasePackage.name]
      : parsed;
  if (!isPlainObject(result)) {
    throw new Error(
      `${releasePackage.name}: npm publish dry-run JSON was incomplete or inconsistent`,
    );
  }
  const actualFiles = Array.isArray(result.files)
    ? sorted(result.files.map((file) => file.path))
    : [];
  if (
    result.name !== releasePackage.name ||
    result.version !== RELEASE_VERSION ||
    actualFiles.join("\n") !== sorted(releasePackage.files).join("\n") ||
    result.files.some(
      (file) =>
        typeof file.path !== "string" ||
        !Number.isSafeInteger(file.size) ||
        file.size <= 0,
    )
  ) {
    throw new Error(
      `${releasePackage.name}: npm publish dry-run JSON was incomplete or inconsistent`,
    );
  }
  console.log(
    `${releasePackage.name}@${RELEASE_VERSION}: npm publish dry-run validated (${result.files.length} files).`,
  );
}

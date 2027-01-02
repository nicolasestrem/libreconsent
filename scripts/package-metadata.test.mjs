// SPDX-License-Identifier: MIT
// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import coreBuild from "../packages/core/tsup.config.ts";
import { releasePackages, repositoryRoot } from "./release-config.mjs";

// Manifests and build configs only: unit tests run before the build in CI, so
// nothing here may depend on dist/.
const manifests = new Map(
  releasePackages.map(({ directory, name }) => [
    name,
    JSON.parse(
      readFileSync(
        path.join(repositoryRoot, directory, "package.json"),
        "utf8",
      ),
    ),
  ]),
);

describe("published package metadata", () => {
  test("declares side effects only for the core head snippet", () => {
    // Anything broader stops bundlers from tree-shaking the packages; anything
    // narrower lets them drop the head bootstrap, whose whole job is its side
    // effect.
    expect(
      Object.fromEntries(
        [...manifests].map(([name, manifest]) => [name, manifest.sideEffects]),
      ),
    ).toEqual({
      "@libreconsent/core": [
        "./dist/head-snippet.js",
        "./dist/head-snippet.global.js",
      ],
      "@libreconsent/ui": false,
      "@libreconsent/bridge": false,
      "@libreconsent/worker-log": false,
    });
  });

  test("lists every side-effectful core file in the published files", () => {
    const { files, sideEffects } = manifests.get("@libreconsent/core");
    for (const file of sideEffects) {
      expect(files).toContain(file.replace(/^\.\//, ""));
    }
  });

  test("builds the core entry and the head snippet separately", () => {
    const builds = [coreBuild].flat();
    expect(builds.map(({ entry }) => entry)).toEqual([
      { index: "src/index.ts" },
      { "head-snippet": "src/head-snippet.ts" },
    ]);
    // The head snippet exports nothing, so a global name would only add bytes.
    expect(builds.map(({ globalName }) => globalName)).toEqual([
      "LibreConsentCore",
      undefined,
    ]);
    for (const build of builds) {
      expect(build.format).toEqual(["esm", "iife"]);
      // The builds run concurrently into one dist/, so neither may clean it;
      // the package's build script does that once, first.
      expect(build.clean).toBe(false);
      expect(build.splitting).toBe(false);
    }
    expect(manifests.get("@libreconsent/core").scripts.build).toMatch(
      /rmSync\('dist',.*&& tsup$/,
    );
  });
});

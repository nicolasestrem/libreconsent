// SPDX-License-Identifier: MIT
import { describe, expect, test } from "vitest";
import { npmInvocation } from "./npm-invocation.mjs";
import {
  validateEmbeddedHeadSnippet,
  validateManifest,
  validateQuickstartAssetReferences,
  validateQuickstartAssetWorkflow,
  validateQuickstartVendorAssets,
  validateTarballFiles,
} from "./release-check.mjs";
import {
  parseNpmPackResult,
  parseTrailingJson,
  RELEASE_VERSION,
} from "./release-config.mjs";
import { parseNpmPublishDryRunResult } from "./release-dry-run.mjs";

const releasePackage = {
  directory: "packages/example",
  files: ["LICENSE", "README.md", "dist/index.js", "package.json"],
  name: "@libreconsent/example",
};

function validManifest() {
  return {
    name: releasePackage.name,
    // Tracks the configured version: the audit under test compares against it,
    // so a pinned fixture would fail on every bump for no real reason.
    version: RELEASE_VERSION,
    description: "Example",
    license: "MIT",
    repository: {
      type: "git",
      url: "git+https://github.com/nicolasestrem/libreconsent.git",
      directory: releasePackage.directory,
    },
    homepage: "https://github.com/nicolasestrem/libreconsent#readme",
    bugs: {
      url: "https://github.com/nicolasestrem/libreconsent/issues",
    },
    keywords: ["consent", "privacy", "example"],
    publishConfig: { access: "public" },
    exports: {
      ".": {
        types: "./dist/index.d.ts",
        import: "./dist/index.js",
      },
    },
    scripts: { prepack: "pnpm run build" },
  };
}

describe("release package audit", () => {
  test("selects a portable npm invocation", () => {
    expect(
      npmInvocation(["pack", "--json"], {
        platform: "win32",
        comSpec: "C:\\Windows\\System32\\cmd.exe",
      }),
    ).toEqual({
      args: ["/d", "/s", "/c", "npm", "pack", "--json"],
      command: "C:\\Windows\\System32\\cmd.exe",
    });
    expect(
      npmInvocation(["pack", "--json"], {
        platform: "linux",
      }),
    ).toEqual({
      args: ["pack", "--json"],
      command: "npm",
    });
  });

  test("pins the Windows shell against a tampered ComSpec", () => {
    // The default shell must be the pinned system default, never the
    // environment: ComSpec is attacker-influenceable configuration, and the
    // program that interprets npm's argv must not be chosen by it. Callers
    // that genuinely need a different shell pass it explicitly.
    const previous = process.env.ComSpec;
    process.env.ComSpec = "evil.exe";
    try {
      expect(npmInvocation(["pack", "--json"], { platform: "win32" })).toEqual({
        args: ["/d", "/s", "/c", "npm", "pack", "--json"],
        command: "cmd.exe",
      });
    } finally {
      if (previous === undefined) {
        delete process.env.ComSpec;
      } else {
        process.env.ComSpec = previous;
      }
    }
  });

  test("accepts complete public-package metadata", () => {
    expect(validateManifest(validManifest(), releasePackage)).toEqual([]);
  });

  test("requires the declared peer dependency contract exactly", () => {
    const uiPackage = {
      ...releasePackage,
      name: "@libreconsent/ui",
      peerDependencies: {
        "@libreconsent/core": "^1.0.0",
      },
    };

    expect(
      validateManifest(
        {
          ...validManifest(),
          name: uiPackage.name,
        },
        uiPackage,
      ),
    ).toContain("peerDependencies must match the release contract exactly");
    expect(
      validateManifest(
        {
          ...validManifest(),
          name: uiPackage.name,
          peerDependencies: {
            "@libreconsent/core": "^2.0.0",
          },
        },
        uiPackage,
      ),
    ).toContain("peerDependencies must match the release contract exactly");
    expect(
      validateManifest(
        {
          ...validManifest(),
          name: uiPackage.name,
          peerDependencies: {
            "@libreconsent/core": "^1.0.0",
          },
        },
        uiPackage,
      ),
    ).toEqual([]);
  });

  test("rejects private, deep-exported, dependency-bearing packages", () => {
    const manifest = {
      ...validManifest(),
      private: true,
      dependencies: { copyleft: "1.0.0" },
      exports: {
        ".": validManifest().exports["."],
        "./internal": "./dist/internal.js",
      },
    };

    expect(validateManifest(manifest, releasePackage)).toEqual(
      expect.arrayContaining([
        "public package must not declare private",
        "only the package-root export may be public",
        "runtime dependencies are not allowed in the v1 packages",
      ]),
    );
  });

  test("requires the tarball allowlist to match exactly", () => {
    expect(
      validateTarballFiles(releasePackage.files, releasePackage.files),
    ).toEqual([]);
    expect(
      validateTarballFiles(
        [...releasePackage.files, "src/secret.ts"],
        releasePackage.files,
      ),
    ).toEqual([expect.stringContaining("src/secret.ts")]);
  });

  test("requires copyable quickstarts to inline the packaged head snippet", () => {
    const artifact =
      "window.gtag = function () {};\n//# sourceMappingURL=head.js.map";
    const validHtml = `<script>
window.libreconsentConsentMode = { enabled: true };
</script>
<script data-libreconsent-head-artifact>
window.gtag = function () {};
</script>`;

    expect(validateEmbeddedHeadSnippet(validHtml, artifact)).toEqual([]);
    expect(
      validateEmbeddedHeadSnippet(
        validHtml.replace(
          "window.gtag = function () {};",
          "window.gtag = undefined;",
        ),
        artifact,
      ),
    ).toContain("inline head snippet differs from the packaged artifact");
    expect(
      validateEmbeddedHeadSnippet(
        validHtml.replace(
          /<script data-libreconsent-head-artifact>[\s\S]*?<\/script>/,
          "<!-- LIBRECONSENT_HEAD_SNIPPET -->",
        ),
        artifact,
      ),
    ).toEqual(
      expect.arrayContaining([
        "repository-only head-snippet placeholder remains",
        "complete inline head snippet is missing",
      ]),
    );
  });

  test("requires exact vendored browser assets and relative quickstart paths", () => {
    const sourcePath = "packages/core/dist/index.global.js";
    const destinationPath = "examples/vendor/libreconsent/core/index.global.js";
    const files = new Map([
      [sourcePath, Buffer.from("built browser asset")],
      [destinationPath, Buffer.from("built browser asset")],
    ]);
    const readBuffer = (filePath) => {
      const content = files.get(filePath);
      if (!content) throw new Error("missing");
      return content;
    };
    const assets = [
      {
        destination: destinationPath,
        destinationPath,
        source: sourcePath,
        sourcePath,
      },
    ];

    expect(validateQuickstartVendorAssets(assets, readBuffer)).toEqual([]);
    files.set(destinationPath, Buffer.from("stale browser asset"));
    expect(validateQuickstartVendorAssets(assets, readBuffer)).toEqual([
      `${destinationPath}: differs from byte-identical built asset ${sourcePath}`,
    ]);
    files.delete(destinationPath);
    expect(validateQuickstartVendorAssets(assets, readBuffer)).toEqual([
      `${destinationPath}: tracked browser asset is missing`,
    ]);
    expect(
      validateQuickstartAssetReferences(
        '<script src="../../vendor/libreconsent/core/index.global.js"></script>',
      ),
    ).toEqual([]);
    expect(
      validateQuickstartAssetReferences(
        '<script src="/dist/core.global.js"></script><script src="/quickstarts/basic-consent-mode/analytics.js"></script><script src="/vendor/libreconsent/core/index.global.js"></script>',
      ),
    ).toEqual([
      "root-absolute local quickstart asset reference remains: /dist/core.global.js",
      "root-absolute local quickstart asset reference remains: /quickstarts/basic-consent-mode/analytics.js",
      "root-absolute local quickstart asset reference remains: /vendor/libreconsent/core/index.global.js",
    ]);
    expect(
      validateQuickstartAssetWorkflow({
        scripts: { build: "pnpm -r --if-present build" },
      }),
    ).toEqual([]);
    expect(
      validateQuickstartAssetWorkflow({
        scripts: { build: "pnpm build && pnpm quickstarts:sync-assets" },
      }),
    ).toEqual(["package build must not synchronize tracked quickstart assets"]);
  });
  test("parses trailing JSON payloads while skipping lifecycle noise", () => {
    expect(parseTrailingJson('{"ok":true}', "pkg")).toEqual({ ok: true });
    expect(parseTrailingJson("[1,2]", "pkg")).toEqual([1, 2]);
    expect(
      parseTrailingJson(
        [
          "npm notice run @libreconsent/core@1.1.1 prepack",
          'CLI Building entry: {"index":"src/index.ts"}',
          "{",
          '  "@libreconsent/core": {"name":"@libreconsent/core"}',
          "}",
        ].join("\n"),
        "@libreconsent/core",
      ),
    ).toEqual({ "@libreconsent/core": { name: "@libreconsent/core" } });

    for (const bad of [
      "",
      "   \n",
      'warn: {"foo":"bar"}',
      '{"ok":true}\ntrailing text',
      "{not json",
    ]) {
      expect(() => parseTrailingJson(bad, "pkg")).toThrow(
        "pkg: npm output did not end with valid JSON",
      );
    }
  });

  test("parses npm <= 11 array and npm >= 12 object-map pack results", () => {
    const validEntry = (name = "@libreconsent/core") => ({
      name,
      version: RELEASE_VERSION,
      filename: "libreconsent-core-1.1.1.tgz",
      files: [{ path: "package.json" }],
    });

    for (const name of ["@libreconsent/core", "unscoped-pkg"]) {
      const entry = validEntry(name);
      expect(
        parseNpmPackResult(JSON.stringify([entry]), name, RELEASE_VERSION),
      ).toEqual(entry);
      expect(
        parseNpmPackResult(
          JSON.stringify({ [name]: entry }),
          name,
          RELEASE_VERSION,
        ),
      ).toEqual(entry);
    }

    expect(
      parseNpmPackResult(
        [
          'CLI Building entry: {"index":"src/index.ts"}',
          JSON.stringify({ "@libreconsent/core": validEntry() }, null, 2),
        ].join("\n"),
        "@libreconsent/core",
        RELEASE_VERSION,
      ),
    ).toEqual(validEntry());

    for (const badShape of [
      {},
      { "@libreconsent/core": validEntry(), other: validEntry("other") },
      { wrong: validEntry() },
      [],
      [validEntry(), validEntry()],
      null,
      "string",
      42,
      validEntry(),
    ]) {
      expect(() =>
        parseNpmPackResult(
          JSON.stringify(badShape),
          "@libreconsent/core",
          RELEASE_VERSION,
        ),
      ).toThrow("@libreconsent/core: npm pack did not return one JSON result");
    }

    for (const badEntry of [
      { ...validEntry(), name: "@libreconsent/ui" },
      { ...validEntry(), version: "0.0.0" },
      { ...validEntry(), filename: "" },
      { ...validEntry(), filename: " file.tgz" },
      { ...validEntry(), filename: "file.tgz " },
      { ...validEntry(), filename: "a\0b.tgz" },
      { ...validEntry(), filename: "C:evil.tgz" },
      { ...validEntry(), filename: "." },
      { ...validEntry(), filename: ".." },
      { ...validEntry(), filename: "../x.tgz" },
      { ...validEntry(), filename: "a/b.tgz" },
      { ...validEntry(), files: undefined },
      { ...validEntry(), files: "not-an-array" },
      { ...validEntry(), files: [null] },
      { ...validEntry(), files: [{ path: 123 }] },
    ]) {
      expect(() =>
        parseNpmPackResult(
          JSON.stringify({ "@libreconsent/core": badEntry }),
          "@libreconsent/core",
          RELEASE_VERSION,
        ),
      ).toThrow("@libreconsent/core: malformed npm pack result");
    }
  });

  test("validates npm publish dry-run results strictly across flat and object-map shapes", () => {
    const pkg = {
      name: "@libreconsent/core",
      files: ["LICENSE", "README.md", "package.json"],
    };
    const validDry = {
      name: pkg.name,
      version: RELEASE_VERSION,
      files: pkg.files.map((filePath) => ({ path: filePath, size: 128 })),
    };

    expect(parseNpmPublishDryRunResult(JSON.stringify(validDry), pkg)).toEqual(
      validDry,
    );
    expect(
      parseNpmPublishDryRunResult(
        JSON.stringify({ [pkg.name]: validDry }),
        pkg,
      ),
    ).toEqual(validDry);

    const errorMessage = `${pkg.name}: npm publish dry-run JSON was incomplete or inconsistent`;
    for (const badPayload of [
      { [pkg.name]: validDry, extraEvil: { name: "evil" } },
      { [pkg.name]: null },
      { ...validDry, files: [null] },
      {
        ...validDry,
        files: [
          { path: "LICENSE\npackage.json", size: 64 },
          { path: "README.md", size: 64 },
        ],
      },
      {
        name: pkg.name,
        version: RELEASE_VERSION,
        files: [{ path: "LICENSE\nREADME.md", size: 128 }],
      },
      [],
      null,
    ]) {
      expect(() =>
        parseNpmPublishDryRunResult(JSON.stringify(badPayload), pkg),
      ).toThrow(errorMessage);
    }
  });
});

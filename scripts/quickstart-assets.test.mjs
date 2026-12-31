// SPDX-License-Identifier: MIT
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { syncQuickstartHeadArtifacts } from "./quickstart-assets.mjs";

const copyableQuickstarts = [
  "examples/quickstarts/basic-consent-mode/index.html",
  "examples/quickstarts/gtm-basic-mode/index.html",
  "examples/quickstarts/us-only-opt-out/index.html",
];

describe("quickstart asset synchronization", () => {
  test("preserves dollar replacement sequences when syncing inline head artifacts", () => {
    const sandbox = mkdtempSync(path.join(tmpdir(), "libreconsent-qs-"));
    try {
      const artifact = 'window.__tokens = "$& $$";';
      mkdirSync(path.join(sandbox, "packages/core/dist"), { recursive: true });
      writeFileSync(
        path.join(sandbox, "packages/core/dist/head-snippet.global.js"),
        `${artifact}\n//# sourceMappingURL=head-snippet.global.js.map\n`,
      );
      for (const quickstart of copyableQuickstarts) {
        const target = path.join(sandbox, quickstart);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(
          target,
          "<html><head><script data-libreconsent-head-artifact>old</script></head></html>",
        );
      }

      syncQuickstartHeadArtifacts(sandbox);

      for (const quickstart of copyableQuickstarts) {
        const html = readFileSync(path.join(sandbox, quickstart), "utf8");
        expect(html).toContain(artifact);
        expect(html).not.toContain(
          "<script data-libreconsent-head-artifact>old</script>",
        );
      }
    } finally {
      rmSync(sandbox, { force: true, recursive: true });
    }
  });
});

// SPDX-License-Identifier: MIT
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";

function randomPort() {
  return 43_000 + Math.floor(Math.random() * 1_000);
}

function startServer(port, env = {}) {
  const child = spawn(
    process.execPath,
    ["scripts/serve-static-quickstarts.mjs"],
    {
      env: { ...process.env, PORT: String(port), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Static quickstart server did not start"));
    }, 5_000);
    child.once("error", reject);
    child.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("Serving static quickstarts")) {
        clearTimeout(timeout);
        resolve(child);
      }
    });
  });
}

async function stopServer(child) {
  child.kill();
  await once(child, "exit");
}

describe("ordinary static quickstart server", () => {
  test("serves only tracked files without aliases or API behavior", async () => {
    const port = randomPort();
    const server = await startServer(port);

    try {
      const baseUrl = `http://127.0.0.1:${port}`;
      const [quickstart, vendorAsset, legacyAlias, regionApi] =
        await Promise.all([
          fetch(`${baseUrl}/quickstarts/basic-consent-mode/`),
          fetch(`${baseUrl}/vendor/libreconsent/core/index.global.js`),
          fetch(`${baseUrl}/dist/core.global.js`),
          fetch(`${baseUrl}/api/region`),
        ]);

      expect(quickstart.status).toBe(200);
      expect(vendorAsset.status).toBe(200);
      expect(vendorAsset.headers.get("content-type")).toBe(
        "text/javascript; charset=utf-8",
      );
      expect(legacyAlias.status).toBe(404);
      expect(regionApi.status).toBe(404);

      const head = await fetch(
        `${baseUrl}/vendor/libreconsent/core/index.global.js`,
        { method: "HEAD" },
      );
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");

      const directory = await fetch(
        `${baseUrl}/quickstarts/basic-consent-mode`,
      );
      expect(directory.status).toBe(404);

      const traversal = await fetch(`${baseUrl}/..%2fpackage.json`);
      expect(traversal.status).toBe(403);
    } finally {
      await stopServer(server);
    }
  });

  test("serves files whose names start with two dots inside the static root", async () => {
    const sandbox = mkdtempSync(path.join(tmpdir(), "libreconsent-static-"));
    writeFileSync(path.join(sandbox, "..notes.txt"), "safe file");
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_STATIC_ROOT: sandbox,
    });

    try {
      const response = await fetch(`http://127.0.0.1:${port}/..notes.txt`);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("safe file");
    } finally {
      await stopServer(server);
      rmSync(sandbox, { force: true, recursive: true });
    }
  });
  test("rejects escaping symlinks with 403 while allowing internal symlinks", async () => {
    const outer = mkdtempSync(path.join(tmpdir(), "libreconsent-static-sym-"));
    const root = path.join(outer, "root");
    const secretPath = path.join(outer, "outside-secret.txt");
    const targetPath = path.join(root, "hello.txt");
    mkdirSync(root);
    writeFileSync(secretPath, "TOP_SECRET_OUTSIDE");
    writeFileSync(targetPath, "inside ok");
    symlinkSync(secretPath, path.join(root, "escape-link.txt"));
    symlinkSync(targetPath, path.join(root, "internal-link.txt"));
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_STATIC_ROOT: root,
    });

    try {
      const escaped = await fetch(`http://127.0.0.1:${port}/escape-link.txt`);
      expect(escaped.status).toBe(403);
      expect(await escaped.text()).not.toContain("TOP_SECRET_OUTSIDE");

      const internal = await fetch(
        `http://127.0.0.1:${port}/internal-link.txt`,
      );
      expect(internal.status).toBe(200);
      expect(await internal.text()).toBe("inside ok");
    } finally {
      await stopServer(server);
      rmSync(outer, { force: true, recursive: true });
    }
  });
});

// SPDX-License-Identifier: MIT
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { createLinkedRoot, OUTSIDE_SECRET } from "./linked-root-fixture.mjs";

const serverScript = path.resolve("scripts/serve-examples.mjs");

function randomPort() {
  return 42_000 + Math.floor(Math.random() * 1_000);
}

function startServer(port, env = {}, cwd = process.cwd()) {
  const child = spawn(process.execPath, [serverScript], {
    cwd,
    env: {
      ...process.env,
      LIBRECONSENT_HEAD_SNIPPET_PATH:
        "packages/core/dist/missing-head-snippet.global.js",
      PORT: String(port),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Example server did not start"));
    }, 5_000);
    child.once("error", reject);
    child.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("Serving example fixtures")) {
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

describe("example fixture server", () => {
  test("returns a clear 500 when the compiled head artifact is unavailable", async () => {
    const port = randomPort();
    const server = await startServer(port);

    try {
      const response = await fetch(`http://127.0.0.1:${port}/basic-site/`);

      expect(response.status).toBe(500);
      await expect(response.text()).resolves.toBe(
        "Consent Mode head artifact is unavailable. Run pnpm build first.",
      );
    } finally {
      await stopServer(server);
    }
  });

  test("serves a directory path as a 404", async () => {
    // The server opens the target once and reads through the handle, so a
    // path that is not a regular file — this directory, or a file swapped
    // for one after a stat check — can never be streamed as if it were.
    const port = randomPort();
    const server = await startServer(port);

    try {
      const response = await fetch(`http://127.0.0.1:${port}/basic-site`);

      expect(response.status).toBe(404);
      await expect(response.text()).resolves.toBe("Not found");
    } finally {
      await stopServer(server);
    }
  });

  test("refuses to serve a link that escapes the examples directory", async () => {
    // The server always serves `examples/` under its working directory.
    const { sandbox, cleanup } = createLinkedRoot("examples");
    const port = randomPort();
    const server = await startServer(port, {}, sandbox);

    try {
      const baseUrl = `http://127.0.0.1:${port}`;
      const escaped = await fetch(`${baseUrl}/escape-link/file.txt`);
      expect(escaped.status).toBe(403);
      expect(await escaped.text()).not.toContain(OUTSIDE_SECRET);

      const internal = await fetch(`${baseUrl}/internal-link/file.txt`);
      expect(internal.status).toBe(200);
      expect(await internal.text()).toBe("inside ok");
    } finally {
      await stopServer(server);
      cleanup();
    }
  });

  test("returns a clear 500 when the compiled core artifact is unavailable", async () => {
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_CORE_ARTIFACT_PATH:
        "packages/core/dist/missing-index.global.js",
    });

    try {
      const response = await fetch(
        `http://127.0.0.1:${port}/dist/core.global.js`,
      );

      expect(response.status).toBe(500);
      await expect(response.text()).resolves.toBe(
        "Core browser artifact is unavailable. Run pnpm build first.",
      );
    } finally {
      await stopServer(server);
    }
  });

  test("returns a clear 500 when the compiled bridge artifact is unavailable", async () => {
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_BRIDGE_ARTIFACT_PATH:
        "packages/bridge/dist/missing-index.global.js",
    });

    try {
      const response = await fetch(
        `http://127.0.0.1:${port}/dist/bridge.global.js`,
      );

      expect(response.status).toBe(500);
      await expect(response.text()).resolves.toBe(
        "Bridge browser artifact is unavailable. Run pnpm build first.",
      );
    } finally {
      await stopServer(server);
    }
  });

  test("returns a clear 500 when the compiled UI artifact is unavailable", async () => {
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_UI_ARTIFACT_PATH: "packages/ui/dist/missing-index.global.js",
    });

    try {
      const response = await fetch(
        `http://127.0.0.1:${port}/dist/ui.global.js`,
      );

      expect(response.status).toBe(500);
      await expect(response.text()).resolves.toBe(
        "UI browser artifact is unavailable. Run pnpm build first.",
      );
    } finally {
      await stopServer(server);
    }
  });

  test("serves the compiled UI artifact as executable JavaScript", async () => {
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_UI_ARTIFACT_PATH: "scripts/serve-examples.mjs",
    });

    try {
      const response = await fetch(
        `http://127.0.0.1:${port}/dist/ui.global.js`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(
        "text/javascript; charset=utf-8",
      );
      await expect(response.text()).resolves.toContain(
        "Serving example fixtures",
      );
    } finally {
      await stopServer(server);
    }
  });

  test("serves the compiled core artifact as executable JavaScript", async () => {
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_CORE_ARTIFACT_PATH: "scripts/serve-examples.mjs",
    });

    try {
      const response = await fetch(
        `http://127.0.0.1:${port}/dist/core.global.js`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(
        "text/javascript; charset=utf-8",
      );
      await expect(response.text()).resolves.toContain(
        "Serving example fixtures",
      );
    } finally {
      await stopServer(server);
    }
  });

  test("serves the compiled bridge artifact as executable JavaScript", async () => {
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_BRIDGE_ARTIFACT_PATH: "scripts/serve-examples.mjs",
    });

    try {
      const response = await fetch(
        `http://127.0.0.1:${port}/dist/bridge.global.js`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(
        "text/javascript; charset=utf-8",
      );
      await expect(response.text()).resolves.toContain(
        "Serving example fixtures",
      );
    } finally {
      await stopServer(server);
    }
  });

  test("preserves dollar replacement sequences in injected head snippet", async () => {
    const sandbox = mkdtempSync(path.join(tmpdir(), "libreconsent-head-"));
    const snippetPath = path.join(sandbox, "head-snippet.global.js");
    const snippet = 'window.__tokens = "$& $` $\' $$";';
    writeFileSync(snippetPath, snippet);
    const port = randomPort();
    const server = await startServer(port, {
      LIBRECONSENT_HEAD_SNIPPET_PATH: snippetPath,
    });

    try {
      const response = await fetch(`http://127.0.0.1:${port}/basic-site/`);
      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toContain(
        `<script data-libreconsent-head-artifact>${snippet}</script>`,
      );
    } finally {
      await stopServer(server);
      rmSync(sandbox, { force: true, recursive: true });
    }
  });
});

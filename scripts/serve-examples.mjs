// SPDX-License-Identifier: MIT
import { constants } from "node:fs";
import { open, readFile, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";

const examplesRoot = resolve(process.cwd(), "examples");
const headSnippetPath = resolve(
  process.cwd(),
  process.env.LIBRECONSENT_HEAD_SNIPPET_PATH ??
    "packages/core/dist/head-snippet.global.js",
);
const headSnippetMarker = "<!-- LIBRECONSENT_HEAD_SNIPPET -->";

/**
 * Every compiled artifact this server needs is reported the same way, so a
 * missing build always reads as one instruction rather than four wordings.
 *
 * @param {string} artifact Name of the artifact that could not be read.
 * @returns {string} Plain-text response body.
 */
function missingArtifactMessage(artifact) {
  return `${artifact} is unavailable. Run pnpm build first.`;
}

// Fixtures load the built IIFE bundles the same way a host page would.
const artifactRoutes = new Map([
  [
    "/dist/bridge.global.js",
    {
      path: resolve(
        process.cwd(),
        process.env.LIBRECONSENT_BRIDGE_ARTIFACT_PATH ??
          "packages/bridge/dist/index.global.js",
      ),
      missingMessage: missingArtifactMessage("Bridge browser artifact"),
    },
  ],
  [
    "/dist/core.global.js",
    {
      path: resolve(
        process.cwd(),
        process.env.LIBRECONSENT_CORE_ARTIFACT_PATH ??
          "packages/core/dist/index.global.js",
      ),
      missingMessage: missingArtifactMessage("Core browser artifact"),
    },
  ],
  [
    "/dist/ui.global.js",
    {
      path: resolve(
        process.cwd(),
        process.env.LIBRECONSENT_UI_ARTIFACT_PATH ??
          "packages/ui/dist/index.global.js",
      ),
      missingMessage: missingArtifactMessage("UI browser artifact"),
    },
  ],
]);
// Fixtures are served outside dist/, so a sourcemap comment would only 404.
const sourceMappingComment = /\n?\/\/# sourceMappingURL=.*$/m;
const port = Number(process.env.PORT ?? "4173");
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function sendText(response, statusCode, message) {
  response.writeHead(statusCode, {
    "content-type": "text/plain; charset=utf-8",
  });
  response.end(message);
}

function isInside(parent, candidate) {
  const rel = relative(parent, candidate);
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

function resolveFixturePath(decodedPathname) {
  const relativePath =
    decodedPathname === "/"
      ? "basic-site/index.html"
      : decodedPathname.replace(/^\/+/, "");
  const requestedPath = relativePath.endsWith("/")
    ? `${relativePath}index.html`
    : relativePath;
  const filePath = resolve(examplesRoot, requestedPath);

  if (!isInside(examplesRoot, filePath)) {
    return null;
  }

  return filePath;
}

const server = createServer(async (request, response) => {
  if (!request.url || request.method !== "GET") {
    sendText(response, 405, "Method not allowed");
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname,
    );
  } catch {
    sendText(response, 400, "Bad request");
    return;
  }

  const artifact = artifactRoutes.get(pathname);
  if (artifact) {
    let source;
    try {
      source = (await readFile(artifact.path, "utf8")).replace(
        sourceMappingComment,
        "",
      );
    } catch {
      sendText(response, 500, artifact.missingMessage);
      return;
    }
    response.writeHead(200, { "content-type": mimeTypes[".js"] });
    response.end(source);
    return;
  }

  if (pathname === "/api/region") {
    const regionHeader = request.headers["cf-ipcountry"];
    const region =
      typeof regionHeader === "string" && regionHeader.trim() !== ""
        ? regionHeader.trim().toUpperCase()
        : "US-CA";
    response.writeHead(200, {
      "cache-control": "private, max-age=300",
      "content-type": "application/json; charset=utf-8",
      vary: "CF-IPCountry",
    });
    response.end(JSON.stringify({ region }));
    return;
  }

  const filePath = resolveFixturePath(pathname);
  if (!filePath) {
    sendText(response, 403, "Forbidden");
    return;
  }

  let realRoot;
  let realFile;
  try {
    realRoot = await realpath(examplesRoot);
    realFile = await realpath(filePath);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      sendText(response, 404, "Not found");
      return;
    }
    sendText(response, 403, "Forbidden");
    return;
  }

  if (!isInside(realRoot, realFile)) {
    sendText(response, 403, "Forbidden");
    return;
  }

  // Open once and do every later step through the handle: fstat and the
  // reads below see the same file even if the path is swapped underneath,
  // which an access/stat check followed by a path read cannot promise.
  let fileHandle;
  try {
    fileHandle = await open(
      realFile,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      sendText(response, 404, "Not found");
      return;
    }
    sendText(response, 403, "Forbidden");
    return;
  }

  try {
    const fileStats = await fileHandle.stat();
    if (!fileStats.isFile()) {
      sendText(response, 404, "Not found");
      return;
    }
    const contentType =
      mimeTypes[extname(filePath)] ?? "application/octet-stream";
    if (contentType !== "text/html; charset=utf-8") {
      const body = await fileHandle.readFile();
      response.writeHead(200, { "content-type": contentType });
      response.end(body);
      return;
    }

    let html;
    try {
      html = await fileHandle.readFile("utf8");
    } catch {
      sendText(response, 404, "Not found");
      return;
    }
    if (!html.includes(headSnippetMarker)) {
      response.writeHead(200, { "content-type": contentType });
      response.end(html);
      return;
    }

    let headSnippet;
    try {
      headSnippet = (await readFile(headSnippetPath, "utf8")).replace(
        sourceMappingComment,
        "",
      );
    } catch {
      sendText(
        response,
        500,
        missingArtifactMessage("Consent Mode head artifact"),
      );
      return;
    }
    response.writeHead(200, { "content-type": contentType });
    response.end(
      html.replace(
        headSnippetMarker,
        () => `<script data-libreconsent-head-artifact>${headSnippet}</script>`,
      ),
    );
  } catch {
    // A read that fails after the open (the file was a directory and the
    // buffer read threw EISDIR, or the file shrank beneath the handle)
    // reads as missing, matching the previous stat-based behavior.
    if (!response.headersSent) {
      sendText(response, 404, "Not found");
    }
  } finally {
    await fileHandle.close();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Serving example fixtures at http://127.0.0.1:${port}`);
});

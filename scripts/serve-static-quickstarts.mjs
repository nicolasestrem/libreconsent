// SPDX-License-Identifier: MIT
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";

const staticRoot = resolve(
  process.cwd(),
  process.env.LIBRECONSENT_STATIC_ROOT ?? "examples",
);
const port = Number(process.env.PORT ?? "4174");
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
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

function resolveStaticPath(decodedPathname) {
  const relativePath =
    decodedPathname === "/"
      ? "quickstarts/basic-consent-mode/index.html"
      : decodedPathname.replace(/^\/+/, "");
  const requestedPath = relativePath.endsWith("/")
    ? `${relativePath}index.html`
    : relativePath;
  const filePath = resolve(staticRoot, requestedPath);

  if (!isInside(staticRoot, filePath)) {
    return null;
  }

  return filePath;
}

const server = createServer(async (request, response) => {
  if (!request.url || (request.method !== "GET" && request.method !== "HEAD")) {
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

  const filePath = resolveStaticPath(pathname);
  if (!filePath) {
    sendText(response, 403, "Forbidden");
    return;
  }

  let realRoot;
  let realFile;
  try {
    realRoot = await realpath(staticRoot);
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
    if (request.method === "HEAD") {
      response.writeHead(200, { "content-type": contentType });
      response.end();
      return;
    }
    const body = await fileHandle.readFile();
    response.writeHead(200, { "content-type": contentType });
    response.end(body);
  } catch {
    if (!response.headersSent) {
      sendText(response, 404, "Not found");
    }
  } finally {
    await fileHandle.close();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Serving static quickstarts at http://127.0.0.1:${port}`);
});

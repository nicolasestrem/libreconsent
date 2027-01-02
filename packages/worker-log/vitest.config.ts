// SPDX-License-Identifier: MIT
import { readFile } from "node:fs/promises";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import ts from "typescript";
import { defineConfig } from "vitest/config";
import { unstable_readConfig } from "wrangler";

const migrations = await readD1Migrations("./migrations");

// The plugin always enables Node.js compatibility for the Worker that hosts the
// tests, so proving the Worker needs none of it takes a separate Worker, run
// with the published compatibility date and the D1 database of the test Worker.
const example = unstable_readConfig({ config: "./wrangler.example.jsonc" });
const local = unstable_readConfig({ config: "./wrangler.test.jsonc" });
if (!example.compatibility_date) {
  throw new Error("wrangler.example.jsonc must set compatibility_date.");
}
const noNodeProbe = `
import worker from "./worker.js";
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/__probe") {
      return worker.fetch(request, env);
    }
    return Response.json({
      process: typeof process,
      Buffer: typeof Buffer,
      nodeBuiltin: await import("node:buffer").then(() => true, () => false),
    });
  },
};`;

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.test.jsonc" },
      miniflare: {
        bindings: { TEST_MIGRATIONS: migrations },
        serviceBindings: { NO_NODE_WORKER: "no-node" },
        workers: [
          {
            name: "no-node",
            modules: [
              { type: "ESModule", path: "probe.js", contents: noNodeProbe },
              {
                type: "ESModule",
                path: "worker.js",
                contents: ts.transpile(
                  await readFile("./src/index.ts", "utf8"),
                  {
                    target: ts.ScriptTarget.ES2022,
                    module: ts.ModuleKind.ES2022,
                  },
                ),
              },
            ],
            compatibilityDate: example.compatibility_date,
            compatibilityFlags: ["no_nodejs_compat", "no_nodejs_compat_v2"],
            bindings: local.vars,
            d1Databases: { DB: local.d1_databases[0]?.database_id ?? "" },
            ratelimits: {
              RECEIPT_RATE_LIMITER: {
                namespace_id: "9002",
                simple: { limit: 30, period: 60 },
              },
            },
          },
        ],
      },
    }),
  ],
  test: {
    setupFiles: ["./src/test-setup.ts"],
  },
});

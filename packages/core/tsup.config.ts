// SPDX-License-Identifier: MIT
import { defineConfig } from "tsup";

const shared = {
  format: ["esm", "iife"] as ("esm" | "iife")[],
  target: "es2020" as const,
  minify: true,
  dts: true,
  splitting: false,
  sourcemap: true,
  clean: false,
  banner: {
    js: "/*! libreconsent v1.1.1 | MIT License | SPDX-License-Identifier: MIT */",
  },
};

export default defineConfig([
  {
    ...shared,
    entry: {
      index: "src/index.ts",
    },
    globalName: "LibreConsentCore",
  },
  {
    ...shared,
    entry: {
      "head-snippet": "src/head-snippet.ts",
    },
  },
]);

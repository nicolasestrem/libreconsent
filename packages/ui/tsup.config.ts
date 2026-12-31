// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Options } from "tsup";

const stylesPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "src/styles.ts",
);

const minifyStylesPlugin: NonNullable<Options["esbuildPlugins"]>[number] = {
  name: "libreconsent-minify-styles",
  setup(build) {
    build.onLoad({ filter: /[/\\]styles\.ts$/ }, async (args) => {
      if (args.path !== stylesPath) {
        return undefined;
      }
      const source = readFileSync(args.path, "utf8");
      const match = /export const styles = `([\s\S]*)`;/.exec(source);
      if (!match || match[1] === undefined) {
        return {
          errors: [
            {
              text: `Failed to locate template literal export in ${args.path}`,
            },
          ],
        };
      }
      const css = match[1];
      if (css.includes("${")) {
        return {
          errors: [
            {
              text: `Unexpected template interpolation in ${args.path}`,
            },
          ],
        };
      }
      const result = await build.esbuild.transform(css, {
        loader: "css",
        minify: true,
        target: ["safari15.4"],
      });
      return {
        contents: `export const styles = ${JSON.stringify(result.code)};`,
        loader: "js",
        warnings: result.warnings,
      };
    });
  },
};

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "iife"],
  target: "es2020",
  minify: true,
  dts: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  globalName: "LibreConsentUi",
  esbuildPlugins: [minifyStylesPlugin],
  banner: {
    js: "/*! libreconsent v1.1.1 | MIT License | SPDX-License-Identifier: MIT */",
  },
});

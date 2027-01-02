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
      const exportCount = (source.match(/\bexport const styles\s*=/g) ?? [])
        .length;
      if (exportCount !== 1) {
        return {
          errors: [
            {
              text: `Expected exactly one "export const styles =" declaration in ${args.path}, found ${exportCount}`,
            },
          ],
        };
      }
      const match = /^([\s\S]*?\bexport const styles = `)([^`]*)`;\s*$/.exec(
        source,
      );
      if (!match || match[1] === undefined || match[2] === undefined) {
        return {
          errors: [
            {
              text: `Failed to locate template literal export in ${args.path}`,
            },
          ],
        };
      }
      const css = match[2];
      // esbuild counts lines from the start of the CSS, not of the file.
      const lineOffset = match[1].split("\n").length - 1;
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
      if (result.warnings.length > 0) {
        return {
          errors: result.warnings.map((warning) => ({
            ...warning,
            text: `CSS minification error in ${args.path}: ${warning.text}`,
            location: warning.location
              ? {
                  ...warning.location,
                  file: args.path,
                  line: warning.location.line + lineOffset,
                }
              : null,
          })),
        };
      }
      return {
        contents: `export const styles = ${JSON.stringify(result.code.trimEnd())};`,
        loader: "js",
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
    js: "/*! libreconsent v1.2.0 | MIT License | SPDX-License-Identifier: MIT */",
  },
});

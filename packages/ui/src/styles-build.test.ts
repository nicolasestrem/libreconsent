// SPDX-License-Identifier: MIT
// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Options } from "tsup";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import tsupConfig from "../tsup.config";
import { styles } from "./styles";

const stylesPath = fileURLToPath(new URL("./styles.ts", import.meta.url));

/** Stylesheet source handed to the build plugin instead of the real file. */
const stylesSource = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const readFileSync = (...args: Parameters<typeof actual.readFileSync>) =>
    stylesSource.value ?? actual.readFileSync(...args);
  return { ...actual, readFileSync };
});

let outDir: string;

beforeEach(async () => {
  outDir = await mkdtemp(join(tmpdir(), "libreconsent-ui-styles-"));
});

afterEach(async () => {
  stylesSource.value = null;
  vi.restoreAllMocks();
  await rm(outDir, { recursive: true, force: true });
});

/** Bundles `styles.ts` alone with the plugins the package build uses. */
async function buildStyles(): Promise<string> {
  const { esbuildPlugins = [] } = tsupConfig as Options;
  await build({
    config: false,
    entry: { styles: stylesPath },
    format: ["esm"],
    outDir,
    outExtension: () => ({ js: ".js" }),
    silent: true,
    esbuildPlugins,
  });
  return readFile(join(outDir, "styles.js"), "utf8");
}

describe("stylesheet build (UI-4, NFR-1)", () => {
  test("ships the stylesheet minified", async () => {
    const output = await buildStyles();

    expect(output).toContain(".lc-root{");
    expect(output).not.toContain(".lc-root {");
    expect(output).not.toContain("/* Zero-specificity reset");
    expect(output.length).toBeLessThan(styles.length * 0.9);
  });

  test("reports a CSS warning at its line in the source file", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const source = await readFile(stylesPath, "utf8");
    const marker = ".lc-overlay {";
    expect(source.split(marker)).toHaveLength(2);
    stylesSource.value = source.replace(marker, `${marker} colr red;`);
    const line = source.slice(0, source.indexOf(marker)).split("\n").length;

    const failure = await buildStyles().then(
      () => null,
      (error: unknown) =>
        error as { errors: { location: { line: number; lineText: string } }[] },
    );

    expect(failure?.errors).toHaveLength(1);
    expect(failure?.errors[0]?.location).toMatchObject({
      line,
      lineText: `${marker} colr red;`,
    });
  });
});

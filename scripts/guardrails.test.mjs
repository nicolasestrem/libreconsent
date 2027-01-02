// SPDX-License-Identifier: MIT
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.dirname(scriptDirectory);

/**
 * Only the browser-side packages are scanned. `packages/worker-log` is the
 * server side of the opt-in receipt log, where network access is the whole
 * point, so it is deliberately out of scope.
 */
const SCANNED_PACKAGES = ["core", "ui", "bridge"];

/**
 * Every construct the library must never contain, with the requirement that
 * bans it. `label` is the human-readable pattern name used by findings and by
 * {@link EXCEPTIONS}, so it is part of this file's contract.
 */
const PROHIBITED_PATTERNS = [
  // G-6 / NFR-4: no dynamic code execution, no markup injection sinks.
  { label: "eval(", requirement: "G-6", expression: /\beval\s*\(/g },
  {
    label: "new Function(",
    requirement: "G-6",
    expression: /new\s+Function\s*\(/g,
  },
  { label: ".innerHTML =", requirement: "G-6", expression: /\.innerHTML\s*=/g },
  { label: ".outerHTML =", requirement: "G-6", expression: /\.outerHTML\s*=/g },
  {
    label: "insertAdjacentHTML",
    requirement: "G-6",
    expression: /insertAdjacentHTML/g,
  },
  {
    label: "document.write",
    requirement: "G-6",
    expression: /document\.write/g,
  },

  // NFR-2 / NFR-3: the library itself never originates a network request, so
  // it cannot phone home and cannot leak a visitor's decision anywhere.
  { label: "fetch(", requirement: "NFR-3", expression: /\bfetch\s*\(/g },
  {
    label: "XMLHttpRequest",
    requirement: "NFR-3",
    expression: /\bXMLHttpRequest\b/g,
  },
  { label: "sendBeacon", requirement: "NFR-3", expression: /sendBeacon/g },
  {
    label: "new WebSocket",
    requirement: "NFR-3",
    expression: /new\s+WebSocket/g,
  },
  {
    label: "new EventSource",
    requirement: "NFR-3",
    expression: /new\s+EventSource/g,
  },
  {
    label: "importScripts",
    requirement: "NFR-3",
    expression: /importScripts/g,
  },

  // G-1: reading a third-party `__tcfapi` in packages/bridge stays legal;
  // becoming a TCF provider, emitting a TC string, or claiming a CMP ID never does.
  {
    label: "__tcfapi =",
    requirement: "G-1",
    expression: /\b__tcfapi\s*(?:\?\?=|\|\|=|&&=|=(?![=>]))/g,
  },
  {
    label: "window.__tcfapi =",
    requirement: "G-1",
    expression:
      /\b(?:window|globalThis|self)\.__tcfapi\s*(?:\?\?=|\|\|=|&&=|=(?![=>]))/g,
  },
  {
    label: "global[__tcfapi] =",
    requirement: "G-1",
    expression:
      /\b(?:window|globalThis|self)\s*\[\s*["'`]__tcfapi["'`]\s*\]\s*(?:\?\?=|\|\|=|&&=|=(?![=>]))/g,
  },
  {
    label: "TC string emission",
    requirement: "G-1",
    expression:
      /(?:\btcString\b|["'`]tcString["'`]|\[\s*["'`]tcString["'`]\s*\])\s*(?::|\?\?=|\|\|=|&&=|=(?![=>]))\s*["'`][^"'`]*["'`]/g,
  },
  {
    label: "cmpId claim",
    requirement: "G-1",
    expression:
      /(?:\bcmpId\b|["'`]cmpId["'`]|\[\s*["'`]cmpId["'`]\s*\])\s*(?::|\?\?=|\|\|=|&&=|=(?![=>]))\s*\d+/g,
  },
];

const TCF_PROPERTY_KEY_STICKY =
  /(?:["'`]?__tcfapi["'`]?|\[\s*["'`]__tcfapi["'`]\s*\])\s*:/y;
const TCF_STRING_LITERAL_KEY = /^["'`]__tcfapi["'`]$/;
const DEFINE_PROPERTY_CALL = /\bObject\.defineProperty\s*(?:\?\.\s*)?\(/g;
const DEFINE_PROPERTIES_CALL = /\bObject\.defineProperties\s*(?:\?\.\s*)?\(/g;
const REFLECT_SET_CALL = /\bReflect\.set\s*(?:\?\.\s*)?\(/g;
const INTERFACE_HEADER =
  /(?:^|\n)\s*(?:export\s+)?interface\s+[A-Za-z_$][\w$]*(?:<[^>{}]*>)?(?:\s+extends\s+[^{};]+)?\s*$/;
const TYPE_ALIAS_HEADER =
  /(?:^|\n)\s*(?:export\s+)?type\s+[A-Za-z_$][\w$]*(?:<[^>{}]*>)?\s*=\s*(?:[^{};]*[&|]\s*)?$/;

function skipStringLiteral(source, startIndex) {
  const quote = source[startIndex];
  let index = startIndex + 1;
  while (index < source.length) {
    const character = source[index];
    if (character === "\\") {
      index += 2;
      continue;
    }
    if (character === quote) {
      return index;
    }
    if (character === "\n" && quote !== "`") {
      return index;
    }
    index += 1;
  }
  return source.length - 1;
}

function findMatchingDelimiter(source, openIndex, openChar, closeChar) {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    const character = source[index];
    if (character === "'" || character === '"' || character === "`") {
      index = skipStringLiteral(source, index);
      continue;
    }
    if (character === openChar) {
      depth += 1;
    } else if (character === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function splitTopLevelArgs(source, openIndex, closeIndex) {
  const args = [];
  let start = openIndex + 1;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;

  for (let index = openIndex + 1; index < closeIndex; index += 1) {
    const character = source[index];
    if (character === "'" || character === '"' || character === "`") {
      index = skipStringLiteral(source, index);
      continue;
    }
    if (character === "(") parenDepth += 1;
    else if (character === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (character === "{") braceDepth += 1;
    else if (character === "}") braceDepth = Math.max(0, braceDepth - 1);
    else if (character === "[") bracketDepth += 1;
    else if (character === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (
      character === "," &&
      parenDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0
    ) {
      args.push(source.slice(start, index));
      start = index + 1;
    }
  }
  args.push(source.slice(start, closeIndex));
  return args;
}

function isTypeBlockBeforeBrace(source, braceIndex) {
  let start = braceIndex;
  while (start > 0) {
    const previous = source[start - 1];
    if (previous === ";" || previous === "{" || previous === "}") {
      break;
    }
    start -= 1;
  }
  const header = source.slice(start, braceIndex);
  return INTERFACE_HEADER.test(header) || TYPE_ALIAS_HEADER.test(header);
}

/**
 * Single-pass linear-time scanner for `__tcfapi` object-literal property keys
 * (bare, quoted, or computed string literal). Skips string contents,
 * parameter lists `(...)`, and TypeScript `interface` / `type` object bodies.
 *
 * @param {string} source Comment-stripped source text.
 * @returns {number[]} Character offsets of matching property keys.
 */
function findTcfProviderPropertyOffsets(source) {
  const offsets = [];
  const stack = [];

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === "'" || character === '"' || character === "`") {
      const top = stack.at(-1);
      if (top && top.kind === "{" && !top.inType && top.atEntryStart) {
        TCF_PROPERTY_KEY_STICKY.lastIndex = index;
        if (TCF_PROPERTY_KEY_STICKY.test(source)) {
          offsets.push(index);
        }
        top.atEntryStart = false;
      }
      index = skipStringLiteral(source, index);
      continue;
    }

    if (/\s/.test(character)) {
      continue;
    }

    const top = stack.at(-1);
    if (top && top.kind === "{" && !top.inType && top.atEntryStart) {
      if (character !== "}" && character !== ",") {
        TCF_PROPERTY_KEY_STICKY.lastIndex = index;
        if (TCF_PROPERTY_KEY_STICKY.test(source)) {
          offsets.push(index);
        }
        top.atEntryStart = false;
      }
    }

    if (character === "{") {
      const parentInType = top?.inType ?? false;
      stack.push({
        kind: "{",
        inType: parentInType || isTypeBlockBeforeBrace(source, index),
        atEntryStart: true,
      });
    } else if (character === "(") {
      stack.push({
        kind: "(",
        inType: top?.inType ?? false,
        atEntryStart: false,
      });
    } else if (character === "[") {
      stack.push({
        kind: "[",
        inType: top?.inType ?? false,
        atEntryStart: false,
      });
    } else if (character === "}" || character === ")" || character === "]") {
      const expectedKind =
        character === "}" ? "{" : character === ")" ? "(" : "[";
      if (top?.kind === expectedKind) {
        stack.pop();
      }
    } else if (character === "," && top?.kind === "{") {
      top.atEntryStart = true;
    }
  }

  return offsets;
}

function findStructuralG1Violations(stripped, file) {
  const findings = [];
  const pushFinding = (index, pattern) => {
    const line = lineNumberAt(stripped, index);
    findings.push({
      file,
      line,
      pattern,
      requirement: "G-1",
      description: `${file}:${line}: ${pattern}`,
    });
  };

  for (const [expression, label] of [
    [DEFINE_PROPERTY_CALL, "Object.defineProperty __tcfapi"],
    [REFLECT_SET_CALL, "Reflect.set __tcfapi"],
  ]) {
    for (const match of stripped.matchAll(expression)) {
      const openParen = match.index + match[0].length - 1;
      const closeParen = findMatchingDelimiter(stripped, openParen, "(", ")");
      if (closeParen === -1) continue;
      const args = splitTopLevelArgs(stripped, openParen, closeParen);
      if (args.length >= 2 && TCF_STRING_LITERAL_KEY.test(args[1].trim())) {
        pushFinding(match.index, label);
      }
    }
  }

  for (const match of stripped.matchAll(DEFINE_PROPERTIES_CALL)) {
    const openParen = match.index + match[0].length - 1;
    const closeParen = findMatchingDelimiter(stripped, openParen, "(", ")");
    if (closeParen === -1) continue;
    const args = splitTopLevelArgs(stripped, openParen, closeParen);
    if (
      args.length >= 2 &&
      findTcfProviderPropertyOffsets(args[1]).length > 0
    ) {
      pushFinding(match.index, "Object.defineProperties __tcfapi");
    }
  }

  for (const offset of findTcfProviderPropertyOffsets(stripped)) {
    pushFinding(offset, "__tcfapi provider property");
  }

  return findings;
}

/**
 * The reviewed escape hatch: a finding is ignored only when an entry matches
 * both its repository-relative `file` (forward slashes) and its `pattern`
 * label. Every entry needs a `reason` a reviewer signed off on, and the
 * "every exception still matches a real finding" test deletes the incentive to
 * leave stale waivers behind.
 *
 * LOG-4's opt-in receipt delivery is the sole network waiver: a site owner has
 * to configure the complete endpoint, so it is not telemetry or phone-home.
 *
 * @type {{ file: string, pattern: string, reason: string }[]}
 */
// biome-ignore lint/suspicious/noExportsInTest: the waiver list is part of this guardrail's reviewed contract, so it is deliberately readable from outside the suite.
export const EXCEPTIONS = [
  {
    file: "packages/core/src/receipt.ts",
    pattern: "fetch(",
    reason:
      "LOG-4 permits one opt-in, failure-isolated receipt POST to the site-configured endpoint.",
  },
];

const STRING_TERMINATORS = { single: "'", double: '"', template: "`" };

/**
 * Blanks out `/* ... *␣/` blocks and `// ...` line comments while preserving
 * every newline, so reported line numbers stay accurate and TSDoc prose that
 * names a banned construct cannot produce a false positive.
 *
 * String and template literals are tracked and left intact, because blanking
 * real code would produce false negatives. Two hazards are handled explicitly:
 * a `//` preceded by `:` is a URL scheme separator rather than a comment
 * start, and an unterminated single/double quote (an apostrophe the scanner
 * mistook for a quote) is reset at the newline that ends its line.
 *
 * @param {string} source Contents of a TypeScript source file.
 * @returns {string} The source with comment characters replaced by spaces.
 */
function stripComments(source) {
  let output = "";
  let index = 0;
  let state = "code";

  while (index < source.length) {
    const character = source[index];
    const nextCharacter = source[index + 1];

    if (state === "code") {
      if (character === "/" && nextCharacter === "*") {
        state = "block";
        output += "  ";
        index += 2;
        continue;
      }

      if (
        character === "/" &&
        nextCharacter === "/" &&
        source[index - 1] !== ":"
      ) {
        state = "line";
        output += "  ";
        index += 2;
        continue;
      }

      if (character === "'") {
        state = "single";
      } else if (character === '"') {
        state = "double";
      } else if (character === "`") {
        state = "template";
      }

      output += character;
      index += 1;
      continue;
    }

    if (state === "line") {
      if (character === "\n") {
        state = "code";
        output += character;
      } else {
        output += " ";
      }

      index += 1;
      continue;
    }

    if (state === "block") {
      if (character === "*" && nextCharacter === "/") {
        state = "code";
        output += "  ";
        index += 2;
        continue;
      }

      output += character === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }

    output += character;

    if (character === "\\") {
      output += nextCharacter ?? "";
      index += 2;
      continue;
    }

    if (character === STRING_TERMINATORS[state]) {
      state = "code";
    } else if (character === "\n" && state !== "template") {
      state = "code";
    }

    index += 1;
  }

  return output;
}

/**
 * @param {string} source Comment-stripped source text.
 * @param {number} index Character offset of a match.
 * @returns {number} The 1-based line number containing that offset.
 */
function lineNumberAt(source, index) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (source[cursor] === "\n") {
      line += 1;
    }
  }

  return line;
}

/**
 * Scans one file's source for every prohibited construct. Pure, so the scanner
 * itself is provable against a synthetic violation without touching the disk.
 * {@link EXCEPTIONS} is intentionally *not* applied here — filtering is the
 * caller's job so that a waiver can be checked against the raw findings.
 *
 * @param {string} source Contents of a TypeScript source file.
 * @param {string} file Repository-relative path, forward slashes.
 * @returns {{ file: string, line: number, pattern: string, requirement: string, description: string }[]}
 */
function findViolations(source, file) {
  const stripped = stripComments(source);
  const findings = [];

  for (const { label, requirement, expression } of PROHIBITED_PATTERNS) {
    for (const match of stripped.matchAll(expression)) {
      const line = lineNumberAt(stripped, match.index);
      findings.push({
        file,
        line,
        pattern: label,
        requirement,
        description: `${file}:${line}: ${label}`,
      });
    }
  }

  findings.push(...findStructuralG1Violations(stripped, file));

  return findings.sort((left, right) =>
    left.description.localeCompare(right.description),
  );
}

/**
 * Walks `packages/{core,ui,bridge}/src` for TypeScript sources, skipping
 * `*.test.ts` (tests legitimately build markup with `innerHTML`). Source is
 * scanned rather than `dist/` because CI runs unit tests before the build.
 *
 * @returns {string[]} Repository-relative paths, forward slashes, sorted.
 */
function collectSourceFiles() {
  const files = [];

  for (const packageName of SCANNED_PACKAGES) {
    const sourceDirectory = path.join(
      repositoryRoot,
      "packages",
      packageName,
      "src",
    );

    for (const entry of readdirSync(sourceDirectory, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (
        !entry.isFile() ||
        !entry.name.endsWith(".ts") ||
        entry.name.endsWith(".test.ts")
      ) {
        continue;
      }

      const absolutePath = path.join(
        entry.parentPath ?? entry.path,
        entry.name,
      );
      files.push(
        path.relative(repositoryRoot, absolutePath).replaceAll("\\", "/"),
      );
    }
  }

  return files.sort();
}

const sourceFiles = collectSourceFiles();
const allFindings = sourceFiles.flatMap((file) =>
  findViolations(readFileSync(path.join(repositoryRoot, file), "utf8"), file),
);

const isExcepted = (finding) =>
  EXCEPTIONS.some(
    (exception) =>
      exception.file === finding.file && exception.pattern === finding.pattern,
  );

describe("library guardrails", () => {
  test("core, ui, and bridge sources contain no prohibited construct", () => {
    expect(
      allFindings
        .filter((finding) => !isExcepted(finding))
        .map((finding) => finding.description),
    ).toEqual([]);
  });

  test("core, ui, and bridge declare no third-party runtime dependencies", () => {
    for (const packageName of SCANNED_PACKAGES) {
      const manifestPath = path.join(
        repositoryRoot,
        "packages",
        packageName,
        "package.json",
      );
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

      expect(
        Object.keys(manifest.dependencies ?? {}),
        `${packageName} runtime dependencies (G-2)`,
      ).toEqual([]);
      const expectedPeerDependencies =
        packageName === "ui"
          ? {
              "@libreconsent/core": "^1.0.0",
            }
          : {};
      expect(
        manifest.peerDependencies ?? {},
        `${packageName} peer dependencies (G-2)`,
      ).toEqual(expectedPeerDependencies);

      for (const hook of ["preinstall", "install", "postinstall"]) {
        expect(
          manifest.scripts?.[hook],
          `${packageName} must not define a ${hook} script (NFR-3)`,
        ).toBeUndefined();
      }
    }
  });

  test("every exception still matches a real finding", () => {
    for (const exception of EXCEPTIONS) {
      const matched = allFindings.some(
        (finding) =>
          finding.file === exception.file &&
          finding.pattern === exception.pattern,
      );

      expect(
        matched,
        `stale exception: ${exception.file} no longer contains ${exception.pattern}`,
      ).toBe(true);
    }
  });

  test("the scan actually inspects a meaningful number of files", () => {
    expect(sourceFiles.length).toBeGreaterThanOrEqual(10);
    expect(sourceFiles).toContain("packages/core/src/index.ts");
    expect(sourceFiles).toContain("packages/ui/src/styles.ts");
    expect(sourceFiles.some((file) => file.endsWith(".test.ts"))).toBe(false);
  });

  test("the scanner detects a violation and ignores commented prose", () => {
    expect(
      findViolations(
        'const value = eval("1 + 1");\n',
        "packages/core/src/synthetic.ts",
      ).map((finding) => finding.description),
    ).toEqual(["packages/core/src/synthetic.ts:1: eval("]);

    expect(
      findViolations(
        [
          "/** Never call fetch( here. */",
          "// document.write is also banned.",
          'const endpoint = "https://example.test//path";',
          "target.textContent = source.innerHTML;",
        ].join("\n"),
        "packages/core/src/synthetic.ts",
      ),
    ).toEqual([]);

    expect(
      findViolations(
        'const endpoint = "https://example.test"; fetch(endpoint);\n',
        "packages/core/src/synthetic.ts",
      ).map((finding) => finding.description),
    ).toEqual(["packages/core/src/synthetic.ts:1: fetch("]);
  });

  test("the G-1 scanner catches provider/emission patterns and allows read-only consumption", () => {
    expect(
      findViolations(
        [
          "interface Host { __tcfapi?: TcfApi; }",
          'const api = Reflect.get(window, "__tcfapi");',
          'Object.defineProperty(prototype, "src", { set() {} });',
          "const chosen = hasApi ? __tcfapi : fallback;",
          'const readAgain = window["__tcfapi"];',
        ].join("\n"),
        "packages/bridge/src/synthetic.ts",
      ),
    ).toEqual([]);

    const positiveCases = [
      ["globalThis.__tcfapi = () => {};", "window.__tcfapi ="],
      ["self.__tcfapi = () => {};", "window.__tcfapi ="],
      ['window["__tcfapi"] = () => {};', "global[__tcfapi] ="],
      ["globalThis[`__tcfapi`] = () => {};", "global[__tcfapi] ="],
      [
        'Object.defineProperty(getGlobal(), "__tcfapi", { value: fn });',
        "Object.defineProperty __tcfapi",
      ],
      [
        "Object.defineProperties(window, { __tcfapi: { value: fn } });",
        "Object.defineProperties __tcfapi",
      ],
      ['Reflect.set(window, "__tcfapi", fn);', "Reflect.set __tcfapi"],
      [
        "Object.assign(window, { __tcfapi: fn });",
        "__tcfapi provider property",
      ],
      [
        'Object.assign(window, { a: 1, "__tcfapi": fn });',
        "__tcfapi provider property",
      ],
      ['const payload = { tcString: "CP..." };', "TC string emission"],
      ["const cmp = { cmpId: 42 };", "cmpId claim"],
    ];

    for (const [snippet, expectedPattern] of positiveCases) {
      const patterns = findViolations(
        snippet,
        "packages/bridge/src/synthetic.ts",
      ).map((finding) => finding.pattern);
      expect(patterns, `expected ${expectedPattern} for: ${snippet}`).toContain(
        expectedPattern,
      );
    }

    expect(
      findViolations(
        [
          'Object.defineProperty(prototype, "src", { set() {} })',
          'const api = Reflect.get(window, "__tcfapi");',
          "Object.defineProperties(foo, { bar: { value: 1 } })",
          "const chosen = hasApi ? __tcfapi : fallback;",
          "if (window.__tcfapi === undefined) {}",
          'if (window["__tcfapi"] === undefined) {}',
          "if (__tcfapi == null) {}",
          "interface Host { __tcfapi: TcfApi; }",
          "type HostAlias = { __tcfapi: TcfApi; };",
          "function read(win: Window, __tcfapi: TcfApi) {}",
        ].join("\n"),
        "packages/bridge/src/synthetic.ts",
      ),
    ).toEqual([]);

    const bypassCases = [
      ["window.__tcfapi ??= fn;", "window.__tcfapi ="],
      ["window.__tcfapi ||= fn;", "window.__tcfapi ="],
      ["window.__tcfapi &&= fn;", "window.__tcfapi ="],
      ['window["__tcfapi"] ??= fn;', "global[__tcfapi] ="],
      ['const o = { "tcString": "CP..." };', "TC string emission"],
      ["const o = { 'tcString': 'CP...' };", "TC string emission"],
      ['const o = { ["tcString"]: "CP..." };', "TC string emission"],
      ['const o = { "cmpId": 42 };', "cmpId claim"],
      ["const o = { 'cmpId': 42 };", "cmpId claim"],
      ['const o = { ["cmpId"]: 42 };', "cmpId claim"],
      [
        'Object.defineProperties(window, { ["__tcfapi"]: { value: fn } });',
        "Object.defineProperties __tcfapi",
      ],
      [
        "Object.defineProperties(globalThis, { ['__tcfapi']: { value: fn } });",
        "Object.defineProperties __tcfapi",
      ],
      [
        'Object.assign(window, { ["__tcfapi"]: fn });',
        "__tcfapi provider property",
      ],
      ['const o = { ["__tcfapi"]: fn };', "__tcfapi provider property"],
      ["const o = { [`__tcfapi`]: fn };", "__tcfapi provider property"],
      [
        'Object.defineProperty(getWin(a()), "__tcfapi", { value: fn });',
        "Object.defineProperty __tcfapi",
      ],
      [
        'Object.defineProperty?.(window, "__tcfapi", { value: fn });',
        "Object.defineProperty __tcfapi",
      ],
      ['Reflect.set(getWin(a()), "__tcfapi", fn);', "Reflect.set __tcfapi"],
      ['Reflect.set?.(window, "__tcfapi", fn);', "Reflect.set __tcfapi"],
    ];

    for (const [snippet, expectedPattern] of bypassCases) {
      const patterns = findViolations(
        snippet,
        "packages/bridge/src/synthetic.ts",
      ).map((finding) => finding.pattern);
      expect(patterns, `expected ${expectedPattern} for: ${snippet}`).toContain(
        expectedPattern,
      );
    }
  });

  test("the scanner stays linear on long repetitive sources", () => {
    const scan = (lines) => {
      const source =
        "Object.defineProperties(foo, { bar: { value: 1 } });\n".repeat(lines);
      const start = performance.now();
      const findings = findViolations(source, "packages/bridge/src/perf.ts");
      const elapsed = performance.now() - start;
      expect(findings).toEqual([]);
      return elapsed;
    };

    // Compare growth rather than wall-clock time, so a slow machine slows both
    // sides equally. Sixteen times the input costs a linear scan about 16x; it
    // measured about 130x with a quadratic pattern added. Repeat rounds keep
    // the fastest samples, so one badly timed pause cannot fail a linear scan.
    const maximumGrowth = 48;
    let small = Number.POSITIVE_INFINITY;
    let large = Number.POSITIVE_INFINITY;
    for (let round = 0; round < 5; round += 1) {
      small = Math.min(small, scan(1_000));
      large = Math.min(large, scan(16_000));
      if (large / small < maximumGrowth) break;
    }
    expect(large / small).toBeLessThan(maximumGrowth);
  }, 60_000);
});

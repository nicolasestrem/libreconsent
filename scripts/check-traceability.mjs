// SPDX-License-Identifier: MIT
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const range = (prefix, start, end) =>
  Array.from(
    { length: end - start + 1 },
    (_, index) => `${prefix}-${start + index}`,
  );

/**
 * Requirement ownership follows the phase plan in
 * specs/03_MASTER_PRODUCTION_SPEC.md.
 */
export const PHASE_REQUIREMENTS = [
  range("TOOL", 1, 5),
  [...range("CFG", 1, 7), "CFG-9", ...range("CORE", 1, 11)],
  range("CM", 1, 6),
  [...range("BLK", 1, 3), "BLK-5"],
  range("UI", 1, 8),
  ["BLK-4", ...range("NFR", 1, 4)],
  ["CFG-8", ...range("US", 1, 4)],
  range("BR", 1, 4),
  range("LOG", 1, 4),
  range("NFR", 5, 6),
];

const KNOWN_REQUIREMENTS = new Set(PHASE_REQUIREMENTS.flat());
const REQUIREMENT_ID_PATTERN =
  /^(?:TOOL|CFG|CORE|CM|BLK|UI|NFR|US|BR|LOG)-\d+$/;
const FILE_REFERENCE_PATTERN =
  /^(?:\.github|examples|packages|scripts|specs|tests)\//;
const ROOT_FILE_PATTERN =
  /^[A-Za-z0-9_.-]+\.(?:c?js|css|html|json|md|mjs|mts|ts|tsx|ya?ml)$/;
const VITEST_TEST_FILE_PATTERN =
  /^(?:packages\/[^/]+\/src\/.+\.test\.ts|scripts\/.+\.test\.mjs)$/;
const PLAYWRIGHT_TEST_FILE_PATTERN = /^tests\/.+\.(?:e2e|a11y)\.spec\.ts$/;
const CI_WORKFLOW_REFERENCE = ".github/workflows/ci.yml";

function unquote(value) {
  const quoted = value.match(/^(['"])([\s\S]*)\1$/);
  return quoted?.[2] ?? value;
}

function stripInlineYamlComment(line) {
  let quote = null;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quote === "'") {
      if (character === "'") {
        if (line[index + 1] === "'") {
          index += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (quote === '"') {
      if (character === "\\") {
        index += 1;
      } else if (character === '"') {
        quote = null;
      }
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === "#" && (index === 0 || /\s/.test(line[index - 1]))) {
      return line.slice(0, index);
    }
  }
  return line;
}

/**
 * Read the gate scripts chained by the workspace `check` script.
 *
 * @param {string} rootDirectory Directory containing the root `package.json`.
 * @returns {Set<string>} Script names such as `lint` and `release:check`.
 */
function gateScriptNames(rootDirectory) {
  const manifestPath = path.resolve(rootDirectory, "package.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    return new Set();
  }

  const check = manifest.scripts?.check;
  return new Set(
    [...String(check ?? "").matchAll(/pnpm\s+([\w:-]+)/g)].map(
      (match) => match[1],
    ),
  );
}

/**
 * Collect the CI names a traceability row may cite as verification evidence.
 *
 * The names are derived from the workflow rather than hard-coded, so a row can
 * never cite a check that no longer runs and a renamed step fails the gate
 * instead of passing unverified. Only steps that run one of the workspace gate
 * scripts qualify: setup and teardown steps such as `Check out repository`,
 * `Install dependencies` and `Upload Playwright artifacts` prove nothing about
 * a requirement, so accepting them would let an implemented requirement claim
 * verification without a test.
 *
 * @param {string} rootDirectory Directory containing `.github/workflows`.
 * @returns {Set<string>} The job display name and every verifying step name.
 */
export function ciWorkflowCheckNames(rootDirectory) {
  const workflowPath = path.resolve(rootDirectory, CI_WORKFLOW_REFERENCE);

  // Read once and let the read fail instead of checking first. An
  // `existsSync`/`statSync` pair followed by a `readFileSync` validates one
  // file and reads another whenever the path is swapped between the check
  // and the use; a single read has no window to lose. A missing or
  // unreadable workflow (including a path that is a directory) means no CI
  // checks can be cited, which is what the previous early return produced.
  let lines;
  try {
    lines = readFileSync(workflowPath, "utf8").split(/\r?\n/);
  } catch {
    return new Set();
  }

  const gateScripts = gateScriptNames(rootDirectory);
  const names = new Set();
  let pendingStep;

  for (const line of lines) {
    const stripped = stripInlineYamlComment(line);
    const step = stripped.match(/^\s*-\s+name:\s*(.+?)\s*$/);
    if (step?.[1] !== undefined) {
      pendingStep = unquote(step[1]);
      continue;
    }

    if (/^\s*-\s+/.test(stripped)) {
      pendingStep = undefined;
    }

    // A step qualifies only once its own `run:` names a gate script.
    const run = stripped.match(/^\s*run:\s*(.+?)\s*$/);
    if (run?.[1] !== undefined) {
      if (pendingStep !== undefined) {
        const invoked = unquote(run[1]).match(/^pnpm\s+([\w:-]+)/);
        if (invoked?.[1] !== undefined && gateScripts.has(invoked[1])) {
          names.add(pendingStep);
        }
        pendingStep = undefined;
      }
      continue;
    }

    const job = stripped.match(/^ {4}name:\s*(.+?)\s*$/);
    if (job?.[1] !== undefined) {
      names.add(unquote(job[1]));
    }
  }

  return names;
}

function splitTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) {
    return null;
  }

  return trimmed
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function fileReferences(cell) {
  return [...cell.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1]?.replaceAll("\\", "/"))
    .filter(
      (value) =>
        value !== undefined &&
        (FILE_REFERENCE_PATTERN.test(value) || ROOT_FILE_PATTERN.test(value)),
    );
}

function validateFileReferences(
  cell,
  label,
  lineNumber,
  rootDirectory,
  errors,
) {
  const references = fileReferences(cell);
  if (references.length === 0) {
    errors.push(
      `Line ${lineNumber}: ${label} must contain at least one backticked repository file path.`,
    );
    return;
  }

  for (const reference of references) {
    const resolved = path.resolve(rootDirectory, reference);
    const relative = path.relative(rootDirectory, resolved);
    if (
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      errors.push(
        `Line ${lineNumber}: ${label} references a file outside the repository: ${reference}.`,
      );
      continue;
    }

    let isFile = false;
    try {
      isFile = statSync(resolved).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      errors.push(
        `Line ${lineNumber}: ${label} references a nonexistent file: ${reference}.`,
      );
    }
  }
}

function isRunnableTestFile(reference) {
  return (
    VITEST_TEST_FILE_PATTERN.test(reference) ||
    PLAYWRIGHT_TEST_FILE_PATTERN.test(reference)
  );
}

function ciCheckNames(cell) {
  const ciReference = cell.match(
    /`\.github\/workflows\/ci\.yml`\s*—\s*((?:`[^`]+`(?:,\s*)?)+)/,
  );

  return [...(ciReference?.[1].matchAll(/`([^`]+)`/g) ?? [])].map(
    (match) => match[1],
  );
}

const TEST_MODIFIERS = new Set([
  "only",
  "skip",
  "fixme",
  "concurrent",
  "sequential",
  "todo",
  "fails",
  "parallel",
  "serial",
  "slow",
]);

function skipWhitespaceAndComments(source, start) {
  let index = start;
  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];
    if (/\s/.test(ch)) {
      index += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      index += 2;
      while (index < source.length && source[index] !== "\n") {
        index += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      index += 2;
      while (
        index < source.length &&
        !(source[index] === "*" && source[index + 1] === "/")
      ) {
        index += 1;
      }
      index += 2;
      continue;
    }
    break;
  }
  return index;
}

function skipStringLiteral(source, start) {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length) {
    const ch = source[index];
    if (ch === "\\") {
      index += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && source[index + 1] === "{") {
      index = skipBalancedBraces(source, index + 2);
      continue;
    }
    if (ch === quote) {
      return index + 1;
    }
    if (quote !== "`" && ch === "\n") {
      return index + 1;
    }
    index += 1;
  }
  return index;
}

function skipBalancedBraces(source, start) {
  let index = start;
  let depth = 1;
  while (index < source.length && depth > 0) {
    const ch = source[index];
    const next = source[index + 1];
    if (ch === "/" && next === "/") {
      index += 2;
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      index += 2;
      while (
        index < source.length &&
        !(source[index] === "*" && source[index + 1] === "/")
      ) {
        index += 1;
      }
      index += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      index = skipStringLiteral(source, index);
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    index += 1;
  }
  return index;
}

function skipBalancedDelimiter(source, start, openChar, closeChar) {
  let index = start + 1;
  let depth = 1;
  while (index < source.length && depth > 0) {
    const ch = source[index];
    const next = source[index + 1];
    if (ch === "/" && next === "/") {
      index += 2;
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      index += 2;
      while (
        index < source.length &&
        !(source[index] === "*" && source[index + 1] === "/")
      ) {
        index += 1;
      }
      index += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      index = skipStringLiteral(source, index);
      continue;
    }
    if (openChar === "<" && ch === "=" && next === ">") {
      index += 2;
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) depth -= 1;
    index += 1;
  }
  return depth === 0 ? index : -1;
}

function decodeQuotedEscape(character) {
  switch (character) {
    case "n":
      return "\n";
    case "r":
      return "\r";
    case "t":
      return "\t";
    case "\\":
      return "\\";
    case "'":
      return "'";
    case '"':
      return '"';
    default:
      return character;
  }
}

function readTitleLiteral(source, start) {
  const quote = source[start];
  if (quote !== "'" && quote !== '"' && quote !== "`") {
    return null;
  }

  let index = start + 1;
  let value = "";
  while (index < source.length) {
    const ch = source[index];
    if (ch === "\\") {
      const next = source[index + 1];
      if (next === undefined) return null;
      if (quote === "`") {
        value +=
          next === "`" || next === "\\" || next === "$" ? next : `\\${next}`;
      } else {
        value += decodeQuotedEscape(next);
      }
      index += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && source[index + 1] === "{") {
      const exprStart = index;
      const exprEnd = skipBalancedBraces(source, index + 2);
      value += source.slice(exprStart, exprEnd);
      index = exprEnd;
      continue;
    }
    if (ch === quote) {
      return { end: index + 1, value };
    }
    if (quote !== "`" && ch === "\n") {
      return null;
    }
    value += ch;
    index += 1;
  }

  return null;
}

function isIdentStart(character) {
  return /[A-Za-z_$]/.test(character);
}

function isIdentPart(character) {
  return /[A-Za-z0-9_$]/.test(character);
}

/**
 * Extract declared Vitest/Playwright suite and test titles from a test file.
 *
 * Comments and unrelated string literals are skipped so commented-out tests
 * cannot satisfy traceability citations. Template literals preserve `${...}`
 * placeholders verbatim, and chained modifiers plus multi-line `.each(...)`
 * calls are consumed with balanced delimiters.
 *
 * @param {string} source JavaScript or TypeScript test source.
 * @returns {Set<string>} Declared test and describe titles.
 */
function extractDeclaredTestTitles(source) {
  const titles = new Set();
  let index = 0;

  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];

    if (ch === "/" && next === "/") {
      index += 2;
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      index += 2;
      while (
        index < source.length &&
        !(source[index] === "*" && source[index + 1] === "/")
      ) {
        index += 1;
      }
      index += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      index = skipStringLiteral(source, index);
      continue;
    }

    if (!isIdentStart(ch)) {
      index += 1;
      continue;
    }

    const prev = index > 0 ? source[index - 1] : "";
    let end = index + 1;
    while (end < source.length && isIdentPart(source[end])) end += 1;
    const ident = source.slice(index, end);

    if (
      prev !== "." &&
      (ident === "test" || ident === "it" || ident === "describe")
    ) {
      let cursor = end;
      let allowDescribe = ident === "test";
      let matched = true;

      while (matched) {
        const afterWs = skipWhitespaceAndComments(source, cursor);
        if (source[afterWs] !== ".") break;
        const propStart = skipWhitespaceAndComments(source, afterWs + 1);
        if (!isIdentStart(source[propStart] ?? "")) break;
        let propEnd = propStart + 1;
        while (propEnd < source.length && isIdentPart(source[propEnd])) {
          propEnd += 1;
        }
        const prop = source.slice(propStart, propEnd);
        if (allowDescribe && prop === "describe") {
          allowDescribe = false;
          cursor = propEnd;
          continue;
        }
        if (TEST_MODIFIERS.has(prop)) {
          cursor = propEnd;
          continue;
        }
        if (prop === "each") {
          let eachCursor = skipWhitespaceAndComments(source, propEnd);
          if (source[eachCursor] === "<") {
            eachCursor = skipBalancedDelimiter(source, eachCursor, "<", ">");
            if (eachCursor === -1) {
              matched = false;
              break;
            }
            eachCursor = skipWhitespaceAndComments(source, eachCursor);
          }
          if (source[eachCursor] !== "(") {
            matched = false;
            break;
          }
          const afterEachArgs = skipBalancedDelimiter(
            source,
            eachCursor,
            "(",
            ")",
          );
          if (afterEachArgs === -1) {
            matched = false;
            break;
          }
          cursor = afterEachArgs;
          break;
        }
        matched = false;
      }

      if (matched) {
        const callStart = skipWhitespaceAndComments(source, cursor);
        if (source[callStart] === "(") {
          const argStart = skipWhitespaceAndComments(source, callStart + 1);
          const literal = readTitleLiteral(source, argStart);
          if (literal !== null) {
            const afterArg = skipWhitespaceAndComments(source, literal.end);
            if (source[afterArg] === "," || source[afterArg] === ")") {
              titles.add(literal.value);
            }
          }
        }
      }
    }

    index = end;
  }

  return titles;
}

function declaredTitlesForFile(reference, rootDirectory, titleCache) {
  const cached = titleCache.get(reference);
  if (cached !== undefined) {
    return cached;
  }
  const resolved = path.resolve(rootDirectory, reference);
  const relative = path.relative(rootDirectory, resolved);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    titleCache.set(reference, null);
    return null;
  }
  let source;
  try {
    source = readFileSync(resolved, "utf8");
  } catch {
    titleCache.set(reference, null);
    return null;
  }
  const titles = extractDeclaredTestTitles(source);
  titleCache.set(reference, titles);
  return titles;
}

const FILE_GROUP_SPLIT_PATTERN =
  /;\s*(?=`(?:\.github|examples|packages|scripts|specs|tests)\/|`[A-Za-z0-9_.-]+\.(?:c?js|css|html|json|md|mjs|mts|ts|tsx|ya?ml)`)/;

function validateTestTitleCitations(
  cell,
  lineNumber,
  rootDirectory,
  titleCache,
  errors,
) {
  for (const segment of cell.split(FILE_GROUP_SPLIT_PATTERN)) {
    const match = segment.trim().match(/^`([^`]+)`(?:\s*—\s*([\s\S]*))?$/);
    if (!match) continue;
    const reference = match[1].replaceAll("\\", "/");
    const suffix = match[2];
    if (!isRunnableTestFile(reference) || suffix === undefined) {
      continue;
    }

    const declaredTitles = declaredTitlesForFile(
      reference,
      rootDirectory,
      titleCache,
    );
    if (declaredTitles === null) {
      continue;
    }

    for (const part of suffix.split(/<br\s*\/?>/i)) {
      const titleMatch = part.trim().match(/^`([^`]+)`/);
      if (!titleMatch) continue;
      const cited = titleMatch[1];
      if (FILE_REFERENCE_PATTERN.test(cited) || ROOT_FILE_PATTERN.test(cited)) {
        errors.push(
          `Line ${lineNumber}: separate test files with "; " instead of "<br>" (${cited}).`,
        );
        continue;
      }
      if (!declaredTitles.has(cited)) {
        errors.push(
          `Line ${lineNumber}: ${reference} does not declare test "${cited}".`,
        );
      }
    }
  }
}

function validateVerificationReferences(
  cell,
  lineNumber,
  supportedCiChecks,
  rootDirectory,
  titleCache,
  errors,
) {
  const references = fileReferences(cell);
  const unsupportedReferences = references.filter(
    (reference) =>
      !isRunnableTestFile(reference) && reference !== CI_WORKFLOW_REFERENCE,
  );
  const citedCiChecks = ciCheckNames(cell);
  const unknownCiChecks = citedCiChecks.filter(
    (checkName) => !supportedCiChecks.has(checkName),
  );

  if (unsupportedReferences.length > 0) {
    errors.push(
      `Line ${lineNumber}: verification evidence cites files that are not Vitest or Playwright test files: ${unsupportedReferences.join(", ")}.`,
    );
  }

  if (
    references.includes(CI_WORKFLOW_REFERENCE) &&
    citedCiChecks.length === 0
  ) {
    errors.push(
      `Line ${lineNumber}: ${CI_WORKFLOW_REFERENCE} verification evidence must name at least one CI job or step.`,
    );
  }

  if (unknownCiChecks.length > 0) {
    errors.push(
      `Line ${lineNumber}: verification evidence cites CI checks that ${CI_WORKFLOW_REFERENCE} does not declare: ${unknownCiChecks.join(", ")}.`,
    );
  }

  validateTestTitleCitations(
    cell,
    lineNumber,
    rootDirectory,
    titleCache,
    errors,
  );
}

/**
 * Validate a traceability document against the completed phase marker.
 *
 * @param {string} markdown Traceability Markdown.
 * @param {string} rootDirectory Directory used to resolve referenced files.
 * @returns {{ errors: string[], latestCompletedPhase: number | null, requiredCount: number }}
 */
export function validateTraceability(markdown, rootDirectory) {
  const errors = [];
  const supportedCiChecks = ciWorkflowCheckNames(rootDirectory);
  const titleCache = new Map();
  const phaseMatches = [
    ...markdown.matchAll(/^Latest completed phase:\s*(\d+)\s*$/gim),
  ];
  let latestCompletedPhase = null;

  if (phaseMatches.length !== 1) {
    errors.push(
      `Expected exactly one "Latest completed phase" marker, found ${phaseMatches.length}.`,
    );
  } else {
    latestCompletedPhase = Number(phaseMatches[0]?.[1]);
    if (
      !Number.isInteger(latestCompletedPhase) ||
      latestCompletedPhase < 0 ||
      latestCompletedPhase >= PHASE_REQUIREMENTS.length
    ) {
      errors.push(
        `Latest completed phase must be an integer from 0 through ${PHASE_REQUIREMENTS.length - 1}.`,
      );
      latestCompletedPhase = null;
    }
  }

  const lines = markdown.split(/\r?\n/);
  const headerIndex = lines.findIndex(
    (line) =>
      line.trim() ===
      "| Requirement ID | Implementation file(s) | Test file(s) | Status |",
  );
  const rows = new Map();

  if (headerIndex === -1) {
    errors.push("Traceability table header is missing or malformed.");
  } else {
    const separatorIndex = headerIndex + 1;
    const separatorCells = splitTableRow(lines[separatorIndex] ?? "");
    const hasValidSeparator =
      separatorCells?.length === 4 &&
      separatorCells.every((cell) => /^:?-{3,}:?$/.test(cell));
    if (!hasValidSeparator) {
      errors.push(
        `Line ${separatorIndex + 1}: traceability table separator is missing or malformed.`,
      );
    }

    const firstRowIndex = hasValidSeparator ? headerIndex + 2 : headerIndex + 1;
    for (let index = firstRowIndex; index < lines.length; index += 1) {
      const line = lines[index];
      if (line === undefined || !line.trim().startsWith("|")) {
        break;
      }

      const lineNumber = index + 1;
      const cells = splitTableRow(line);
      if (cells === null || cells.length !== 4) {
        errors.push(
          `Line ${lineNumber}: traceability rows must contain exactly four cells.`,
        );
        continue;
      }

      const [requirementId, implementation, verification, status] = cells;
      if (
        requirementId === undefined ||
        !REQUIREMENT_ID_PATTERN.test(requirementId) ||
        !KNOWN_REQUIREMENTS.has(requirementId)
      ) {
        errors.push(
          `Line ${lineNumber}: unknown or malformed requirement ID "${requirementId ?? ""}".`,
        );
        continue;
      }

      const existing = rows.get(requirementId) ?? [];
      existing.push({ implementation, lineNumber, status, verification });
      rows.set(requirementId, existing);

      if (implementation === "") {
        errors.push(
          `Line ${lineNumber}: implementation file(s) cannot be empty.`,
        );
      } else {
        validateFileReferences(
          implementation,
          "implementation file(s)",
          lineNumber,
          rootDirectory,
          errors,
        );
      }

      if (verification === "") {
        errors.push(`Line ${lineNumber}: test file(s) cannot be empty.`);
      } else {
        validateFileReferences(
          verification,
          "test file(s)",
          lineNumber,
          rootDirectory,
          errors,
        );
        validateVerificationReferences(
          verification,
          lineNumber,
          supportedCiChecks,
          rootDirectory,
          titleCache,
          errors,
        );
      }

      if (status === "") {
        errors.push(`Line ${lineNumber}: status cannot be empty.`);
      }
    }
  }

  for (const [requirementId, matchingRows] of rows) {
    if (matchingRows.length > 1) {
      errors.push(
        `Requirement ${requirementId} has ${matchingRows.length} rows; expected exactly one.`,
      );
    }
  }

  const requiredRequirements =
    latestCompletedPhase === null
      ? []
      : PHASE_REQUIREMENTS.slice(0, latestCompletedPhase + 1).flat();

  for (const requirementId of requiredRequirements) {
    const matchingRows = rows.get(requirementId) ?? [];
    if (matchingRows.length === 0) {
      errors.push(
        `Requirement ${requirementId} is missing for completed phase ${latestCompletedPhase}.`,
      );
      continue;
    }

    if (matchingRows.length === 1 && matchingRows[0]?.status !== "Passing") {
      errors.push(
        `Requirement ${requirementId} must have status "Passing" for completed phase ${latestCompletedPhase}.`,
      );
    }
  }

  return {
    errors,
    latestCompletedPhase,
    requiredCount: requiredRequirements.length,
  };
}

/**
 * Read and validate a traceability file.
 *
 * @param {string} traceabilityPath Traceability Markdown path.
 * @param {string} rootDirectory Directory used to resolve referenced files.
 * @returns {{ errors: string[], latestCompletedPhase: number | null, requiredCount: number }}
 */
export function checkTraceabilityFile(traceabilityPath, rootDirectory) {
  return validateTraceability(
    readFileSync(traceabilityPath, "utf8"),
    rootDirectory,
  );
}

const scriptPath = fileURLToPath(import.meta.url);
if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === scriptPath
) {
  const repositoryRoot = path.dirname(path.dirname(scriptPath));
  const traceabilityPath = path.join(
    repositoryRoot,
    "specs",
    "TRACEABILITY.md",
  );
  const result = checkTraceabilityFile(traceabilityPath, repositoryRoot);

  if (result.errors.length > 0) {
    console.error("Traceability check failed:");
    for (const error of result.errors) {
      console.error(`- ${error}`);
    }
    process.exitCode = 1;
  } else {
    console.log(
      `Traceability check passed through Phase ${result.latestCompletedPhase} (${result.requiredCount} requirements).`,
    );
  }
}

// SPDX-License-Identifier: MIT
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.dirname(
  path.dirname(fileURLToPath(import.meta.url)),
);
const workflowExtension = /\.ya?ml$/i;
const remoteActionReference = /^[^@\s"']+@([0-9a-f]{40})$/i;
const localActionReference = /^\.\//;

function leadingSpaces(line) {
  return line.length - line.trimStart().length;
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

function decodeYamlDoubleQuoted(inner) {
  let invalidEscape = false;
  const value = inner.replace(
    /\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(["\\/])|(.?))/g,
    (match, hex2, hex4, hex8, simple) => {
      const hex = hex2 ?? hex4 ?? hex8;
      if (hex !== undefined) {
        const codePoint = Number.parseInt(hex, 16);
        if (codePoint <= 0x10ffff) {
          return String.fromCodePoint(codePoint);
        }
        invalidEscape = true;
        return match;
      }
      if (simple !== undefined) {
        return simple;
      }
      invalidEscape = true;
      return match;
    },
  );
  return { value, invalidEscape };
}

function unquoteYamlScalar(value) {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed[0] === "'" && trimmed.at(-1) === "'") {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  if (trimmed.length >= 2 && trimmed[0] === '"' && trimmed.at(-1) === '"') {
    return decodeYamlDoubleQuoted(trimmed.slice(1, -1)).value;
  }
  return trimmed;
}

function computeBlockScalarLines(lines) {
  const inBlock = new Array(lines.length).fill(false);
  let blockIndent = null;

  for (const [index, rawLine] of lines.entries()) {
    if (blockIndent !== null) {
      if (rawLine.trim().length === 0) {
        inBlock[index] = true;
        continue;
      }
      if (leadingSpaces(rawLine) > blockIndent) {
        inBlock[index] = true;
        continue;
      }
      blockIndent = null;
    }

    const stripped = stripInlineYamlComment(rawLine);
    if (
      /^\s*(?:-\s*)?(?:[^:#"']+|"[^"]*"|'[^']*')\s*:\s*[|>](?:[+-][1-9]?|[1-9][+-]?)?\s*$/.test(
        stripped,
      )
    ) {
      const dashPrefix = stripped.match(/^\s*-\s+/);
      blockIndent = dashPrefix ? dashPrefix[0].length : leadingSpaces(rawLine);
    }
  }

  return inBlock;
}

function isContentLine(strippedLine) {
  return strippedLine.trim().length > 0;
}

function stepStartFor(lines, usesLine) {
  for (let index = usesLine; index >= 0; index -= 1) {
    if (/^\s*-\s+/.test(lines[index] ?? "")) {
      return index;
    }
  }

  return usesLine;
}

function stepEndFor(lines, stepStart, stepIndent) {
  for (let index = stepStart + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^\s*-\s+/.test(line) && leadingSpaces(line) === stepIndent) {
      return index;
    }
  }

  return lines.length;
}

function childIndentFor(strippedLines, inBlock, start, end, parentIndent) {
  let childIndent = Number.POSITIVE_INFINITY;
  for (let index = start; index < end; index += 1) {
    if (inBlock[index]) continue;
    const line = strippedLines[index] ?? "";
    if (!isContentLine(line)) continue;
    const indent = leadingSpaces(line);
    if (indent > parentIndent) childIndent = Math.min(childIndent, indent);
  }

  return Number.isFinite(childIndent) ? childIndent : undefined;
}

function checkoutDisablesCredentialPersistence(
  strippedLines,
  inBlock,
  usesLine,
) {
  const stepStart = stepStartFor(strippedLines, usesLine);
  const stepIndent = leadingSpaces(strippedLines[stepStart] ?? "");
  const stepEnd = stepEndFor(strippedLines, stepStart, stepIndent);
  const stepChildIndent = childIndentFor(
    strippedLines,
    inBlock,
    stepStart + 1,
    stepEnd,
    stepIndent,
  );

  if (stepChildIndent === undefined) return false;

  let withLine;
  for (let index = stepStart + 1; index < stepEnd; index += 1) {
    if (inBlock[index]) continue;
    const line = strippedLines[index] ?? "";
    if (
      leadingSpaces(line) === stepChildIndent &&
      /^\s*(?:with|"with"|'with')\s*:\s*$/.test(line)
    ) {
      withLine = index;
      break;
    }
  }

  if (withLine === undefined) return false;

  let withEnd = stepEnd;
  for (let index = withLine + 1; index < stepEnd; index += 1) {
    if (inBlock[index]) continue;
    const line = strippedLines[index] ?? "";
    if (isContentLine(line) && leadingSpaces(line) <= stepChildIndent) {
      withEnd = index;
      break;
    }
  }

  const withChildIndent = childIndentFor(
    strippedLines,
    inBlock,
    withLine + 1,
    withEnd,
    stepChildIndent,
  );
  if (withChildIndent === undefined) return false;

  for (let index = withLine + 1; index < withEnd; index += 1) {
    if (inBlock[index]) continue;
    const line = strippedLines[index] ?? "";
    if (leadingSpaces(line) !== withChildIndent) continue;
    const match = line.match(
      /^\s*(?:persist-credentials|"persist-credentials"|'persist-credentials')\s*:\s*(.+?)\s*$/i,
    );
    if (match?.[1] !== undefined) {
      if (unquoteYamlScalar(match[1]).toLowerCase() === "false") {
        return true;
      }
    }
  }

  return false;
}

/**
 * Validates the remote-action and checkout-token policy for one workflow.
 *
 * @param {string} source Workflow YAML source.
 * @param {string} file Repository-relative workflow path.
 * @returns {string[]} Policy violations with file and line anchors.
 */
export function validateWorkflow(source, file) {
  const errors = [];
  const lines = source.split(/\r?\n/);
  const inBlock = computeBlockScalarLines(lines);
  const strippedLines = lines.map((line, index) =>
    inBlock[index] ? "" : stripInlineYamlComment(line),
  );

  for (const [index, line] of strippedLines.entries()) {
    if (inBlock[index]) continue;

    // The separator is optional so that `{uses:` directly after the brace, which
    // the leading `\{` already consumed, is caught like `{ uses:` is.
    if (/^\s*(?:-\s*)?\{(?:.*[\s,{])?["']?uses["']?\s*:/i.test(line)) {
      errors.push(
        `${file}:${index + 1}: flow-style step mappings with uses are not allowed; use block YAML`,
      );
      continue;
    }

    const uses = line.match(
      /^\s*(?:-\s*)?(?:uses|"uses"|'uses')\s*:\s*(.+?)\s*$/,
    );
    if (!uses) continue;

    const rawUses = uses[1].trim();
    const hasUnclosedQuote =
      (rawUses.startsWith("'") &&
        (rawUses.length < 2 || !rawUses.endsWith("'"))) ||
      (rawUses.startsWith('"') &&
        (rawUses.length < 2 || !rawUses.endsWith('"')));
    const isDoubleQuoted =
      rawUses.length >= 2 && rawUses.startsWith('"') && rawUses.endsWith('"');
    const decodedDoubleQuoted = isDoubleQuoted
      ? decodeYamlDoubleQuoted(rawUses.slice(1, -1))
      : undefined;
    const reference =
      decodedDoubleQuoted !== undefined
        ? decodedDoubleQuoted.value
        : unquoteYamlScalar(rawUses);
    const hasInvalidEscape =
      decodedDoubleQuoted?.invalidEscape === true ||
      (isDoubleQuoted && reference.includes("\\"));
    const normalizedCheckoutReference = reference
      .replace(/^["']+/, "")
      .toLowerCase();
    const lineNumber = index + 1;
    if (
      hasUnclosedQuote ||
      hasInvalidEscape ||
      (!localActionReference.test(reference) &&
        !remoteActionReference.test(reference))
    ) {
      errors.push(
        `${file}:${lineNumber}: remote action must use a full 40-character commit SHA: ${reference}`,
      );
    }
    if (
      normalizedCheckoutReference.startsWith("actions/checkout@") &&
      !checkoutDisablesCredentialPersistence(strippedLines, inBlock, index)
    ) {
      errors.push(
        `${file}:${lineNumber}: actions/checkout must set persist-credentials: false`,
      );
    }
  }

  return errors;
}

/**
 * Recursively reads every GitHub Actions workflow with a YAML extension.
 *
 * @param {string} workflowsDirectory Absolute workflow directory path.
 * @param {string} rootDirectory Absolute repository or fixture root path.
 * @returns {{ file: string, source: string }[]} Sorted workflow source files.
 */
export function collectWorkflows(workflowsDirectory, rootDirectory) {
  const workflows = [];

  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(entryPath);
      } else if (entry.isFile() && workflowExtension.test(entry.name)) {
        workflows.push({
          file: path.relative(rootDirectory, entryPath).replaceAll("\\", "/"),
          source: readFileSync(entryPath, "utf8"),
        });
      }
    }
  }

  visit(workflowsDirectory);
  return workflows.sort((left, right) => left.file.localeCompare(right.file));
}

/**
 * Validates every workflow in a repository or synthetic fixture directory.
 *
 * @param {string} rootDirectory Absolute root directory containing `.github/workflows`.
 * @returns {string[]} Sorted policy violations.
 */
export function validateWorkflowDirectory(rootDirectory) {
  const workflowsDirectory = path.join(rootDirectory, ".github", "workflows");
  return collectWorkflows(workflowsDirectory, rootDirectory)
    .flatMap(({ file, source }) => validateWorkflow(source, file))
    .sort();
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const errors = validateWorkflowDirectory(repositoryRoot);
  if (errors.length > 0) {
    console.error("Workflow guardrail check failed:");
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
  } else {
    const workflowCount = collectWorkflows(
      path.join(repositoryRoot, ".github", "workflows"),
      repositoryRoot,
    ).length;
    console.log(
      `Workflow guardrail check passed: ${workflowCount} YAML workflow files use immutable remote actions and disable checkout credential persistence.`,
    );
  }
}

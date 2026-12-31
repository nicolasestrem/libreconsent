// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  collectWorkflows,
  validateWorkflow,
  validateWorkflowDirectory,
} from "./check-workflows.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.dirname(scriptDirectory);
const fixtureRoot = path.join(scriptDirectory, "fixtures", "workflows");
const invalidFixtureRoot = path.join(fixtureRoot, "invalid");

function invalidFixtureSource(fixture) {
  return readFileSync(
    path.join(invalidFixtureRoot, ".github", "workflows", fixture),
    "utf8",
  );
}

describe("workflow supply-chain guardrails", () => {
  test("accepts immutable remote actions, version comments, local actions, and both YAML extensions", () => {
    expect(
      collectWorkflows(
        path.join(fixtureRoot, ".github", "workflows"),
        fixtureRoot,
      ).map(({ file }) => file),
    ).toEqual([
      ".github/workflows/local-action.yaml",
      ".github/workflows/pinned-comment.yml",
    ]);
    expect(validateWorkflowDirectory(fixtureRoot)).toEqual([]);
  });

  test.each([
    ["mutable-tag.yml", "actions/checkout@v4"],
    ["latest.yml", "anomalyco/opencode/github@latest"],
    ["branch.yaml", "actions/checkout@main"],
    ["semantic-version.yml", "anthropics/claude-code-action@v1.0.183"],
    ["short-sha.yaml", "actions/checkout@11d5960"],
  ])("rejects %s", (fixture, reference) => {
    expect(
      validateWorkflow(
        invalidFixtureSource(fixture),
        `.github/workflows/${fixture}`,
      ),
    ).toEqual([
      `.github/workflows/${fixture}:4: remote action must use a full 40-character commit SHA: ${reference}`,
    ]);
  });

  test("rejects flow-style step mappings with action references", () => {
    expect(
      validateWorkflow(
        invalidFixtureSource("flow-mapping.yml"),
        ".github/workflows/flow-mapping.yml",
      ),
    ).toEqual([
      ".github/workflows/flow-mapping.yml:4: flow-style step mappings with uses are not allowed; use block YAML",
    ]);
  });

  test("rejects a checkout that does not disable credential persistence", () => {
    expect(
      validateWorkflow(
        invalidFixtureSource("missing-credentials.yml"),
        ".github/workflows/missing-credentials.yml",
      ),
    ).toEqual([
      ".github/workflows/missing-credentials.yml:4: actions/checkout must set persist-credentials: false",
    ]);
  });

  test("rejects a credential setting nested outside checkout inputs", () => {
    expect(
      validateWorkflow(
        invalidFixtureSource("nested-credentials.yml"),
        ".github/workflows/nested-credentials.yml",
      ),
    ).toEqual([
      ".github/workflows/nested-credentials.yml:4: actions/checkout must set persist-credentials: false",
    ]);
  });

  test("handles quoted keys/values, YAML inline comments, flow mappings, block scalars, and with-before-uses", () => {
    const sha = "11d5960a326750d5838078e36cf38b85af677262";
    expect(
      validateWorkflow(
        [
          "steps:",
          `  - uses: "actions/checkout@${sha}" # pinned double-quoted`,
          '    "with":',
          '      persist-credentials: "false" # disable token',
          `  - 'uses': 'actions/checkout@${sha}' # pinned single-quoted`,
          "    with:",
          "      'persist-credentials': 'false'",
          "  - name: Checkout with inputs first",
          "    with:",
          "      persist-credentials: false",
          `    uses: actions/checkout@${sha}`,
          "  - { name: ok } # uses: actions/checkout@v4",
          "  - run: |",
          "      uses: actions/checkout@v4",
          "      echo done",
        ].join("\n"),
        ".github/workflows/valid-edge.yml",
      ),
    ).toEqual([]);

    expect(
      validateWorkflow(
        [
          "steps:",
          `  - uses: "actions/checkout@${sha}"`,
          "    with:",
          "      persist-credentials: false#no-space",
        ].join("\n"),
        ".github/workflows/no-space-cred.yml",
      ),
    ).toEqual([
      ".github/workflows/no-space-cred.yml:2: actions/checkout must set persist-credentials: false",
    ]);

    expect(
      validateWorkflow(
        [
          "steps:",
          `  - uses: actions/checkout@${sha}#v4`,
          "    with:",
          "      persist-credentials: false",
        ].join("\n"),
        ".github/workflows/no-space-sha.yml",
      ),
    ).toEqual([
      `.github/workflows/no-space-sha.yml:2: remote action must use a full 40-character commit SHA: actions/checkout@${sha}#v4`,
    ]);

    expect(
      validateWorkflow(
        ["steps:", '  - { name: "step #1", uses: actions/checkout@v4 }'].join(
          "\n",
        ),
        ".github/workflows/flow-hash.yml",
      ),
    ).toEqual([
      ".github/workflows/flow-hash.yml:2: flow-style step mappings with uses are not allowed; use block YAML",
    ]);

    expect(
      validateWorkflow(
        ["steps:", '  - "uses": actions/checkout@v4'].join("\n"),
        ".github/workflows/quoted-key.yml",
      ),
    ).toEqual([
      ".github/workflows/quoted-key.yml:2: remote action must use a full 40-character commit SHA: actions/checkout@v4",
      ".github/workflows/quoted-key.yml:2: actions/checkout must set persist-credentials: false",
    ]);

    expect(
      validateWorkflow(
        ["steps:", '  - uses: "actions/checkout@v4"'].join("\n"),
        ".github/workflows/quoted-mutable.yml",
      ),
    ).toEqual([
      ".github/workflows/quoted-mutable.yml:2: remote action must use a full 40-character commit SHA: actions/checkout@v4",
      ".github/workflows/quoted-mutable.yml:2: actions/checkout must set persist-credentials: false",
    ]);
  });

  test("validates the repository workflows", () => {
    expect(validateWorkflowDirectory(repositoryRoot)).toEqual([]);
  });
});

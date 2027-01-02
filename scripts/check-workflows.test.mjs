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

  test.each([
    "- {uses: owner/repo@main}",
    "- { uses: owner/repo@main }",
    '- {"uses": owner/repo@main}',
    "- {'uses': owner/repo@main}",
    "- {name: x,uses: owner/repo@main}",
    '- {name: x, "uses": owner/repo@main}',
  ])("rejects the flow-style step %s", (step) => {
    expect(
      validateWorkflow(
        `jobs:\n  a:\n    steps:\n      ${step}\n`,
        ".github/workflows/flow.yml",
      ),
    ).toEqual([
      ".github/workflows/flow.yml:4: flow-style step mappings with uses are not allowed; use block YAML",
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

  test("validates sibling keys after sequence-entry block scalars and rejects unclosed quotes", () => {
    const sha = "11d5960a326750d5838078e36cf38b85af677262";
    const cases = [
      {
        file: ".github/workflows/seq-name-pipe.yml",
        lines: [
          "steps:",
          "  - name: |",
          "      My checkout step",
          "    uses: actions/checkout@v4",
        ],
        expected: [
          ".github/workflows/seq-name-pipe.yml:4: remote action must use a full 40-character commit SHA: actions/checkout@v4",
          ".github/workflows/seq-name-pipe.yml:4: actions/checkout must set persist-credentials: false",
        ],
      },
      {
        file: ".github/workflows/seq-name-folded.yml",
        lines: [
          "steps:",
          "  - name: >-",
          "      Evil step",
          "    uses: evil/action@main",
        ],
        expected: [
          ".github/workflows/seq-name-folded.yml:4: remote action must use a full 40-character commit SHA: evil/action@main",
        ],
      },
      {
        file: ".github/workflows/seq-name-missing-cred.yml",
        lines: [
          "steps:",
          "  - name: |",
          "      Checkout",
          `    uses: actions/checkout@${sha}`,
        ],
        expected: [
          ".github/workflows/seq-name-missing-cred.yml:4: actions/checkout must set persist-credentials: false",
        ],
      },
      {
        file: ".github/workflows/seq-name-cred-true.yml",
        lines: [
          "steps:",
          "  - name: |",
          "      First line",
          `    uses: actions/checkout@${sha}`,
          "    with:",
          "      persist-credentials: true",
        ],
        expected: [
          ".github/workflows/seq-name-cred-true.yml:4: actions/checkout must set persist-credentials: false",
        ],
      },
      {
        file: ".github/workflows/seq-id-pipe.yml",
        lines: ["steps:", "  - id: |", "      s1", "    uses: evil/action@v1"],
        expected: [
          ".github/workflows/seq-id-pipe.yml:4: remote action must use a full 40-character commit SHA: evil/action@v1",
        ],
      },
      {
        file: ".github/workflows/seq-quoted-run-pipe.yml",
        lines: [
          "steps:",
          '  - "run": |',
          "      echo hello",
          "    uses: actions/checkout@v4",
        ],
        expected: [
          ".github/workflows/seq-quoted-run-pipe.yml:4: remote action must use a full 40-character commit SHA: actions/checkout@v4",
          ".github/workflows/seq-quoted-run-pipe.yml:4: actions/checkout must set persist-credentials: false",
        ],
      },
      {
        file: ".github/workflows/unclosed-single-quote.yml",
        lines: [
          "steps:",
          `  - uses: 'actions/checkout@${sha}`,
          "    with:",
          "      persist-credentials: false",
        ],
        expected: [
          `.github/workflows/unclosed-single-quote.yml:2: remote action must use a full 40-character commit SHA: 'actions/checkout@${sha}`,
        ],
      },
      {
        file: ".github/workflows/unclosed-double-quote.yml",
        lines: ["steps:", `  - uses: "actions/checkout@${sha}`],
        expected: [
          `.github/workflows/unclosed-double-quote.yml:2: remote action must use a full 40-character commit SHA: "actions/checkout@${sha}`,
          ".github/workflows/unclosed-double-quote.yml:2: actions/checkout must set persist-credentials: false",
        ],
      },
    ];

    for (const { file, lines, expected } of cases) {
      expect(validateWorkflow(lines.join("\n"), file), file).toEqual(expected);
    }
  });

  test("decodes or rejects double-quoted YAML escapes in uses values", () => {
    const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
    const cases = [
      {
        file: ".github/workflows/unicode-escape-checkout.yml",
        lines: [
          "jobs:",
          "  a:",
          "    steps:",
          `      - uses: "\\u0061ctions/checkout@${sha}"`,
        ],
        expected: [
          ".github/workflows/unicode-escape-checkout.yml:4: actions/checkout must set persist-credentials: false",
        ],
      },
      {
        file: ".github/workflows/hex-escape-checkout.yml",
        lines: ["steps:", `  - uses: "\\x61ctions/checkout@${sha}"`],
        expected: [
          ".github/workflows/hex-escape-checkout.yml:2: actions/checkout must set persist-credentials: false",
        ],
      },
      {
        file: ".github/workflows/unicode8-escape-checkout.yml",
        lines: ["steps:", `  - uses: "\\U00000061ctions/checkout@${sha}"`],
        expected: [
          ".github/workflows/unicode8-escape-checkout.yml:2: actions/checkout must set persist-credentials: false",
        ],
      },
      {
        file: ".github/workflows/unicode-escape-tag.yml",
        lines: ["steps:", '  - uses: "\\u0061ctions/checkout@v4"'],
        expected: [
          ".github/workflows/unicode-escape-tag.yml:2: remote action must use a full 40-character commit SHA: actions/checkout@v4",
          ".github/workflows/unicode-escape-tag.yml:2: actions/checkout must set persist-credentials: false",
        ],
      },
      {
        file: ".github/workflows/invalid-escape.yml",
        lines: ["steps:", `  - uses: "\\tactions/checkout@${sha}"`],
        expected: [
          `.github/workflows/invalid-escape.yml:2: remote action must use a full 40-character commit SHA: \\tactions/checkout@${sha}`,
        ],
      },
      {
        file: ".github/workflows/escaped-backslash.yml",
        lines: ["steps:", `  - uses: "\\\\u0061ctions/checkout@${sha}"`],
        expected: [
          `.github/workflows/escaped-backslash.yml:2: remote action must use a full 40-character commit SHA: \\u0061ctions/checkout@${sha}`,
        ],
      },
    ];

    for (const { file, lines, expected } of cases) {
      expect(validateWorkflow(lines.join("\n"), file), file).toEqual(expected);
    }
  });

  test("validates the repository workflows", () => {
    expect(validateWorkflowDirectory(repositoryRoot)).toEqual([]);
  });

  test("runs every local gate plus the dependency audit in CI", () => {
    const source = readFileSync(
      path.join(repositoryRoot, ".github", "workflows", "ci.yml"),
      "utf8",
    );
    const { scripts } = JSON.parse(
      readFileSync(path.join(repositoryRoot, "package.json"), "utf8"),
    );
    const setupCommands = [
      "pnpm install --frozen-lockfile",
      "pnpm exec playwright install --with-deps chromium",
    ];
    const gateSteps = source
      .split(/^ {6}- /m)
      .slice(1)
      .map((step) => ({ step, run: step.match(/^ {8}run: (.+?)\s*$/m)?.[1] }))
      .filter(({ run }) => run !== undefined && !setupCommands.includes(run));

    // The audit is CI-only because it needs the npm registry; `pnpm check`
    // stays usable offline.
    expect(gateSteps.map(({ run }) => run)).toEqual([
      ...scripts.check.split(" && "),
      "pnpm audit",
    ]);
    for (const { step, run } of gateSteps) {
      expect(step, `${run} must not be conditional`).not.toMatch(
        /^(?: {8})?if:/m,
      );
    }
    expect(source, "no job may be conditional").not.toMatch(/^ {4}if:/m);
    expect(source).not.toContain("continue-on-error");
  });
});

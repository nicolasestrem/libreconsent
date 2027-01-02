# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

## [1.2.0] - 2027-01-02

### Upgrade notes

- `@libreconsent/core`: `init()` now throws `INVALID_CONFIG` for three
  configurations it used to accept. `consentMode.defaults` must not carry keys
  other than `deniedRegions`; `consentMode.defaults.deniedRegions` must not be
  empty (use `"denied-everywhere"` or omit `defaults`); and `storage.domain` must
  be a hostname, optionally with a leading dot, so a trailing dot or an
  underscore is refused.
- `@libreconsent/core`: a script gate you author now always follows its own
  `data-cmp-category`. Before, a `blocking.blocklist` pattern that matched its URL
  moved it to the pattern's category when it was replayed.
- `@libreconsent/core`: an inline module gate is no longer awaited, so a later
  gate can run before it. Use an external module where the order matters.
- `@libreconsent/bridge`: `initBridge()` now throws `TypeError` for an explicit
  `timeoutMs: null` (omit it for the `3000` default), for a `timeoutMs` above
  `2147483647`, and for an explicit `purposeMapping: null` (omit it for the
  default mapping).
- `@libreconsent/worker-log`: a method other than `GET` on
  `/receipts/:consentId` now returns `405` with `Allow: GET` instead of `404`.
- `@libreconsent/worker-log`: consent IDs are stored and queried in lowercase.
  After deploying the new Worker, apply migration `0002_lowercase_consent_id.sql`;
  until then, receipts an earlier release stored with uppercase hex digits are not
  found by `GET /receipts/:consentId`. The core client only sends lowercase IDs.

### Added

- `examples/theme-studio`, an interactive customizer for the consent banner
  served at `/theme-studio/` under `pnpm examples:serve`. It exercises the
  existing public theming surface — the `--libreconsent-*` custom properties
  and `UiOptions` (`layout`, `theme`, `floatingButton`,
  `floatingButtonPosition`, `locale`) — with preset palettes, per-token color
  and shape controls, a live preview that remounts the real banner, a WCAG
  contrast checker, a contrast-safe "Surprise me" randomizer, copy-paste
  CSS/JS export, and a shareable URL hash. It changes no `packages/*` code,
  makes no external request, and stores its preview decisions under
  `libreconsent-studio` so it never collides with the other example pages.
- `blocked.label` i18n key in `@libreconsent/core` (`en`: `"Blocked content"`,
  `fr`: `"Contenu bloqué"`), used as `aria-label` on `role="region"` placeholder
  containers (F-13). A default locale that omits a built-in core key falls back
  to the shipped English text instead of showing the raw key, so dictionaries
  written before this key existed keep working.
- `packages/worker-log/migrations/0002_lowercase_consent_id.sql`, which
  lowercases consent IDs stored by earlier releases.
- `@libreconsent/worker-log` logs unexpected request failures and failed
  retention purges with `console.error`: the operation, the error type, and D1
  error codes only. The example configuration disables observability, so these
  logs are not kept by default.
- CI runs `pnpm audit` after the other gates. `pnpm check` does not, because the
  audit needs the npm registry.
- Additive root TypeScript type exports: `BlocklistEntry` from
  `@libreconsent/core` and `FabPosition` from `@libreconsent/ui` (F-15).
- CA `11 CCR § 7025(c)(6)` GPC-honored confirmation in `@libreconsent/ui`:
  `ui.optOut.gpcHonored` (`<p class="lc-status" role="status">` in the opt-out
  dialog) and `ui.settings.gpcHonored` + `[data-lc-gpc="honored"]` on `.lc-fab`
  when `state.gpcApplied === true`, with exact `uiEn`/`uiFr` key parity (G-5).
- `"sideEffects"` package metadata across all four packages for clean
  tree-shaking (F-31).
- `// SPDX-License-Identifier: MIT` headers on 19 modified existing files
  (9 `scripts/`, 9 `tests/`, `examples/theme-studio/studio.js`) plus 2 new
  files (`scripts/quickstart-assets.test.mjs`, `tests/ui-hardening.e2e.spec.ts`).
- Strict-CSP iframe/placeholder elements in `examples/csp-site` (reusing
  `/blocking-site/embed.html` under the unchanged `style-src 'self'` policy)
  and M6 E2E/a11y coverage: `tests/ui-hardening.e2e.spec.ts`,
  `tests/blocking.e2e.spec.ts` CSP placeholder focus restoration,
  `tests/ui.e2e.spec.ts` F-12 checkbox/label/table-name checks,
  `tests/us-privacy.e2e.spec.ts` and `tests/ui.a11y.spec.ts` GPC-honored UI
  (light/dark), and `theme-studio` in `tests/fixtures.a11y.spec.ts`.

### Changed

- Migrated `packages/worker-log` tests from deprecated
  `@cloudflare/vitest-pool-workers` to `@cloudflare/vitest-plugin@1.13.2`,
  `wrangler@4.177.0`, and `@cloudflare/workers-types@5.20261223.1` (stable
  `miniflare@5.20261217.1`; removed stale `minimumReleaseAgeExclude`),
  superseding the earlier `#30` hold (`vitest` pinned back to `4.1.12` while
  waiting on stable `miniflare` 5).
- Upgraded dev toolchain: `vitest@5.1.2`, `jsdom@31.3.0`,
  `@biomejs/biome@2.6.12` (with Biome 2.6 default Markdown formatting/linting
  disabled), `@axe-core/playwright@4.14.1`, `@playwright/test@1.66.1`,
  `size-limit@13.1.1` / `@size-limit/file@13.1.1`, and `@types/node@26.6.12`.
- Upgraded five SHA-pinned GitHub Actions to `node24` commits
  (`checkout@v7.0.1`, `pnpm/action-setup@v6.1.1`, `setup-node@v7.2.0` reading
  `.nvmrc`, `upload-artifact@v7.0.2`, `claude-code-action@v1.0.298`), added job
  `timeout-minutes` and `claude.yml` `concurrency`, added
  `.github/dependabot.yml`, and updated `.github/ISSUE_TEMPLATE/bug_report.yml`
  placeholder `1.0.0` → `1.2.0`.
- The root `package.json` (private, not published) is now `"type": "module"`.
- `SECURITY.md` lists 1.1.x and 1.2.x as supported, next to 1.0.x.
- Refreshed specs, decision log (`D-058` → `superseded (by D-066)`, added
  `D-068`–`D-073`), traceability matrix (6 drifted titles fixed, `CM-1` `<br>`
  separator fixed, M2–M4 and security regression tests mapped), checklists
  (`A11Y_CHECKLIST.md`, `SECURITY_CHECKLIST.md` with dated `2026-12-31`
  automated baseline notes while leaving all manual checkboxes unchecked),
  `07_KNOWN_GAPS.md` (`KG-15` Trusted Types, `KG-16` EU Digital Omnibus,
  `KG-17` closed backlog), `README.md`, `SECURITY.md`, and all four package READMEs.

### Fixed

- A declarative gate's own `src` now goes through the same http(s)-only check
  as `data-cmp-src`. `recreate()` copied every author attribute verbatim, so
  `<script type="text/plain" data-cmp-category="…" src="data:text/javascript,…">`
  executed its payload once consent was granted, even though the identical URL
  in `data-cmp-src` was already refused. The copied `src` is resolved against
  the document base and dropped unless it is http(s); relative and
  protocol-relative sources still restore exactly as written.
- **Core (`@libreconsent/core`, M2):**
  - F-01: derived `inline` from `!script.hasAttribute("src")` so rejected
    non-http(s) dynamic `gate()` URLs fail closed without stalling `this.chain`.
  - Closed the remaining ways one gate could block every later gate on the page:
    a gate inside a detached container (which could also run after a withdrawal
    once the container was re-attached), and replacements that never fire `load`
    or `error` (`nomodule`, an unrecognized `data-cmp-type`, and every inline
    module). An inline module is therefore no longer awaited, and a later gate
    can run before it.
  - A gate that throws while being re-created no longer drops the rest of its
    round, and stays eligible for the next decision.
  - F-05: validated `storage.domain` against RFC 1035/1123 hostnames.
  - F-07: diverted reassigned `src` on already-gated denied scripts, guarded
    non-script receivers, enforced single-evaluation WebIDL coercion (`TypeError`
    on `Symbol`), and preserved `TrustedScriptURL` identity on pass-through.
  - F-08 & F-19: restricted `reconcileStored()` to `reason === "restored"`
    (preserving `D-043` US seeding for lapsed records) and expired stored
    decisions with `updatedAt` > 24 h in the future.
  - F-13: added `role="region"` + localized `blocked.label` on placeholders and
    restored focus only when focus was inside the replaced placeholder.
  - F-17: fast-pathed `MutationObserver` for leaves, direct scripts, nested
    gates, and SVG scripts.
  - F-18: tightened `consentMode.defaults` validation
    (own keys only, no extra/symbol/inherited keys, non-empty unique
    `deniedRegions`, single-read getter/length hardening in head bootstrap).
  - F-20 & F-24: guarded locale/category lookups with own-property checks and
    replaced `localeCompare` with deterministic UTF-16 code-unit ordering.
  - F-31: split `head-snippet` `tsup` config (removed `clean` race and unused
    `globalName`).
  - A script gate nested inside another gate no longer runs on the outer gate's
    consent. It stays in the document and opens on its own.
  - SVG script gates replay from `href` or `xlink:href`, through the same
    http(s)-only check as `src`.
  - A script element gated by the blocklist and then reused for another URL is
    checked against the blocklist again. Before, it could run a script whose own
    category was denied.
  - When a gated script's `src` is assigned again after the grant, the newest URL
    runs instead of the one diverted earlier.
  - The blocklist matches a `TrustedScriptURL` on its real URL, even when the
    object shadows `toString`. `script.setAttribute("src")` without a value throws
    the native `TypeError`.
- **UI (`@libreconsent/ui`, M3):**
  - F-03: trapped `Shift+Tab` and `Tab` from initial container focus on a
    `modal` banner.
  - F-04: scoped `[hidden]` rule to `.lc-root [hidden]` for light-DOM mode.
  - F-09: enabled build-time CSS minification in `tsup.config.ts` and removed
    dead `.lc-toggle`.
  - F-10: declared `color-scheme` (`light dark`, `light`, `dark`) on `.lc-root`.
  - F-11: improved mobile/short-viewport/safe-area layout (`margin: auto`
    Safari-safe centering, `box`/`modal` column flex, overflow wrapping,
    end padding in scrolled banners, collision-free DOM IDs for any category or
    service ID). Long unbroken titles, descriptions, and status text wrap.
  - F-12: added native `<label for>` associations, cookie-table
    `aria-labelledby`, and ≥ 24×24 px `.lc-check` hit targets.
  - F-20 & F-21: guarded dictionary lookups with own-property checks (plus
    `modal.ts` `__proto__` own-property fix when saving) and fell back to the
    configured default locale UI dictionary before `uiEn`.
  - F-22: rejected array arguments in `normalizeOptions([])`.
  - F-23: set `.lc-fab` resting opacity to `1`, hid its decorative icon from
    assistive technology, and polished typography/overflow rules.
  - F-30: excluded `input[type="hidden"]` and `[inert]` across shadow
    boundaries from `focusable()` and skipped focus restore on `dispose()`.
- **Bridge & Worker-Log (M4):**
  - Bridge F-16: capped `timeoutMs` at `2147483647` (32-bit signed timer max)
    and rejected explicit `null` synchronously.
  - Bridge F-24: compared state fingerprints in deterministic UTF-16 code-unit
    order without `localeCompare`. `purposeMapping` keys use the same comparison;
    their order was already deterministic.
  - Bridge: configuration, CMP data, and fallback payloads are read without
    values planted on `Object.prototype`. An inherited purpose, or an inherited
    `gdprApplies: false`, can no longer turn into a grant.
  - Bridge: the fallback factory runs once when a CMP confirms its listener
    synchronously but after the deadline.
  - Worker-Log F-06: checked bearer auth (`401`) strictly before decoding
    malformed percent-encoding (`400`) on `GET /receipts/:consentId`.
  - Worker-Log F-25: switched to fatal UTF-8 decoding and RFC 9110
    `Content-Length` validation (`400`/`413`), bumped `compatibility_date` to
    `"2026-12-17"`, and dropped redundant `nodejs_compat`. The test suite runs
    the Worker with Node.js compatibility disabled.
  - Worker-Log: a broken request stream returns `400` "Request body could not be
    read." instead of being reported as invalid UTF-8, and every `405` carries
    `Allow`.
  - Fixed UTC minute-boundary flakiness in the `worker-log` rate-limit test.
- **Scripts & examples (M5):**
  - F-02: added shared `parseTrailingJson` (reverse column-0 scan) and
    dual-shape `parseNpmPackResult` in `scripts/release-config.mjs` supporting
    both npm ≤ 11 single-element arrays and npm ≥ 12 single-entry object maps,
    reused across `release-check.mjs`, `release-prepare.mjs`,
    `release-dry-run.mjs`, and `registry-consumer-gate.mjs`.
  - F-26: expanded G-1 guardrail regexes in `scripts/guardrails.test.mjs` with
    synthetic positive/negative tests and bumped `vite` pin in
    `scripts/registry-consumer-gate.mjs` from `"7.0.0"` to `"8.4.6"` (matching
    `pnpm-workspace.yaml`; live registry run pending release). Also recorded
    `@libreconsent/bridge` in `registry-consumer-evidence.json`
    `packageVersions`.
  - F-27: replaced `access`/`stat`/`createReadStream` and
    `existsSync`/`statSync`/`createReadStream` TOCTOU paths with single
    `open`/`fstat`/`readFile` handles, replaced `relative(...).startsWith("..")`
    with exact `isInside` boundary checks, and used replacer callbacks in
    `serve-examples.mjs` and `quickstart-assets.mjs` so `$` sequences are
    preserved verbatim.
  - Hardened `scripts/check-workflows.mjs` YAML parsing (quote-aware inline
    comments, quoted keys/values, block scalars, `with:` before `uses:`) and
    `scripts/check-traceability.mjs` (`stripInlineYamlComment`, `pendingStep`
    reset, and balanced-paren test-title verification against
    `specs/TRACEABILITY.md`).
  - F-29: replaced `JSON.parse(JSON.stringify(...))` with `structuredClone(...)`
    in `examples/bridge-site/index.html` at lines 267 and 350 only (keeping
    `snapshotValue` at line 154 untouched).
- **Tier-5 adversarial hardening (M6):**
  - `packages/worker-log`: normalized UUIDv4 `consentId` values to lowercase in
    `validatePayload()` and `handleGet()` so rate-limit keys and D1 audit
    queries cannot split or bypass on hex case (see the upgrade notes for
    existing deployments).
  - `packages/core/src/blocking.ts`: made `data-cmp-src` authoritative when
    copying attributes in `recreate()` (closing stale-`src` execution on denied
    reassigned non-http(s) URLs), matched `localName === "script"` in `kindOf()`
    and the `MutationObserver` fast path so dynamically appended standalone SVG
    `<script>` gates are tracked and replayed, and added a `disposed` guard so
    in-flight async chains stop after `dispose()` / `reset()`.
  - `packages/ui/src/modal.ts`: added `role="region"`, `aria-labelledby`, and
    `tabindex="0"` on `.lc-cookies` so expanded 5-column cookie tables are
    keyboard-scrollable at `320×568` (`0` `axe-core` serious violations).
  - `scripts/check-workflows.mjs`: decoded standard YAML double-quoted escapes
    (`\xXX`, `\uXXXX`, `\UXXXXXXXX`, `\/`, `\"`, `\\`), rejected unsupported
    escapes or literal backslashes in `uses:` values, and rejected flow-style
    steps with a quoted `uses` key.
  - `examples/theme-studio`: wrapped export `.code-block` regions to eliminate
    `axe-core` `scrollable-region-focusable`; darkened light `--studio-pass`
    (`#1a7f37` → `#116329`, `5.74:1`) and light `--studio-fail` (`#cf222e` →
    `#b62324`, `4.94:1`), lightened dark `--studio-fail` (`#f85149` → `#ff7b72`,
    `5.47:1`), and left dark `--studio-pass` (`#3fb950`, `5.40:1`) unchanged so
    `.contrast-chip` meets WCAG 2.1 AA over 16% `color-mix`; reordered `select`
    and `.btn-stack` rules in `studio.css` to clear Biome 2.6
    `noDescendingSpecificity` warnings; darkened `sunset` (`#7d5e66`) and
    `bubblegum` (`#805263`) `muted` tokens with a new `muted-surface` contrast
    badge; defaulted `fabPos` to `bottom-end` so `.lc-fab` is unoccluded beside
    the desktop panel; and fixed `copy()` double-click label/timer handling plus
    `resetAll()` hash clearing.
  - Docs & release procedure: removed extra `-- ` flags in `RELEASING.md` for
    `pnpm@11.15.1` and added root `package.json` to the version-bump list;
    revised prose in
    `specs/SECURITY_CHECKLIST.md`, `specs/07_KNOWN_GAPS.md`,
    `specs/US_NOTES.md`, `specs/03_MASTER_PRODUCTION_SPEC.md`,
    `CONTRIBUTING.md`, `examples/README.md`, and
    `examples/dynamic-site/index.html`.
- Housekeeping: merged duplicate `### Added`, `### Changed`, and `### Fixed`
  sections in `[1.0.0]` below (every bullet preserved verbatim).

### Security

- Current `pnpm-workspace.yaml` scoped dev-only overrides (8 entries;
  supersedes intermediate `#29`/`#36`/`#37` pins — `0` `pnpm audit` advisories
  across all severities):
  - `"esbuild@<0.28.2": 0.28.2`
  - `"nanoid@>=3.0.0 <3.3.18": 3.3.20`
  - `"ws@>=8.0.0 <8.23.2": 8.23.4`
  - `"sharp@<0.35.6": 0.35.6`
  - `"semver@>=7.0.0 <7.8.6": 7.8.6`
  - `"undici@>=8.0.0 <8.14.1": 8.14.1`
  - `"source-map-js@<1.3.0": 1.3.0`
  - `"vite@<8.4.6": 8.4.6`
  Every entry arrives through `devDependencies`, leaving shipped packages and
  the zero-runtime-dependency rule (G-2) unchanged.
- Advisories closed by the intermediate pins, still covered by the versions
  above:
  - `vite`: GHSA-587h-7wmj-h5pm (CVE-2026-112942, `launch-editor`'s
    `fs.existsSync()` check can be bypassed on Windows), GHSA-698v-4r3x-3vcv
    (CVE-2026-112943, `escapeCmdArgs()` omits `%` escaping on Windows),
    GHSA-r825-w8mm-5pxw (CVE-2026-112944, editor CLI flag misinterpretation
    allowing command execution), GHSA-rq7h-c2jc-7f22 (CVE-2026-112946, files
    outside `server.fs.allow` served when project paths match system paths) and
    GHSA-9jrq-w75r-8gcw (CVE-2026-112945, cross-origin script execution through
    custom middleware).
  - `esbuild`: GHSA-g7r4-m6w7-qqqr (dev server).
  - `undici`: TLS certificate validation bypass through dropped connect options
    in `BalancedPool`, and cross-user disclosure through degenerate private cache
    directives.
  - `sharp`: the libheif and librsvg advisories.
  - `source-map-js`: event-loop denial of service through indexed source-map
    section offsets.
- Every CodeQL finding on `main` is closed at its source rather than
  suppressed. The two `xss-through-dom` alerts in `packages/core/src/blocking.ts`
  were real sink rules: a gated element's `data-cmp-src` is DOM text, and both
  restore paths (`recreate()` for scripts, `reveal()` for iframes) assigned it
  straight back to `src`. Restoration now goes through an http(s)-only check
  (`restorableSource`), so a tampered gate can no longer smuggle a
  `javascript:` or `data:` URL through the consent gate's own grant path, while
  relative sources are restored exactly as the author wrote them.
- The two `file-system-race` alerts replaced check-then-use with a single
  atomic operation: `scripts/check-traceability.mjs` reads the workflow once
  and lets the read fail, and `scripts/serve-examples.mjs` opens the fixture
  once and stats and reads through that handle, so no swap of the path between
  check and use can change what is served or parsed.
- The command-execution alerts in `scripts/registry-consumer-gate.mjs` are
  closed three ways: `run()` validates every argument against a strict token
  pattern before `execFileSync`, the npm specifier is built from the release
  contract's own constants instead of the parsed approval manifest, and
  `npm-invocation.mjs` pins the Windows shell to `cmd.exe` instead of reading
  `ComSpec` from the environment.
- The gate's command allowlist now has regression coverage of its own.
  `assertSafeArguments` is exported so a test can drive it directly; the suite
  refuses embedded whitespace, shell metacharacters, control characters,
  non-ASCII text and non-string tokens, and admits the npm flags,
  `name@version` specifiers and consumer paths the gate really execs —
  including the argv the pinned Windows interpreter receives. A source
  assertion keeps the gate to one `execFileSync` call site and requires the
  allowlist to run before it, so a second exec path cannot slip in beside the
  guard unnoticed.
- `scripts/release-prepare.mjs` escapes the full regex metacharacter set —
  backslash included — when interpolating the version into the changelog
  heading pattern, and the network-silence e2e spec parses URLs via
  `isHost()` to compare `hostname` exactly for positive/loader assertions while
  retaining conservative `url.includes(...)` matching in `forbiddenHits`.

## [1.1.1] - 2026-07-29

### Fixed

- The settings button's consent indicator was invisible as an indicator under
  `forced-colors: active`: forced colours override author `background` and
  `border-color` alike, so the filled and hollow states both painted as the same
  disc. The high contrast users most likely to depend on a clear indicator were
  the only ones who could not see it. The two states now resolve through the
  `Canvas` and `CanvasText` system colours, which forced colours honour. The
  accessible name already carried the state and is unchanged.

### Changed

- `examples/csp-site` now mounts `@libreconsent/ui` under a policy that includes
  `style-src 'self'` with no `'unsafe-inline'`. The claim that the renderer needs
  no `style-src` relaxation was true by inspection but had no test behind it: the
  fixture set only `script-src` and never mounted the UI, so a regression in style
  injection would have reached a release unnoticed — and an unstyled settings
  button loses `position: fixed` and drops into the document flow. The test now
  asserts the stylesheet actually applied rather than only counting violations.
- `specs/SECURITY_CHECKLIST.md` no longer claims UI text reaches the DOM through
  `textContent` only. Translated strings also reach `aria-label`, which is not a
  markup, URL, or script sink; the item now names that boundary explicitly so a
  future `href`, `src`, `style`, or `title` sink reads as a contract change.
- `specs/A11Y_CHECKLIST.md` gains a forced-colours item. Its absence is why the
  defect above shipped.

## [1.1.0] - 2026-07-29

### Added

- `floatingButtonPosition` on `mount()`, moving the persistent settings button
  between the bottom corners. The values are logical — `bottom-start` and
  `bottom-end` — so the control still mirrors in a right-to-left document. The
  default keeps its existing corner.
- `--libreconsent-fab-inset`, which offsets the settings button when the corner
  is already occupied by a control of your own. The bottom offset also clears the
  iOS home indicator through `env(safe-area-inset-bottom)`.
- A consent indicator on the settings button, filled when anything beyond the
  necessary categories is allowed and a hollow ring when only the necessary ones
  are. The two states differ by shape rather than colour and neither is green or
  red, so the indicator reports rather than nudges. It reaches assistive
  technology through the button's accessible name, from the new
  `ui.settings.extended` and `ui.settings.essential` keys.
- `examples/README.md`, which separates the copyable quickstarts and demo from
  the seven Playwright fixtures and documents how to serve each set.
- CI, npm, bundle-size, and license badges on the root README, plus License,
  Contributing, Security, and Specification sections.
- A table of contents for the 800-line `@libreconsent/core` README.
- Version comparison links at the bottom of this changelog.

### Changed

- The persistent settings button is now a 40 × 40 disc that rests at reduced
  opacity and reveals its label on hover or keyboard focus, in place of the
  always-on text pill. The label is positioned out of flow rather than growing
  the disc, so revealing it moves nothing and the zero-CLS guarantee holds at
  either corner and in either writing direction. Its accessible name now carries
  the consent state after the visible label, which remains the prefix.
- Removed the stale "release candidate / not yet published" opening from the
  root README and from all four package READMEs. `@libreconsent/*@1.0.0` is on
  npm, so every install block is now the one that works today. The contract
  details those sections carried — MIT licensing, zero runtime dependencies, no
  telemetry or external assets, root-only imports, the browser-support target
  and its Chromium-only automation, and the "not legal advice" boundary — are
  preserved under a consistent "Guarantees and boundaries" heading in each
  package.
- Reordered the root README to lead with what the project is and why it exists
  rather than with release bookkeeping. Maintainer-only release-preparation
  instructions moved out to `RELEASING.md` and `CONTRIBUTING.md`.
- Made the package READMEs readable on npm, where relative links do not
  resolve. Cross-references are absolute permalinks, `@libreconsent/ui` links
  to the accessibility checklist instead of naming an unclickable path, and
  `@libreconsent/worker-log` links back to the repository and to core.
- Normalized the bridge README's "Quick start" heading to "Quickstart", so all
  four packages open the same way.

## [1.0.0] - 2026-07-29

### Fixed

- Hardened repository automation: unused `/oc` and `/opencode` workflows are
  removed; all remaining remote GitHub Actions are immutable SHA pins;
  checkouts cannot persist credentials; and CI rejects regressions.
- Made all four quickstarts portable on an ordinary static server. They now
  load tracked, byte-identical browser artifacts through relative URLs; the
  release audit rejects drift, all root-absolute local fixture paths, and
  missing assets. CI runs a dedicated Chromium smoke only.
- Made the Consent Mode, GTM, and US opt-out quickstarts directly copyable by
  embedding the complete synchronous head bootstrap instead of relying on the
  repository-only example server to replace a placeholder. The release audit
  now pins every embedded copy to the packaged v1 artifact.
- The dedicated-account Worker purge gate now advances beyond the maximum
  supported retention window instead of assuming the default retention, and
  its exported boundary constant carries the required TSDoc.
- The manual Worker account gate now applies migrations through the configured
  `DB` binding instead of a hard-coded test database name, and its setup
  explicitly requires `DB.remote: true` in the ignored test-only Wrangler
  config so the scheduled handler purges the deployed receipt.
- Listener teardown now retains the CMP that owns the first successfully
  confirmed numeric listener ID. A later unrelated `window.__tcfapi`
  replacement can no longer receive or collide with that provider-local ID,
  while queued-stub handoff still binds ownership to the live CMP at
  confirmation time.
- TCF readiness now requires a successful `addEventListener` callback before
  the absolute discovery deadline. A silent queued stub no longer publishes
  irreversible `source: "tcf"` readiness, asynchronous registration rejection
  resumes bounded discovery, and a late success confirmation is removed rather
  than displacing the configured `none` / fallback handoff.
- A delayed polling task now checks the absolute discovery deadline before
  accepting a newly visible CMP, so a provider installed only after timeout
  cannot suppress the required `none` / fallback result.
- A CMP that synchronously rejects TCF listener registration no longer leaves
  the bridge permanently ready with `source: "tcf"` and no listener. Discovery
  keeps polling until another provider accepts registration or the configured
  timeout activates the normal `none` / fallback path.
- Synchronous fallback event replay is now held until all three forwarding
  subscriptions are installed and removable. If later setup fails, every
  established subscription is cleaned up, staged events are discarded, and the
  bridge fails closed to `source: "none"` instead of exposing stale fallback
  readiness or consent.
- Bridge teardown now removes an external listener through the currently active
  same-window `__tcfapi` provider. This covers the standard queued-stub handoff
  where the real CMP replaces the stub before returning the listener ID; reset
  and late post-reset callbacks no longer strand listeners on the replacement
  CMP.
- Each consent layer now releases exactly its own focus trap. Opening
  preferences over a `modal`-layout banner previously overwrote the banner's
  release function, leaking its `keydown` listener, and a decision taken in the
  second layer then released the preferences trap in the banner's place.
- A gated script queued under a grant no longer executes if consent is withdrawn
  while the queue is parked on a slower gate. Each gate's consent is re-read
  immediately before it runs, and a skipped gate stays eligible for a later
  grant.
- `blocking.reloadOnWithdraw: true` no longer reloads the page for a gate that
  never ran — one still queued behind a slower gate, detached before its turn, or
  that failed to be re-created. A reload is reserved for effects that exist.
- An inline `data-cmp-type="module"` gate is now awaited, so a following classic
  gate can no longer run ahead of it. Module evaluation is deferred even inline.
- A generic `data-cmp-placeholder` gate keeps its own `src`. It was previously
  stripped on block but restored only for iframes, permanently breaking a gated
  `img` or `video` once consent arrived.
- An omitted `enabled` value in the standalone Consent Mode head configuration
  now remains side-effect-free, matching the public configuration default.
- Traceability verification evidence must reference a configured
  unit/E2E/accessibility test or a supported named CI gate.

### Added

- Consent Mode mappings now accept the exact fixed-denied form
  `{ mode: "fixed", value: "denied" }`. Fixed signals never name or create a
  category, remain denied through every lifecycle transition and regional
  default, and let analytics be granted without enabling advertising.

- MIT/SPDX licensing and publish-ready metadata for all four public packages,
  strict tarball allowlists, preserved JavaScript license banners, root-only
  export maps, and stable self-hosted IIFE/head-snippet artifacts.
- Four copy-paste quickstarts (basic Consent Mode, GTM basic mode,
  AdSense/Google Privacy & messaging bridge, and US-only opt-out) plus a
  dependency-free local demo that contacts no real vendor.
- `release:check`: exact metadata/license/export/tarball auditing, temporary
  installation of all four packed packages, public ESM and TypeScript imports,
  IIFE/head-bootstrap execution, and deep-import rejection.
- `release:dry-run`: parsed `npm publish --dry-run --access public --json`
  validation for every package.
- Phase 8 optional decision receipts: `receiptEndpoint` posts a persisted
  explicit decision with `keepalive`, while restored, revision-prefill,
  implied-US, and GPC-derived states remain silent. Delivery is off by default,
  never retried, and fully isolated from state, persistence, events, and UI.
- `@libreconsent/worker-log`: a dependency-free ES-module Cloudflare Worker,
  tracked D1 migration, exact-origin CORS/host checks, strict 16 KiB JSON
  validation, privacy-preserving `Origin + consentId` rate limiting, bearer-only
  ordered retrieval, and daily server-time retention purge.
- Cloudflare runtime integration tests backed by isolated Miniflare/D1 storage,
  plus a manual dedicated-account round-trip and scheduled-purge command that
  has no public test-only endpoint.
- Phase 7 read-only bridge: `initBridge(config)` discovers a same-window
  external TCF v2 CMP with bounded exponential-backoff polling, subscribes
  through `addEventListener`, and exposes `getConsent()`, replayable `ready` /
  `consent`, non-replayable `change`, `on()` / `off()`, and teardown-only
  `reset()`. It does not provide `__tcfapi`, expose TC strings, render UI, write
  storage, emit Google signals, or access the network.
- A frozen `DEFAULT_PURPOSE_MAPPING`: analytics requires TCF purposes 1, 7, 8,
  9 and 10; marketing requires 1, 2, 3 and 4. Both use strict `all`
  aggregation. Custom mappings are complete replacements and may explicitly
  choose `all` or `any`; `necessary` remains always true and cannot be
  remapped.
- Truthful bridge state containing only `source`, mapped `categories`,
  `services`, `gdprApplies`, and `observedAt`. Direct TCF observations report
  no service choices, and the bridge never invents a consent ID, revision,
  persisted-decision marker, or decision timestamp.
- Optional dependency-free fallback handoff: after the discovery timeout a
  host-supplied factory may initialize full libreconsent and have its
  `ready` / `consent` / `change` events forwarded as `source: "fallback"`.
  Delaying core/UI creation until that handoff ensures only one banner owner.
  A throwing factory fails closed to `source: "none"` without an unhandled
  asynchronous error.
- Confirmed external CMP listeners remain active after the discovery deadline,
  so a later user decision continues through the TCF bridge and cannot
  incorrectly activate the fallback UI.
- Phase 6 US state privacy: the `usPrivacy` configuration block
  (`{ enabled, regions, doNotSellSelector, respectGPC }`) makes one
  configuration serve both regulatory models. Where it applies, an undecided
  visitor gets the US opt-out model — no banner, optional categories behaving as
  granted so gated tags run and Consent Mode reads granted — while visitors
  outside those regions keep the EEA opt-in banner. Which one a visitor gets is
  decided by the region your `resolveRegion` reports; an unresolved region is
  never treated as US.
- Global Privacy Control is honored automatically: with `respectGPC` (the
  default) and a visitor in a configured region,
  `navigator.globalPrivacyControl` denies the categories your Consent Mode
  mapping points the three Google ad signals at, marks the state `gpcApplied`,
  and signals Google — with no banner and nothing written to storage. The signal
  is re-read on every page load, so switching it off takes effect immediately.
  An active stored decision takes precedence: a visitor who chose explicitly on
  your site keeps that choice until it expires or is withdrawn.
- A "Do Not Sell or Share" dialog in `@libreconsent/ui`, opened from your own
  link through `usPrivacy.doNotSellSelector` or programmatically through
  `showOptOut()` on either the core API or the mount handle. It is deliberately
  minimal and separate from the consent banner: one action that denies the
  ad-mapped categories, leaves everything else as it was, and persists like any
  other decision. Four new translation keys ship in English and French. A
  selector the browser cannot parse is rejected by `init()` like any other
  invalid configuration, rather than leaving the link quietly inoperative.
- `specs/US_NOTES.md`: the US-4 research record, citing the live Google and
  Global Privacy Control sources with retrieval dates, and explaining why
  libreconsent does not set Google's restricted data processing flags for you
  (they are account- and tag-level settings) with a documented pattern for
  wiring them from a `change` listener if you want them.
- Phase 5 hardening: `blocking.blocklist` installs an opt-in, **best-effort**
  safety net for scripts you cannot author as gates (tag managers, vendor
  scripts that load other scripts). Each entry is
  `{ pattern, category, service? }`, where `pattern` is a plain case-sensitive
  substring of the script's `src` as written — not a regular expression. A
  matching script whose consent is denied has its URL diverted into
  `data-cmp-src` rather than assigned, so the element has no source to fetch,
  and a later grant runs it through the same ordered chain as declarative
  markup.
- `specs/SECURITY_CHECKLIST.md` and `scripts/guardrails.test.mjs`: the security
  and privacy audits that used to be per-phase manual greps now run on every
  CI build, scanning every shipped source file for `eval`, `new Function`,
  markup-injection sinks, any network API, and `__tcfapi` assignment, and
  asserting zero runtime dependencies and no install scripts.
- A layout-shift gate (`tests/hardening.e2e.spec.ts`) proving the banner and
  preferences overlay contribute nothing to Cumulative Layout Shift, plus a
  companion test that displaces real content to prove the measurement works.
- Phase 4 UI: `@libreconsent/ui` ships `mount(api, options?)`, rendering the
  consent banner (`bar-bottom`, `box` or `modal`) and the preferences modal in
  an open shadow root, with a light-DOM fallback. Accept all and reject all are
  emitted as the same button style in the same group, so equal prominence
  cannot be undone by a theme or layout.
- Preferences second layer: per-category sections, per-service toggles with
  mixed-state category checkboxes, and collapsible cookie tables. Readonly
  categories are stated as "always on" and expose no control; services excluded
  by `onlyRegions` are not rendered at all, because the core cannot grant them.
- WCAG 2.1 AA behaviour: labelled dialogs, focus trap, Escape to close, focus
  restore to the invoking control, visible focus, and `prefers-reduced-motion`
  support. axe-core runs against both layers in light and dark themes in CI,
  alongside keyboard-only accept and reject journeys and an equal-prominence
  check.
- Theming through `--libreconsent-*` custom properties only, with automatic
  `prefers-color-scheme` support and a `theme: "light" | "dark"` override. No
  external asset, font or network request.
- English and French renderer dictionaries (`uiEn`, `uiFr`) covering the banner,
  preferences and cookie-table strings, all overridable per locale through the
  core's `i18n.translations`. Browser-language selection for `i18n.autoDetect`
  is now implemented, and the resolved locale is written to the mount point's
  `lang` attribute.
- Persistent re-entry: a config-removable floating settings button, a
  `data-cmp-open` attribute binding, and `api.showPreferences()`.
- `registerRenderer()` on `ConsentApi`, which makes the core's `showPreferences()`
  and `hide()` intents operative once a renderer is mounted.
- `region` on the `ready` event payload, so a renderer can tell which services
  are grantable before any decision exists.
- `specs/A11Y_CHECKLIST.md` for the manual accessibility passes required by UI-3.
- An examples-server route for the built UI bundle, and a `basic-site` fixture
  that mounts the real UI with services and cookie disclosures.
- Phase 3 declarative blocking in `@libreconsent/core`: `type="text/plain"`
  script gates re-created in document order with `async`/`defer` semantics and
  attributes preserved, `data-cmp-service` and `data-cmp-type` support, and
  CSP nonce propagation from either the element or `blocking.nonce`.
- Iframe (`data-cmp-src`) and generic (`data-cmp-placeholder`) embed gates that
  render an i18n placeholder with an inline accept control, plus the
  `blocked.notice` / `blocked.accept` keys in the English and French
  dictionaries and YouTube and Google Maps embed recipes.
- `blocking.reloadOnWithdraw` (default `false`) for the case where an already
  executed script's consent is revoked, since scripts cannot be un-executed.
- The flagship `pre-consent-network-silence` E2E: real vendored `gtag.js` on
  `examples/basic-site` proving zero pre-consent contact with the endpoints
  fixed by spec §11.2, granted collects after accept, and continued silence
  after reject — guarded by a test that request interception observes
  `navigator.sendBeacon`, so the negative assertions cannot become vacuous.
- `examples/blocking-site` and `examples/csp-site` fixtures and an examples
  server route that serves the built core browser bundle.
- A phase-aware traceability gate that checks completed requirement coverage,
  duplicate or malformed rows, passing status, and referenced repository files
  from both `pnpm check` and GitHub Actions.
- TOOL-1..5 traceability evidence and structural valid/broken fixtures for the
  checker.
- Phase 1 `@libreconsent/core` configuration validation and normalization,
  consent state lifecycle, replayable events, queued decisions, region
  resolution, and cookie/localStorage persistence.
- Public core configuration, consent, event, selection, cookie-disclosure, and
  typed error contracts, with English and French reference dictionaries.
- Core lifecycle, storage, region, revision-prefill, and invariant unit
  coverage plus Phase 1 API and Cloudflare region-resolver documentation.
- Cross-platform Vitest startup that disables Node's built-in experimental Web
  Storage with the canonical Node 24/26 flag, plus repository-wide LF
  normalization for deterministic Biome checks.
- Event hardening for throwing replay callbacks, FIFO delivery of reentrant
  decisions, and post-withdrawal decisions that remain on the `change` channel.
- Monotonic decision timestamps that remain valid when the wall clock moves
  backward.
- Phase 0 pnpm monorepo scaffold with typed package stubs, CI gates, examples, and test tooling.

### Changed

- `@libreconsent/ui` now declares `@libreconsent/core ^1.0.0` as its required
  peer dependency, while retaining the workspace link used for development.
- `getConfig()` now always reports a `usPrivacy` object, defaulting to
  `{ enabled: false, regions: ["US"], respectGPC: true }`. Existing
  configurations are unaffected: with `enabled` false nothing about their
  behavior changes.
- `ConsentState` gained two never-persisted markers, `implied` and `gpcApplied`,
  and `ready.consent` can now be non-null alongside a `reason` of `new`,
  `expired` or `revision` — `reason` describes what storage held, not what is
  active. Renderers should branch on `ready.consent` rather than `reason` to
  decide whether to ask for a decision.
- `ConsentRenderer` gained an optional `showOptOut()` intent. Existing renderers
  keep satisfying the interface, and the intent stays inert without one.
- The `blocking` configuration object now always reports a `blocklist` array
  from `getConfig()`, defaulting to `[]`. Existing configurations are
  unaffected; an empty blocklist installs nothing at all.
- The published size ceilings were re-baselined once, from measurement rather
  than the pre-code estimate: core **12 kB** gzipped (was 8 kB) and core+ui
  **19 kB** (was 15 kB); the bridge (4 kB) and head snippet (1.5 kB) are
  unchanged. Today's build is well inside them — core 7.96 kB, core+ui
  14.62 kB — and they remain hard CI failures. Nothing about the shipped code
  grew as a result of this change.
- Updated the root project status from the obsolete Phase 0 stub description
  to the completed Phase 1 core scope and next Phase 2 milestone.
- Recorded CM-4's explicit Phase 2 documentation and Phase 3 basic-mode BLK
  delivery boundary in D-019.
- Google Consent Mode v2 head defaults, lifecycle-driven four-signal updates,
  regional defaults, and compiled-fixture ordering coverage.
- `examples/basic-site` now passes a real `Date` to `gtag("js", …)`. The former
  placeholder string kept real `gtag.js` from firing any tag at all, which would
  have made the flagship network-silence assertions vacuous.

### Known limitations

- Bridge discovery is same-window only. Cross-frame locator/proxy support,
  legitimate-interest and vendor-level consent, TC-string decoding, and direct
  service-purpose mapping remain outside Phase 7. GPP detection, parsing,
  emission, and `__gpp` provider behavior are also excluded.
- Under the US opt-out model, third-party tags released by the implied grant
  will set their own cookies before the visitor has decided anything. Nothing of
  libreconsent's reaches storage first, but that is the regime working as
  designed, and it is the substantive difference from the EEA model.
- `analytics_storage` is not denied by a Global Privacy Control opt-out. GPC is
  a do-not-sell-or-share signal rather than a blanket opt-out; map
  `analytics_storage` to a category the opt-out denies if you take a stricter
  view.
- Whether a stored explicit decision may outrank a later GPC signal is a
  judgement call rather than settled law. The reasoning and a
  conflict-notification nuance from CCPA § 7025(c)(3) worth reviewing with
  counsel are documented in `specs/US_NOTES.md`.
- No IAB GPP or US Privacy string is emitted. Google receives GPC directly and
  applies restricted data processing itself in applicable states; a site that
  needs Google Ad Manager to see the opt-out through a string needs something
  else in front of its ad tags.
- Real GPC-enabled browsers are not exercised in CI. Playwright has no native
  GPC context option, so the end-to-end tests simulate the signal with a
  `Sec-GPC` header and an injected `navigator.globalPrivacyControl`.
- The BLK-4 net is explicitly **not** a guarantee, and the declarative markup
  remains the guaranteed path. Interception has to happen before a script
  enters the document — once a `<script src>` is inserted the browser has
  already started fetching it, and neither detaching it nor changing its type
  cancels execution.
- **Only `<script src>` is intercepted.** A pattern has no effect on image
  pixels, `fetch`, `sendBeacon`, `<iframe>`, preloads, Workers or dynamic
  `import()`. Also uncovered: parser-inserted scripts, `document.write()` (even
  when a vendor calls it at runtime), dynamically injected *inline* scripts, and
  code that goes around the patched entry points.
- Enabling a blocklist patches the `src` setter and `setAttribute` on
  `HTMLScriptElement.prototype`. This is a deliberate global side effect: it is
  installed only when at least one pattern is configured, affects no other
  element type, is reverted by `reset()`, and will not uninstall another
  library's later patch.
- `reloadOnWithdraw` does not cover a blocklisted script that loaded because
  consent was already granted when it was injected; such a script is never
  tracked as a gate.

[Unreleased]: https://github.com/nicolasestrem/libreconsent/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/nicolasestrem/libreconsent/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/nicolasestrem/libreconsent/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/nicolasestrem/libreconsent/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/nicolasestrem/libreconsent/releases/tag/v1.0.0

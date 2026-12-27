# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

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

### Fixed

- A declarative gate's own `src` now goes through the same http(s)-only check
  as `data-cmp-src`. `recreate()` copied every author attribute verbatim, so
  `<script type="text/plain" data-cmp-category="…" src="data:text/javascript,…">`
  executed its payload once consent was granted, even though the identical URL
  in `data-cmp-src` was already refused. The copied `src` is resolved against
  the document base and dropped unless it is http(s); relative and
  protocol-relative sources still restore exactly as written.
- `packages/worker-log`'s suite runs again. `@cloudflare/vitest-pool-workers`
  declares `vitest: ^4.1.0`, and the 5.0.0 bump in #28 pushed the Cloudflare
  pool outside that range: workerd threw `jsg.SyntaxError: Unexpected
  identifier 'file'` while starting the pool worker, the suite reported
  "no tests", and the CI gate died on the unit-test step before build, size,
  E2E and accessibility ever ran — so nothing downstream was verified for
  five weeks. `vitest` is pinned back to `4.1.12`, the last 4.x, which is the
  combination the pool package actually supports.
- The successor package, `@cloudflare/vitest-plugin`, does accept
  `vitest: ^5.0.0`, but every published 1.x release depends on a pre-release
  `miniflare` 5 (`-alpha`/`-beta`) and its matching `wrangler`. Moving the
  test harness onto a beta of the very runtime it is meant to hold to
  account — and punching nine versions through the `minimumReleaseAge`
  policy to install them — is not a trade this repository should make for a
  test runner. The migration waits until `miniflare` 5 reaches a stable
  release.

### Security

- Updated transitive Vite and Undici to patched releases.

- `vite` now resolves to 8.1.6 through a scoped `'vite@<8.1.6'` override in
  `pnpm-workspace.yaml`, closing five Dependabot advisories filed against
  8.1.5: GHSA-587h-7wmj-h5pm (CVE-2026-112942, `launch-editor`'s
  `fs.existsSync()` existence check can be bypassed on Windows),
  GHSA-698v-4r3x-3vcv (CVE-2026-112943, `escapeCmdArgs()` omits `%` escaping
  on Windows), GHSA-r825-w8mm-5pxw (CVE-2026-112944, editor CLI flag
  misinterpretation allowing arbitrary command execution for some editors),
  GHSA-rq7h-c2jc-7f22 (CVE-2026-112946, files outside `server.fs.allow` could
  be served when project paths match system paths) and GHSA-9jrq-w75r-8gcw
  (CVE-2026-112945, cross-origin script execution through Vite custom
  middleware). `vite` reaches the tree only as an auto-installed peer of
  `vitest`, so the override changes no published package, keeps the fix inside
  the range `vitest` already declares, and leaves the zero-runtime-dependency
  rule (G-2) intact.
- Three dev-only transitive dependencies now resolve to their patched
  releases through `overrides` in `pnpm-workspace.yaml`: `undici` 7.29.1
  (TLS certificate validation bypass through dropped connect options in
  `BalancedPool`, and cross-user disclosure through degenerate private cache
  directives), `sharp` 0.35.5 (the libheif and librsvg advisories), and
  `source-map-js` 1.2.2 (event-loop denial of service through indexed
  source-map section offsets). Every one of them arrives through
  `devDependencies` — `miniflare` under `wrangler`, `jsdom`, and `postcss` under
  `tsup` — so nothing changes in a published package and the
  zero-runtime-dependency rule (G-2) still holds.
- `esbuild` 0.28.1 joins the same override set for the GHSA-g7r4-m6w7-qqqr
  dev-server advisory. `vite` 8.1.5 still declares `esbuild@^0.27.x`, so a
  plain refresh would keep 0.27.7 in the lockfile; the scoped override moves
  every consumer (`vite`, `wrangler`, `tsup`) onto 0.28.1 without a major
  `vite` bump.
- `undici` and `sharp` need the override because the vulnerable versions are
  declared exactly, not by range: `miniflare` asks for `sharp: "0.35.2"` and
  `undici: "7.28.0"` with no caret, and the newest 4.x release
  (`4.20260730.0`) still pins that pair, so no refresh can move them. The
  corrected pins only appear in the `miniflare` 5 line, which is beta-only
  today, and reaching it through `wrangler` would put a beta test harness in
  the dev path. `source-map-js` is different — `postcss` and `css-tree` both
  ask for `^1.2.1`, so a re-resolution would have picked 1.2.2 up on its own;
  it is pinned anyway so the lockfile cannot drift back. The overrides use
  scoped selectors (`'undici@<7.29.1'`) so they rewrite only the vulnerable
  range and leave a future 8.x resolution untouched.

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
  heading pattern, and the network-silence e2e spec parses URLs and compares
  `hostname` exactly instead of substring-matching or using unanchored
  patterns.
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

- Updated the root project status from the obsolete Phase 0 stub description
  to the completed Phase 1 core scope and next Phase 2 milestone.
- Recorded CM-4's explicit Phase 2 documentation and Phase 3 basic-mode BLK
  delivery boundary in D-019.
- Google Consent Mode v2 head defaults, lifecycle-driven four-signal updates,
  regional defaults, and compiled-fixture ordering coverage.
- `examples/basic-site` now passes a real `Date` to `gtag("js", …)`. The former
  placeholder string kept real `gtag.js` from firing any tag at all, which would
  have made the flagship network-silence assertions vacuous.

### Fixed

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

[Unreleased]: https://github.com/nicolasestrem/libreconsent/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/nicolasestrem/libreconsent/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/nicolasestrem/libreconsent/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/nicolasestrem/libreconsent/releases/tag/v1.0.0

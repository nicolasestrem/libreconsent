# SECURITY — manual security and privacy checklist

Required by **NFR-3** and **NFR-4** (03 §10) and guardrails G-1, G-2, G-6
(03 §13). `scripts/guardrails.test.mjs` enforces the mechanical half on every CI
run; this checklist covers what a static scan cannot judge. Run it whenever a
shipped package changes materially, and record the date and result in the pull
request description.

Automated coverage already enforced in CI (gate "Unit tests" for the scan, "Size
budgets" for NFR-1, "E2E tests" for the CSP and network-silence fixtures):

- No `eval`, `new Function`, `innerHTML` / `outerHTML` / `insertAdjacentHTML`
  assignment, or `document.write` in `packages/{core,ui,bridge}/src` (G-6).
- No `fetch`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `EventSource` or
  `importScripts` in those sources except the single LOG-4 `fetch` in
  `packages/core/src/receipt.ts`; without `receiptEndpoint` the library
  originates no network request (NFR-2, NFR-3).
- No `__tcfapi` assignment in those sources; read-only consumption in `bridge` is
  the one permitted exception (G-1). The scan matches literal source text, so a
  computed or aliased name needs review.
- `core`, `ui` and `bridge` declare no third-party runtime dependencies and no
  install scripts; UI's exact `@libreconsent/core ^1.0.0` peer is the sole
  first-party package relationship (G-2, supply chain).
- `EXCEPTIONS` contains only the reviewed LOG-4 `fetch` waiver for
  `packages/core/src/receipt.ts`; any additional entry must be a reviewed diff
  naming the requirement that justifies it.

**2026-12-31 automated baseline (all manual checkboxes below remain unchecked):**
`pnpm workflows:check`, `pnpm test` (`scripts/guardrails.test.mjs`, including
expanded G-1 provider/emission patterns), `pnpm audit` (`0` advisories across
all severities after M1 overrides), `tests/blocking.e2e.spec.ts` (`style-src 'self'`),
M2 `restorableSource()` + F-05 + F-07 + F-18 + F-20, M3 `modal.ts` `__proto__` + F-04,
and M4 F-06 + F-25 + `["no_nodejs_compat","no_nodejs_compat_v2"]` live `workerd`
verification pass in automation. (The flag check was not in the repository on that
date; since 2027-01-02 the worker-log test suite runs it on the Worker source, and
CI runs `pnpm audit`.) Manual `dist/` spot-checks, lockfile diff review,
and external GitHub secret/ruleset checks remain manual unchecked items below.

## Workflow automation

- [ ] `pnpm workflows:check` accepts every committed workflow: remote actions
      use full immutable commit SHAs, local actions remain permitted, and every
      `actions/checkout` use disables credential persistence directly under its
      `with` map. Flow-style action steps are rejected so formatting cannot
      hide a `uses:` reference from the dependency-free guardrail.
- [ ] CI has only `contents: read`. Claude has `contents: read`,
      `pull-requests: read`, `issues: read`, `actions: read`
      (`.github/workflows/claude.yml:31`, opted in at `:46-47` to read CI
      results on PRs), and `id-token: write` solely for OIDC authentication; no
      repository write access is granted.
- [ ] `/oc` and `/opencode` no longer trigger repository automation. Do not
      remove the now-unused `ZHIPU_API_KEY` secret here: external secret
      mutation needs separate explicit approval.

## Code and supply chain

- [ ] `pnpm-lock.yaml` changes in this diff are intentional and every new
      dev-dependency was reviewed; no dependency was added to a shipped package.
- [ ] `@libreconsent/worker-log` has no runtime dependency; Wrangler,
      Workers types, and `@cloudflare/vitest-plugin` remain root dev-dependencies.
- [ ] No new global side effect beyond those documented. The BLK-4 net's
      `HTMLScriptElement.prototype` patch is installed only when a blocklist is
      configured, is scoped to script elements, and is reverted by `reset()`.
- [ ] No shipped source reads a configuration string into a DOM sink. Placeholder
      and UI text reach the DOM either as a text node (including
      `ui.optOut.gpcHonored` `role="status"` in `opt-out.ts`) or as a non-markup,
      non-URL attribute value — `aria-label` is the only such attribute today
      (`blocking.ts` `blocked.label`, `controller.ts`, `modal.ts`, `opt-out.ts`).
      Any new sink taking a configured string, in particular `href`, `src`,
      `style` or `title`, is a change to this contract rather than an instance of
      it.
- [ ] Built `dist/` artifacts spot-checked after `pnpm build` for anything the
      source scan cannot see (the scan reads source because CI tests run before
      the build).
- [ ] No debugging residue: no `console.*` except the worker-log `logFailure()`
      call, which records only an operation label, error type, and D1 codes; no
      `debugger`, no commented-out credentials or endpoints.

## Content Security Policy (BLK-2, NFR-4)

- [ ] `examples/csp-site` still passes with zero `securitypolicyviolation`
      events under `style-src 'self'` with `@libreconsent/ui` mounted
      (`tests/blocking.e2e.spec.ts`), and its policy has not been loosened to
      make a test pass. Iframe and generic placeholder `style.cssText` strict-CSP
      coverage is in `examples/csp-site/index.html` and the two
      "satisfies strict style-src CSP" tests of `tests/blocking.e2e.spec.ts`.
- [ ] Re-created scripts carry a nonce from the element first, then
      `blocking.nonce`; a per-element nonce always wins.
- [ ] The UI needs no `'unsafe-inline'` for `style-src`: styles are adopted
      through a constructable stylesheet, with a `<style>` fallback only for
      Safari below 16.4 (D-033).
- [ ] Trusted Types (`require-trusted-types-for 'script'`, Baseline
      `2026-02-24`): confirm policy-free contract (`KG-15`) — no
      `trustedTypes.createPolicy()` call; BLK-4 preserves `TrustedScriptURL`
      pass-through (F-07); `iframe` embeds/placeholders work without policy;
      gated script replay (`recreate()` `setAttribute("src", ...)`, `execute()`
      `textContent = ...`) requires an operator-supplied `default` policy.
- [ ] The documented quickstarts do not instruct operators to weaken their CSP.

## Storage and privacy (CORE-8, NFR-3)

- [ ] Nothing is written to cookies, `localStorage`, `sessionStorage`,
      IndexedDB or the Cache API before a user decision.
- [ ] All consent storage is first-party: no third-party cookie, no cross-origin
      write, no redirect-based identifier.
- [ ] The consent record contains no IP address, user agent, or fingerprinting
      signal.
- [ ] No telemetry, no phone-home, and no CDN is required to run the library;
      self-hosting is the documented default.
- [ ] The optional receipt endpoint (LOG-4, Phase 8) remains opt-in and off by
      default, and its failure can never affect the consent UX.
- [ ] Receipt schema and retrieval output contain only consent ID, host,
      revision, category booleans, client timestamp, action, and server receipt
      time. No IP, user agent, request header, fingerprint, region, or service
      choice is stored or exposed.
- [ ] Receipt writes require an exact allowed Origin and matching payload host,
      valid UTF-8 (fatal decoding → `400`), and RFC 9110 `Content-Length`
      validation (F-25); retrieval requires the untracked bearer secret checked
      strictly before percent-decoding (`401` before `400`, zero auth oracle —
      F-06).
- [ ] API responses carry `Cache-Control: no-store`, and Workers observability
      remains explicitly disabled so request URLs and authorization headers do
      not become a second receipt or credential store.
- [ ] Retention uses server-controlled `received_at`, not the client timestamp,
      and the scheduled-handler test proves time-travel purge without a
      public test route.

## Isolation

- [ ] A throwing host callback cannot break the consent lifecycle, and a
      throwing renderer cannot propagate into page code.
- [ ] Gates naming unknown categories or services fail closed, silently.
- [ ] The library exposes no way for page code to read or alter another origin's
      consent state.

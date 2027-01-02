// SPDX-License-Identifier: MIT
import { expect, type Page, test } from "@playwright/test";

interface ConsentControls {
  acceptAll(): void;
  setConsent(selection: { categories: Record<string, boolean> }): void;
  withdraw(): void;
}

/** Runs in the page. Self-contained so `page.evaluate` can serialize it. */
function acceptAll(): void {
  const scoped = window as typeof window & { __lcApi?: ConsentControls };
  if (!scoped.__lcApi) {
    throw new Error("libreconsent core did not initialize");
  }
  scoped.__lcApi.acceptAll();
}

/** Runs in the page. Self-contained so `page.evaluate` can serialize it. */
function grantAnalytics(): void {
  const scoped = window as typeof window & { __lcApi?: ConsentControls };
  if (!scoped.__lcApi) {
    throw new Error("libreconsent core did not initialize");
  }
  scoped.__lcApi.setConsent({ categories: { analytics: true } });
}

/** Runs in the page. Self-contained so `page.evaluate` can serialize it. */
function withdraw(): void {
  const scoped = window as typeof window & { __lcApi?: ConsentControls };
  if (!scoped.__lcApi) {
    throw new Error("libreconsent core did not initialize");
  }
  scoped.__lcApi.withdraw();
}

function executionOrder(): string[] {
  return (window as typeof window & { __order?: string[] }).__order ?? [];
}

function executedScripts(): string[] {
  return (window as typeof window & { __executed?: string[] }).__executed ?? [];
}

function cspViolations(): string[] {
  return (
    (window as typeof window & { __cspViolations?: string[] })
      .__cspViolations ?? []
  );
}

async function openFixture(page: Page, fixture: string): Promise<void> {
  await page.goto(`/${fixture}/`);
  await page.waitForFunction(
    () =>
      (window as typeof window & { __lcApi?: unknown }).__lcApi !== undefined,
  );
}

test("gated scripts stay inert until consent (BLK-1)", async ({ page }) => {
  await openFixture(page, "blocking-site");

  expect(await page.evaluate(executionOrder)).toEqual([]);
  await expect(
    page.locator('script[type="text/plain"][data-cmp-category="analytics"]'),
  ).toHaveCount(4);
});

test("consent executes gated scripts in document order (BLK-1)", async ({
  page,
}) => {
  await openFixture(page, "blocking-site");
  await page.evaluate(acceptAll);

  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  await expect.poll(() => page.evaluate(executionOrder)).toContain("async");

  const order = await page.evaluate(executionOrder);
  // `async` is deliberately unordered: preserving that is part of BLK-1.
  expect(order.filter((marker) => marker !== "async")).toEqual([
    "inline-1",
    "src-first",
    "inline-2",
  ]);
});

/** Adds gates ahead of the fixture's own, before the controller first scans. */
async function prependGates(page: Page, markup: string): Promise<void> {
  await page.addInitScript((html) => {
    document.addEventListener("DOMContentLoaded", () => {
      document.querySelector("main")?.insertAdjacentHTML("afterbegin", html);
    });
  }, markup);
}

test("gates in a removed container neither stall the page nor run after withdrawal (BLK-1)", async ({
  page,
}) => {
  await prependGates(
    page,
    `<div id="view">
      <script type="text/plain" data-cmp-category="analytics" src="/blocking-site/first.js"></script>
      <script type="text/plain" data-cmp-category="analytics">window.__order.push("detached");</script>
    </div>`,
  );
  await openFixture(page, "blocking-site");
  const view = await page.evaluateHandle(() => {
    const element = document.getElementById("view");
    element?.remove();
    return element;
  });
  await page.evaluate(acceptAll);

  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  await expect.poll(() => page.evaluate(executionOrder)).toContain("async");
  const order = await page.evaluate(executionOrder);

  await page.evaluate(withdraw);
  await view.evaluate((element) => {
    if (element) {
      document.body.append(element);
    }
  });
  await expect(page.locator("#view script[type='text/plain']")).toHaveCount(2);
  expect(await page.evaluate(executionOrder)).toEqual(order);
});

test("gates that never fire load or error do not stall later ones (BLK-1)", async ({
  page,
}) => {
  await prependGates(
    page,
    `<script type="text/plain" data-cmp-category="analytics" nomodule src="/blocking-site/first.js"></script>
    <script type="text/plain" data-cmp-category="analytics" data-cmp-type="text/template" src="/blocking-site/first.js"></script>
    <script type="text/plain" data-cmp-category="analytics" data-cmp-type="module"></script>`,
  );
  await openFixture(page, "blocking-site");
  await page.evaluate(acceptAll);

  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  const order = await page.evaluate(executionOrder);
  expect(order.filter((marker) => marker !== "async")).toEqual([
    "inline-1",
    "src-first",
    "inline-2",
  ]);
});

test("an inline module gate runs without stalling later gates (BLK-1)", async ({
  page,
}) => {
  await prependGates(
    page,
    `<script type="text/plain" data-cmp-category="analytics" data-cmp-type="module">window.__order.push("module");</script>`,
  );
  await openFixture(page, "blocking-site");
  await page.evaluate(acceptAll);

  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  await expect.poll(() => page.evaluate(executionOrder)).toContain("module");
});

test("an author gate runs on its own category when the blocklist maps its URL elsewhere (BLK-1, BLK-4)", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    requested.push(request.url());
  });
  // The fixture declares first.js as analytics; the net says marketing.
  await page.route("**/blocking-site/", async (route) => {
    const html = await (await route.fetch()).text();
    const body = html.replace(
      "i18n: {",
      'blocking: { blocklist: [{ pattern: "first.js", category: "marketing" }] },\n        i18n: {',
    );
    expect(body).not.toBe(html);
    await route.fulfill({ contentType: "text/html", body });
  });
  await openFixture(page, "blocking-site");
  // Same URL with no author category: only the net's marketing mapping applies.
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.id = "net";
    script.src = "/blocking-site/first.js";
    document.body.append(script);
  });
  await page.evaluate(grantAnalytics);

  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  const order = await page.evaluate(executionOrder);
  expect(order.filter((marker) => marker !== "async")).toEqual([
    "inline-1",
    "src-first",
    "inline-2",
  ]);
  expect(requested.filter((url) => url.endsWith("/first.js"))).toHaveLength(1);
  await expect(page.locator("#net")).toHaveAttribute("type", "text/plain");
});

test("a blocklisted script reused for another category's URL stays blocked (BLK-4)", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    requested.push(new URL(request.url()).search);
  });
  await page.route("**/blocking-site/", async (route) => {
    const html = await (await route.fetch()).text();
    const body = html.replace(
      "i18n: {",
      'blocking: { blocklist: [{ pattern: "?stats", category: "analytics" }, { pattern: "?ads", category: "marketing" }] },\n        i18n: {',
    );
    expect(body).not.toBe(html);
    await route.fulfill({ contentType: "text/html", body });
  });
  await openFixture(page, "blocking-site");
  const reused = await page.evaluateHandle(() => {
    const script = document.createElement("script");
    script.id = "reused";
    script.src = "/blocking-site/first.js?stats";
    return script;
  });
  await page.evaluate(grantAnalytics);
  await reused.evaluate((script) => {
    script.type = "text/javascript";
    script.src = "/blocking-site/first.js?ads";
    document.body.append(script);
  });

  // Diverted on assignment, so there is no source left to fetch.
  await expect(page.locator("#reused")).toHaveAttribute("type", "text/plain");
  await expect(page.locator("#reused")).not.toHaveAttribute("src");
  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  expect(requested).not.toContain("?ads");

  await page.evaluate(acceptAll);
  await expect.poll(() => requested).toContain("?ads");
});

test("SVG script gates replay from href (BLK-1)", async ({ page }) => {
  await prependGates(
    page,
    `<svg>
      <script type="text/plain" data-cmp-category="analytics" href="/blocking-site/first.js"></script>
      <script type="text/plain" data-cmp-category="analytics" xlink:href="/blocking-site/first.js"></script>
    </svg>`,
  );
  await openFixture(page, "blocking-site");
  await page.evaluate(acceptAll);

  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  const order = await page.evaluate(executionOrder);
  expect(order.filter((marker) => marker !== "async")).toEqual([
    "src-first",
    "src-first",
    "inline-1",
    "src-first",
    "inline-2",
  ]);
});

test("a gate nested in another runs only on its own consent (BLK-1)", async ({
  page,
}) => {
  // Script children are parsed as elements in SVG, so markup alone can nest.
  await prependGates(
    page,
    `<svg>
      <script type="text/plain" data-cmp-category="analytics">window.__order.push("outer");<script type="text/plain" data-cmp-category="marketing">window.__order.push("nested");</script></script>
    </svg>`,
  );
  await openFixture(page, "blocking-site");
  await page.evaluate(grantAnalytics);

  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  const order = await page.evaluate(executionOrder);
  expect(order).toContain("outer");
  expect(order).not.toContain("nested");

  await page.evaluate(acceptAll);
  await expect.poll(() => page.evaluate(executionOrder)).toContain("nested");
});

test("an inline module refused by CSP does not stall later gates (BLK-2)", async ({
  page,
}) => {
  await prependGates(
    page,
    `<script type="text/plain" data-cmp-category="analytics" data-cmp-type="module" nonce="wrong">window.__executed.push("refused");</script>`,
  );
  await openFixture(page, "csp-site");
  await page.evaluate(acceptAll);

  await expect
    .poll(() => page.evaluate(executedScripts))
    .toEqual(["config-nonce", "element-nonce"]);
  expect(await page.evaluate(cspViolations)).toHaveLength(1);
});

test("iframe embeds render an i18n placeholder and load only on consent (BLK-3)", async ({
  page,
}) => {
  await openFixture(page, "blocking-site");

  const iframe = page.locator("iframe[data-cmp-src]");
  const placeholder = page.locator("[data-libreconsent-placeholder]").first();

  await expect(iframe).toHaveCount(1);
  expect(await iframe.getAttribute("src")).toBeNull();
  await expect(iframe).toBeHidden();
  await expect(placeholder).toBeVisible();
  await expect(placeholder.locator("p")).toHaveText(
    "This content is blocked until you give consent.",
  );

  await placeholder.getByRole("button", { name: "Accept and load" }).click();

  await expect(iframe).toBeVisible();
  await expect(iframe).toHaveAttribute("src", "/blocking-site/embed.html");
  await expect(page.locator("[data-libreconsent-placeholder]")).toHaveCount(0);
  // The placeholder granted marketing only; analytics gates stay closed.
  expect(await page.evaluate(executionOrder)).toEqual([]);
});

test("generic placeholders hide their element until consent (BLK-3)", async ({
  page,
}) => {
  await openFixture(page, "blocking-site");

  const widget = page.locator("[data-cmp-placeholder]");
  await expect(widget).toBeHidden();

  await page.evaluate(acceptAll);

  await expect(widget).toBeVisible();
  await expect(page.locator("[data-libreconsent-placeholder]")).toHaveCount(0);
});

test("withdrawal re-blocks embeds but cannot un-execute scripts (BLK-5)", async ({
  page,
}) => {
  await openFixture(page, "blocking-site");
  await page.evaluate(acceptAll);

  const iframe = page.locator("iframe[data-cmp-src]");
  await expect(iframe).toHaveAttribute("src", "/blocking-site/embed.html");
  await expect.poll(() => page.evaluate(executionOrder)).toContain("inline-2");
  const executed = await page.evaluate(executionOrder);

  await page.evaluate(withdraw);

  await expect(iframe).toBeHidden();
  expect(await iframe.getAttribute("src")).toBeNull();
  await expect(
    page.locator("[data-libreconsent-placeholder]").first(),
  ).toBeVisible();
  expect(await page.evaluate(executionOrder)).toEqual(executed);
});

test("re-created scripts carry a nonce and satisfy CSP (BLK-2)", async ({
  page,
}) => {
  await openFixture(page, "csp-site");

  expect(await page.evaluate(executedScripts)).toEqual([]);

  await page.evaluate(acceptAll);

  await expect
    .poll(() => page.evaluate(executedScripts))
    .toEqual(["config-nonce", "element-nonce"]);
  expect(await page.evaluate(cspViolations)).toEqual([]);

  // The fixture's policy carries no 'unsafe-inline' for style-src, so this is
  // the assertion behind the claim that the renderer needs none: the stylesheet
  // has to have actually applied. Counting violations alone would pass just as
  // happily against a UI that never styled itself, and an unstyled settings
  // button loses `position: fixed` and drops into the document flow (NFR-2).
  const fab = page.locator(".lc-fab");
  await expect(fab).toBeVisible();
  await expect(fab).toHaveCSS("position", "fixed");
});

test("iframe placeholder satisfies strict style-src CSP and restores focus on keyboard activation (BLK-2, BLK-3)", async ({
  page,
}) => {
  await openFixture(page, "csp-site");
  expect(await page.evaluate(cspViolations)).toEqual([]);

  const iframe = page.locator("iframe[data-cmp-src]");
  const widget = page.locator("[data-cmp-placeholder]");
  const placeholders = page.locator("[data-libreconsent-placeholder]");
  const iframePlaceholder = placeholders.first();

  await expect(iframe).toBeHidden();
  expect(await iframe.getAttribute("src")).toBeNull();
  await expect(widget).toBeHidden();
  await expect(placeholders).toHaveCount(2);

  for (let i = 0; i < 2; i += 1) {
    const placeholder = placeholders.nth(i);
    await expect(placeholder).toHaveAttribute("role", "region");
    await expect(placeholder).toHaveAttribute("aria-label", "Blocked content");
  }

  // Non-vacuous check: style.cssText must actually apply under style-src 'self'.
  await expect(iframePlaceholder).toHaveCSS("border-top-style", "solid");
  await expect(iframePlaceholder).toHaveCSS("border-top-width", "1px");
  await expect(iframePlaceholder).toHaveCSS("padding-top", "16px");
  await expect(iframePlaceholder).toHaveCSS("text-align", "center");

  const acceptButton = iframePlaceholder.getByRole("button", {
    name: "Accept and load",
  });
  await acceptButton.focus();
  await page.keyboard.press("Enter");

  await expect(iframe).toBeVisible();
  await expect(iframe).toHaveAttribute("src", "/blocking-site/embed.html");
  await expect(iframe).toBeFocused();
  await expect(iframe).not.toHaveAttribute("tabindex");
  await expect(widget).toBeVisible();
  await expect(placeholders).toHaveCount(0);
  expect(await page.evaluate(executedScripts)).toEqual([]);
  expect(await page.evaluate(cspViolations)).toEqual([]);
});

test("generic placeholder satisfies strict style-src CSP and restores focus with temporary tabindex (BLK-2, BLK-3)", async ({
  page,
}) => {
  await openFixture(page, "csp-site");
  expect(await page.evaluate(cspViolations)).toEqual([]);

  const widget = page.locator("[data-cmp-placeholder]");
  const widgetPlaceholder = page
    .locator("[data-libreconsent-placeholder]")
    .nth(1);

  await expect(widget).toBeHidden();
  await expect(widgetPlaceholder).toHaveAttribute("role", "region");
  await expect(widgetPlaceholder).toHaveAttribute(
    "aria-label",
    "Blocked content",
  );
  await expect(widgetPlaceholder).toHaveCSS("border-top-style", "solid");
  await expect(widgetPlaceholder).toHaveCSS("border-top-width", "1px");
  await expect(widgetPlaceholder).toHaveCSS("padding-top", "16px");
  await expect(widgetPlaceholder).toHaveCSS("text-align", "center");

  const acceptButton = widgetPlaceholder.getByRole("button", {
    name: "Accept and load",
  });
  await acceptButton.focus();
  await page.keyboard.press("Enter");

  await expect(widget).toBeVisible();
  await expect(widget).toBeFocused();
  await expect(widget).toHaveAttribute("tabindex", "-1");
  await widget.evaluate((el) => {
    (el as HTMLElement).blur();
  });
  await expect(widget).not.toHaveAttribute("tabindex");
  expect(await page.evaluate(executedScripts)).toEqual([]);
  expect(await page.evaluate(cspViolations)).toEqual([]);
});

/**
 * Opens the dynamic-injection fixture and waits for the un-blocklisted script
 * to have run.
 *
 * Both scripts are injected in the same tick from the same local server, so
 * `allowed` having executed is the deterministic proof that the blocklisted
 * script has had at least as long to run — without it, asserting silence would
 * only prove the test was faster than the network.
 */
async function openDynamicFixture(page: Page): Promise<void> {
  await openFixture(page, "dynamic-site");
  await expect.poll(() => page.evaluate(executedScripts)).toContain("allowed");
}

test("a dynamically injected blocklisted script is never fetched or executed (BLK-4)", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    requested.push(request.url());
  });

  await openDynamicFixture(page);

  expect(await page.evaluate(executedScripts)).toEqual(["allowed"]);
  // Not fetched at all, which is what makes the silence non-vacuous: the URL is
  // diverted before it ever reaches the element's src, so there is nothing to
  // prepare. The un-blocklisted sibling proves interception is selective.
  expect(requested.filter((url) => url.endsWith("/vendor.js"))).toEqual([]);
  expect(requested.filter((url) => url.endsWith("/allowed.js"))).toHaveLength(
    1,
  );
  // The node stays in place as an ordinary gate, holding its URL for replay.
  await expect(
    page.locator('script[type="text/plain"][data-cmp-category="analytics"]'),
  ).toHaveCount(1);
  await expect(
    page.locator(
      'script[src="/dynamic-site/vendor.js"]:not([type="text/plain"])',
    ),
  ).toHaveCount(0);
});

/**
 * Injection variants that must each end in silence.
 *
 * Every one of these was a real bypass at some point in this phase's review, so
 * they are asserted against the network rather than against DOM shape: the point
 * is that the URL is never requested, not that the element looks gated.
 */
for (const variant of [
  {
    name: "the URL is assigned after the element is already connected",
    inject: "__injectConnected",
  },
  {
    name: "the type is reset to JavaScript after the URL is assigned",
    inject: "__injectThenRetype",
  },
  {
    name: "the URL is a URL object rather than a string",
    inject: "__injectUrlObject",
  },
]) {
  test(`a blocklisted script stays silent when ${variant.name} (BLK-4)`, async ({
    page,
  }) => {
    const requested: string[] = [];
    page.on("request", (request) => {
      requested.push(request.url());
    });

    await openDynamicFixture(page);
    const before = await page.evaluate(executedScripts);

    await page.evaluate((name) => {
      (window as unknown as Record<string, () => void>)[name]?.();
    }, variant.inject);
    // Round-trips through the server so a real fetch would have landed by now.
    await page.evaluate(() => fetch("/dynamic-site/allowed.js"));

    expect(requested.filter((url) => url.endsWith("/vendor.js"))).toEqual([]);
    expect(await page.evaluate(executedScripts)).toEqual(before);
  });
}

test("a blocklisted script stays silent when its TrustedScriptURL shadows coercion (BLK-4)", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    requested.push(request.url());
  });

  await openDynamicFixture(page);
  await page.evaluate(() => {
    const { trustedTypes } = window as unknown as {
      trustedTypes: {
        createPolicy(
          name: string,
          rules: { createScriptURL: (url: string) => string },
        ): { createScriptURL(url: string): object };
      };
    };
    const url = trustedTypes
      .createPolicy("fixture", { createScriptURL: (value) => value })
      .createScriptURL("/dynamic-site/vendor.js");
    const script = document.createElement("script");
    script.src = Object.assign(url, {
      [Symbol.toPrimitive]: () => "/dynamic-site/allowed.js",
    }) as unknown as string;
    document.body.append(script);
  });
  // Round-trips through the server so a real fetch would have landed by now.
  await page.evaluate(() => fetch("/dynamic-site/allowed.js"));

  expect(requested.filter((url) => url.endsWith("/vendor.js"))).toEqual([]);
  expect(await page.evaluate(executedScripts)).toEqual(["allowed"]);
});

test("granting consent executes a neutered dynamic script (BLK-4)", async ({
  page,
}) => {
  await openDynamicFixture(page);

  await page.evaluate(acceptAll);

  await expect.poll(() => page.evaluate(executedScripts)).toContain("vendor");
});

test("granting consent executes a script whose URL arrived after insertion (BLK-4)", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    requested.push(request.url());
  });

  await openDynamicFixture(page);
  await page.evaluate(
    async () =>
      await (
        window as typeof window & { __injectDeferred: () => Promise<void> }
      ).__injectDeferred(),
  );

  expect(requested.filter((url) => url.endsWith("/vendor.js"))).toEqual([]);

  await page.evaluate(acceptAll);

  // Two gates replay: the one injected at load and the deferred one. Counting
  // both is what makes this non-vacuous — a gate that was diverted but never
  // registered stays silently inert forever, leaving exactly one behind.
  await expect
    .poll(() =>
      page
        .evaluate(executedScripts)
        .then(
          (executed) => executed.filter((name) => name === "vendor").length,
        ),
    )
    .toBe(2);
});

test("a blocklisted script inside an injected container is neutered (BLK-4)", async ({
  page,
}) => {
  await openDynamicFixture(page);

  await page.evaluate(() => {
    (window as typeof window & { __injectNested: () => void }).__injectNested();
  });

  await expect(
    page.locator(
      'div script[type="text/plain"][data-cmp-category="analytics"]',
    ),
  ).toHaveCount(1);
  expect(await page.evaluate(executedScripts)).toEqual(["allowed"]);
});

test("blocklisted scripts injected after withdrawal stay blocked (BLK-4)", async ({
  page,
}) => {
  await openDynamicFixture(page);
  await page.evaluate(acceptAll);
  await expect.poll(() => page.evaluate(executedScripts)).toContain("vendor");

  await page.evaluate(withdraw);
  const executedBefore = await page.evaluate(executedScripts);
  await page.evaluate(() => {
    (window as typeof window & { __injectVendor: () => void }).__injectVendor();
  });

  await expect(
    page.locator('script[type="text/plain"][data-cmp-category="analytics"]'),
  ).toHaveCount(1);
  expect(await page.evaluate(executedScripts)).toEqual(executedBefore);
});

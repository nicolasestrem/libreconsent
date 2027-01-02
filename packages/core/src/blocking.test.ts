// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, test, vi } from "vitest";
import { BlockingController } from "./blocking";
import { normalizeConfig } from "./config";
import {
  type BlockingConfig,
  type CmpConfig,
  type ConsentApi,
  ConsentError,
  type ConsentState,
  en,
  fr,
  init,
  type NormalizedCmpConfig,
  type ReadyEvent,
} from "./index";

/**
 * jsdom evaluates the re-created inline scripts, but in the vm global backing
 * the document rather than the test's global, so their side effects are not
 * observable from here. These tests therefore assert the DOM shape the
 * controller produces — replacement identity, position, and attributes — while
 * the Playwright suite (spec §11.3) proves the scripts really run in order.
 * Every inline body below is a plain assignment so evaluation cannot throw.
 */

const dictionary = {
  "category.analytics.label": "Analytics",
  "category.analytics.description": "Analytics description",
  "category.marketing.label": "Marketing",
  "category.marketing.description": "Marketing description",
  "service.ga.label": "Google Analytics",
  "service.amp.label": "Amplitude",
  "service.ads.label": "Advertising",
};

function baseConfig(overrides: Partial<CmpConfig> = {}): CmpConfig {
  return {
    categories: [
      {
        id: "analytics",
        label: "category.analytics.label",
        description: "category.analytics.description",
        services: [
          { id: "ga", label: "service.ga.label" },
          { id: "amp", label: "service.amp.label" },
        ],
      },
      {
        id: "marketing",
        label: "category.marketing.label",
        description: "category.marketing.description",
        services: [{ id: "ads", label: "service.ads.label" }],
      },
    ],
    i18n: {
      default: "en",
      translations: { en: dictionary },
    },
    ...overrides,
  };
}

const activeApis = new Set<ConsentApi>();
const activeControllers = new Set<BlockingController>();

function start(config: CmpConfig): ConsentApi {
  const api = init(config);
  activeApis.add(api);
  return api;
}

function waitForReady(api: ConsentApi): Promise<ReadyEvent> {
  return new Promise((resolve) => {
    api.on("ready", resolve);
  });
}

function expectConsentError(
  operation: () => unknown,
  code: "INVALID_CONFIG" | "INVALID_SELECTION",
  path: string,
): void {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(ConsentError);
    expect(error).toMatchObject({ code, path });
    expect((error as Error).message).toContain(path);
    return;
  }
  throw new Error(`Expected ${code} at ${path}`);
}

function setDocumentCookie(value: string): void {
  // biome-ignore lint/suspicious/noDocumentCookie: the storage contract under test is cookie-based
  document.cookie = value;
}

function clearAllCookies(): void {
  for (const cookie of document.cookie.split(";")) {
    const separator = cookie.indexOf("=");
    const name = (
      separator === -1 ? cookie : cookie.slice(0, separator)
    ).trim();
    if (name) {
      setDocumentCookie(
        `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
      );
    }
  }
}

/**
 * Advances the controller's internal unblock chain.
 *
 * Each step costs two microtask ticks: one for the `.then` that starts the
 * round, one for every `await` resumption. jsdom never fetches a `src` script,
 * so the chain parks on the replacement's `load` listener and no number of
 * microtasks can flush past it — flushing generously stays precise.
 */
async function flushChain(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`Expected #${id} in the document`);
  }
  return element;
}

function script(id: string): HTMLScriptElement {
  const element = byId(id);
  if (!(element instanceof HTMLScriptElement)) {
    throw new Error(`Expected #${id} to be a script`);
  }
  return element;
}

/** A gate is still closed while it carries the neutralizing `text/plain` type. */
function stillGated(id: string): boolean {
  return byId(id).getAttribute("type") === "text/plain";
}

function placeholderBefore(id: string): HTMLElement {
  const placeholder = byId(id).previousElementSibling;
  if (!(placeholder instanceof HTMLElement)) {
    throw new Error(`Expected a placeholder before #${id}`);
  }
  expect(placeholder.hasAttribute("data-libreconsent-placeholder")).toBe(true);
  return placeholder;
}

function noticeText(placeholder: HTMLElement): string | null {
  return placeholder.querySelector("p")?.textContent ?? null;
}

function acceptButton(placeholder: HTMLElement): HTMLButtonElement {
  const button = placeholder.querySelector("button");
  if (button === null) {
    throw new Error("Expected an accept button in the placeholder");
  }
  return button;
}

function decision(categories: Record<string, boolean>): ConsentState {
  const timestamp = "2026-07-26T10:00:00.000Z";
  return {
    consentId: "9d235664-2d3d-4db5-8117-36c0ac57e920",
    createdAt: timestamp,
    updatedAt: timestamp,
    revision: 1,
    categories,
    services: {},
  };
}

/**
 * Minimal `ConsentApi` stand-in for the two cases `init()` cannot express:
 * injecting the reload function, and controlling DOM readiness without a second
 * controller scanning the same document.
 */
function harness(overrides: Partial<CmpConfig> = {}): {
  api: ConsentApi;
  config: NormalizedCmpConfig;
  emit: (state: ConsentState) => void;
} {
  const config = normalizeConfig(baseConfig(overrides));
  const listeners = new Set<(state: ConsentState) => void>();
  let current: ConsentState | null = null;
  const api: ConsentApi = {
    getConsent: () => current,
    acceptAll: () => undefined,
    rejectAll: () => undefined,
    setConsent: () => undefined,
    withdraw: () => undefined,
    showPreferences: () => undefined,
    hide: () => undefined,
    showOptOut: () => undefined,
    registerRenderer: () => () => undefined,
    on: (event, callback) => {
      const listener = callback as unknown as (state: ConsentState) => void;
      if (event === "consent" || event === "change") {
        listeners.add(listener);
      }
      return () => {
        listeners.delete(listener);
      };
    },
    off: () => undefined,
    getConfig: () => config,
    reset: () => undefined,
  };
  return {
    api,
    config,
    emit: (state) => {
      current = state;
      for (const listener of [...listeners]) {
        listener(state);
      }
    },
  };
}

function controllerFor(
  built: { api: ConsentApi; config: NormalizedCmpConfig },
  reload: () => void,
): BlockingController {
  const controller = new BlockingController(built.api, built.config, reload);
  activeControllers.add(controller);
  return controller;
}

afterEach(() => {
  for (const api of activeApis) {
    api.reset();
  }
  activeApis.clear();
  for (const controller of activeControllers) {
    controller.dispose();
  }
  activeControllers.clear();
  // Drops the own property the readiness test shadows the prototype getter
  // with. A no-op for every other test.
  Reflect.deleteProperty(document, "readyState");
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
  clearAllCookies();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("blocking configuration (BLK-1, BLK-2, BLK-5)", () => {
  test.each([
    { name: "an empty nonce", blocking: { nonce: "" }, path: "blocking.nonce" },
    {
      name: "a non-boolean reloadOnWithdraw",
      blocking: { reloadOnWithdraw: "yes" },
      path: "blocking.reloadOnWithdraw",
    },
    { name: "an array", blocking: [], path: "blocking" },
    { name: "a string", blocking: "on", path: "blocking" },
    {
      name: "a non-array blocklist",
      blocking: { blocklist: {} },
      path: "blocking.blocklist",
    },
    {
      name: "a blocklist entry that is not a record",
      blocking: { blocklist: ["vendor.js"] },
      path: "blocking.blocklist[0]",
    },
    {
      name: "a blocklist entry with an empty pattern",
      blocking: { blocklist: [{ pattern: "  ", category: "analytics" }] },
      path: "blocking.blocklist[0].pattern",
    },
    {
      name: "a blocklist entry with no category",
      blocking: { blocklist: [{ pattern: "vendor.js" }] },
      path: "blocking.blocklist[0].category",
    },
    {
      name: "a blocklist entry with an empty service",
      blocking: {
        blocklist: [
          { pattern: "vendor.js", category: "analytics", service: "" },
        ],
      },
      path: "blocking.blocklist[0].service",
    },
  ])("throws a typed synchronous error for $name", ({ blocking, path }) => {
    expectConsentError(
      () =>
        start(baseConfig({ blocking: blocking as unknown as BlockingConfig })),
      "INVALID_CONFIG",
      path,
    );
  });

  test("normalizes blocking defaults and freezes them", async () => {
    const api = start(baseConfig());
    await waitForReady(api);

    const { blocking } = api.getConfig();
    expect(blocking).toEqual({ reloadOnWithdraw: false, blocklist: [] });
    expect("nonce" in blocking).toBe(false);
    expect(Object.isFrozen(blocking)).toBe(true);
    expect(() => {
      (blocking as { reloadOnWithdraw: boolean }).reloadOnWithdraw = true;
    }).toThrow(TypeError);
  });

  test("keeps blocking part of singleton compatibility", async () => {
    const first = start(baseConfig({ blocking: { nonce: "shared-nonce" } }));
    await waitForReady(first);

    expect(start(baseConfig({ blocking: { nonce: "shared-nonce" } }))).toBe(
      first,
    );
    expectConsentError(
      () => start(baseConfig({ blocking: { nonce: "other-nonce" } })),
      "INVALID_CONFIG",
      "config",
    );
  });
});

describe("gated script execution (BLK-1)", () => {
  test("leaves gated scripts inert and writes nothing before a decision", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="inline">window.inlineRan = true;</script>
      <script type="text/plain" data-cmp-category="marketing" id="remote" src="/tracker.js"></script>
    `;
    const cookieSetter = vi.spyOn(document, "cookie", "set");
    const mirrorSetter = vi.spyOn(window.localStorage, "setItem");
    const api = start(baseConfig());

    await waitForReady(api);
    await flushChain();

    expect(stillGated("inline")).toBe(true);
    expect(stillGated("remote")).toBe(true);
    expect(byId("inline").textContent).toBe("window.inlineRan = true;");
    expect(byId("remote").parentElement).toBe(document.body);
    expect(api.getConsent()).toBeNull();
    expect(cookieSetter).not.toHaveBeenCalled();
    expect(mirrorSetter).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain("libreconsent=");
    expect(window.localStorage.getItem("libreconsent")).toBeNull();
  });

  test("re-creates gated scripts for a granted category only", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="granted">window.grantedRan = true;</script>
      <script type="text/plain" data-cmp-category="unconfigured" id="denied">window.deniedRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(stillGated("granted")).toBe(false);
    expect(script("granted").getAttribute("type")).toBeNull();
    expect(script("granted").textContent).toBe("window.grantedRan = true;");
    expect(script("granted").parentElement).toBe(document.body);
    expect(stillGated("denied")).toBe(true);
  });

  test("leaves a gate whose data-cmp-src is not http(s) blocked without stalling later gates", async () => {
    // The diverted URL is DOM text: whatever sits in the attribute when the
    // grant lands. Restoring it must never hand a script-executing scheme
    // (`javascript:`, `data:`) to the replacement's src, so a tampered gate
    // fails closed without inserting an empty tag or stalling later gates.
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="hijacked" data-cmp-src="javascript:alert(1)"></script>
      <script type="text/plain" data-cmp-category="analytics" id="after">window.afterRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(stillGated("hijacked")).toBe(true);
    expect(script("hijacked").hasAttribute("src")).toBe(false);
    expect(script("hijacked").getAttribute("data-cmp-src")).toBe(
      "javascript:alert(1)",
    );
    expect(script("hijacked").textContent).toBe("");
    expect(stillGated("after")).toBe(false);
  });

  test("leaves a gate whose own src is not http(s) blocked without stalling later gates", async () => {
    // A gate's own `src` is DOM text exactly like `data-cmp-src`. Copying the
    // author's attributes onto the replacement must not carry a
    // script-executing scheme (`data:`) through, so the inert original stays
    // untouched without stalling later gates.
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="data-src" src="data:text/javascript,window.pwned=1"></script>
      <script type="text/plain" data-cmp-category="analytics" id="after">window.afterRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(stillGated("data-src")).toBe(true);
    expect(script("data-src").getAttribute("type")).toBe("text/plain");
    expect(stillGated("after")).toBe(false);
  });

  test.each([
    {
      name: "empty src with inline body",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="bad" src="">window.pwned=1;</script>',
    },
    {
      name: "whitespace src with inline body",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="bad" src="   ">window.pwned=1;</script>',
    },
    {
      name: "vbscript src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="bad" src="vbscript:msgbox(1)"></script>',
    },
    {
      name: "blob data-cmp-src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="bad" data-cmp-src="blob:https://example.test/id"></script>',
    },
    {
      name: "rejected data-cmp-src with inline body",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="bad" data-cmp-src="javascript:alert(1)">window.pwned=1;</script>',
    },
    {
      name: "rejected async src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="bad" src="javascript:alert(1)" async></script>',
    },
    {
      name: "rejected module data-cmp-src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" data-cmp-type="module" id="bad" data-cmp-src="data:text/javascript,1"></script>',
    },
    {
      name: "valid src with rejected data-cmp-src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="bad" src="https://ok.test/a.js" data-cmp-src="javascript:alert(1)"></script>',
    },
  ])(
    "fails closed on $name without stalling trailing gates",
    async ({ markup }) => {
      document.body.innerHTML = `
        ${markup}
        <script type="text/plain" data-cmp-category="analytics" id="after">window.afterRan = true;</script>
      `;
      const api = start(baseConfig());
      await waitForReady(api);

      api.acceptAll();
      await flushChain();

      expect(stillGated("bad")).toBe(true);
      expect(stillGated("after")).toBe(false);
    },
  );

  test("does not trigger reloadOnWithdraw for a script rejected by restorableSource", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="bad" data-cmp-src="javascript:alert(1)"></script>
    `;
    const reload = vi.fn();
    const built = harness({ blocking: { reloadOnWithdraw: true } });
    controllerFor(built, reload);

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();
    built.emit(decision({ necessary: true, analytics: false }));
    await flushChain();

    expect(stillGated("bad")).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  test.each([
    {
      name: "protocol-relative src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="ok" src="//cdn.test/a.js"></script>',
      expected: "//cdn.test/a.js",
    },
    {
      name: "http src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="ok" src="http://example.test/a.js"></script>',
      expected: "http://example.test/a.js",
    },
    {
      name: "https src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="ok" src="https://example.test/a.js"></script>',
      expected: "https://example.test/a.js",
    },
    {
      name: "rejected src with valid data-cmp-src",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="ok" src="javascript:alert(1)" data-cmp-src="https://ok.test/b.js"></script>',
      expected: "https://ok.test/b.js",
    },
  ])("restores $name verbatim on grant", async ({ markup, expected }) => {
    document.body.innerHTML = markup;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(stillGated("ok")).toBe(false);
    expect(script("ok").getAttribute("src")).toBe(expected);
  });

  test("restores a relative diverted source exactly as the author wrote it", async () => {
    // The http(s) check must not re-serialize the URL: a relative source is
    // restored as the original attribute value and resolves against the
    // document base the same way it would have before it was gated.
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="marketing" id="relative" data-cmp-src="/tracker.js"></script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(stillGated("relative")).toBe(false);
    expect(script("relative").getAttribute("src")).toBe("/tracker.js");
  });

  test.each([
    { name: "href", attributes: 'href="/svg.js"' },
    { name: "xlink:href", attributes: 'xlink:href="/svg.js"' },
    {
      name: "href over xlink:href",
      attributes: 'xlink:href="/old.js" href="/svg.js"',
    },
  ])("replays an SVG script gate from its $name", async ({ attributes }) => {
    // SVG scripts name their source in `href`, and the replacement is an HTML
    // script, which only reads `src`.
    document.body.innerHTML = `
      <svg><script type="text/plain" data-cmp-category="analytics" id="svg" ${attributes}></script></svg>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(stillGated("svg")).toBe(false);
    expect(script("svg").getAttribute("src")).toBe("/svg.js");
  });

  test("fails closed on an SVG script gate whose href is not http(s)", async () => {
    document.body.innerHTML = `
      <svg><script type="text/plain" data-cmp-category="analytics" id="svg" href="data:text/javascript,1"></script></svg>
      <script type="text/plain" data-cmp-category="analytics" id="after">window.afterRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(stillGated("svg")).toBe(true);
    expect(stillGated("after")).toBe(false);
  });

  test("ignores a stray href on an HTML script gate", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="inline" href="/not-a-source.js">window.inlineRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(script("inline").hasAttribute("src")).toBe(false);
    expect(script("inline").textContent).toBe("window.inlineRan = true;");
  });

  test.each([
    { name: "an inline gate", attributes: {} },
    { name: "an empty module gate", attributes: { "data-cmp-type": "module" } },
  ])(
    "replays a gate nested in $name under its own category only",
    async ({ attributes }) => {
      const gate = (id: string, category: string): HTMLScriptElement => {
        const element = document.createElement("script");
        element.id = id;
        element.type = "text/plain";
        element.setAttribute("data-cmp-category", category);
        return element;
      };
      const outer = gate("outer", "analytics");
      for (const [name, value] of Object.entries(attributes)) {
        outer.setAttribute(name, value);
      }
      const inline = Object.keys(attributes).length === 0;
      if (inline) {
        outer.append("window.outerRan = true;");
      }
      const inner = gate("inner", "marketing");
      inner.textContent = "window.innerRan = true;";
      outer.append(inner);
      document.body.append(outer);
      const built = harness();
      controllerFor(built, vi.fn());

      built.emit(decision({ necessary: true, analytics: true }));
      await flushChain();

      // `textContent` would have folded the marketing body into the analytics
      // replacement, running it without its own consent.
      expect(stillGated("outer")).toBe(false);
      expect(script("outer").text).toBe(
        inline ? "window.outerRan = true;" : "",
      );
      expect(byId("inner")).toBe(inner);
      expect(stillGated("inner")).toBe(true);

      built.emit(
        decision({ necessary: true, analytics: true, marketing: true }),
      );
      await flushChain();

      expect(stillGated("inner")).toBe(false);
      expect(script("inner").text).toBe("window.innerRan = true;");
    },
  );

  test("holds document order across an inline, src, inline sequence", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="first">window.firstRan = true;</script>
      <script type="text/plain" data-cmp-category="analytics" id="remote" src="/remote.js"></script>
      <script type="text/plain" data-cmp-category="analytics" id="second">window.secondRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(stillGated("first")).toBe(false);
    expect(stillGated("remote")).toBe(false);
    // The chain is parked on the src replacement's load event, so the trailing
    // inline gate must not have been touched yet.
    expect(stillGated("second")).toBe(true);

    script("remote").dispatchEvent(new Event("load"));
    await flushChain();

    expect(stillGated("second")).toBe(false);
    expect(
      Array.from(document.body.querySelectorAll("script"), (element) =>
        element.getAttribute("id"),
      ),
    ).toEqual(["first", "remote", "second"]);
  });

  test("advances the remaining order when a gated src script fails", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="broken" src="/missing.js"></script>
      <script type="text/plain" data-cmp-category="analytics" id="after">window.afterRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();
    expect(stillGated("broken")).toBe(false);
    expect(stillGated("after")).toBe(true);

    script("broken").dispatchEvent(new Event("error"));
    await flushChain();

    expect(stillGated("after")).toBe(false);
  });

  test("inserts an async gated script without awaiting it", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="async-remote" src="/async.js" async></script>
      <script type="text/plain" data-cmp-category="analytics" id="trailing">window.trailingRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    const asyncScript = script("async-remote");
    expect(asyncScript.getAttribute("type")).toBeNull();
    expect(asyncScript.hasAttribute("async")).toBe(true);
    // jsdom does not implement the `async` IDL property, so an own property
    // exists only where the controller assigned one. Running out of order is
    // what `async` asks for, so the script-inserted force-async flag must be
    // left alone here.
    expect(
      Object.getOwnPropertyDescriptor(asyncScript, "async"),
    ).toBeUndefined();
    // Nothing awaited the async script, so the trailing gate already opened.
    expect(stillGated("trailing")).toBe(false);
  });

  test("clears force-async and preserves defer for an ordered gated script", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="ordered" src="/ordered.js" defer></script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    const ordered = script("ordered");
    expect(ordered.hasAttribute("async")).toBe(false);
    // Reads back the force-async clear that keeps a src/inline mix in document
    // order; jsdom has no `async` IDL property of its own to interfere.
    expect(ordered.async).toBe(false);
    expect(ordered.defer).toBe(true);
    expect(ordered.getAttribute("src")).toBe("/ordered.js");
  });

  test("copies every non-CMP attribute and strips the CMP ones", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" data-cmp-service="ga"
              id="widget" data-widget="chat" data-locale="en-GB"
              src="/widget.js" defer crossorigin="anonymous" referrerpolicy="no-referrer"></script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    const widget = script("widget");
    expect(widget.getAttribute("id")).toBe("widget");
    expect(widget.getAttribute("data-widget")).toBe("chat");
    expect(widget.getAttribute("data-locale")).toBe("en-GB");
    expect(widget.getAttribute("src")).toBe("/widget.js");
    expect(widget.getAttribute("crossorigin")).toBe("anonymous");
    expect(widget.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(widget.defer).toBe(true);
    expect(widget.getAttribute("type")).toBeNull();
    expect(
      Array.from(widget.attributes, (attribute) => attribute.name).filter(
        (name) => name.startsWith("data-cmp-"),
      ),
    ).toEqual([]);
  });

  test("promotes data-cmp-type to the replacement type", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-type="module" data-cmp-category="analytics" id="esm">window.esmRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(script("esm").getAttribute("type")).toBe("module");
    expect(script("esm").type).toBe("module");
  });

  test("runs an inline gate whose text node fails instanceof Text", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="shadowed">window.shadowedRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);
    // A page global, or a node from another realm, makes instanceof unreliable.
    vi.stubGlobal("Text", class Text {});

    api.acceptAll();
    await flushChain();
    vi.unstubAllGlobals();

    expect(stillGated("shadowed")).toBe(false);
    expect(script("shadowed").textContent).toBe("window.shadowedRan = true;");
  });

  test("stops a queued gate that lost consent while the chain was parked", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="slow" src="/slow.js"></script>
      <script type="text/plain" data-cmp-category="analytics" id="queued">window.queuedRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();
    expect(stillGated("slow")).toBe(false);
    expect(stillGated("queued")).toBe(true);

    api.withdraw();
    await flushChain();

    // #queued was queued under the earlier grant and never ran, so releasing
    // the chain must not start it now that consent is gone.
    script("slow").dispatchEvent(new Event("load"));
    await flushChain();
    expect(stillGated("queued")).toBe(true);

    // Skipping a gate must not consume it: a later grant still opens it.
    api.acceptAll();
    await flushChain();

    expect(stillGated("queued")).toBe(false);
  });

  test("keeps unblocking later grants after a failed round", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="doomed">window.doomedRan = true;</script>
      <script type="text/plain" data-cmp-category="marketing" id="later">window.laterRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    const createElement = vi
      .spyOn(document, "createElement")
      .mockImplementationOnce(() => {
        throw new Error("re-creation failed");
      });
    api.setConsent({ services: { ga: true } });
    await flushChain();
    createElement.mockRestore();

    expect(stillGated("doomed")).toBe(true);

    // A rejected chain would silently swallow every later grant on the page.
    api.setConsent({ services: { ads: true } });
    await flushChain();

    expect(stillGated("later")).toBe(false);
    expect(script("later").textContent).toBe("window.laterRan = true;");
  });

  test("skips a gate detached before consent without stalling the rest", async () => {
    // A detached src gate is the case that can hang the chain: replacing a
    // parentless node is a silent no-op, so a replacement that never enters the
    // document would never fire the load event the chain awaits.
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="detached" src="/detached.js"></script>
      <script type="text/plain" data-cmp-category="analytics" id="kept">window.keptRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);
    const detached = byId("detached");
    detached.remove();

    expect(() => api.acceptAll()).not.toThrow();
    await flushChain();

    expect(detached.parentNode).toBeNull();
    expect(detached.getAttribute("type")).toBe("text/plain");
    expect(stillGated("kept")).toBe(false);
  });

  test("skips a gate inside a detached container and keeps it eligible", async () => {
    // The gate still has a parent here, so only its connection to the document
    // tells that a replacement would never load, and would run outside consent
    // if the container came back after a withdrawal.
    document.body.innerHTML = `
      <div id="view">
        <script type="text/plain" data-cmp-category="analytics" id="detached" src="/detached.js"></script>
      </div>
      <script type="text/plain" data-cmp-category="analytics" id="kept">window.keptRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);
    const view = byId("view");
    const detached = script("detached");
    view.remove();

    api.acceptAll();
    await flushChain();

    expect(view.firstElementChild).toBe(detached);
    expect(stillGated("kept")).toBe(false);

    api.withdraw();
    document.body.append(view);
    await flushChain();
    expect(stillGated("detached")).toBe(true);

    api.acceptAll();
    await flushChain();
    expect(stillGated("detached")).toBe(false);
  });

  test("runs the rest of a round after one gate fails, then retries that gate", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="doomed">window.doomedRan = true;</script>
      <script type="text/plain" data-cmp-category="analytics" id="next">window.nextRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    const createElement = vi
      .spyOn(document, "createElement")
      .mockImplementationOnce(() => {
        throw new Error("re-creation failed");
      });
    api.acceptAll();
    await flushChain();
    createElement.mockRestore();

    expect(stillGated("doomed")).toBe(true);
    expect(stillGated("next")).toBe(false);

    api.withdraw();
    api.acceptAll();
    await flushChain();
    expect(stillGated("doomed")).toBe(false);
  });

  test.each([
    {
      name: "a nomodule script",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="silent" nomodule src="/legacy.js"></script>',
    },
    {
      name: "an unrecognized data-cmp-type",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="silent" data-cmp-type="text/template" src="/view.html"></script>',
    },
    {
      name: "an empty inline module",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="silent" data-cmp-type="module"></script>',
    },
    {
      name: "an inline module",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="silent" data-cmp-type="Module">window.silentRan = true;</script>',
    },
  ])(
    "does not wait for $name, which never fires load or error",
    async ({ markup }) => {
      document.body.innerHTML = `
        ${markup}
        <script type="text/plain" data-cmp-category="analytics" id="after">window.afterRan = true;</script>
      `;
      const api = start(baseConfig());
      await waitForReady(api);

      api.acceptAll();
      await flushChain();

      expect(stillGated("silent")).toBe(false);
      expect(stillGated("after")).toBe(false);
    },
  );

  test.each([
    {
      name: "a JavaScript MIME type",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="slow" data-cmp-type=" Text/JavaScript " src="/slow.js"></script>',
    },
    {
      name: "an external module",
      markup:
        '<script type="text/plain" data-cmp-category="analytics" id="slow" data-cmp-type="module" src="/slow.js"></script>',
    },
  ])("still waits for $name to load", async ({ markup }) => {
    document.body.innerHTML = `
      ${markup}
      <script type="text/plain" data-cmp-category="analytics" id="after">window.afterRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();
    expect(stillGated("slow")).toBe(false);
    expect(stillGated("after")).toBe(true);

    script("slow").dispatchEvent(new Event("load"));
    await flushChain();
    expect(stillGated("after")).toBe(false);
  });

  test("stops an in-flight async script chain after reset()", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="marketing" id="s1" src="https://cdn.example/s1.js"></script>
      <script type="text/plain" data-cmp-category="marketing" id="s2">window.__s2AfterReset = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();
    expect(stillGated("s1")).toBe(false);
    expect(stillGated("s2")).toBe(true);

    api.reset();
    script("s1").dispatchEvent(new Event("load"));
    await flushChain();

    expect(stillGated("s2")).toBe(true);
    expect(
      (window as Window & { __s2AfterReset?: boolean }).__s2AfterReset,
    ).toBeUndefined();
  });
});

describe("CSP nonce propagation (BLK-2)", () => {
  test("applies the configured nonce to a script that has none", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="plain">window.plainRan = true;</script>
    `;
    const api = start(baseConfig({ blocking: { nonce: "config-nonce" } }));
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(script("plain").nonce).toBe("config-nonce");
    expect(script("plain").getAttribute("nonce")).toBe("config-nonce");
  });

  test("prefers the element's own nonce over the configured one", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="owned" nonce="element-nonce">window.ownedRan = true;</script>
    `;
    const api = start(baseConfig({ blocking: { nonce: "config-nonce" } }));
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(script("owned").nonce).toBe("element-nonce");
    expect(script("owned").getAttribute("nonce")).toBe("element-nonce");
  });

  test("adds no nonce when neither the element nor the config supplies one", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="bare">window.bareRan = true;</script>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();

    expect(script("bare").hasAttribute("nonce")).toBe(false);
    expect(script("bare").nonce).toBe("");
  });
});

describe("embed placeholders (BLK-3)", () => {
  test("blocks an iframe and renders a localized placeholder before it", async () => {
    document.body.innerHTML = `
      <iframe id="video" data-cmp-src="https://www.youtube-nocookie.com/embed/x" data-cmp-category="analytics" title="Video"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    const iframe = byId("video");
    expect(iframe.hasAttribute("src")).toBe(false);
    expect(iframe.hidden).toBe(true);
    expect(iframe.style.display).toBe("none");

    const placeholder = placeholderBefore("video");
    expect(noticeText(placeholder)).toBe(en["blocked.notice"]);
    const button = acceptButton(placeholder);
    expect(button.type).toBe("button");
    expect(button.textContent).toBe(en["blocked.accept"]);
  });

  test("reveals the iframe and restores the author's display on accept", async () => {
    document.body.innerHTML = `
      <iframe id="video" data-cmp-src="https://www.youtube-nocookie.com/embed/x" data-cmp-category="analytics" style="display: block"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    acceptButton(placeholderBefore("video")).click();

    const iframe = byId("video");
    expect(api.getConsent()?.categories.analytics).toBe(true);
    expect(iframe.getAttribute("src")).toBe(
      "https://www.youtube-nocookie.com/embed/x",
    );
    expect(iframe.hidden).toBe(false);
    expect(iframe.style.display).toBe("block");
    expect(
      document.querySelector("[data-libreconsent-placeholder]"),
    ).toBeNull();
  });

  test("reveals an iframe gate holding a script-executing URL with no src", async () => {
    // The attribute is DOM text. A grant reveals the embed to the user, but
    // the URL it holds is only restored when it resolves to http(s): a
    // `javascript:` (or `data:`) source in a tampered `data-cmp-src` must
    // never execute through the consent gate's own reveal path.
    document.body.innerHTML = `
      <iframe id="video" data-cmp-src="javascript:alert(1)" data-cmp-category="analytics" style="display: block"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    acceptButton(placeholderBefore("video")).click();

    const iframe = byId("video");
    expect(api.getConsent()?.categories.analytics).toBe(true);
    expect(iframe.hasAttribute("src")).toBe(false);
    expect(iframe.hidden).toBe(false);
    expect(iframe.style.display).toBe("block");
  });

  test("gates and reveals a generic data-cmp-placeholder element", async () => {
    document.body.innerHTML = `
      <div id="map" data-cmp-placeholder data-cmp-category="marketing">Map widget</div>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    const map = byId("map");
    expect(map.hidden).toBe(true);
    expect(map.style.display).toBe("none");
    expect(noticeText(placeholderBefore("map"))).toBe(en["blocked.notice"]);

    acceptButton(placeholderBefore("map")).click();

    expect(api.getConsent()?.categories.marketing).toBe(true);
    expect(map.hidden).toBe(false);
    expect(map.style.display).toBe("");
    expect(
      document.querySelector("[data-libreconsent-placeholder]"),
    ).toBeNull();
  });

  test("keeps a generic gate's own src across a block and reveal cycle", async () => {
    document.body.innerHTML = `
      <img id="pixel" data-cmp-placeholder data-cmp-category="marketing" src="/pixel.gif" alt="">
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    // Stripping this src could not prevent the parser's fetch, and losing it
    // would leave the element permanently broken once consent arrives.
    expect(byId("pixel").getAttribute("src")).toBe("/pixel.gif");

    api.acceptAll();
    expect(byId("pixel").hidden).toBe(false);
    expect(byId("pixel").getAttribute("src")).toBe("/pixel.gif");

    api.withdraw();
    expect(byId("pixel").hidden).toBe(true);
    expect(byId("pixel").getAttribute("src")).toBe("/pixel.gif");
  });

  test("opens a service-scoped gate on the service, not its category", async () => {
    document.body.innerHTML = `
      <iframe id="embed" data-cmp-src="https://example.test/embed" data-cmp-category="analytics" data-cmp-service="ga"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    // The category reads granted from `amp` alone, but the gate names `ga`.
    api.setConsent({ services: { amp: true } });
    expect(api.getConsent()?.categories.analytics).toBe(true);
    expect(byId("embed").hasAttribute("src")).toBe(false);

    const setConsent = vi.spyOn(api, "setConsent");
    acceptButton(placeholderBefore("embed")).click();

    expect(setConsent).toHaveBeenCalledWith({ services: { ga: true } });
    expect(api.getConsent()?.services.ga).toBe(true);
    expect(byId("embed").getAttribute("src")).toBe(
      "https://example.test/embed",
    );
  });

  test("renders placeholder prose in the configured locale", async () => {
    document.body.innerHTML = `
      <iframe id="video" data-cmp-src="https://example.test/embed" data-cmp-category="analytics"></iframe>
    `;
    const api = start(
      baseConfig({ i18n: { default: "fr", translations: { fr: dictionary } } }),
    );
    await waitForReady(api);

    const placeholder = placeholderBefore("video");
    expect(noticeText(placeholder)).toBe(fr["blocked.notice"]);
    expect(acceptButton(placeholder).textContent).toBe(fr["blocked.accept"]);
    expect(noticeText(placeholder)).not.toBe(en["blocked.notice"]);
    expect(placeholder.getAttribute("role")).toBe("region");
    expect(placeholder.getAttribute("aria-label")).toBe(fr["blocked.label"]);
  });

  test("exposes role=region and localized aria-label on placeholders (F-13)", async () => {
    document.body.innerHTML = `
      <iframe id="en-video" data-cmp-src="https://example.test/embed" data-cmp-category="analytics"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    const placeholder = placeholderBefore("en-video");
    expect(placeholder.getAttribute("role")).toBe("region");
    expect(placeholder.getAttribute("aria-label")).toBe(en["blocked.label"]);

    api.reset();
    document.body.innerHTML = `
      <iframe id="custom-video" data-cmp-src="https://example.test/embed" data-cmp-category="analytics"></iframe>
    `;
    const customApi = start(
      baseConfig({
        i18n: {
          default: "en",
          translations: {
            en: { ...dictionary, "blocked.label": "Embedded preview" },
          },
        },
      }),
    );
    await waitForReady(customApi);

    expect(placeholderBefore("custom-video").getAttribute("aria-label")).toBe(
      "Embedded preview",
    );
  });

  test("labels placeholders in English when the default locale omits the built-in key", async () => {
    // Dictionaries written before `blocked.label` existed must not surface the
    // raw key to assistive technology after an upgrade.
    document.body.innerHTML = `
      <iframe id="video" data-cmp-src="https://example.test/embed" data-cmp-category="analytics"></iframe>
    `;
    const api = start(
      baseConfig({
        i18n: {
          default: "de",
          translations: {
            de: {
              ...dictionary,
              "category.necessary.label": "Notwendig",
              "category.necessary.description": "Immer aktiv",
              "blocked.notice": "Dieser Inhalt ist blockiert.",
              "blocked.accept": "Akzeptieren und laden",
            },
          },
        },
      }),
    );
    await waitForReady(api);

    const placeholder = placeholderBefore("video");
    expect(placeholder.getAttribute("aria-label")).toBe(en["blocked.label"]);
    expect(noticeText(placeholder)).toBe("Dieser Inhalt ist blockiert.");
  });

  test("restores focus to revealed iframe natively without leaving tabindex (F-13)", async () => {
    document.body.innerHTML = `
      <iframe id="video" data-cmp-src="https://example.test/embed" data-cmp-category="analytics"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    const button = acceptButton(placeholderBefore("video"));
    button.focus();
    button.click();

    const iframe = byId("video");
    expect(document.activeElement).toBe(iframe);
    expect(iframe.hasAttribute("tabindex")).toBe(false);
  });

  test("restores focus to revealed generic div with temporary tabindex=-1 removed on blur (F-13)", async () => {
    document.body.innerHTML = `
      <div id="map" data-cmp-placeholder data-cmp-category="marketing">Map widget</div>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    const button = acceptButton(placeholderBefore("map"));
    button.focus();
    button.click();

    const map = byId("map");
    expect(document.activeElement).toBe(map);
    expect(map.getAttribute("tabindex")).toBe("-1");

    map.dispatchEvent(new FocusEvent("blur"));
    expect(map.hasAttribute("tabindex")).toBe(false);
  });

  test("does not steal focus on acceptAll or focus sibling embeds in the same category (F-13)", async () => {
    document.body.innerHTML = `
      <button id="outside" type="button">Outside</button>
      <iframe id="first" data-cmp-src="https://example.test/1" data-cmp-category="analytics"></iframe>
      <iframe id="second" data-cmp-src="https://example.test/2" data-cmp-category="analytics"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    const outside = byId("outside");
    outside.focus();
    api.acceptAll();
    expect(document.activeElement).toBe(outside);

    api.withdraw();
    const firstButton = acceptButton(placeholderBefore("first"));
    firstButton.focus();
    firstButton.click();

    expect(document.activeElement).toBe(byId("first"));
    expect(document.activeElement).not.toBe(byId("second"));
  });

  test("fails closed for a gate naming an unknown category", async () => {
    document.body.innerHTML = `
      <iframe id="orphan" data-cmp-src="https://example.test/embed" data-cmp-category="not-configured"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();

    expect(byId("orphan").hasAttribute("src")).toBe(false);
    expect(byId("orphan").hidden).toBe(true);

    const button = acceptButton(placeholderBefore("orphan"));
    expect(() => button.click()).not.toThrow();
    expect(byId("orphan").hasAttribute("src")).toBe(false);
    expect(byId("orphan").hidden).toBe(true);
    expect(noticeText(placeholderBefore("orphan"))).toBe(en["blocked.notice"]);
  });
});

describe("withdrawal after execution (BLK-5)", () => {
  test("re-blocks embeds on withdrawal but leaves executed scripts in place", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="tag">window.tagRan = true;</script>
      <iframe id="video" data-cmp-src="https://example.test/embed" data-cmp-category="analytics"></iframe>
    `;
    const api = start(baseConfig());
    await waitForReady(api);

    api.acceptAll();
    await flushChain();
    expect(stillGated("tag")).toBe(false);
    expect(byId("video").getAttribute("src")).toBe(
      "https://example.test/embed",
    );

    api.withdraw();
    await flushChain();

    const executed = script("tag");
    expect(executed.getAttribute("type")).toBeNull();
    expect(executed.parentElement).toBe(document.body);
    expect(executed.textContent).toBe("window.tagRan = true;");

    const iframe = byId("video");
    expect(iframe.hasAttribute("src")).toBe(false);
    expect(iframe.hidden).toBe(true);
    expect(iframe.style.display).toBe("none");
    expect(noticeText(placeholderBefore("video"))).toBe(en["blocked.notice"]);
  });

  test("reloads when an executed script loses consent and the option is on", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="tag">window.tagRan = true;</script>
    `;
    const reload = vi.fn();
    const granted = harness({ blocking: { reloadOnWithdraw: true } });
    controllerFor(granted, reload);

    granted.emit(decision({ necessary: true, analytics: true }));
    await flushChain();
    expect(stillGated("tag")).toBe(false);
    expect(reload).not.toHaveBeenCalled();

    granted.emit(decision({ necessary: true, analytics: false }));

    expect(reload).toHaveBeenCalledOnce();
  });

  test("does not reload when nothing had executed", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="tag">window.tagRan = true;</script>
    `;
    const reload = vi.fn();
    const never = harness({ blocking: { reloadOnWithdraw: true } });
    controllerFor(never, reload);

    never.emit(decision({ necessary: true, analytics: false }));
    await flushChain();
    never.emit(decision({ necessary: true, analytics: false }));

    expect(stillGated("tag")).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  test("does not reload for a queued gate that never ran", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="slow" src="/slow.js"></script>
      <script type="text/plain" data-cmp-category="marketing" id="queued">window.queuedRan = true;</script>
    `;
    const reload = vi.fn();
    const parked = harness({ blocking: { reloadOnWithdraw: true } });
    controllerFor(parked, reload);

    parked.emit(
      decision({ necessary: true, analytics: true, marketing: true }),
    );
    await flushChain();
    // #slow is in the document and running; #queued is still behind it.
    expect(stillGated("slow")).toBe(false);
    expect(stillGated("queued")).toBe(true);

    // Only #queued's category is revoked, so #slow — which really did execute —
    // cannot account for a reload. #queued never entered the document, so there
    // is nothing for a reload to undo.
    parked.emit(
      decision({ necessary: true, analytics: true, marketing: false }),
    );
    expect(reload).not.toHaveBeenCalled();

    script("slow").dispatchEvent(new Event("load"));
    await flushChain();

    expect(stillGated("queued")).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  test("does not reload for a gate detached before the chain reached it", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="doomed">window.doomedRan = true;</script>
    `;
    const reload = vi.fn();
    const detached = harness({ blocking: { reloadOnWithdraw: true } });
    const gate = byId("doomed");
    controllerFor(detached, reload);

    gate.remove();
    detached.emit(decision({ necessary: true, analytics: true }));
    await flushChain();
    expect(gate.parentElement).toBeNull();

    // Nothing was ever inserted, so there are no effects a reload could undo.
    detached.emit(decision({ necessary: true, analytics: false }));

    expect(reload).not.toHaveBeenCalled();
  });

  test("does not reload with the default reloadOnWithdraw", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="tag">window.tagRan = true;</script>
    `;
    const reload = vi.fn();
    const disabled = harness();
    expect(disabled.config.blocking.reloadOnWithdraw).toBe(false);
    controllerFor(disabled, reload);

    disabled.emit(decision({ necessary: true, analytics: true }));
    await flushChain();
    disabled.emit(decision({ necessary: true, analytics: false }));

    expect(stillGated("tag")).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("dynamic injection safety net (BLK-4)", () => {
  const blocklist = [{ pattern: "vendor.js", category: "analytics" }];

  /**
   * Creates a script the way an injected third-party tag does.
   *
   * The URL is assigned after creation, which is the moment the net has to act:
   * the element is marked inert before it can ever be prepared, so no separate
   * insertion step is needed to observe the interception.
   */
  function inject(
    source: string,
    options: { attribute?: boolean; id?: string } = {},
  ): HTMLScriptElement {
    const element = document.createElement("script");
    element.id = options.id ?? "injected";
    if (options.attribute === true) {
      element.setAttribute("src", source);
    } else {
      element.src = source;
    }
    return element;
  }

  function netFor(
    overrides: Partial<CmpConfig> = {},
  ): ReturnType<typeof harness> {
    const built = harness({ blocking: { blocklist }, ...overrides });
    controllerFor(built, vi.fn());
    return built;
  }

  /**
   * Stands in for the Trusted Types API, which jsdom lacks. As in a browser,
   * instances are extensible and the brand check ignores own properties.
   */
  function stubTrustedTypes(): { trusted: (url: string) => object } {
    class TrustedScriptURL {
      readonly #url: string;
      constructor(url: string) {
        this.#url = url;
      }
      toString(): string {
        return this.#url;
      }
      static isScriptURL(value: unknown): boolean {
        return typeof value === "object" && value !== null && #url in value;
      }
    }
    vi.stubGlobal("TrustedScriptURL", TrustedScriptURL);
    vi.stubGlobal("trustedTypes", {
      isScriptURL: TrustedScriptURL.isScriptURL,
    });
    return { trusted: (url) => new TrustedScriptURL(url) };
  }

  test("marks a matching script inert before it can be fetched", () => {
    netFor();

    const injected = inject("https://cdn.test/vendor.js?v=2");

    expect(injected.getAttribute("type")).toBe("text/plain");
    expect(injected.getAttribute("data-cmp-category")).toBe("analytics");
    // The URL is diverted rather than assigned. The element therefore has no
    // source at all, so nothing done to it later — resetting `type`, inserting
    // it, cloning it — can make it fetch. It is preserved for the replay.
    expect(injected.hasAttribute("src")).toBe(false);
    expect(injected.getAttribute("data-cmp-src")).toBe(
      "https://cdn.test/vendor.js?v=2",
    );
  });

  test("keeps the URL diverted when the type is reset afterwards", () => {
    netFor();

    const injected = inject("/vendor.js");
    injected.type = "text/javascript";
    injected.setAttribute("type", "text/javascript");
    document.body.appendChild(injected);

    // The gate stops matching SCRIPT_GATE, so it will never be replayed — but
    // it also has no source, which is the property that actually matters.
    expect(injected.hasAttribute("src")).toBe(false);
  });

  test("preserves the original type so a module is not replayed as a classic script", () => {
    netFor();

    const injected = document.createElement("script");
    injected.type = "module";
    injected.src = "/vendor.js";

    expect(injected.getAttribute("data-cmp-type")).toBe("module");
  });

  test("intercepts a URL assigned through setAttribute", () => {
    netFor();

    expect(inject("/vendor.js", { attribute: true }).getAttribute("type")).toBe(
      "text/plain",
    );
  });

  test("leaves a script whose URL matches no pattern alone", () => {
    netFor();

    const injected = inject("https://cdn.test/allowed.js");

    expect(injected.hasAttribute("data-cmp-category")).toBe(false);
    expect(injected.getAttribute("type")).toBeNull();
  });

  test("leaves a matching script alone while its category is granted", () => {
    const built = netFor();
    built.emit(decision({ necessary: true, analytics: true }));

    expect(inject("/vendor.js").hasAttribute("data-cmp-category")).toBe(false);
  });

  test("intercepts again once consent is withdrawn", () => {
    const built = netFor();
    built.emit(decision({ necessary: true, analytics: true }));
    built.emit(decision({ necessary: true, analytics: false }));

    expect(inject("/vendor.js").getAttribute("type")).toBe("text/plain");
  });

  test("never sees a dynamically injected inline script", () => {
    netFor();

    const inline = document.createElement("script");
    inline.textContent = "window.inlineRan = true;";
    document.body.appendChild(inline);

    // Documents the hard limitation: an inline script executes synchronously on
    // insertion, so no interception point exists. BLK-1 is the guaranteed path.
    expect(inline.hasAttribute("data-cmp-category")).toBe(false);
  });

  test("maps a pattern to a service when one is configured", () => {
    const built = harness({
      blocking: {
        blocklist: [
          { pattern: "vendor.js", category: "analytics", service: "ga" },
        ],
      },
    });
    controllerFor(built, vi.fn());

    const injected = inject("/vendor.js");

    expect(injected.getAttribute("data-cmp-service")).toBe("ga");
  });

  test("executes an intercepted script once its category is granted", async () => {
    const built = netFor();
    document.body.appendChild(inject("/vendor.js", { id: "vendor" }));
    await flushChain();

    expect(stillGated("vendor")).toBe(true);

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("vendor")).toBe(false);
    expect(script("vendor").getAttribute("src")).toBe("/vendor.js");
  });

  test("registers a gate injected inside another gate", async () => {
    const built = netFor();
    const outer = inject("/vendor.js", { id: "outer" });
    const inner = document.createElement("script");
    inner.id = "inner";
    inner.type = "text/plain";
    inner.setAttribute("data-cmp-category", "marketing");
    inner.textContent = "window.innerRan = true;";
    outer.appendChild(inner);
    document.body.appendChild(outer);
    await flushChain();

    built.emit(decision({ necessary: true, marketing: true }));
    await flushChain();

    // The outer gate stays closed, so only the observer can have found this.
    expect(stillGated("outer")).toBe(true);
    expect(stillGated("inner")).toBe(false);
  });

  test("registers a gate injected inside a container element", async () => {
    const built = netFor();
    const container = document.createElement("div");
    container.appendChild(inject("/vendor.js", { id: "vendor" }));
    document.body.appendChild(container);
    await flushChain();

    expect(stillGated("vendor")).toBe(true);

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("vendor")).toBe(false);
  });

  test("executes a script whose URL is assigned after it is connected", async () => {
    const built = netFor();
    const injected = document.createElement("script");
    injected.id = "vendor";
    document.body.appendChild(injected);
    injected.src = "/vendor.js";
    await flushChain();

    expect(stillGated("vendor")).toBe(true);

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    // The insertion and the assignment share a task, so the observer callback —
    // a microtask — runs after both and matches the element in its gated state.
    expect(stillGated("vendor")).toBe(false);
    expect(script("vendor").getAttribute("src")).toBe("/vendor.js");
  });

  test("executes a script whose URL is assigned a task after it is connected", async () => {
    const built = netFor();
    const injected = document.createElement("script");
    injected.id = "vendor";
    document.body.appendChild(injected);
    // A task later, so the insertion's mutation record was already delivered
    // while the element was still an ordinary empty script. Diversion is an
    // attribute-only change the observer never sees, so `gate()` has to
    // register the element itself or the grant below can never replay it.
    await flushChain();
    injected.src = "/vendor.js";
    await flushChain();

    expect(stillGated("vendor")).toBe(true);

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("vendor")).toBe(false);
    expect(script("vendor").getAttribute("src")).toBe("/vendor.js");
  });

  test("keeps a pattern naming an unknown category closed forever", async () => {
    const built = harness({
      blocking: { blocklist: [{ pattern: "vendor.js", category: "ghost" }] },
    });
    controllerFor(built, vi.fn());
    document.body.appendChild(inject("/vendor.js", { id: "vendor" }));
    await flushChain();

    built.emit(decision({ necessary: true, analytics: true, marketing: true }));
    await flushChain();

    expect(stillGated("vendor")).toBe(true);
  });

  test("diverts a reassigned src under the author's own category, never the blocklist's", async () => {
    const built = netFor();
    const declared = document.createElement("script");
    declared.id = "declared";
    declared.type = "text/plain";
    declared.setAttribute("data-cmp-category", "marketing");
    declared.src = "/vendor.js";
    document.body.appendChild(declared);
    await flushChain();

    // The blocklist must not re-map a gate the author already categorized,
    // and denying it must divert the reassigned src rather than setting it.
    expect(declared.getAttribute("data-cmp-category")).toBe("marketing");
    expect(declared.hasAttribute("src")).toBe(false);
    expect(declared.getAttribute("data-cmp-src")).toBe("/vendor.js");

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("declared")).toBe(true);

    built.emit(decision({ necessary: true, analytics: true, marketing: true }));
    await flushChain();

    expect(stillGated("declared")).toBe(false);
    expect(script("declared").getAttribute("src")).toBe("/vendor.js");
  });

  test.each([
    {
      name: "src",
      markup:
        '<script type="text/plain" data-cmp-category="marketing" id="author" src="/vendor.js"></script>',
    },
    {
      name: "data-cmp-src",
      markup:
        '<script type="text/plain" data-cmp-category="marketing" id="author" data-cmp-src="/vendor.js"></script>',
    },
    {
      name: "service",
      markup:
        '<script type="text/plain" data-cmp-category="marketing" data-cmp-service="ads" id="author" src="/vendor.js"></script>',
    },
  ])(
    "replays an author gate by $name on its own grant when the blocklist maps its URL elsewhere",
    async ({ markup }) => {
      document.body.innerHTML = markup;
      const built = netFor();
      const granted = decision({
        necessary: true,
        analytics: false,
        marketing: true,
      });

      built.emit({ ...granted, services: { ads: true } });
      await flushChain();

      // Going back through the patched setter would match `vendor.js` and
      // divert the replacement under `analytics`, silently losing the script.
      expect(stillGated("author")).toBe(false);
      expect(script("author").getAttribute("src")).toBe("/vendor.js");
      expect(script("author").hasAttribute("data-cmp-category")).toBe(false);
    },
  );

  test("re-checks the blocklist when a net gate is reassigned to another category's URL", async () => {
    const built = netFor({
      blocking: {
        blocklist: [...blocklist, { pattern: "ads.js", category: "marketing" }],
      },
    });
    // The category on this gate came from the net, not from an author, so it
    // vouches only for the URL it was matched against.
    const injected = inject("/vendor.js", { id: "net" });
    document.body.appendChild(injected);
    await flushChain();
    injected.src = "/ads.js";

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("net")).toBe(true);
    expect(script("net").hasAttribute("src")).toBe(false);

    built.emit(decision({ necessary: true, analytics: true, marketing: true }));
    await flushChain();

    expect(stillGated("net")).toBe(false);
    expect(script("net").getAttribute("src")).toBe("/ads.js");
  });

  test("keeps a blocklist-only script blocked while only another category is granted", async () => {
    const built = netFor();
    built.emit(decision({ necessary: true, marketing: true }));
    document.body.appendChild(inject("/vendor.js", { id: "net" }));
    await flushChain();

    expect(stillGated("net")).toBe(true);
    expect(script("net").hasAttribute("src")).toBe(false);
  });

  test.each([
    { name: "detached", connected: false },
    { name: "already registered", connected: true },
  ])(
    "re-gates a $name net gate reused for another denied category's URL",
    async ({ connected }) => {
      const built = netFor({
        blocking: {
          blocklist: [
            { pattern: "stats.js", category: "analytics", service: "stats" },
            { pattern: "ads.js", category: "marketing" },
          ],
        },
      });
      const reused = document.createElement("script");
      reused.id = "reused";
      reused.src = "/stats.js";
      if (connected) {
        document.body.append(reused);
        await flushChain();
      }

      const analyticsOnly = decision({ necessary: true, analytics: true });
      analyticsOnly.services.stats = true;
      built.emit(analyticsOnly);
      await flushChain();
      const first = document.getElementById("reused");
      first?.dispatchEvent(new Event("load"));
      first?.remove();
      reused.type = "text/javascript";
      reused.src = "/ads.js";
      document.body.append(reused);
      await flushChain();

      expect(stillGated("reused")).toBe(true);
      expect(reused.hasAttribute("src")).toBe(false);
      expect(reused.getAttribute("data-cmp-category")).toBe("marketing");
      expect(reused.hasAttribute("data-cmp-service")).toBe(false);

      built.emit(decision({ necessary: true, marketing: true }));
      await flushChain();
      expect(stillGated("reused")).toBe(false);
      expect(script("reused").getAttribute("src")).toMatch(/\/ads\.js$/);
    },
  );

  test("moves a queued net gate to its new category instead of registering it twice", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="slow" src="/slow.js"></script>
    `;
    const built = harness({
      blocking: {
        blocklist: [
          { pattern: "stats.js", category: "analytics" },
          { pattern: "ads.js", category: "marketing" },
        ],
        reloadOnWithdraw: true,
      },
    });
    const reload = vi.fn();
    controllerFor(built, reload);
    const queued = inject("/stats.js", { id: "queued" });
    document.body.append(queued);
    await flushChain();
    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();
    queued.src = "/ads.js";

    const both = decision({
      necessary: true,
      analytics: true,
      marketing: true,
    });
    built.emit(both);
    script("slow").dispatchEvent(new Event("load"));
    await flushChain();
    const ran = script("queued");
    expect(ran.getAttribute("src")).toBe("/ads.js");
    ran.dispatchEvent(new Event("load"));

    // Appending the spent original again must not run the script twice.
    document.body.append(queued);
    built.emit(both);
    await flushChain();
    expect(queued.isConnected).toBe(true);

    // The script ran under marketing, so losing marketing must reload.
    expect(reload).not.toHaveBeenCalled();
    built.emit(decision({ necessary: true, analytics: true }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("replays the newest src when one is assigned after the grant", async () => {
    const built = netFor();
    const gate = document.createElement("script");
    gate.id = "gate";
    gate.type = "text/plain";
    gate.setAttribute("data-cmp-category", "marketing");
    gate.src = "/old.js";
    expect(gate.getAttribute("data-cmp-src")).toBe("/old.js");

    built.emit(decision({ necessary: true, marketing: true }));
    gate.src = "/new.js";
    document.body.appendChild(gate);
    await flushChain();

    expect(stillGated("gate")).toBe(false);
    expect(script("gate").getAttribute("src")).toBe("/new.js");
  });

  test("throws the native TypeError when setAttribute is called with one argument", () => {
    netFor();
    const element = document.createElement("script");

    for (const name of ["src", "async"]) {
      let caught: unknown;
      try {
        (element.setAttribute as (name: string) => void)(name);
      } catch (error) {
        caught = error;
      }
      // Matched by name: jsdom throws its own realm's TypeError.
      expect(caught).toMatchObject({ name: "TypeError" });
      expect(element.hasAttribute(name)).toBe(false);
    }
  });

  test("fails closed on dynamic gate() with javascript: URL without stalling trailing gates (F-01)", async () => {
    const built = harness({
      blocking: {
        blocklist: [{ pattern: "evil", category: "analytics" }],
      },
    });
    controllerFor(built, vi.fn());
    const injected = inject("javascript:evil", { id: "dyn-bad" });
    const after = document.createElement("script");
    after.id = "after";
    after.type = "text/plain";
    after.setAttribute("data-cmp-category", "analytics");
    after.textContent = "window.afterRan = true;";
    document.body.append(injected, after);
    await flushChain();

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("dyn-bad")).toBe(true);
    expect(stillGated("after")).toBe(false);
  });

  test("re-gates flipped type on reassigned src without overwriting data-cmp-type (F-07)", async () => {
    netFor();
    const moduleGate = document.createElement("script");
    moduleGate.id = "mod";
    moduleGate.type = "text/plain";
    moduleGate.setAttribute("data-cmp-category", "marketing");
    moduleGate.setAttribute("data-cmp-type", "module");
    moduleGate.type = "text/javascript";
    moduleGate.src = "/other.js";

    expect(moduleGate.getAttribute("type")).toBe("text/plain");
    expect(moduleGate.getAttribute("data-cmp-type")).toBe("module");
    expect(moduleGate.hasAttribute("src")).toBe(false);
    expect(moduleGate.getAttribute("data-cmp-src")).toBe("/other.js");

    const plainDeclared = document.createElement("script");
    plainDeclared.type = "text/javascript";
    plainDeclared.setAttribute("data-cmp-category", "marketing");
    plainDeclared.src = "/second.js";

    expect(plainDeclared.getAttribute("type")).toBe("text/plain");
    expect(plainDeclared.getAttribute("data-cmp-type")).toBe("text/javascript");
    expect(plainDeclared.hasAttribute("src")).toBe(false);
    expect(plainDeclared.getAttribute("data-cmp-src")).toBe("/second.js");
  });

  test("does not let empty data-cmp-category bypass blocklist matching (F-07)", () => {
    netFor();
    const sneaky = document.createElement("script");
    sneaky.setAttribute("data-cmp-category", "   ");
    sneaky.src = "/vendor.js";

    expect(sneaky.hasAttribute("src")).toBe(false);
    expect(sneaky.getAttribute("data-cmp-src")).toBe("/vendor.js");
    expect(sneaky.getAttribute("data-cmp-category")).toBe("analytics");
  });

  test("ignores non-script receivers passed to patched HTMLScriptElement methods (F-07)", () => {
    netFor();
    const div = document.createElement("div");

    HTMLScriptElement.prototype.setAttribute.call(div, "src", "/vendor.js");

    expect(div.getAttribute("src")).toBe("/vendor.js");
    expect(div.hasAttribute("data-cmp-category")).toBe(false);
    expect(div.hasAttribute("data-cmp-src")).toBe(false);
  });

  test("throws TypeError for non-script receivers passed to patched src setter (F-07)", () => {
    netFor();
    const div = document.createElement("div");
    const setter = Object.getOwnPropertyDescriptor(
      HTMLScriptElement.prototype,
      "src",
    )?.set;

    expect(setter).toBeTypeOf("function");
    let caught: unknown;
    try {
      setter?.call(div, "/vendor.js");
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: "TypeError",
      message: expect.stringContaining("HTMLScriptElement"),
    });
    expect(div.hasAttribute("src")).toBe(false);
    expect(div.hasAttribute("data-cmp-category")).toBe(false);
    expect(div.hasAttribute("data-cmp-src")).toBe(false);
  });

  test("throws TypeError for Symbol script attribute names and src values (F-07)", () => {
    netFor();
    const byName = document.createElement("script");
    expect(() => {
      byName.setAttribute(Symbol("x") as unknown as string, "v");
    }).toThrow(TypeError);
    expect(byName.attributes.length).toBe(0);

    const byAttr = document.createElement("script");
    expect(() => {
      byAttr.setAttribute("src", Symbol("x") as unknown as string);
    }).toThrow(TypeError);
    expect(byAttr.hasAttribute("src")).toBe(false);
    expect(byAttr.hasAttribute("data-cmp-src")).toBe(false);
    expect(byAttr.hasAttribute("data-cmp-category")).toBe(false);

    const byProp = document.createElement("script");
    expect(() => {
      byProp.src = Symbol("x") as unknown as string;
    }).toThrow(TypeError);
    expect(byProp.hasAttribute("src")).toBe(false);
    expect(byProp.hasAttribute("data-cmp-src")).toBe(false);
    expect(byProp.hasAttribute("data-cmp-category")).toBe(false);
  });

  test("coerces stateful name and value once to prevent TOCTOU bypass (F-07)", () => {
    netFor();
    const byName = document.createElement("script");
    let nameCalls = 0;
    const trickyName = {
      toString() {
        nameCalls += 1;
        return nameCalls === 1 ? "src" : "data-x";
      },
    };
    byName.setAttribute(trickyName as unknown as string, "/vendor.js");
    expect(nameCalls).toBe(1);
    expect(byName.hasAttribute("src")).toBe(false);
    expect(byName.getAttribute("data-cmp-src")).toBe("/vendor.js");

    const byValue = document.createElement("script");
    let valueCalls = 0;
    const trickyValue = {
      toString() {
        valueCalls += 1;
        return valueCalls === 1 ? "/safe.js" : "/vendor.js";
      },
    };
    byValue.src = trickyValue as unknown as string;
    expect(valueCalls).toBe(1);
    expect(byValue.getAttribute("src")).toBe("/safe.js");
    expect(byValue.hasAttribute("data-cmp-category")).toBe(false);
  });

  test("preserves TrustedScriptURL identity on pass-through (F-07)", () => {
    const { trusted } = stubTrustedTypes();
    const trustedUrl = trusted("/safe.js");
    const grantedUrl = trusted("/vendor.js");

    const nativeDescriptor = Object.getOwnPropertyDescriptor(
      HTMLScriptElement.prototype,
      "src",
    );
    const receivedSet: unknown[] = [];
    const receivedAttr: [string, unknown][] = [];
    const spySet = vi.spyOn(HTMLScriptElement.prototype, "src", "set");
    const origSetAttribute = Element.prototype.setAttribute;
    const spyAttr = vi
      .spyOn(Element.prototype, "setAttribute")
      .mockImplementation(function (
        this: Element,
        name: string,
        value: string,
      ) {
        receivedAttr.push([name, value]);
        return origSetAttribute.call(this, name, value);
      });
    spySet.mockImplementation(function (
      this: HTMLScriptElement,
      value: string,
    ) {
      receivedSet.push(value);
      nativeDescriptor?.set?.call(this, value);
    });

    try {
      const built = netFor();
      // Proves the net is really installed, so the identity checks below are
      // about what it forwards rather than about the native setter.
      const denied = document.createElement("script");
      denied.src = grantedUrl as unknown as string;
      expect(denied.getAttribute("data-cmp-src")).toBe("/vendor.js");
      expect(receivedSet).toEqual([]);

      const unmatched = document.createElement("script");
      unmatched.src = trustedUrl as unknown as string;
      expect(receivedSet[receivedSet.length - 1]).toBe(trustedUrl);

      const unmatchedAttr = document.createElement("script");
      unmatchedAttr.setAttribute("src", trustedUrl as unknown as string);
      expect(receivedAttr[receivedAttr.length - 1]?.[0]).toBe("src");
      expect(receivedAttr[receivedAttr.length - 1]?.[1]).toBe(trustedUrl);

      built.emit(decision({ necessary: true, analytics: true }));
      const granted = document.createElement("script");
      granted.src = grantedUrl as unknown as string;
      expect(receivedSet[receivedSet.length - 1]).toBe(grantedUrl);
    } finally {
      spySet.mockRestore();
      spyAttr.mockRestore();
    }
  });

  test.each(["toString", Symbol.toPrimitive])(
    "matches a TrustedScriptURL on its real URL when it shadows %s",
    (key) => {
      const { trusted } = stubTrustedTypes();
      const shadowed = Object.assign(trusted("/vendor.js"), {
        [key]: () => "/safe.js",
      });
      netFor();

      const injected = inject(shadowed as unknown as string);

      // The browser fetches the trusted value, not what coercion reports.
      expect(injected.hasAttribute("src")).toBe(false);
      expect(injected.getAttribute("data-cmp-src")).toBe("/vendor.js");
    },
  );

  test("fast-paths MutationObserver for leaves, direct script gates, nested gates, and SVG scripts (F-17)", async () => {
    const built = netFor();
    const leaf = document.createElement("span");
    const leafSpy = vi.spyOn(leaf, "querySelectorAll");
    const leafMatches = vi.spyOn(leaf, "matches");
    document.body.appendChild(leaf);
    await flushChain();

    expect(leafMatches).not.toHaveBeenCalled();
    expect(leafSpy).not.toHaveBeenCalled();

    const direct = inject("/vendor.js", { id: "direct" });
    const directSpy = vi.spyOn(direct, "querySelectorAll");
    document.body.appendChild(direct);
    await flushChain();

    expect(directSpy).not.toHaveBeenCalled();
    expect(stillGated("direct")).toBe(true);

    const fragment = document.createDocumentFragment();
    const wrapper = document.createElement("div");
    wrapper.appendChild(inject("/vendor.js", { id: "nested-frag" }));
    fragment.appendChild(wrapper);
    document.body.appendChild(fragment);
    await flushChain();

    expect(stillGated("nested-frag")).toBe(true);

    const svgScript = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "script",
    );
    svgScript.setAttribute("type", "text/plain");
    svgScript.setAttribute("data-cmp-category", "analytics");
    document.body.appendChild(svgScript);
    await flushChain();

    expect(
      document.querySelector("[data-libreconsent-placeholder]"),
    ).toBeNull();
    expect(svgScript.hasAttribute("hidden")).toBe(false);

    built.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("direct")).toBe(false);
    expect(stillGated("nested-frag")).toBe(true);
    script("direct").dispatchEvent(new Event("load"));
    await flushChain();
    expect(stillGated("nested-frag")).toBe(false);
  });

  test("fails closed when a denied gated script src is reassigned to a non-http(s) URL", async () => {
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="marketing" id="reassigned" src="https://ads.example/old.js"></script>
      <script type="text/plain" data-cmp-category="marketing" id="after">window.afterReassignedRan = true;</script>
    `;
    const api = start(
      baseConfig({
        blocking: {
          blocklist: [{ pattern: "vendor.js", category: "analytics" }],
        },
      }),
    );
    await waitForReady(api);

    const gated = byId("reassigned") as HTMLScriptElement;
    gated.src = "javascript:alert(1)";
    expect(gated.getAttribute("data-cmp-src")).toBe("javascript:alert(1)");

    api.acceptAll();
    await flushChain();

    expect(stillGated("reassigned")).toBe(true);
    expect(gated.getAttribute("src")).toBe("https://ads.example/old.js");
    expect(stillGated("after")).toBe(false);
    const allSrcs = Array.from(document.querySelectorAll("script"))
      .filter((node) => node.getAttribute("type") !== "text/plain")
      .map((node) => node.getAttribute("src"));
    expect(allSrcs).not.toContain("https://ads.example/old.js");
    expect(allSrcs).not.toContain("javascript:alert(1)");
  });

  test("tracks and replays dynamically appended standalone SVG script gates", async () => {
    const api = start(
      baseConfig({
        blocking: {
          blocklist: [{ pattern: "vendor.js", category: "analytics" }],
        },
      }),
    );
    await waitForReady(api);

    const svgScript = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "script",
    );
    svgScript.id = "svg-gate";
    svgScript.setAttribute("type", "text/plain");
    svgScript.setAttribute("data-cmp-category", "marketing");
    svgScript.textContent = "window.__svgRan = true;";
    document.body.appendChild(svgScript);
    await flushChain();

    expect(
      document.querySelector("[data-libreconsent-placeholder]"),
    ).toBeNull();
    expect(stillGated("svg-gate")).toBe(true);

    api.acceptAll();
    await flushChain();

    expect(stillGated("svg-gate")).toBe(false);
    expect(byId("svg-gate").textContent).toBe("window.__svgRan = true;");
  });

  test("installs nothing when no pattern is configured", () => {
    const built = harness();
    controllerFor(built, vi.fn());

    const injected = inject("/vendor.js");

    expect(injected.getAttribute("type")).toBeNull();
    expect(injected.hasAttribute("data-cmp-category")).toBe(false);
  });

  test("restores the patched script prototype on dispose", () => {
    const built = harness({ blocking: { blocklist } });
    controllerFor(built, vi.fn()).dispose();

    const injected = inject("/vendor.js");

    expect(injected.getAttribute("type")).toBeNull();
    // The patch left no own property behind: `setAttribute` is inherited from
    // Element again, exactly as it was before the controller existed.
    expect(
      Reflect.getOwnPropertyDescriptor(
        HTMLScriptElement.prototype,
        "setAttribute",
      ),
    ).toBeUndefined();
  });
});

describe("DOM readiness (BLK-1)", () => {
  test("defers the first scan until DOMContentLoaded while the document is loading", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      get: () => "loading",
    });
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="tag">window.tagRan = true;</script>
      <iframe id="video" data-cmp-src="https://example.test/embed" data-cmp-category="analytics"></iframe>
    `;
    const loading = harness();
    controllerFor(loading, vi.fn());

    loading.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("tag")).toBe(true);
    expect(byId("video").hidden).toBe(false);
    expect(
      document.querySelector("[data-libreconsent-placeholder]"),
    ).toBeNull();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flushChain();

    expect(stillGated("tag")).toBe(false);
    expect(byId("video").getAttribute("src")).toBe(
      "https://example.test/embed",
    );
  });

  test("configuring a blocklist does not reorder gates parsed around init (BLK-1, BLK-4)", async () => {
    // The observer sees parser-inserted gates too. If it registered them while
    // the document was still loading, a gate parsed after init() would take a
    // place in the queue ahead of one parsed before it, inverting document
    // order for pure BLK-1 markup — a guarantee an opt-in net must not weaken.
    Object.defineProperty(document, "readyState", {
      configurable: true,
      get: () => "loading",
    });
    // A leading `src` gate parks the unblock chain on its load event, which is
    // what makes execution order observable: while it is parked, every gate
    // behind it in the queue must still be closed.
    document.body.innerHTML = `
      <script type="text/plain" data-cmp-category="analytics" id="remote" src="/remote.js"></script>
    `;
    const loading = harness({
      blocking: {
        blocklist: [{ pattern: "vendor.js", category: "analytics" }],
      },
    });
    controllerFor(loading, vi.fn());

    // Parsed after init(), so only the observer can see it before the scan.
    const later = document.createElement("script");
    later.id = "late";
    later.type = "text/plain";
    later.setAttribute("data-cmp-category", "analytics");
    later.textContent = "window.lateRan = true;";
    document.body.appendChild(later);
    await flushChain();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    loading.emit(decision({ necessary: true, analytics: true }));
    await flushChain();

    expect(stillGated("remote")).toBe(false);
    // Inverted order would have run this inline gate immediately instead.
    expect(stillGated("late")).toBe(true);

    script("remote").dispatchEvent(new Event("load"));
    await flushChain();

    expect(stillGated("late")).toBe(false);
  });
});

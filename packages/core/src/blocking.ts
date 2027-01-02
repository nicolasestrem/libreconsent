// SPDX-License-Identifier: MIT
import { translate } from "./i18n";
import type { ConsentApi, ConsentState, NormalizedCmpConfig } from "./types";

type GatedKind = "script" | "iframe" | "placeholder";

/** A gated script, declared in markup or produced by the BLK-4 net. */
const SCRIPT_GATE = 'script[type="text/plain"][data-cmp-category]';

/** Tells a category assigned by the BLK-4 net from one the author declared. */
const NET_MARK = "data-cmp-net";

/**
 * Matches the three declarative gates in document order. One combined query
 * keeps script execution order aligned with markup order (BLK-1).
 */
const SELECTOR = [
  SCRIPT_GATE,
  "iframe[data-cmp-src][data-cmp-category]",
  "[data-cmp-placeholder][data-cmp-category]",
].join(",");

/** JavaScript MIME types that make a browser treat a script as classic. */
const CLASSIC_TYPE =
  /^((text|application)\/(x-)?(java|ecma)script|text\/(javascript1\.[0-5]|jscript|livescript))$/;

/**
 * Minimal self-contained placeholder styling. Themed presentation belongs to
 * the UI package; this only has to be legible without any external asset.
 */
const PLACEHOLDER_STYLE =
  "border:1px solid currentColor;padding:1rem;text-align:center";

/**
 * Returns the URL to restore for a gated element's source, or null.
 *
 * `data-cmp-src` is DOM text: whatever the page author — or anything that can
 * mutate the page — wrote into the attribute. Re-assigning it to a script or
 * iframe `src` on a grant must never smuggle a script-executing scheme past
 * the consent net, so only URLs that resolve to http(s) against the current
 * document are restored; anything else (a `javascript:` or `data:` URL, or
 * text that is not a URL at all) is treated as though there were nothing to
 * reveal.
 */
function restorableSource(value: string | null): string | null {
  if (value === null || value.trim() === "") {
    return null;
  }
  try {
    const url = new URL(value, document.baseURI);
    // The original attribute value is restored, not a re-serialization: a
    // relative source must keep resolving exactly as the author wrote it.
    return url.protocol === "http:" || url.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/** Ambient only: TypeScript's DOM library does not declare Trusted Types. */
declare const TrustedScriptURL: { prototype: { toString(): string } };

function isTrustedScriptUrl(value: unknown): boolean {
  const tt = (
    globalThis as {
      trustedTypes?: { isScriptURL?: (candidate: unknown) => boolean };
    }
  ).trustedTypes;
  return typeof tt?.isScriptURL === "function" && tt.isScriptURL(value);
}

interface GatedEntry {
  kind: GatedKind;
  element: HTMLElement;
  category: string;
  service: string | null;
  /**
   * Scripts only. Queued into an unblock round but not yet reached. Cleared if
   * that round skips the gate, so a later grant can queue it again.
   */
  scheduled: boolean;
  /**
   * Scripts only. Set when the replacement actually enters the document, which
   * is the only point after which execution cannot be undone (BLK-5).
   */
  executed: boolean;
  /** Embeds only. Guards repeated grant events from reloading the embed. */
  revealed: boolean;
  placeholder: HTMLElement | null;
  /** Author's inline `display` value, restored when the embed is revealed. */
  previousDisplay: string;
}

function kindOf(element: HTMLElement): GatedKind {
  if (element.localName === "script") {
    return "script";
  }
  return element.tagName === "IFRAME" && element.hasAttribute("data-cmp-src")
    ? "iframe"
    : "placeholder";
}

/** Returns the newest source a gated script names, unchecked, or null. */
function sourceOf(original: Element): string | null {
  // A diverted URL is always newer than the `src` it replaced (BLK-4).
  return (
    original.getAttribute("data-cmp-src") ??
    original.getAttribute("src") ??
    // An SVG script names its source in `href`, or in the legacy `xlink:href`.
    (original instanceof HTMLScriptElement
      ? null
      : (original.getAttribute("href") ?? original.getAttribute("xlink:href")))
  );
}

/**
 * Re-creates one gated script so the browser executes it.
 *
 * `type` and `data-cmp-*` are dropped, every other attribute is carried over,
 * and the replacement takes the original's DOM position so relative order and
 * surrounding markup are preserved.
 */
function recreate(
  original: HTMLScriptElement,
  fallbackNonce: string | undefined,
): HTMLScriptElement {
  const script = document.createElement("script");
  for (const attribute of Array.from(original.attributes)) {
    if (
      attribute.name === "type" ||
      attribute.name === "nonce" ||
      attribute.name.startsWith("data-cmp-") ||
      attribute.name.toLowerCase() === "src"
    ) {
      continue;
    }
    script.setAttribute(attribute.name, attribute.value);
  }

  const type = original.getAttribute("data-cmp-type");
  if (type !== null && type.trim() !== "") {
    script.type = type;
  }

  // The source is DOM text, so it passes the http(s)-only check before it can
  // reach the replacement as a script-executing scheme.
  const source = restorableSource(sourceOf(original));
  if (source !== null) {
    // An author's category is never remapped, so its replay goes around the
    // BLK-4 patch. A category the net assigned only vouches for the URL it
    // matched, and that URL may have been reassigned since: it is re-checked.
    (original.hasAttribute(NET_MARK)
      ? script
      : Element.prototype
    ).setAttribute.call(script, "src", source);
  }

  // The nonce IDL property is read first: CSP nonce hiding blanks the content
  // attribute after parsing, so getAttribute alone would lose it (BLK-2).
  const nonce =
    original.nonce || original.getAttribute("nonce") || fallbackNonce;
  if (nonce) {
    script.nonce = nonce;
  }
  return script;
}

/**
 * Whether inserting `script` is followed by a `load` or `error` event that later
 * gates must wait for.
 *
 * Browsers silently ignore some scripts (an empty module, `nomodule`, a type
 * they do not recognize). Waiting for one of those would block every later gate
 * on the page, and there is nothing to keep in order.
 */
function settles(script: HTMLScriptElement): boolean {
  const type = script.type.trim().toLowerCase();
  const external = script.hasAttribute("src");
  return type === "module"
    ? external || script.textContent !== ""
    : external &&
        !script.hasAttribute("nomodule") &&
        (type === "" || CLASSIC_TYPE.test(type));
}

/**
 * Applies consent decisions to declaratively gated scripts and embeds.
 *
 * Subscribes to the same replayable `consent` plus `change` pair as the Consent
 * Mode adapter, so a restored decision needs no separate initialization path.
 */
export class BlockingController {
  private readonly entries: GatedEntry[] = [];

  private readonly cleanup: (() => void)[] = [];

  private state: ConsentState | null = null;

  private scanned = false;

  private disposed = false;

  /** Serializes successive unblock rounds so document order always holds. */
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly api: ConsentApi,
    private readonly config: NormalizedCmpConfig,
    private readonly reloadFn: () => void = () => {
      window.location.reload();
    },
  ) {
    if (typeof document === "undefined") {
      return;
    }

    const update = (state: ConsentState): void => {
      this.state = state;
      this.apply();
    };
    this.cleanup.push(
      this.api.on("consent", update),
      this.api.on("change", update),
    );

    // Started before the DOM-readiness branch below returns: the whole point of
    // the net is to be watching for the earliest possible injection (BLK-4).
    this.observe();

    // init() may run from <head> before the body exists, and the core never
    // waits for the DOM elsewhere, so readiness is owned here.
    if (document.readyState === "loading") {
      const onReady = (): void => {
        this.scan();
        this.apply();
      };
      document.addEventListener("DOMContentLoaded", onReady, { once: true });
      this.cleanup.push(() => {
        document.removeEventListener("DOMContentLoaded", onReady);
      });
      return;
    }
    this.scan();
    this.apply();
  }

  dispose(): void {
    this.disposed = true;
    for (const cleanup of this.cleanup.splice(0)) {
      cleanup();
    }
  }

  /**
   * Installs the best-effort dynamic-injection net (BLK-4).
   *
   * Two halves. The prototype patch is what actually stops the tag: a matching
   * URL is diverted into `data-cmp-src` and never assigned, so the element has
   * no source to fetch. The observer then registers those elements as ordinary
   * gates so a later grant runs them through the same chain as markup.
   *
   * Interception has to happen before insertion. Once a script with a real `src`
   * is inserted it has already been prepared and its fetch started, and neither
   * detaching it nor changing its `type` cancels the execution that follows —
   * measured in Chromium, and the reason BLK-4 cannot be more than best-effort.
   * Anything that does not pass through these two entry points still runs: a
   * parser-inserted tag, `document.write`, a captured native setter, another
   * realm. The guaranteed path remains BLK-1 markup.
   *
   * Nothing is installed unless the host configured a pattern, so a page that
   * does not use the net pays nothing for it.
   */
  private observe(): void {
    const blocklist = this.config.blocking.blocklist;
    if (
      blocklist.length === 0 ||
      typeof MutationObserver === "undefined" ||
      typeof HTMLScriptElement === "undefined"
    ) {
      return;
    }

    const prototype = HTMLScriptElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "src");
    const nativeSet = descriptor?.set;
    const nativeSetAttribute = prototype.setAttribute;

    /**
     * Diverts a blocklisted URL into `data-cmp-src`, returning whether it did.
     *
     * The URL is never assigned to the real `src`, so the element has nothing
     * to fetch no matter what happens to it afterwards — resetting `type` to a
     * JavaScript MIME type cannot resurrect a script that has no source. Only
     * `recreate()` reassembles it, and only on a grant. This mirrors how an
     * iframe gate holds its URL (BLK-3).
     */
    const gate = (script: HTMLScriptElement, url: unknown): boolean => {
      // Callers coerce everything but a TrustedScriptURL, which conforming code
      // assigns under `require-trusted-types-for`. Rejecting one here would
      // fail open on exactly the most hardened pages. It is read through the
      // prototype because own properties can shadow coercion, but not the URL
      // the browser will fetch.
      const href =
        typeof url === "string"
          ? url
          : TrustedScriptURL.prototype.toString.call(url);
      const rawCategory = script.getAttribute("data-cmp-category");
      const existingCategory = rawCategory !== null ? rawCategory.trim() : "";
      if (existingCategory !== "") {
        const rawService = script.getAttribute("data-cmp-service");
        const existingService =
          rawService !== null && rawService.trim() !== ""
            ? rawService.trim()
            : null;
        if (this.granted(existingCategory, existingService)) {
          // The URL about to be assigned supersedes one diverted earlier.
          script.removeAttribute("data-cmp-src");
          return false;
        }
        // Preserve existing data-cmp-category / data-cmp-service (never remap),
        // and avoid overwriting a pre-existing data-cmp-type (e.g. module gate).
        const currentType = script.getAttribute("type");
        if (currentType !== "text/plain") {
          if (
            !script.hasAttribute("data-cmp-type") &&
            currentType !== null &&
            currentType.trim() !== ""
          ) {
            nativeSetAttribute.call(script, "data-cmp-type", currentType);
          }
          script.type = "text/plain";
        }
        nativeSetAttribute.call(script, "data-cmp-src", href);
        if (this.scanned && script.isConnected) {
          this.track(script);
        }
        return true;
      }
      const match = blocklist.find((candidate) =>
        href.includes(candidate.pattern),
      );
      if (match === undefined) {
        return false;
      }
      const service = match.service ?? null;
      if (this.granted(match.category, service)) {
        return false;
      }

      // The element must end up looking exactly like a declarative gate so
      // `recreate()` can restore it. The attribute writes deliberately use the
      // captured native method rather than re-entering the patch below.
      const type = script.getAttribute("type");
      if (type !== null && type.trim() !== "") {
        // Preserved so a gated module is not replayed as a classic script.
        nativeSetAttribute.call(script, "data-cmp-type", type);
      }
      script.type = "text/plain";
      nativeSetAttribute.call(script, "data-cmp-src", href);
      nativeSetAttribute.call(script, "data-cmp-category", match.category);
      nativeSetAttribute.call(script, NET_MARK, "");
      if (service !== null) {
        nativeSetAttribute.call(script, "data-cmp-service", service);
      }
      // Only insertions are observable, and a connected element's record was
      // delivered before the diversion above — which is attribute-only, so the
      // observer will never see it. Registering here is the only way a later
      // grant can replay it. A detached element is left to the observer, whose
      // callback runs after this task and so sees it already gated.
      if (this.scanned && script.isConnected) {
        this.track(script);
      }
      return true;
    };

    const patchedSet =
      nativeSet === undefined
        ? undefined
        : function (this: HTMLScriptElement, value: string): void {
            if (!(this instanceof HTMLScriptElement)) {
              nativeSet.call(this, value);
              return;
            }
            // Template coercion matches WebIDL ToString: throws TypeError on
            // Symbol while calling toString() once (unlike String(sym)).
            const forward: unknown = isTrustedScriptUrl(value)
              ? value
              : `${value}`;
            if (!gate(this, forward)) {
              nativeSet.call(this, forward as string);
            }
          };
    if (descriptor !== undefined && patchedSet !== undefined) {
      Object.defineProperty(prototype, "src", {
        ...descriptor,
        set: patchedSet,
      });
    }
    // Own property on the script prototype, so no other element is affected.
    const patchedSetAttribute = function (
      this: Element,
      ...args: [name: string, value: string]
    ): void {
      // A missing argument is left to the native method, which throws.
      if (!(this instanceof HTMLScriptElement) || args.length < 2) {
        nativeSetAttribute.apply(this, args);
        return;
      }
      const [name, value] = args;
      const attrName = `${name}`;
      if (attrName.toLowerCase() === "src") {
        const forward: unknown = isTrustedScriptUrl(value) ? value : `${value}`;
        if (gate(this, forward)) {
          return;
        }
        nativeSetAttribute.call(this, attrName, forward as string);
        return;
      }
      nativeSetAttribute.call(this, attrName, value);
    };
    prototype.setAttribute = patchedSetAttribute;

    const observer = new MutationObserver((mutations) => {
      // Before the first scan the observer stays out of the way: `scan()` finds
      // every gate then present in one document-order query, and registering
      // here first would put a gate parsed after init() ahead of one parsed
      // before it — silently inverting BLK-1's execution order. Nothing is
      // lost, because `apply()` does not run until the scan has happened.
      if (!this.scanned) {
        return;
      }
      let added = false;
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== 1) {
            continue;
          }
          const element = node as Element;
          if (element.localName === "script" && element.matches(SCRIPT_GATE)) {
            added = this.track(element as HTMLElement) !== null || added;
          }
          if (element.firstElementChild === null) {
            continue;
          }
          // Descendants of an inserted node are not reported separately, and a
          // gate appended to a detached container is only registrable once
          // that container enters the document.
          for (const found of element.querySelectorAll(SCRIPT_GATE)) {
            added = this.track(found as HTMLElement) !== null || added;
          }
        }
      }
      if (added) {
        // A gate inserted under an already-granted category must still run.
        this.apply();
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    this.cleanup.push(() => {
      observer.disconnect();
      // Restored only if still ours: another library may have patched the same
      // prototype afterwards, and uninstalling its patch would be worse than
      // leaving ours in place. The prototype had no own `setAttribute` before.
      if (prototype.setAttribute === patchedSetAttribute) {
        delete (prototype as Partial<Element>).setAttribute;
      }
      if (
        descriptor !== undefined &&
        Object.getOwnPropertyDescriptor(prototype, "src")?.set === patchedSet
      ) {
        Object.defineProperty(prototype, "src", descriptor);
      }
    });
  }

  private scan(): void {
    if (this.scanned) {
      return;
    }
    this.scanned = true;
    for (const element of document.querySelectorAll<HTMLElement>(SELECTOR)) {
      this.track(element);
    }
  }

  /**
   * Registers one gated element, or returns null when it names no category or
   * is already tracked. Shared by the initial scan and the BLK-4 observer.
   *
   * Blocking a non-script gate happens here rather than in the caller, so that
   * no registration path can ever leave an embed tracked but still visible and
   * still able to reach the network.
   */
  private track(element: HTMLElement): GatedEntry | null {
    const category = element.getAttribute("data-cmp-category");
    if (category === null || category.trim() === "") {
      return null;
    }
    if (this.entries.some((existing) => existing.element === element)) {
      return null;
    }
    const service = element.getAttribute("data-cmp-service");
    const entry: GatedEntry = {
      kind: kindOf(element),
      element,
      category: category.trim(),
      service:
        service !== null && service.trim() !== "" ? service.trim() : null,
      scheduled: false,
      executed: false,
      revealed: false,
      placeholder: null,
      previousDisplay: "",
    };
    this.entries.push(entry);
    if (entry.kind !== "script") {
      this.block(entry);
    }
    return entry;
  }

  private apply(): void {
    if (this.disposed || !this.scanned) {
      return;
    }

    // Reload is checked before anything else runs: the document is about to be
    // discarded, and after the reload the denied script simply never executes.
    if (this.config.blocking.reloadOnWithdraw && this.revoked()) {
      this.reloadFn();
      return;
    }

    const pending: GatedEntry[] = [];
    for (const entry of this.entries) {
      const granted = this.open(entry);
      if (entry.kind === "script") {
        if (granted && !entry.scheduled) {
          // Marked before the asynchronous chain runs so a decision arriving
          // mid-chain cannot schedule the same script twice. This records only
          // the queueing: `executed` is what withdrawal reads, and it is set
          // where the replacement actually enters the document.
          entry.scheduled = true;
          pending.push(entry);
        }
      } else if (granted && !entry.revealed) {
        this.reveal(entry);
      } else if (!granted && entry.revealed) {
        this.block(entry);
      }
    }

    if (pending.length > 0) {
      this.chain = this.chain.then(() => this.run(pending));
    }
  }

  /**
   * A gate opens on its service when one is named, otherwise on its category.
   * Unknown IDs read as `undefined` and therefore stay blocked (fail closed),
   * as do services outside their configured regions.
   */
  private granted(category: string, service: string | null): boolean {
    if (this.state === null) {
      return false;
    }
    return service === null
      ? this.state.categories[category] === true
      : this.state.services[service] === true;
  }

  private open(entry: GatedEntry): boolean {
    return this.granted(entry.category, entry.service);
  }

  private revoked(): boolean {
    return this.entries.some(
      (entry) => entry.kind === "script" && entry.executed && !this.open(entry),
    );
  }

  private async run(pending: GatedEntry[]): Promise<void> {
    for (const entry of pending) {
      if (this.disposed) {
        return;
      }
      // Consent can be withdrawn while an earlier gate in this round is still
      // loading, so the grant is re-read immediately before each execution
      // rather than trusted from when the round was queued. Clearing the flag
      // keeps a skipped gate eligible if consent is granted again later.
      if (!this.open(entry)) {
        entry.scheduled = false;
        continue;
      }
      try {
        await this.execute(entry);
      } catch {
        // One gate that cannot be re-created must neither drop the rest of its
        // round nor reject the chain, which would drop every later grant too.
      }
      // A gate that did not run stays eligible for a later decision.
      entry.scheduled = entry.executed;
    }
  }

  private execute(entry: GatedEntry): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    const original = entry.element as HTMLScriptElement;
    // Connection, not parentage: inside a detached container the replacement
    // would never load, and would run outside consent if the container came back
    // after a withdrawal.
    if (!original.isConnected) {
      return Promise.resolve();
    }
    const script = recreate(original, this.config.blocking.nonce);
    // Fail closed without inserting an empty tag or awaiting events that never
    // fire (and without leaving `entry.executed = true` for reloadOnWithdraw).
    if (sourceOf(original) !== null && !script.hasAttribute("src")) {
      return Promise.resolve();
    }
    const inline = !script.hasAttribute("src");
    if (inline) {
      // Only the gate's own text: `textContent` would fold in the body of a
      // nested gate and run it without the consent that gate asks for.
      script.textContent = Array.from(original.childNodes, (node) =>
        node instanceof Text ? node.data : "",
      ).join("");
    }

    // Execution is recorded here rather than at queue time, so a gate that was
    // detached, skipped, or failed to be re-created never counts as executed —
    // and therefore never triggers a `reloadOnWithdraw` reload that has nothing
    // to undo.
    const insert = (): void => {
      // Nested gates stay in the document, to open on their own consent.
      script.append(...original.children);
      original.replaceWith(script);
      entry.executed = true;
    };

    // An inline module is the one inline gate that does not run on insertion:
    // evaluation is deferred, and `load` fires once it completes. Treating it
    // as synchronous would let a following classic gate run ahead of it.
    // Running out of order is exactly what `async` asks for; preserve it.
    if (!settles(script) || original.hasAttribute("async")) {
      insert();
      return Promise.resolve();
    }
    if (!inline) {
      // Script-inserted scripts are async by default. Clearing that and
      // awaiting the fetch is what keeps a src/inline mix in document order.
      script.async = false;
    }

    const settled = new Promise<void>((resolve) => {
      const finish = (): void => {
        resolve();
      };
      script.addEventListener("load", finish, { once: true });
      script.addEventListener("error", finish, { once: true });
      // An inline module refused by the page's CSP fires neither.
      script.addEventListener("securitypolicyviolation", (event) => {
        if (event.disposition === "enforce") {
          finish();
        }
      });
    });
    insert();
    return settled;
  }

  private reveal(entry: GatedEntry): void {
    entry.revealed = true;
    const restoreFocus =
      entry.placeholder?.contains(document.activeElement) ?? false;
    entry.placeholder?.remove();
    entry.placeholder = null;
    entry.element.hidden = false;
    entry.element.style.display = entry.previousDisplay;
    if (entry.kind === "iframe") {
      // Same http(s)-only check as `recreate()`: the attribute is DOM text,
      // and a grant must not execute a scheme the consent gate cannot vouch
      // for.
      const source = restorableSource(
        entry.element.getAttribute("data-cmp-src"),
      );
      if (source !== null) {
        entry.element.setAttribute("src", source);
      }
    }
    if (restoreFocus) {
      if (
        entry.element.tabIndex < 0 &&
        !entry.element.hasAttribute("tabindex")
      ) {
        entry.element.setAttribute("tabindex", "-1");
        entry.element.addEventListener(
          "blur",
          () => {
            entry.element.removeAttribute("tabindex");
          },
          { once: true },
        );
      }
      entry.element.focus({ preventScroll: true });
    }
  }

  private block(entry: GatedEntry): void {
    entry.revealed = false;
    if (entry.kind === "iframe") {
      // Only an iframe gate has a `data-cmp-src` to restore from, so only an
      // iframe's `src` may be removed. A generic gate's own `src` is left
      // alone: stripping it could not prevent a fetch that the parser already
      // started, and would permanently break the element on reveal.
      entry.element.removeAttribute("src");
    }
    entry.previousDisplay = entry.element.style.display;
    entry.element.hidden = true;
    // `hidden` alone loses to a site stylesheet; inline display cannot.
    entry.element.style.display = "none";
    if (entry.placeholder === null) {
      entry.placeholder = this.placeholderFor(entry);
      entry.element.before(entry.placeholder);
    }
  }

  private placeholderFor(entry: GatedEntry): HTMLElement {
    const container = document.createElement("div");
    container.setAttribute("data-libreconsent-placeholder", "");
    container.setAttribute("role", "region");
    container.setAttribute(
      "aria-label",
      translate(this.config.i18n, "blocked.label"),
    );
    container.style.cssText = PLACEHOLDER_STYLE;

    const notice = document.createElement("p");
    notice.textContent = translate(this.config.i18n, "blocked.notice");

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = translate(this.config.i18n, "blocked.accept");
    button.addEventListener("click", () => {
      try {
        this.api.setConsent(
          entry.service === null
            ? { categories: { [entry.category]: true } }
            : { services: { [entry.service]: true } },
        );
      } catch {
        // A gate naming a readonly or unknown ID must not break the page.
      }
    });

    container.append(notice, button);
    return container;
  }
}

// SPDX-License-Identifier: MIT
import { expect, type Page, test } from "@playwright/test";

interface ConsentSnapshot {
  categories: Record<string, boolean>;
  services: Record<string, boolean>;
}

interface ConsentControls {
  getConsent(): ConsentSnapshot | null;
  showPreferences(): void;
}

/**
 * Accessible name of the focused element, resolved through shadow roots.
 *
 * Runs in the page and stays self-contained so `page.evaluate` can serialize
 * it. `document.activeElement` reports the shadow host, and controls use
 * `aria-labelledby` or associated `<label for>` elements, so neither the host
 * nor `textContent` alone is enough.
 */
function focusedLabel(): string {
  let node: Element | null = document.activeElement;
  while (node?.shadowRoot?.activeElement) {
    node = node.shadowRoot.activeElement;
  }
  if (!node) {
    return "";
  }
  const labelledBy = node.getAttribute("aria-labelledby");
  if (labelledBy) {
    const root = node.getRootNode() as Document | ShadowRoot;
    return (
      labelledBy
        .split(/\s+/)
        .map((id) => root.getElementById(id)?.textContent?.trim() ?? "")
        .join(" ")
        .trim() || ""
    );
  }
  if (node instanceof HTMLInputElement && node.labels?.length) {
    return Array.from(node.labels)
      .map((label) => label.textContent?.trim() ?? "")
      .join(" ")
      .trim();
  }
  return (
    node.getAttribute("aria-label")?.trim() ?? node.textContent?.trim() ?? ""
  );
}

function consentSnapshot(): ConsentSnapshot | null {
  const scoped = window as typeof window & { __lcApi?: ConsentControls };
  if (!scoped.__lcApi) {
    throw new Error("libreconsent core did not initialize");
  }
  return scoped.__lcApi.getConsent();
}

async function openFixture(page: Page): Promise<void> {
  await page.goto("/basic-site/");
  await page.waitForFunction(
    () =>
      (window as typeof window & { __lcApi?: unknown }).__lcApi !== undefined,
  );
  await expect(page.locator("[data-lc-banner]")).toBeVisible();
}

/** Presses Tab until the focused control is `name`, never using the mouse. */
async function tabUntil(page: Page, name: string, max = 30): Promise<void> {
  for (let step = 0; step < max; step += 1) {
    await page.keyboard.press("Tab");
    if ((await page.evaluate(focusedLabel)) === name) {
      return;
    }
  }
  throw new Error(`"${name}" was not reachable with the keyboard`);
}

/** Computed properties that decide whether two buttons look equally weighted. */
function prominence(node: Element): Record<string, string> {
  const computed = getComputedStyle(node);
  return {
    tag: node.tagName,
    backgroundColor: computed.backgroundColor,
    color: computed.color,
    fontSize: computed.fontSize,
    fontWeight: computed.fontWeight,
    padding: computed.padding,
    border: computed.border,
    opacity: computed.opacity,
    textDecorationLine: computed.textDecorationLine,
    textTransform: computed.textTransform,
    visibility: computed.visibility,
  };
}

test("keyboard alone completes the accept journey (UI-1, UI-3)", async ({
  page,
}) => {
  await openFixture(page);

  await tabUntil(page, "Accept all");
  await page.keyboard.press("Enter");

  await expect(page.locator("[data-lc-banner]")).toHaveCount(0);
  const consent = await page.evaluate(consentSnapshot);
  expect(consent?.categories).toMatchObject({
    necessary: true,
    analytics: true,
    marketing: true,
  });
  expect(consent?.services).toMatchObject({ ga4: true, "google-ads": true });
});

test("keyboard alone completes the reject journey (UI-1, UI-3)", async ({
  page,
}) => {
  await openFixture(page);

  await tabUntil(page, "Reject all");
  await page.keyboard.press("Enter");

  await expect(page.locator("[data-lc-banner]")).toHaveCount(0);
  const consent = await page.evaluate(consentSnapshot);
  expect(consent?.categories).toMatchObject({
    necessary: true,
    analytics: false,
    marketing: false,
  });
  expect(consent?.services).toMatchObject({ ga4: false, "google-ads": false });
});

test("keyboard alone saves a per-service choice in the second layer (UI-2, UI-3)", async ({
  page,
}) => {
  await openFixture(page);

  await tabUntil(page, "Customize");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();

  await tabUntil(page, "Google Analytics 4");
  await page.keyboard.press("Space");
  await tabUntil(page, "Save choices");
  await page.keyboard.press("Enter");

  await expect(page.locator("[data-lc-preferences]")).toHaveCount(0);
  const consent = await page.evaluate(consentSnapshot);
  expect(consent?.services).toMatchObject({ ga4: true, "google-ads": false });
  expect(consent?.categories).toMatchObject({
    analytics: true,
    marketing: false,
  });
});

test("accept and reject are rendered with equal prominence (UI-1, UI-7)", async ({
  page,
}) => {
  await openFixture(page);

  const banner = page.locator("[data-lc-banner]");
  const accept = banner.locator('[data-lc-action="accept"]');
  const reject = banner.locator('[data-lc-action="reject"]');

  const acceptStyle = await accept.evaluate(prominence);
  expect(await reject.evaluate(prominence)).toEqual(acceptStyle);

  // Guards the comparison above: two identically unstyled buttons would match
  // each other while looking nothing like a real call to action.
  expect(acceptStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  expect(acceptStyle.backgroundColor).not.toBe("transparent");

  const acceptBox = await accept.boundingBox();
  const rejectBox = await reject.boundingBox();
  expect(rejectBox?.width).toBeCloseTo(acceptBox?.width ?? 0, 0);
  expect(rejectBox?.height).toBeCloseTo(acceptBox?.height ?? 0, 0);

  // Both sit in the same action group, so no layout can bury one of them.
  expect(
    await reject.evaluate(
      (node, acceptSelector) =>
        node.parentElement ===
        (node.getRootNode() as ShadowRoot).querySelector(acceptSelector)
          ?.parentElement,
      '[data-lc-action="accept"]',
    ),
  ).toBe(true);
});

test("the second layer pre-checks nothing optional (UI-7)", async ({
  page,
}) => {
  await openFixture(page);

  await page.getByRole("button", { name: "Customize" }).click();

  const checkboxes = page.locator("[data-lc-preferences] input[type=checkbox]");
  await expect(checkboxes).not.toHaveCount(0);
  for (const box of await checkboxes.all()) {
    await expect(box).not.toBeChecked();
  }
  // `necessary` is readonly, so it is stated rather than offered as a control.
  await expect(
    page.locator('[data-lc-category="necessary"] input[type=checkbox]'),
  ).toHaveCount(0);
  await expect(page.locator('[data-lc-category="necessary"]')).toContainText(
    "Always on",
  );
});

test("preferences trap focus, close on Escape, and restore focus (UI-3)", async ({
  page,
}) => {
  await openFixture(page);

  await tabUntil(page, "Customize");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();

  // Focus starts inside the dialog and Shift+Tab from the first control wraps
  // to the last rather than escaping to the page behind.
  expect(await page.evaluate(focusedLabel)).toBe("Close");
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(focusedLabel)).toBe("Reject all");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(focusedLabel)).toBe("Close");

  await page.keyboard.press("Escape");

  await expect(page.locator("[data-lc-preferences]")).toHaveCount(0);
  await expect(page.locator("[data-lc-banner]")).toBeVisible();
  expect(await page.evaluate(focusedLabel)).toBe("Customize");
});

test("cookie tables disclose per service on demand (UI-2)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Customize" }).click();

  const disclose = page.getByRole("button", { name: "Show cookies" }).first();
  await expect(disclose).toHaveAttribute("aria-expanded", "false");
  await disclose.click();

  await expect(
    page.getByRole("button", { name: "Hide cookies" }).first(),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("cell", { name: "_ga", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Distinguishes visitors." }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Duration" }),
  ).toBeVisible();
});

test("preferences checkboxes meet target size, toggle via labels, and name cookie tables (UI-2, UI-3)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Customize" }).click();
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();

  const checkboxes = page.locator("[data-lc-preferences] .lc-check");
  const checkCount = await checkboxes.count();
  expect(checkCount).toBeGreaterThan(0);
  for (let i = 0; i < checkCount; i += 1) {
    const box = await checkboxes.nth(i).boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  }

  // Readonly necessary category exposes neither checkbox nor label.
  await expect(
    page.locator('[data-lc-category="necessary"] input[type=checkbox]'),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-lc-category="necessary"] label'),
  ).toHaveCount(0);

  const analyticsLabel = page.locator(
    '[data-lc-category="analytics"] h3 label',
  );
  const analyticsCheckbox = page.locator(
    '[data-lc-category="analytics"] h3 ~ input[type=checkbox]',
  );
  const analyticsId = await analyticsCheckbox.getAttribute("id");
  expect(analyticsId).toBeTruthy();
  await expect(analyticsLabel).toHaveAttribute("for", analyticsId ?? "");
  expect(
    (await analyticsLabel.boundingBox())?.height ?? 0,
  ).toBeGreaterThanOrEqual(24);

  const ga4Label = page.locator(
    '[data-lc-category="analytics"] .lc-service-head label',
  );
  const ga4Checkbox = page.locator(
    '[data-lc-category="analytics"] .lc-service-head input[type=checkbox]',
  );
  const ga4Id = await ga4Checkbox.getAttribute("id");
  expect(ga4Id).toBeTruthy();
  await expect(ga4Label).toHaveAttribute("for", ga4Id ?? "");
  expect((await ga4Label.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
    24,
  );

  await analyticsLabel.click();
  await expect(analyticsCheckbox).toBeChecked();
  await expect(ga4Checkbox).toBeChecked();

  await ga4Label.click();
  await expect(ga4Checkbox).not.toBeChecked();
  await expect(analyticsCheckbox).not.toBeChecked();

  await page.getByRole("button", { name: "Show cookies" }).first().click();
  await page.getByRole("button", { name: "Show cookies" }).first().click();
  await expect(
    page.getByRole("table", { name: "Google Analytics 4" }),
  ).toBeVisible();
  await expect(page.getByRole("table", { name: "Google Ads" })).toBeVisible();
});

test("re-entry reopens preferences after a decision (UI-5)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  await expect(page.locator("[data-lc-banner]")).toHaveCount(0);

  // The host page binding.
  await page.getByRole("button", { name: "Cookie preferences" }).click();
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();
  // Saved choices are reflected back into the controls.
  await expect(
    page.locator("[data-lc-preferences] input[type=checkbox]").first(),
  ).toBeChecked();
  await page.getByRole("button", { name: "Close" }).click();

  // The persistent floating button.
  await page.getByRole("button", { name: "Cookie settings" }).click();
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();
  await page.keyboard.press("Escape");

  // The core intent, now fulfilled by the registered renderer.
  await page.evaluate(() => {
    (
      window as typeof window & { __lcApi: ConsentControls }
    ).__lcApi.showPreferences();
  });
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();
});

test("the settings button reveals its label without resizing (UI-5, NFR-2)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  const fab = page.getByRole("button", { name: "Cookie settings" });
  const label = page.locator(".lc-fab-label");
  await expect(fab).toBeVisible();
  await expect(label).toHaveCSS("opacity", "0");
  const collapsed = await fab.boundingBox();

  await fab.hover();
  await expect(label).toHaveCSS("opacity", "1");

  // The label is out of flow, so the disc's own box must be untouched. This is
  // what keeps the control's zero-CLS guarantee true however it is anchored.
  expect(await fab.boundingBox()).toEqual(collapsed);
});

test("the settings button is fully opaque at rest (UI-3, UI-5)", async ({
  page,
}) => {
  // A running transition would let a faded button pass through opacity 1.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openFixture(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  const fab = page.getByRole("button", { name: "Cookie settings" });
  await expect(fab).toBeVisible();

  const resting = await fab.evaluate((node) => ({
    engaged: node.matches(":hover, :focus-visible"),
    opacity: getComputedStyle(node).opacity,
  }));
  expect(resting).toEqual({ engaged: false, opacity: "1" });
});

test("the settings button reveals its label on keyboard focus (UI-3, UI-5)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  const fab = page.getByRole("button", { name: "Cookie settings" });
  await expect(fab).toBeVisible();

  // Programmatic focus does not reliably match :focus-visible, so drive it
  // from the keyboard the way a visitor tabbing through the page would. The
  // name searched for is the full accessible name, which doubles as proof that
  // the consent state is what assistive technology actually reads.
  await tabUntil(page, "Cookie settings. Optional cookies allowed");
  await expect(fab).toBeFocused();

  await expect(page.locator(".lc-fab-label")).toHaveCSS("opacity", "1");
});

test("the settings button reflects the saved consent state (UI-5, UI-7)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  const fab = page.getByRole("button", { name: "Cookie settings" });
  await expect(fab).toHaveAttribute("data-lc-consent", "extended");

  await fab.click();
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();
  // Readonly categories render a badge rather than a control, so every
  // checkbox present is one the visitor may actually turn off.
  for (const box of await page
    .locator("[data-lc-preferences] input[type=checkbox]")
    .all()) {
    await box.uncheck();
  }
  await page.getByRole("button", { name: "Save choices" }).click();

  await expect(fab).toHaveAttribute("data-lc-consent", "essential");
  await expect(fab).toHaveAttribute(
    "aria-label",
    "Cookie settings. Necessary cookies only",
  );

  // Neither state may be coded as good or bad, so the indicator must not reach
  // for green or red in either direction (UI-7).
  for (const state of ["essential", "extended"] as const) {
    const colour = await fab.evaluate((node, level) => {
      node.setAttribute("data-lc-consent", level);
      return getComputedStyle(
        node.querySelector(".lc-fab-icon") as Element,
        "::after",
      ).backgroundColor;
    }, state);
    const [red = 0, green = 0, blue = 0] = (colour.match(/\d+/g) ?? []).map(
      Number,
    );
    expect(red === 255 && green < 128 && blue < 128).toBe(false);
    expect(green === 255 && red < 128 && blue < 128).toBe(false);
  }
});

test("the settings button mirrors in a right-to-left document (UI-5, UI-8)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  const fab = page.getByRole("button", { name: "Cookie settings" });
  await expect(fab).toBeVisible();

  const viewport = page.viewportSize();
  const inStart = await fab.boundingBox();
  expect(inStart?.x).toBeLessThan((viewport?.width ?? 0) / 2);

  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });

  // Logical insets, so the same option lands the control on the other side
  // without a second stylesheet.
  const mirrored = await fab.boundingBox();
  expect(mirrored?.x).toBeGreaterThan((viewport?.width ?? 0) / 2);
});

test("the banner renders in a shadow root and honors theme tokens (UI-4, UI-6)", async ({
  page,
}) => {
  await openFixture(page);

  expect(
    await page.evaluate(
      () =>
        document.querySelector("[data-libreconsent-ui]")?.shadowRoot !== null,
    ),
  ).toBe(true);

  await page.evaluate(() => {
    document.documentElement.style.setProperty(
      "--libreconsent-accent",
      "rgb(1, 2, 3)",
    );
  });

  await expect(
    page.locator('[data-lc-banner] [data-lc-action="accept"]'),
  ).toHaveCSS("background-color", "rgb(1, 2, 3)");
});

test("the rendered surface declares its language (UI-8)", async ({ page }) => {
  await openFixture(page);

  await expect(page.locator("[data-libreconsent-ui]")).toHaveAttribute(
    "lang",
    "en",
  );
});

test("a restored decision shows no banner (UI-7)", async ({ page }) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Reject all" }).click();
  await expect(page.locator("[data-lc-banner]")).toHaveCount(0);

  await page.reload();
  await page.waitForFunction(
    () =>
      (window as typeof window & { __lcApi?: unknown }).__lcApi !== undefined,
  );
  await expect(
    page.getByRole("button", { name: "Cookie settings" }),
  ).toBeVisible();

  await expect(page.locator("[data-lc-banner]")).toHaveCount(0);
});

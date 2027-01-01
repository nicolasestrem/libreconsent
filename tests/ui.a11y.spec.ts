// SPDX-License-Identifier: MIT
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** Violation shape, taken from the builder so `axe-core` need not be a direct dependency. */
type Violation = Awaited<
  ReturnType<AxeBuilder["analyze"]>
>["violations"][number];

/**
 * Phase 4 gate (spec §11.4): zero critical or serious violations on both
 * consent layers, in light and dark themes.
 *
 * `fixtures.a11y.spec.ts` scans the fixtures as delivered; this file drives the
 * UI into each state a visitor actually sees, because a banner that is never
 * opened cannot be audited.
 */
async function blockingViolations(page: Page): Promise<Violation[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
}

async function openFixture(page: Page): Promise<void> {
  await page.goto("/basic-site/");
  await expect(page.locator("[data-lc-banner]")).toBeVisible();
}

for (const scheme of ["light", "dark"] as const) {
  test(`the banner is accessible in the ${scheme} theme (UI-3, UI-4)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openFixture(page);

    expect(await blockingViolations(page)).toEqual([]);
  });

  test(`the preferences modal is accessible in the ${scheme} theme (UI-3, UI-4)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openFixture(page);
    await page.getByRole("button", { name: "Customize" }).click();
    await expect(page.locator("[data-lc-preferences]")).toBeVisible();
    // Cookie tables are collapsed by default, so disclose one to audit it.
    await page.getByRole("button", { name: "Show cookies" }).first().click();
    await expect(page.getByRole("table").first()).toBeVisible();

    expect(await blockingViolations(page)).toEqual([]);
  });

  test(`the opt-out dialog is accessible in the ${scheme} theme (UI-3, US-2)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    // The US fixture, not basic-site: this dialog is only reachable where the
    // opt-out model applies, and it shows no banner to wait for.
    await page.goto("/us-only-site/");
    await page.locator("#do-not-sell").click();
    await expect(page.locator("[data-lc-optout]")).toBeVisible();

    expect(await blockingViolations(page)).toEqual([]);
  });
}

test("the persistent settings button is accessible (UI-3, UI-5)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  await expect(
    page.getByRole("button", { name: "Cookie settings" }),
  ).toBeVisible();

  expect(await blockingViolations(page)).toEqual([]);
});

test("the settings button is accessible with its label revealed (UI-3, UI-5)", async ({
  page,
}) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  // The resting disc sits at full opacity (opacity: 1) and keeps its label
  // hidden, so auditing it collapsed would never exercise the label's contrast.
  const fab = page.getByRole("button", { name: "Cookie settings" });
  await fab.hover();
  await expect(page.locator(".lc-fab-label")).toHaveCSS("opacity", "1");

  expect(await blockingViolations(page)).toEqual([]);
});

test("the consent indicator survives forced colours (UI-3, UI-5)", async ({
  page,
}) => {
  // Forced colours override author background and border, so an indicator
  // distinguished only by theme tokens can collapse into one shape. Chromium
  // currently maps these two to distinct system colours unaided; this pins that
  // behaviour, because the state would otherwise be visible to everyone except
  // the high contrast users most likely to depend on it.
  await page.emulateMedia({ forcedColors: "active" });
  await openFixture(page);
  // Asserted, not assumed: if the emulation silently failed the comparison
  // below would run in ordinary colours, where the two states already differ,
  // and the test would pass while proving nothing.
  expect(
    await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
  ).toBe(true);
  await page.getByRole("button", { name: "Reject all" }).click();

  const badge = () =>
    page
      .locator(".lc-fab-icon")
      .evaluate((node) => getComputedStyle(node, "::after").backgroundColor);
  const fab = page.getByRole("button", { name: "Cookie settings" });
  await expect(fab).toHaveAttribute("data-lc-consent", "essential");
  const essential = await badge();

  await page.evaluate(() => {
    (
      window as typeof window & { __lcApi: { acceptAll(): void } }
    ).__lcApi.acceptAll();
  });
  await expect(fab).toHaveAttribute("data-lc-consent", "extended");

  expect(await badge()).not.toBe(essential);
  // The name carries the state regardless of how the badge paints.
  await expect(fab).toHaveAttribute(
    "aria-label",
    "Cookie settings. Optional cookies allowed",
  );
});

test("reduced motion is honored on both layers (UI-3)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openFixture(page);

  const bannerTransition = await page
    .locator('[data-lc-banner] [data-lc-action="accept"]')
    .evaluate((node) => getComputedStyle(node).transitionDuration);
  expect(bannerTransition).toBe("0s");

  await page.getByRole("button", { name: "Customize" }).click();
  const modal = page.locator("[data-lc-preferences]");
  await expect(modal).toBeVisible();
  for (const selector of [
    '[data-lc-action="save"]',
    ".lc-close",
    ".lc-disclose",
  ]) {
    const duration = await modal
      .locator(selector)
      .first()
      .evaluate((node) => getComputedStyle(node).transitionDuration);
    expect(duration).toBe("0s");
  }
});

test("expanded 5-column cookie table is keyboard-focusable and accessible at 320x568 (UI-2, UI-3)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openFixture(page);
  await page.getByRole("button", { name: "Customize" }).click();
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();

  const discloseButtons = page.getByRole("button", { name: "Show cookies" });
  const count = await discloseButtons.count();
  expect(count).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < count; i += 1) {
    await discloseButtons.first().click();
  }

  const regions = page.locator(".lc-cookies");
  await expect(regions).toHaveCount(count);
  for (let i = 0; i < count; i += 1) {
    const region = regions.nth(i);
    await expect(region).toBeVisible();
    await expect(region).toHaveAttribute("role", "region");
    await expect(region).toHaveAttribute("tabindex", "0");
    await expect(region).toHaveAttribute("aria-labelledby", /.+/);
    await expect(region.locator("th")).toHaveCount(5);
    await region.focus();
    await expect(region).toBeFocused();
  }

  expect(await blockingViolations(page)).toEqual([]);
});

test.describe("GPC-honored UI accessibility (UI-3, UI-5, US-1)", () => {
  test.use({ contextOptions: { extraHTTPHeaders: { "Sec-GPC": "1" } } });

  for (const scheme of ["light", "dark"] as const) {
    test(`the GPC-honored opt-out dialog and settings button are accessible in the ${scheme} theme (UI-3, UI-5, US-1)`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, "globalPrivacyControl", {
          configurable: true,
          get: () => true,
        });
      });
      await page.goto("/us-only-site/");
      await page.waitForFunction(
        () =>
          (window as typeof window & { __lcApi?: unknown }).__lcApi !==
          undefined,
      );

      const fab = page.locator('.lc-fab[data-lc-gpc="honored"]');
      await expect(fab).toBeVisible();
      await expect(fab).toHaveAttribute(
        "aria-label",
        "Cookie settings. Optional cookies allowed. Opt-Out Request Honored (GPC)",
      );
      await fab.hover();
      await expect(page.locator(".lc-fab-label")).toHaveCSS("opacity", "1");
      expect(await blockingViolations(page)).toEqual([]);

      await page.locator("#do-not-sell").click();
      const dialog = page.locator("[data-lc-optout]");
      await expect(dialog).toBeVisible();

      const status = dialog.locator('[role="status"]');
      await expect(status).toBeVisible();
      await expect(status).toHaveText(
        "Opt-Out Request Honored: your Global Privacy Control signal was applied.",
      );
      const textId = await dialog.locator(".lc-text").getAttribute("id");
      const statusId = await status.getAttribute("id");
      expect(textId).toBeTruthy();
      expect(statusId).toBeTruthy();
      const describedBy = (
        (await dialog.getAttribute("aria-describedby")) ?? ""
      ).split(/\s+/);
      expect(describedBy).toContain(textId);
      expect(describedBy).toContain(statusId);

      expect(await blockingViolations(page)).toEqual([]);
    });
  }
});

// SPDX-License-Identifier: MIT
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const fixtures = [
  "basic-site",
  "bridge-site",
  "blocking-site",
  "csp-site",
  "dynamic-site",
  "gtm-site",
  "us-only-site",
  "quickstarts/basic-consent-mode",
  "quickstarts/gtm-basic-mode",
  "quickstarts/adsense-bridge",
  "quickstarts/us-only-opt-out",
  "demo-site",
  "theme-studio",
] as const;

for (const fixture of fixtures) {
  test(`${fixture} has no serious or critical accessibility violations`, async ({
    page,
  }) => {
    await page.goto(`/${fixture}/`);
    if (fixture === "theme-studio") {
      await page.locator("[data-lc-banner]").waitFor({ state: "visible" });
    }

    const results = await new AxeBuilder({ page }).analyze();
    const blockingViolations = results.violations.filter(
      (violation) =>
        violation.impact === "critical" || violation.impact === "serious",
    );

    expect(blockingViolations).toEqual([]);
  });
}

for (const preset of ["sunset", "bubblegum"] as const) {
  test(`theme-studio ${preset} preset banner and preferences modal have no serious or critical accessibility violations`, async ({
    page,
  }) => {
    await page.goto("/theme-studio/");
    await page.locator("[data-lc-banner]").waitFor({ state: "visible" });
    await page.locator(`[data-preset="${preset}"]`).click();
    await expect(
      page.locator('[data-contrast="muted-surface"]'),
    ).toHaveAttribute("data-state", "pass");
    await expect(page.locator('[data-contrast="muted-bg"]')).toHaveAttribute(
      "data-state",
      "pass",
    );

    const bannerResults = await new AxeBuilder({ page }).analyze();
    expect(
      bannerResults.violations.filter(
        (violation) =>
          violation.impact === "critical" || violation.impact === "serious",
      ),
    ).toEqual([]);

    await page.locator('[data-studio="open-prefs"]').click();
    await page.locator("[data-lc-preferences]").waitFor({ state: "visible" });

    const modalResults = await new AxeBuilder({ page }).analyze();
    expect(
      modalResults.violations.filter(
        (violation) =>
          violation.impact === "critical" || violation.impact === "serious",
      ),
    ).toEqual([]);
  });
}

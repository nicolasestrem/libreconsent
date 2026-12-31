// SPDX-License-Identifier: MIT
import { expect, type Page, test } from "@playwright/test";

interface SyntheticPageOptions {
  htmlAttrs?: string;
  htmlHead?: string;
  bodyBefore?: string;
  bodyAfter?: string;
  config?: Record<string, unknown>;
  options?: Record<string, unknown>;
}

const DEFAULT_CONFIG: Record<string, unknown> = {
  categories: [
    {
      id: "analytics",
      label: "category.analytics.label",
      description: "category.analytics.description",
      services: [
        {
          id: "ga4",
          label: "service.ga4.label",
          cookies: [
            {
              name: "_ga",
              purpose: "cookie.ga.purpose",
            },
          ],
        },
      ],
    },
  ],
  i18n: {
    translations: {
      en: {
        "category.analytics.label": "Analytics",
        "category.analytics.description":
          "Measures how visitors use this site.",
        "service.ga4.label": "Google Analytics 4",
        "cookie.ga.purpose": "Distinguishes visitors.",
      },
    },
  },
};

async function mountSyntheticPage(
  page: Page,
  path: string,
  spec: SyntheticPageOptions = {},
): Promise<void> {
  const url = `http://127.0.0.1:4173/__m6__/${path}`;
  const htmlAttrs = spec.htmlAttrs ?? 'lang="en"';
  const htmlHead = spec.htmlHead ?? "";
  const bodyBefore = spec.bodyBefore ?? "";
  const bodyAfter = spec.bodyAfter ?? "";
  const serializedConfig = JSON.stringify(spec.config ?? DEFAULT_CONFIG);
  const serializedOptions = JSON.stringify(spec.options ?? {});

  const body = `<!doctype html>
<html ${htmlAttrs}>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>M6 synthetic fixture: ${path}</title>
    ${htmlHead}
  </head>
  <body>
    ${bodyBefore}
    <main>
      <h1>M6 fixture</h1>
      <p>Synthetic UI hardening test page.</p>
    </main>
    ${bodyAfter}
    <script src="/dist/core.global.js"></script>
    <script src="/dist/ui.global.js"></script>
    <script>
      window.__lcApi = LibreConsentCore.init(${serializedConfig});
      window.__lcUi = LibreConsentUi.mount(window.__lcApi, ${serializedOptions});
    </script>
  </body>
</html>`;

  await page.route(url, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body,
    });
  });

  await page.goto(url);
  await page.waitForFunction(
    () =>
      (window as typeof window & { __lcApi?: unknown }).__lcApi !== undefined,
  );
}

/** Returns info about the deeply active element across open shadow roots. */
function focusedInfo(): {
  id: string;
  action: string | null;
  isBanner: boolean;
} {
  let current: Element | null = document.activeElement;
  while (current?.shadowRoot?.activeElement) {
    current = current.shadowRoot.activeElement;
  }
  return {
    id: current?.id ?? "",
    action: current?.getAttribute("data-lc-action") ?? null,
    isBanner: current?.hasAttribute("data-lc-banner") ?? false,
  };
}

test("modal banner wraps initial Shift+Tab and Tab focus without escaping (UI-3)", async ({
  page,
}) => {
  await mountSyntheticPage(page, "modal-trap", {
    bodyBefore: '<button id="outside-before" type="button">Before</button>',
    bodyAfter: '<button id="outside-after" type="button">After</button>',
    options: { layout: "modal" },
  });

  const banner = page.locator('[data-lc-banner][data-layout="modal"]');
  await expect(banner).toBeVisible();

  const initial = await page.evaluate(focusedInfo);
  expect(initial.isBanner).toBe(true);
  expect(initial.id).not.toBe("outside-before");
  expect(initial.id).not.toBe("outside-after");

  await page.keyboard.press("Shift+Tab");
  expect((await page.evaluate(focusedInfo)).action).toBe("customize");

  await page.keyboard.press("Tab");
  expect((await page.evaluate(focusedInfo)).action).toBe("accept");

  // Refocus the dialog container itself and verify forward Tab lands inside.
  await banner.focus();
  expect((await page.evaluate(focusedInfo)).isBanner).toBe(true);
  await page.keyboard.press("Tab");
  expect((await page.evaluate(focusedInfo)).action).toBe("accept");

  // Escape does not dismiss the first layer.
  await page.keyboard.press("Escape");
  await expect(banner).toBeVisible();
  const afterEscape = await page.evaluate(focusedInfo);
  expect(afterEscape.id).not.toBe("outside-before");
  expect(afterEscape.id).not.toBe("outside-after");
});

test("light-DOM mode isolates [hidden] rules from and against host CSS (UI-6)", async ({
  page,
}) => {
  await mountSyntheticPage(page, "light-dom-hidden", {
    htmlHead:
      "<style>[data-host-hidden] { display: flex; } .lc-cookies { display: block; }</style>",
    bodyBefore:
      '<div id="host-hidden" hidden data-host-hidden>Host hidden</div>',
    options: { shadow: false },
  });

  expect(
    await page.evaluate(
      () =>
        document.querySelector("[data-libreconsent-ui]")?.shadowRoot === null,
    ),
  ).toBe(true);

  // Scoped `.lc-root [hidden]` must not override the host element's CSS.
  expect(
    await page.evaluate(() => {
      const node = document.querySelector("#host-hidden");
      return node ? getComputedStyle(node).display : "";
    }),
  ).toBe("flex");

  await page.getByRole("button", { name: "Customize" }).click();
  await expect(page.locator("[data-lc-preferences]")).toBeVisible();

  const banner = page.locator("[data-lc-banner]");
  await expect(banner).toHaveAttribute("hidden", "");
  await expect(banner).toHaveCSS("display", "none");

  // Scoped `.lc-root [hidden]` must still beat host `.lc-cookies { display: block; }`.
  const cookiesPanel = page.locator(".lc-cookies").first();
  await expect(cookiesPanel).toHaveAttribute("hidden", "");
  await expect(cookiesPanel).toHaveCSS("display", "none");

  await page.getByRole("button", { name: "Show cookies" }).first().click();
  await expect(cookiesPanel).not.toHaveAttribute("hidden");
  await expect(cookiesPanel).toHaveCSS("display", "block");
});

test("root color-scheme reflects auto, light, and dark theme options (UI-4)", async ({
  page,
}) => {
  const cases = [
    { theme: "auto", emulate: "light", expected: "light dark" },
    { theme: "light", emulate: "dark", expected: "light" },
    { theme: "dark", emulate: "light", expected: "dark" },
  ] as const;

  for (const item of cases) {
    await page.emulateMedia({ colorScheme: item.emulate });
    await mountSyntheticPage(page, `color-scheme-${item.theme}`, {
      options: { theme: item.theme },
    });

    const result = await page.evaluate(() => {
      const host = document.querySelector("[data-libreconsent-ui]");
      const root = host?.shadowRoot?.querySelector(".lc-root") ?? null;
      return {
        themeAttr: root?.getAttribute("data-lc-theme") ?? null,
        rootScheme: root ? getComputedStyle(root).colorScheme : "",
        docScheme: getComputedStyle(document.documentElement).colorScheme,
      };
    });

    expect(result.rootScheme).toBe(item.expected);
    expect(result.docScheme).toBe("normal");
    if (item.theme === "auto") {
      expect(result.themeAttr).toBeNull();
    } else {
      expect(result.themeAttr).toBe(item.theme);
    }
  }
});

test("box layout fits 320x568 and long floating button label truncates with ellipsis (UI-3, UI-5)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const longSettingsLabel =
    "Manage cookie and privacy preference settings for this entire website";
  const config: Record<string, unknown> = {
    categories: [
      {
        id: "analytics",
        label: "category.analytics.label",
        description: "category.analytics.description",
      },
    ],
    i18n: {
      translations: {
        en: {
          "category.analytics.label": "Analytics",
          "category.analytics.description":
            "Measures how visitors use this site.",
          "ui.settings": longSettingsLabel,
        },
      },
    },
  };

  for (const position of ["bottom-start", "bottom-end"] as const) {
    await mountSyntheticPage(page, `narrow-${position}`, {
      config,
      options: { layout: "box", floatingButtonPosition: position },
    });

    const banner = page.locator('[data-lc-banner][data-layout="box"]');
    await expect(banner).toBeVisible();

    const docOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(docOverflow).toBe(false);

    const bannerBox = await banner.boundingBox();
    expect(bannerBox).not.toBeNull();
    expect(bannerBox?.x ?? -1).toBeGreaterThanOrEqual(16);
    expect(bannerBox?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect((bannerBox?.x ?? 0) + (bannerBox?.width ?? 0)).toBeLessThanOrEqual(
      304,
    );
    expect((bannerBox?.y ?? 0) + (bannerBox?.height ?? 0)).toBeLessThanOrEqual(
      568,
    );
    expect(
      await banner.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);

    for (const action of ["accept", "reject", "customize"] as const) {
      const btnBox = await banner
        .locator(`[data-lc-action="${action}"]`)
        .boundingBox();
      expect(btnBox).not.toBeNull();
      expect(btnBox?.x ?? -1).toBeGreaterThanOrEqual(bannerBox?.x ?? 0);
      expect((btnBox?.x ?? 0) + (btnBox?.width ?? 0)).toBeLessThanOrEqual(
        (bannerBox?.x ?? 0) + (bannerBox?.width ?? 0),
      );
    }

    await banner.locator('[data-lc-action="accept"]').click();
    const fab = page.locator(".lc-fab");
    await expect(fab).toHaveAttribute("data-lc-position", position);
    await fab.hover();

    const label = page.locator(".lc-fab-label");
    await expect(label).toHaveCSS("opacity", "1");
    const labelMetrics = await label.evaluate((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        overflow: style.overflow,
        textOverflow: style.textOverflow,
        whiteSpace: style.whiteSpace,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        left: rect.left,
        right: rect.right,
      };
    });

    expect(labelMetrics.overflow).toBe("hidden");
    expect(labelMetrics.textOverflow).toBe("ellipsis");
    expect(labelMetrics.whiteSpace).toBe("nowrap");
    expect(labelMetrics.scrollWidth).toBeGreaterThan(labelMetrics.clientWidth);
    expect(labelMetrics.left).toBeGreaterThanOrEqual(0);
    expect(labelMetrics.right).toBeLessThanOrEqual(320);

    // Clear cookie and localStorage mirror before mounting the next position.
    await page.context().clearCookies();
    await page.evaluate(() => localStorage.clear());
  }
});

test("short viewports keep box, modal banner, and preferences scrollable with reachable buttons (UI-3)", async ({
  page,
}) => {
  const viewports = [
    { width: 320, height: 256 },
    { width: 640, height: 300 },
  ] as const;

  for (const vp of viewports) {
    await page.setViewportSize(vp);

    // 1. Box layout banner.
    await mountSyntheticPage(page, `short-box-${vp.width}x${vp.height}`, {
      options: { layout: "box" },
    });
    const boxBanner = page.locator('[data-lc-banner][data-layout="box"]');
    await expect(boxBanner).toBeVisible();
    await expect(boxBanner).toHaveCSS("overflow-y", "auto");
    expect(
      await boxBanner.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    const boxRect = await boxBanner.boundingBox();
    expect(boxRect?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect((boxRect?.y ?? 0) + (boxRect?.height ?? 0)).toBeLessThanOrEqual(
      vp.height,
    );
    for (const action of ["accept", "reject", "customize"] as const) {
      const btn = boxBanner.locator(`[data-lc-action="${action}"]`);
      await btn.scrollIntoViewIfNeeded();
      await expect(btn).toBeVisible();
      const b = await btn.boundingBox();
      expect(b?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect(b?.y ?? -1).toBeGreaterThanOrEqual(0);
      expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThanOrEqual(vp.width);
      expect((b?.y ?? 0) + (b?.height ?? 0)).toBeLessThanOrEqual(vp.height);
    }

    // 2. Modal banner.
    await mountSyntheticPage(page, `short-modal-${vp.width}x${vp.height}`, {
      options: { layout: "modal" },
    });
    const modalBanner = page.locator('[data-lc-banner][data-layout="modal"]');
    await expect(modalBanner).toBeVisible();
    await expect(page.locator(".lc-overlay")).toHaveCSS("overflow-y", "auto");
    expect(
      await modalBanner.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    for (const action of ["accept", "reject", "customize"] as const) {
      const btn = modalBanner.locator(`[data-lc-action="${action}"]`);
      await btn.scrollIntoViewIfNeeded();
      await expect(btn).toBeVisible();
      const b = await btn.boundingBox();
      expect(b?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect(b?.y ?? -1).toBeGreaterThanOrEqual(0);
      expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThanOrEqual(vp.width);
      expect((b?.y ?? 0) + (b?.height ?? 0)).toBeLessThanOrEqual(vp.height);
    }

    // 3. Preferences modal opened from bar-bottom.
    await mountSyntheticPage(page, `short-prefs-${vp.width}x${vp.height}`, {
      options: { layout: "bar-bottom" },
    });
    const barBottom = page.locator(
      '[data-lc-banner][data-layout="bar-bottom"]',
    );
    await expect(barBottom).toBeVisible();
    await barBottom.locator('[data-lc-action="customize"]').click();
    const modal = page.locator("[data-lc-preferences]");
    await expect(modal).toBeVisible();
    await expect(page.locator(".lc-overlay")).toHaveCSS("overflow-y", "auto");
    expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    // @media (max-height: 28rem) must apply on both short viewports.
    const modalMediaStyles = await modal.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        maxBlockSize: s.maxBlockSize,
        overflowX: s.overflowX,
        overflowY: s.overflowY,
      };
    });
    expect(modalMediaStyles.maxBlockSize).toBe("none");
    expect(modalMediaStyles.overflowX).toBe("visible");
    expect(modalMediaStyles.overflowY).toBe("visible");

    for (const action of ["close", "save", "accept", "reject"] as const) {
      const btn = modal.locator(`[data-lc-action="${action}"]`);
      await btn.scrollIntoViewIfNeeded();
      await expect(btn).toBeVisible();
      const b = await btn.boundingBox();
      expect(b?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect(b?.y ?? -1).toBeGreaterThanOrEqual(0);
      expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThanOrEqual(vp.width);
      expect((b?.y ?? 0) + (b?.height ?? 0)).toBeLessThanOrEqual(vp.height);
    }
  }

  // Safe-area CSS contract check across adopted/injected stylesheet rules.
  await mountSyntheticPage(page, "safe-area-check", {
    options: { layout: "bar-bottom" },
  });
  const safeAreaReport = await page.evaluate(() => {
    const host = document.querySelector("[data-libreconsent-ui]");
    const sheets = host?.shadowRoot?.adoptedStyleSheets ?? [];
    const ruleTexts: string[] = [];
    for (const sheet of sheets) {
      for (const rule of Array.from(sheet.cssRules)) {
        ruleTexts.push(rule.cssText);
      }
    }
    const bar = host?.shadowRoot?.querySelector(
      '.lc-banner[data-layout="bar-bottom"]',
    );
    const barPaddingBottom = bar
      ? Number.parseFloat(getComputedStyle(bar).paddingBottom)
      : 0;
    const findRule = (fragment: string): string =>
      ruleTexts.find((text) => text.includes(fragment)) ?? "";
    return {
      barBottomRule: findRule('.lc-banner[data-layout="bar-bottom"]'),
      boxRule: findRule('.lc-banner[data-layout="box"]'),
      overlayRule: findRule(".lc-overlay {"),
      fabRule: findRule(".lc-fab {"),
      fabEndRule: findRule('.lc-fab[data-lc-position="bottom-end"] {'),
      fabLabelRule: findRule(".lc-fab-label {"),
      barPaddingBottom,
    };
  });

  expect(safeAreaReport.barBottomRule).toMatch(
    /padding-bottom:[^;]*safe-area-inset-bottom/,
  );
  expect(safeAreaReport.barBottomRule).toMatch(
    /padding-left:[^;]*safe-area-inset-left/,
  );
  expect(safeAreaReport.barBottomRule).toMatch(
    /padding-right:[^;]*safe-area-inset-right/,
  );
  expect(safeAreaReport.boxRule).toMatch(
    /inset-block-end:[^;]*safe-area-inset-bottom/,
  );
  expect(safeAreaReport.boxRule).toMatch(
    /max-block-size:[^;]*safe-area-inset-bottom/,
  );
  expect(safeAreaReport.overlayRule).toMatch(
    /padding(?:-top)?:[^;]*safe-area-inset-top/,
  );
  expect(safeAreaReport.overlayRule).toMatch(
    /padding(?:-right)?:[^;]*safe-area-inset-right/,
  );
  expect(safeAreaReport.overlayRule).toMatch(
    /padding(?:-bottom)?:[^;]*safe-area-inset-bottom/,
  );
  expect(safeAreaReport.overlayRule).toMatch(
    /padding(?:-left)?:[^;]*safe-area-inset-left/,
  );
  expect(safeAreaReport.fabRule).toMatch(
    /inset-block-end:[^;]*safe-area-inset-bottom/,
  );
  expect(safeAreaReport.fabRule).toMatch(
    /inset-inline-start:[^;]*safe-area-inset-left/,
  );
  expect(safeAreaReport.fabRule).toMatch(
    /inset-inline-start:[^;]*safe-area-inset-right/,
  );
  expect(safeAreaReport.fabEndRule).toMatch(
    /inset-inline-end:[^;]*safe-area-inset-left/,
  );
  expect(safeAreaReport.fabEndRule).toMatch(
    /inset-inline-end:[^;]*safe-area-inset-right/,
  );
  expect(safeAreaReport.fabLabelRule).toMatch(
    /max-inline-size:[^;]*safe-area-inset-left/,
  );
  expect(safeAreaReport.fabLabelRule).toMatch(
    /max-inline-size:[^;]*safe-area-inset-right/,
  );
  expect(safeAreaReport.barPaddingBottom).toBeGreaterThanOrEqual(16);

  // Verify FAB computed insets resolve to concrete >= 16px lengths for both corners.
  await page.locator('[data-lc-action="accept"]').click();
  const fabInsetsStart = await page.locator(".lc-fab").evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      bottom: Number.parseFloat(s.insetBlockEnd),
      start: Number.parseFloat(s.insetInlineStart),
    };
  });
  expect(fabInsetsStart.bottom).toBeGreaterThanOrEqual(16);
  expect(fabInsetsStart.start).toBeGreaterThanOrEqual(16);

  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await mountSyntheticPage(page, "safe-area-check-end", {
    options: { layout: "bar-bottom", floatingButtonPosition: "bottom-end" },
  });
  await page.locator('[data-lc-action="accept"]').click();
  const fabInsetsEnd = await page.locator(".lc-fab").evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      bottom: Number.parseFloat(s.insetBlockEnd),
      end: Number.parseFloat(s.insetInlineEnd),
    };
  });
  expect(fabInsetsEnd.bottom).toBeGreaterThanOrEqual(16);
  expect(fabInsetsEnd.end).toBeGreaterThanOrEqual(16);
});

test("hostile host typography is reset while dir=rtl is preserved (UI-6, UI-8)", async ({
  page,
}) => {
  await mountSyntheticPage(page, "hostile-rtl", {
    htmlAttrs: 'lang="en" dir="rtl"',
    htmlHead:
      "<style>html, body { font-weight: 900; font-style: italic; letter-spacing: 0.4em; word-spacing: 1em; text-transform: uppercase; }</style>",
    options: { layout: "box" },
  });

  const banner = page.locator('[data-lc-banner][data-layout="box"]');
  await expect(banner).toBeVisible();

  const computed = await page.evaluate(() => {
    const host = document.querySelector("[data-libreconsent-ui]");
    const root = host?.shadowRoot?.querySelector(".lc-root");
    const title = host?.shadowRoot?.querySelector(".lc-banner .lc-title");
    const text = host?.shadowRoot?.querySelector(".lc-banner .lc-text");
    const pick = (node: Element | null) => {
      if (!node) {
        return null;
      }
      const s = getComputedStyle(node);
      return {
        fontWeight: s.fontWeight,
        fontStyle: s.fontStyle,
        letterSpacing: s.letterSpacing,
        wordSpacing: s.wordSpacing,
        textTransform: s.textTransform,
        direction: s.direction,
      };
    };
    return {
      root: pick(root ?? null),
      title: pick(title ?? null),
      text: pick(text ?? null),
    };
  });

  expect(computed.root).toEqual({
    fontWeight: "400",
    fontStyle: "normal",
    letterSpacing: "normal",
    wordSpacing: "0px",
    textTransform: "none",
    direction: "rtl",
  });
  expect(computed.title).toEqual({
    fontWeight: "600",
    fontStyle: "normal",
    letterSpacing: "normal",
    wordSpacing: "0px",
    textTransform: "none",
    direction: "rtl",
  });
  expect(computed.text).toEqual({
    fontWeight: "400",
    fontStyle: "normal",
    letterSpacing: "normal",
    wordSpacing: "0px",
    textTransform: "none",
    direction: "rtl",
  });

  const vp = page.viewportSize();
  const bannerBox = await banner.boundingBox();
  expect(bannerBox).not.toBeNull();
  const center = (bannerBox?.x ?? 0) + (bannerBox?.width ?? 0) / 2;
  expect(center).toBeGreaterThan((vp?.width ?? 0) / 2);

  await banner.locator('[data-lc-action="customize"]').click();
  const modal = page.locator("[data-lc-preferences]");
  await expect(modal).toBeVisible();
  await expect(modal).toHaveCSS("direction", "rtl");
});

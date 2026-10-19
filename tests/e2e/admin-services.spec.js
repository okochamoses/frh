import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { readCatalogue, resetEmulators, seedAdmin } from "../support/emulator.js";
import { gotoReady, retryInteraction } from "../support/hydration.js";

/**
 * Editing hairstyles from /admin/services, through the browser: the one-time
 * set-up, changing a price and a photo, adding a style, and that the public
 * booking page shows each change without a rebuild.
 *
 * Signing in goes through the customer log-in page, as admin-walk-in.spec.js
 * explains: the dashboard only checks the `admins` allowlist.
 */

async function signInAsAdmin(page, admin, next = "/admin/services") {
  await gotoReady(page, `/login?next=${encodeURIComponent(next)}`);
  await retryInteraction(async () => {
    const main = page.getByRole("main");
    await main.getByLabel("Email").fill(admin.email);
    await main.getByLabel("Password", { exact: true }).fill(admin.password);
    await main.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${next.replace(/\//g, "\\/")}$`), { timeout: 5_000 });
  });
  // The log-in page redirects to `next` twice (its success handler and its
  // signed-in effect), and the late one can pull a test back to `next` after
  // it has moved on. A fresh load drops anything still queued.
  await gotoReady(page, next);
}

/**
 * Follows a link to an editor page and waits for its heading. Retried: under
 * `next dev` the first visit compiles the route, and a Fast Refresh rebuild
 * landing mid-navigation can swallow the click.
 */
async function openEditor(page, link, heading) {
  const title = page.getByRole("heading", { name: heading, level: 1 });
  await retryInteraction(
    async () => {
      if (!(await title.isVisible())) await link.click();
      await expect(title).toBeVisible({ timeout: 5_000 });
    },
    { timeout: 45_000 }
  );
}

async function setUp(page) {
  await page.getByRole("button", { name: "Set up hairstyles" }).click();
  await expect(page.getByRole("link", { name: "New hairstyle" })).toBeVisible();
  // The page shows the list as soon as its own write lands locally, a moment
  // before the emulator has committed it.
  await expect.poll(async () => Object.keys((await readCatalogue()) ?? {}).length).toBe(70);
}

test.describe("editing hairstyles", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test("set-up copies the menu, and a price change reaches the booking page", async ({ page }) => {
    const admin = await seedAdmin();
    await signInAsAdmin(page, admin);
    await setUp(page);

    await openEditor(page, page.getByRole("link", { name: /^Twists\b/ }).first(), "Twists");

    // Sizes are listed cheapest first: Plain, then With combo.
    const plainPrice = page.getByLabel("Price").first();
    await plainPrice.fill("7500");

    // A photo, as if picked from the camera roll.
    await page.locator('input[type="file"]').setInputFiles({
      name: "twists.png",
      mimeType: "image/png",
      buffer: readFileSync(path.join(process.cwd(), "public/admin/icons/icon-512.png")),
    });
    await expect(page.getByRole("button", { name: "Replace photo" })).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByText(/Uploading/)).toHaveCount(0);

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved — it's live on the site now.")).toBeVisible();

    await expect.poll(async () => (await readCatalogue())["all-twists"].price).toBe(7500);
    const saved = await readCatalogue();
    expect(saved["all-twists"].image).toMatch(/services%2Ftwists%2F\d+%2F1600\.webp\?alt=media$/);
    // The other size kept its own description; only the shared photo changed.
    expect(saved["twists-with-any-combo-twists-with-weaves-or-styling"].description).toMatch(/^Twists with Weaving/);

    await gotoReady(page, "/booking?look=twists");
    const sheet = page.getByRole("dialog", { name: "Twists" });
    await expect(sheet.getByRole("radio", { name: /Plain.*₦7,500/ })).toBeVisible();
  });

  test("a new hairstyle is bookable by link straight away", async ({ page }) => {
    const admin = await seedAdmin();
    await signInAsAdmin(page, admin);
    await setUp(page);

    await openEditor(page, page.getByRole("link", { name: "New hairstyle" }), "New hairstyle");
    await page.getByLabel("Name").fill("Knotless braids");
    await page.getByLabel("Category").selectOption({ label: "Braids" });
    await page.getByLabel("Price").fill("25000");
    await page.getByLabel("Minutes").fill("300");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page).toHaveURL(/\/admin\/services\/edit\?look=knotless-braids$/);
    // A second save updates the style rather than adding it again.
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved — it's live on the site now.")).toBeVisible();
    const items = await readCatalogue();
    expect(Object.values(items).filter((i) => i.lookId === "knotless-braids")).toHaveLength(1);

    // Not in the bundled menu, so the link only resolves once the live
    // catalogue has loaded — and must not be thrown away before then.
    await gotoReady(page, "/booking?look=knotless-braids");
    await expect(page.getByText("Your visit takes about 5h")).toBeVisible();
  });

  /*
   * The salon edits from a phone. WebKit can't always encode WebP, so the
   * upload falls back to JPEG there; either way every width must land and the
   * catalogue must point at the widest.
   */
  test("a photo uploads from an iPhone @mobile", async ({ page }) => {
    const admin = await seedAdmin();
    await signInAsAdmin(page, admin);
    await setUp(page);

    await openEditor(page, page.getByRole("link", { name: /^Barrel Twist\b/ }).first(), "Barrel Twist");
    await page.locator('input[type="file"]').setInputFiles({
      name: "barrel.png",
      mimeType: "image/png",
      buffer: readFileSync(path.join(process.cwd(), "public/admin/icons/icon-512.png")),
    });
    await expect(page.getByRole("button", { name: "Replace photo" })).toBeEnabled({ timeout: 15_000 });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved — it's live on the site now.")).toBeVisible();

    await expect
      .poll(async () => (await readCatalogue())["barrel-twist"].image)
      .toMatch(/services%2Fbarrel-twist%2F\d+%2F1600\.(webp|jpg)\?alt=media$/);
  });

  test("a style with several sizes needs a name for each", async ({ page }) => {
    const admin = await seedAdmin();
    await signInAsAdmin(page, admin);
    await setUp(page);

    await openEditor(page, page.getByRole("link", { name: "New hairstyle" }), "New hairstyle");
    await page.getByLabel("Name").fill("Goddess locs");
    await page.getByRole("button", { name: "Add a size or length" }).click();
    await page.getByLabel("Price").first().fill("30000");
    await page.getByLabel("Minutes").first().fill("360");
    await page.getByLabel("Price").nth(1).fill("40000");
    await page.getByLabel("Minutes").nth(1).fill("420");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page.getByText("Check the highlighted fields.")).toBeVisible();
    await expect(page.getByText("Name this size or length.").first()).toBeVisible();
    expect(Object.values(await readCatalogue()).some((i) => i.lookId === "goddess-locs")).toBe(false);
  });
});

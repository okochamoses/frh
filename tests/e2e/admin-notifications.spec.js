import { test, expect } from "@playwright/test";
import { resetEmulators, seedAdmin } from "../support/emulator.js";
import { gotoReady, retryInteraction } from "../support/hydration.js";

/**
 * The admin header's notifications bell, and the tab bar without Prices
 * (Hairstyles edits prices now).
 *
 * Under the emulator there is no FCM and no service worker, so the bell can
 * only report that notifications work on the live site; turning them on is
 * covered server-side by admin-push.spec.js and on a real phone by hand.
 *
 * Set SHOT_DIR to save screenshots of both layouts.
 */

async function signInAsAdmin(page, admin, next = "/admin/bookings") {
  await gotoReady(page, `/login?next=${encodeURIComponent(next)}`);
  await retryInteraction(async () => {
    const main = page.getByRole("main");
    await main.getByLabel("Email").fill(admin.email);
    await main.getByLabel("Password", { exact: true }).fill(admin.password);
    await main.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${next.replace(/\//g, "\\/")}$`), { timeout: 5_000 });
  });
  // The log-in page redirects to `next` twice; a fresh load drops the late one.
  await gotoReady(page, next);
}

async function openBell(page) {
  await retryInteraction(async () => {
    await page.getByRole("button", { name: "Notifications off" }).click();
    await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible({ timeout: 3_000 });
  });
  return page.getByRole("dialog", { name: "Notifications" });
}

test.describe("admin notifications bell", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test("the header has a bell that explains where notifications work, and no Prices tab", async ({ page }) => {
    const admin = await seedAdmin();
    await signInAsAdmin(page, admin);

    await expect(page.getByRole("link", { name: "Hairstyles" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Prices" })).toHaveCount(0);

    const panel = await openBell(page);
    await expect(panel).toContainText("only work on the live site");
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/admin-desktop.png` });

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    await page.setViewportSize({ width: 390, height: 844 });
    const tabs = page.getByRole("navigation", { name: "Admin" });
    await expect(tabs.getByRole("link")).toHaveText(["Bookings", "Hairstyles", "Customers", "Newsletter"]);
    await openBell(page);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/admin-phone.png` });
  });
});

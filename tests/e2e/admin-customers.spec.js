import { test, expect } from "@playwright/test";
import {
  anonymousSession,
  callFunction,
  getIdToken,
  resetEmulators,
  seedAdmin,
  seedUser,
  uniqueEmail,
  writeUserProfile,
} from "../support/emulator.js";
import { gotoReady, retryInteraction } from "../support/hydration.js";

/**
 * The admin's Customers page.
 *
 * It used to read the `users` collection alone, which only accounts have. A
 * guest booking and a visit typed at the desk leave the person's details on
 * the booking and nowhere else, so most new clients never appeared. These
 * specs make the bookings through the real callables, so the page is tested
 * against what they actually store.
 */

const SERVICE = "Barrel Twist";

/** 10:00 WAT on the next Tuesday–Saturday at least two days out. */
function nextOpenSlot(daysAhead = 2) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysAhead);
  d.setUTCHours(9, 0, 0, 0);
  while (d.getUTCDay() === 1 || d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

/** Books as a guest on a new device, the way the public booking page does. */
async function bookAsGuest(guest) {
  const { idToken } = await anonymousSession();
  const { status, error } = await callFunction(
    "createBooking",
    { serviceTitles: [SERVICE], startTime: nextOpenSlot(), guest },
    idToken
  );
  expect(status, JSON.stringify(error)).toBe(200);
}

async function recordWalkIn(admin, customer) {
  const { status, error } = await callFunction(
    "adminCreateBooking",
    { serviceTitles: [SERVICE], customer, served: true },
    await getIdToken(admin)
  );
  expect(status, JSON.stringify(error)).toBe(200);
}

// Through the ordinary log-in page, for the reasons in admin-walk-in.spec.js.
async function openCustomers(page, admin) {
  await gotoReady(page, "/login?next=%2Fadmin%2Fbookings");
  await retryInteraction(async () => {
    const main = page.getByRole("main");
    await main.getByLabel("Email").fill(admin.email);
    await main.getByLabel("Password", { exact: true }).fill(admin.password);
    await main.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/bookings$/, { timeout: 5_000 });
  });
  await gotoReady(page, "/admin/customers");
  await expect(page.getByRole("row").filter({ hasText: admin.email })).toBeVisible();
}

const rowsFor = (page, text) => page.getByRole("row").filter({ hasText: text });

test.describe("the customers list", () => {
  let admin;

  test.beforeEach(async () => {
    await resetEmulators();
    admin = await seedAdmin({ email: uniqueEmail("customers-admin") });
    await writeUserProfile(admin.uid, {
      firstName: "Mariam",
      lastName: "Salon",
      email: admin.email,
      mobileNumber: "+2348090000000",
    });
  });

  test("shows people who booked without an account", async ({ page }) => {
    const email = uniqueEmail("guest");
    await bookAsGuest({ firstName: "Chioma", mobileNumber: "08031234567", email });
    await recordWalkIn(admin, { firstName: "Ngozi", mobileNumber: "+233241234567" });

    await openCustomers(page, admin);

    const guest = rowsFor(page, "Chioma");
    await expect(guest).toHaveCount(1);
    await expect(guest).toContainText("+2348031234567");
    await expect(guest).toContainText(email);
    await expect(guest).toContainText("Guest booking");

    const walkIn = rowsFor(page, "Ngozi");
    await expect(walkIn).toHaveCount(1);
    await expect(walkIn).toContainText("+233241234567");
    await expect(walkIn).toContainText("Walk-in");
  });

  test("adds a new guest while the page is open", async ({ page }) => {
    await openCustomers(page, admin);
    await expect(rowsFor(page, "Chioma")).toHaveCount(0);

    await bookAsGuest({ firstName: "Chioma", mobileNumber: "08031234567" });
    await expect(rowsFor(page, "Chioma")).toHaveCount(1);
  });

  test("lists each person once, however they booked", async ({ page }) => {
    // The same guest from two devices, the second time with an email.
    const email = uniqueEmail("returning");
    await bookAsGuest({ firstName: "Chioma", mobileNumber: "08031234567" });
    await bookAsGuest({ firstName: "chioma ", mobileNumber: "+234 803 123 4567", email });
    // Her daughter, on the same number, is someone else.
    await bookAsGuest({ firstName: "Adaeze", mobileNumber: "08031234567" });

    // An account holder who booked signed in, and once more without signing in.
    const user = await seedUser({
      email: uniqueEmail("member"),
      firstName: "Folake",
      lastName: "Bello",
      mobileNumber: "08055556666",
    });
    const { status } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot() },
      await getIdToken(user)
    );
    expect(status).toBe(200);
    await bookAsGuest({ firstName: "Folake", mobileNumber: "+2348055556666" });

    await openCustomers(page, admin);

    await expect(rowsFor(page, "Chioma")).toHaveCount(1);
    await expect(rowsFor(page, "Chioma")).toContainText(email);
    await expect(rowsFor(page, "Adaeze")).toHaveCount(1);
    await expect(rowsFor(page, "Folake")).toHaveCount(1);
    await expect(rowsFor(page, "Folake")).toContainText(user.email);
  });

  test("finds a guest by the number as it is dialled in Nigeria", async ({ page }) => {
    await bookAsGuest({ firstName: "Chioma", mobileNumber: "08031234567" });
    await openCustomers(page, admin);

    const search = page.getByPlaceholder("Search name, email, phone…");
    for (const typed of ["08031234567", "0803 123 4567", "+2348031234567", "chioma"]) {
      await search.fill(typed);
      await expect(rowsFor(page, "Chioma"), typed).toHaveCount(1);
      await expect(rowsFor(page, "Mariam"), typed).toHaveCount(0);
    }
    await search.fill("08039999999");
    await expect(page.getByText("No customers match.")).toBeVisible();
  });
});

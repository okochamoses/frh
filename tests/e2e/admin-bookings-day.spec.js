import { test, expect } from "@playwright/test";
import {
  callFunction,
  createAuthUser,
  ensureMailDevReady,
  getIdToken,
  readBooking,
  resetEmulators,
  seedAdmin,
  seedReminderBooking,
  stopMailDevIfStarted,
  uniqueEmail,
  verifyEmail,
  waitForMailTo,
  clearMailbox,
} from "../support/emulator.js";
import { gotoReady, retryInteraction } from "../support/hydration.js";

/**
 * The admin's day of bookings (/admin/bookings), a booking's own page
 * (/admin/bookings/view), and the two callables behind them:
 * `adminSetAttendance` (came / didn't come) and `adminSendBookingReminder`.
 *
 * Set SHOT_DIR to save phone-sized screenshots of both pages.
 */

const MINUTE = 60_000;

/** Today's date in Lagos, "YYYY-MM-DD". */
function watDayKey(date = new Date()) {
  return date.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });
}

/** A UTC instant for a Lagos wall-clock time, `days` from today. */
function watAt(days, hhmm) {
  const key = watDayKey(new Date(Date.now() + days * 24 * 60 * MINUTE));
  return new Date(`${key}T${hhmm}:00+01:00`).toISOString();
}

async function signInAsAdmin(page, admin, next = "/admin/bookings") {
  await gotoReady(page, `/login?next=${encodeURIComponent(next)}`);
  await retryInteraction(async () => {
    const main = page.getByRole("main");
    await main.getByLabel("Email").fill(admin.email);
    await main.getByLabel("Password", { exact: true }).fill(admin.password);
    await main.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${next.replace(/[/?]/g, "\\$&")}$`), { timeout: 5_000 });
  });
  // The log-in page redirects to `next` twice; a fresh load drops the late one.
  await gotoReady(page, next);
}

async function shot(page, name) {
  if (!process.env.SHOT_DIR) return;
  await page.waitForTimeout(400); // let colour transitions finish
  await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
}

test.describe("admin bookings: attendance and reminders", () => {
  test.beforeAll(async () => {
    await ensureMailDevReady();
  });

  test.afterAll(() => {
    stopMailDevIfStarted();
  });

  test.beforeEach(async () => {
    await resetEmulators();
    await clearMailbox();
  });

  test("attendance: admins only, from the day itself, never on a cancelled booking", async () => {
    const admin = await seedAdmin();
    const email = uniqueEmail("not-admin");
    const uid = await createAuthUser({ email, password: "Password123" });
    await verifyEmail(uid);
    const outsider = await getIdToken({ email, password: "Password123" });

    const todayId = await seedReminderBooking({ email: uniqueEmail("today"), startTime: watAt(0, "09:00") });
    const tomorrowId = await seedReminderBooking({ email: uniqueEmail("tomorrow"), startTime: watAt(1, "10:00") });
    const cancelledId = await seedReminderBooking({
      email: uniqueEmail("cancelled"),
      startTime: watAt(0, "11:00"),
      status: "cancelled",
    });

    const refused = await callFunction("adminSetAttendance", { bookingId: todayId, attendance: "came" }, outsider);
    expect(refused.error?.status).toBe("PERMISSION_DENIED");

    const early = await callFunction("adminSetAttendance", { bookingId: tomorrowId, attendance: "came" }, admin.idToken);
    expect(early.error?.status).toBe("FAILED_PRECONDITION");

    const onCancelled = await callFunction(
      "adminSetAttendance",
      { bookingId: cancelledId, attendance: "no-show" },
      admin.idToken
    );
    expect(onCancelled.error?.status).toBe("FAILED_PRECONDITION");

    const bad = await callFunction("adminSetAttendance", { bookingId: todayId, attendance: "maybe" }, admin.idToken);
    expect(bad.error?.status).toBe("INVALID_ARGUMENT");

    const came = await callFunction("adminSetAttendance", { bookingId: todayId, attendance: "came" }, admin.idToken);
    expect(came.result).toEqual({ bookingId: todayId, status: "completed" });
    let stored = await readBooking(todayId);
    expect(stored.status).toBe("completed");
    expect(stored.attendanceMarkedBy).toBe(admin.email.toLowerCase());
    expect(stored.completedAt).toBeTruthy();

    await callFunction("adminSetAttendance", { bookingId: todayId, attendance: "no-show" }, admin.idToken);
    stored = await readBooking(todayId);
    expect(stored.status).toBe("no-show");
    expect(stored.completedAt).toBeUndefined();

    await callFunction("adminSetAttendance", { bookingId: todayId, attendance: "pending" }, admin.idToken);
    expect((await readBooking(todayId)).status).toBe("pending");
  });

  test("a reminder email names the day, and can't be sent twice in a row or without an address", async () => {
    const admin = await seedAdmin();
    const email = uniqueEmail("remind-me");
    const withEmail = await seedReminderBooking({ email, firstName: "Chi", startTime: watAt(1, "10:00") });
    const phoneOnly = await seedReminderBooking({
      email: null,
      mobileNumber: "+2348031234567",
      startTime: watAt(1, "12:00"),
    });

    const sent = await callFunction("adminSendBookingReminder", { bookingId: withEmail }, admin.idToken);
    expect(sent.result).toEqual({ sentTo: email });

    const [mail] = await waitForMailTo(email, { subjectContains: "Reminder", timeoutMs: 10_000 });
    expect(mail.subject).toBe("Reminder: your appointment tomorrow at 10:00 🌿");

    const stored = await readBooking(withEmail);
    expect(stored.lastReminderBy).toBe(admin.email.toLowerCase());
    expect(stored.reminderCount).toBe(1);
    // The automatic hour-before email is separate and still to come.
    expect(stored.reminderSent).toBe(false);

    const again = await callFunction("adminSendBookingReminder", { bookingId: withEmail }, admin.idToken);
    expect(again.error?.status).toBe("RESOURCE_EXHAUSTED");

    const noAddress = await callFunction("adminSendBookingReminder", { bookingId: phoneOnly }, admin.idToken);
    expect(noAddress.error?.status).toBe("FAILED_PRECONDITION");
  });

  test("the day lists bookings in time order; marking and reminding work from the pages", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const admin = await seedAdmin();
    const chiEmail = uniqueEmail("chi");

    await seedReminderBooking({ email: uniqueEmail("ada"), firstName: "Ada", startTime: watAt(0, "09:00"), mobileNumber: "+2348031234567" });
    await seedReminderBooking({ email: uniqueEmail("bisi"), firstName: "Bisi", startTime: watAt(0, "07:00") });
    await seedReminderBooking({ email: uniqueEmail("dayo"), firstName: "Dayo", startTime: watAt(0, "11:00"), status: "cancelled" });
    await seedReminderBooking({ email: chiEmail, firstName: "Chi", startTime: watAt(1, "10:00"), mobileNumber: "08031234567" });

    await signInAsAdmin(page, admin);

    // Cancelled bookings sit in a closed <details>, so only visible cards count.
    const cards = page.locator("main ul > li").filter({ visible: true });
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText("Bisi");
    await expect(cards.nth(1)).toContainText("Ada");
    await expect(page.getByText("2 bookings · 0 came · 0 didn't · 2 to mark")).toBeVisible();
    await expect(page.getByText("1 cancelled")).toBeVisible();

    await cards.nth(0).getByRole("button", { name: "Came" }).click();
    await expect(cards.nth(0).getByRole("button", { name: "Came" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("2 bookings · 1 came · 0 didn't · 1 to mark")).toBeVisible();
    await shot(page, "admin-day");

    await cards.nth(1).getByRole("link").click();
    await expect(page.getByRole("heading", { name: "Ada", level: 1 })).toBeVisible();
    await expect(page.getByText("Barrel Twist")).toBeVisible();
    await page.getByRole("button", { name: "Didn't come" }).click();
    await expect(page.getByRole("button", { name: "Didn't come" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("link", { name: "WhatsApp", exact: true })).toHaveAttribute("href", "https://wa.me/2348031234567");

    await page.getByRole("link", { name: "Today's bookings" }).click();
    await expect(page.getByText("2 bookings · 1 came · 1 didn't · 0 to mark")).toBeVisible();

    await page.getByRole("button", { name: "Next day" }).click();
    await expect(cards).toHaveCount(1);
    await expect(cards.nth(0)).toContainText("Chi");
    await expect(cards.nth(0).getByRole("button", { name: "Came" })).toHaveCount(0);

    await cards.nth(0).getByRole("link").click();
    await expect(page.getByRole("heading", { name: "Chi", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Remind on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/2348031234567\?text=/);
    await page.getByRole("button", { name: "Send reminder email" }).click();
    await expect(page.getByText(`Reminder sent to ${chiEmail}.`)).toBeVisible();
    await expect(page.getByText(/^Last reminder email:/)).toBeVisible();
    await shot(page, "admin-booking");

    await waitForMailTo(chiEmail, { subjectContains: "Reminder", timeoutMs: 10_000 });
  });
});

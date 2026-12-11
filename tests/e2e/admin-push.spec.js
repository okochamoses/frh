import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import {
  callFunction,
  callScheduler,
  createAuthUser,
  ensureMailDevReady,
  getIdToken,
  listCollection,
  readBooking,
  resetEmulators,
  seedAdmin,
  seedReminderBooking,
  stopMailDevIfStarted,
  uniqueEmail,
  verifyEmail,
  waitForMailTo,
} from "../support/emulator.js";

/**
 * Push notifications to the salon's phones (`functions/lib/adminPush.js`).
 *
 * The emulator has no FCM, so `sendAdminPush` writes each notification to
 * `admin_push_outbox` there instead; these specs read that back. What they
 * cannot cover is FCM itself and the service worker drawing the notification:
 * that needs the live site on a real phone.
 *
 * The 8am summary is not covered either: it only fires in the 8am WAT hour,
 * and the emulator runs on the real clock.
 *
 * MailDev runs for the same reason as in scheduler-reminders.spec.js: the
 * booking trigger sends email alongside the push, and the walk-in test uses
 * that email as proof the trigger ran.
 */

const SCHEDULER_SECRET = process.env.SCHEDULER_SECRET || "e2e-test-scheduler-secret";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TOKEN = `fcm-test-token-${"x".repeat(140)}`;

function tokenId(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function outboxFor(bookingId) {
  return (await listCollection("admin_push_outbox")).filter((p) => p.tag === `booking-${bookingId}`);
}

/** Polls the outbox until `predicate` matches one of this booking's pushes. */
async function waitForPush(bookingId, predicate, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const match = (await outboxFor(bookingId)).find(predicate);
    if (match) return match;
    if (Date.now() > deadline) throw new Error(`No matching push for booking ${bookingId}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

test.describe("admin push notifications", () => {
  test.beforeAll(async () => {
    await ensureMailDevReady();
  });

  test.afterAll(() => {
    stopMailDevIfStarted();
  });

  test.beforeEach(async () => {
    await resetEmulators();
  });

  test("only an admin can register a device, and can remove it again", async () => {
    const email = uniqueEmail("not-admin");
    const uid = await createAuthUser({ email, password: "Password123" });
    await verifyEmail(uid);
    const outsider = await getIdToken({ email, password: "Password123" });

    const refused = await callFunction("registerAdminPushToken", { token: TOKEN }, outsider);
    expect(refused.error?.status).toBe("PERMISSION_DENIED");
    expect(await listCollection("admin_push_tokens")).toHaveLength(0);

    const admin = await seedAdmin();
    const noToken = await callFunction("registerAdminPushToken", { token: "short" }, admin.idToken);
    expect(noToken.error?.status).toBe("INVALID_ARGUMENT");

    const ok = await callFunction("registerAdminPushToken", { token: TOKEN, userAgent: "e2e" }, admin.idToken);
    expect(ok.result).toEqual({ ok: true });
    const [device] = await listCollection("admin_push_tokens");
    expect(device.id).toBe(tokenId(TOKEN));
    expect(device.email).toBe(admin.email.toLowerCase());

    await callFunction("unregisterAdminPushToken", { token: TOKEN }, admin.idToken);
    expect(await listCollection("admin_push_tokens")).toHaveLength(0);
  });

  test("an online booking pings the admins; a walk-in typed at the desk does not", async () => {
    const start = new Date(Date.now() + 3 * DAY).toISOString();
    const walkInEmail = uniqueEmail("walk-in");

    const onlineId = await seedReminderBooking({ email: uniqueEmail("online"), firstName: "Ada", startTime: start });
    const walkInId = await seedReminderBooking({ email: walkInEmail, startTime: start, channel: "walk-in" });

    const push = await waitForPush(onlineId, (p) => p.title.startsWith("New booking"));
    expect(push.body).toBe("Ada · Barrel Twist");
    expect(push.url).toBe("/admin/bookings");
    expect(push.to).toBe("all");

    // The walk-in's confirmation email proves its trigger ran; give the push
    // that runs beside it a moment, then check nothing was sent.
    await waitForMailTo(walkInEmail, { timeoutMs: 15_000 });
    await new Promise((r) => setTimeout(r, 1500));
    expect(await outboxFor(walkInId)).toHaveLength(0);
  });

  test("the scheduler pings the admins once, about an hour before a booking", async () => {
    const soonId = await seedReminderBooking({
      email: uniqueEmail("soon"),
      firstName: "Bisi",
      startTime: new Date(Date.now() + 60 * MINUTE).toISOString(),
    });
    const laterId = await seedReminderBooking({
      email: uniqueEmail("later"),
      startTime: new Date(Date.now() + 180 * MINUTE).toISOString(),
    });

    const first = await callScheduler(SCHEDULER_SECRET);
    expect(first.status).toBe(200);
    expect(first.body.adminPush.arrivals).toEqual({ sent: 1, failed: 0 });

    const push = await waitForPush(soonId, (p) => p.title.includes("is due at"));
    expect(push.title).toMatch(/^Bisi is due at \d{2}:\d{2}$/);
    expect(push.body).toBe("Barrel Twist · in about an hour");
    expect((await readBooking(soonId)).adminReminderSent).toBe(true);
    expect((await readBooking(laterId)).adminReminderSent).toBeUndefined();

    const second = await callScheduler(SCHEDULER_SECRET);
    expect(second.body.adminPush.arrivals).toEqual({ sent: 0, failed: 0 });
    expect((await outboxFor(soonId)).filter((p) => p.title.includes("is due at"))).toHaveLength(1);
  });
});

import { test, expect } from "@playwright/test";
import {
  resetEmulators,
  seedUser,
  uniqueEmail,
  getIdToken,
  createAsUser,
  callFunction,
  readBooking,
  anonymousSession,
} from "../support/emulator.js";

/**
 * The booking write path.
 *
 * Bookings used to be written straight from the browser with rules that only
 * checked `userId`, which left the email address, price and time to the client
 * — and `onBookingCreated` mails whatever address is on the document. These
 * specs pin the replacement: the collection is read-only, and the callables
 * price and validate everything server-side.
 *
 * No browser is involved; these drive the emulator's REST and callable
 * endpoints directly.
 */

/** 10:00 WAT (09:00 UTC) on the next open day at least two days out. */
function nextOpenSlot(daysAhead = 2) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysAhead);
  d.setUTCHours(9, 0, 0, 0);
  // Monday is the salon's day off, and Sunday only opens at 1pm, so a 10:00
  // slot needs Tuesday–Saturday. WAT is UTC+1 year round, so 09:00Z is always
  // the same calendar day in Lagos.
  while (d.getUTCDay() === 1 || d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

// Priced at ₦10,000 for 120 minutes in src/data/services.json.
const SERVICE = "Barrel Twist";

async function signedInUser(label, overrides = {}) {
  const user = await seedUser({ email: uniqueEmail(label), ...overrides });
  return { user, idToken: await getIdToken(user) };
}

test.describe("bookings collection rules", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test("a client cannot write a booking document directly", async () => {
    const { user, idToken } = await signedInUser("rules-booking");

    const status = await createAsUser(idToken, {
      collection: "bookings",
      fields: {
        userId: { stringValue: user.uid },
        userEmail: { stringValue: user.email },
        totalAmount: { integerValue: "10000" },
        startTime: { stringValue: nextOpenSlot() },
      },
    });

    expect(status).toBe(403);
  });

  test("a booking naming someone else's email is refused too", async () => {
    // The abuse this closes: `onBookingCreated` sends confirmation mail to
    // whatever `userEmail` says, so a writable collection is a mail relay.
    const { user, idToken } = await signedInUser("rules-relay");

    const status = await createAsUser(idToken, {
      collection: "bookings",
      fields: {
        userId: { stringValue: user.uid },
        userEmail: { stringValue: "victim@example.com" },
        totalAmount: { integerValue: "0" },
        startTime: { stringValue: nextOpenSlot() },
      },
    });

    expect(status).toBe(403);
  });
});

test.describe("createBooking callable", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test("prices the booking from the server's own catalogue", async () => {
    const { user, idToken } = await signedInUser("call-create");
    const startTime = nextOpenSlot();

    const { result, error } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime },
      idToken
    );

    expect(error).toBeUndefined();
    expect(result.totalAmount).toBe(10000);

    const booking = await readBooking(result.bookingId);
    expect(booking.userId).toBe(user.uid);
    // Derived from the auth token, never from the request body.
    expect(booking.userEmail).toBe(user.email);
    expect(booking.status).toBe("pending");
    expect(booking.totalAmount).toBe(10000);
    // 120-minute service, so the server-computed end is two hours later.
    expect(new Date(booking.endTime) - new Date(booking.startTime)).toBe(120 * 60 * 1000);
  });

  test("rejects a start time the salon is closed for", async () => {
    const { idToken } = await signedInUser("call-monday");

    // Walk forward to a Monday.
    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() + 1);
    monday.setUTCHours(9, 0, 0, 0);
    while (monday.getUTCDay() !== 1) monday.setUTCDate(monday.getUTCDate() + 1);

    const { error } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: monday.toISOString() },
      idToken
    );

    expect(error?.message).toContain("closed on Mondays");
  });

  test("rejects a start time in the past", async () => {
    const { idToken } = await signedInUser("call-past");

    const { error } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: "2020-06-03T09:00:00.000Z" },
      idToken
    );

    expect(error?.message).toContain("already passed");
  });

  test("rejects a service that is not in the catalogue", async () => {
    const { idToken } = await signedInUser("call-fake");

    const { error } = await callFunction(
      "createBooking",
      { serviceTitles: ["Free Haircut"], startTime: nextOpenSlot() },
      idToken
    );

    expect(error?.message).toContain("Unknown service");
  });

  test("refuses an unauthenticated caller", async () => {
    const { error } = await callFunction("createBooking", {
      serviceTitles: [SERVICE],
      startTime: nextOpenSlot(),
    });

    expect(error?.status).toBe("UNAUTHENTICATED");
  });

  test("requires a phone number on the profile", async () => {
    const { idToken } = await signedInUser("call-nophone", { mobileNumber: null });

    const { error } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot() },
      idToken
    );

    expect(error?.message).toContain("mobile number");
  });
});

test.describe("guest bookings (anonymous session, no account)", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  const GUEST = { firstName: "Chioma", mobileNumber: "08031234567" };

  test("a guest must say who they are", async () => {
    const { idToken } = await anonymousSession();

    const missing = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot() },
      idToken
    );
    expect(missing.error?.status).toBe("INVALID_ARGUMENT");

    const badPhone = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot(), guest: { firstName: "Chioma", mobileNumber: "0803" } },
      idToken
    );
    expect(badPhone.error?.message).toContain("full mobile number");

    const badEmail = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot(), guest: { ...GUEST, email: "nope" } },
      idToken
    );
    expect(badEmail.error?.message).toContain("email");
  });

  test("a guest booking stores their details, priced by the server", async () => {
    const { uid, idToken } = await anonymousSession();

    const { result, error } = await callFunction(
      "createBooking",
      {
        serviceTitles: [SERVICE],
        startTime: nextOpenSlot(),
        guest: { firstName: "  Chioma ", mobileNumber: "0803 123 4567", email: "Chioma@Example.com" },
      },
      idToken
    );
    expect(error).toBeUndefined();

    const booking = await readBooking(result.bookingId);
    expect(booking.userId).toBe(uid);
    expect(booking.guest).toBe(true);
    expect(booking.userFirstName).toBe("Chioma");
    expect(booking.userMobileNumber).toBe("+2348031234567");
    expect(booking.userEmail).toBe("chioma@example.com");
    expect(booking.totalAmount).toBe(10000);
  });

  test("a guest from abroad books with their own country code", async () => {
    const { idToken } = await anonymousSession();
    const book = (mobileNumber) =>
      callFunction(
        "createBooking",
        { serviceTitles: [SERVICE], startTime: nextOpenSlot(), guest: { firstName: "Amara", mobileNumber } },
        idToken
      );

    // A UK mobile saved as Nigerian is a number nobody answers, so neither form
    // of that mistake gets through: the old page's bare 0… and a stray +234.
    for (const wrong of ["07400123456", "+2347400123456"]) {
      const { error } = await book(wrong);
      expect(error?.message, wrong).toContain("full mobile number");
    }

    const { result, error } = await book("+447400123456");
    expect(error).toBeUndefined();
    expect((await readBooking(result.bookingId)).userMobileNumber).toBe("+447400123456");
  });

  test("a guest can book with no email at all", async () => {
    const { idToken } = await anonymousSession();
    const { result, error } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot(), guest: GUEST },
      idToken
    );
    expect(error).toBeUndefined();
    expect((await readBooking(result.bookingId)).userEmail).toBeNull();
  });

  test("one phone number cannot hold more than three upcoming visits", async () => {
    // Fresh anonymous sessions each time: the cap must follow the phone
    // number, not just the device.
    for (let i = 0; i < 3; i++) {
      const { idToken } = await anonymousSession();
      const { error } = await callFunction(
        "createBooking",
        { serviceTitles: [SERVICE], startTime: nextOpenSlot(2 + i), guest: GUEST },
        idToken
      );
      expect(error).toBeUndefined();
    }

    const { idToken } = await anonymousSession();
    const { error } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot(6), guest: GUEST },
      idToken
    );
    expect(error?.status).toBe("RESOURCE_EXHAUSTED");
  });

  test("a guest can cancel their own booking from the same session", async () => {
    const { idToken } = await anonymousSession();
    const { result } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot(), guest: GUEST },
      idToken
    );

    const { error } = await callFunction("cancelBooking", { bookingId: result.bookingId }, idToken);
    expect(error).toBeUndefined();
    expect((await readBooking(result.bookingId)).status).toBe("cancelled");

    // A different guest session cannot touch it.
    const other = await anonymousSession();
    const again = await callFunction("cancelBooking", { bookingId: result.bookingId }, other.idToken);
    expect(again.error?.status).toBe("NOT_FOUND");
  });
});

test.describe("cancel and reschedule", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  async function bookOne(label) {
    const { user, idToken } = await signedInUser(label);
    const { result } = await callFunction(
      "createBooking",
      { serviceTitles: [SERVICE], startTime: nextOpenSlot() },
      idToken
    );
    return { user, idToken, bookingId: result.bookingId };
  }

  test("a client can cancel their own booking", async () => {
    const { idToken, bookingId } = await bookOne("call-cancel");

    const { error } = await callFunction("cancelBooking", { bookingId }, idToken);
    expect(error).toBeUndefined();

    const booking = await readBooking(bookingId);
    expect(booking.status).toBe("cancelled");
  });

  test("a client cannot cancel someone else's booking", async () => {
    const { bookingId } = await bookOne("call-victim");
    const { idToken: attackerToken } = await signedInUser("call-attacker");

    const { error } = await callFunction("cancelBooking", { bookingId }, attackerToken);

    // Deliberately indistinguishable from a missing booking, so the callable
    // can't be used to enumerate ids.
    expect(error?.status).toBe("NOT_FOUND");
    expect((await readBooking(bookingId)).status).toBe("pending");
  });

  test("rescheduling moves the booking and clears the reminder flag", async () => {
    const { idToken, bookingId } = await bookOne("call-move");
    const newStart = nextOpenSlot(4);

    const { error } = await callFunction(
      "rescheduleBooking",
      { bookingId, startTime: newStart },
      idToken
    );
    expect(error).toBeUndefined();

    const booking = await readBooking(bookingId);
    expect(booking.startTime).toBe(newStart);
    expect(booking.reminderSent).toBe(false);
    // Services and price are not up for renegotiation during a move.
    expect(booking.totalAmount).toBe(10000);
  });

  test("rescheduling into a closed day is refused", async () => {
    const { idToken, bookingId } = await bookOne("call-move-closed");

    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() + 1);
    monday.setUTCHours(9, 0, 0, 0);
    while (monday.getUTCDay() !== 1) monday.setUTCDate(monday.getUTCDate() + 1);

    const { error } = await callFunction(
      "rescheduleBooking",
      { bookingId, startTime: monday.toISOString() },
      idToken
    );

    expect(error?.message).toContain("closed on Mondays");
  });

  test("a cancelled booking cannot be cancelled twice", async () => {
    const { idToken, bookingId } = await bookOne("call-double-cancel");
    await callFunction("cancelBooking", { bookingId }, idToken);

    const { error } = await callFunction("cancelBooking", { bookingId }, idToken);
    expect(error?.message).toContain("already cancelled");
  });
});

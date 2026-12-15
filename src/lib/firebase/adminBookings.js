import { doc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "./config";
import { bookingDayKey } from "@/lib/booking/bookingView";
import { watInstant } from "@/lib/booking/schedule";

/**
 * What the admin booking pages do to a booking. Bookings have no client write
 * path (`firestore.rules`), so each change is a callable that checks the
 * caller is an admin; the pages' live subscriptions pick up the result.
 */

/** One booking, live. `onNext(null)` when it doesn't exist. */
export function subscribeBooking(id, onNext, onError) {
  return onSnapshot(
    doc(db, "bookings", id),
    (snap) => onNext(snap.exists() ? { id: snap.id, ...snap.data() } : null),
    onError
  );
}

/** `attendance`: "came", "no-show", or "pending" to clear the mark. */
export async function setAttendance(bookingId, attendance) {
  const { data } = await httpsCallable(functions, "adminSetAttendance")({ bookingId, attendance });
  return data;
}

/** Emails the client a reminder now. Resolves to `{sentTo}`. */
export async function sendBookingReminder(bookingId) {
  const { data } = await httpsCallable(functions, "adminSendBookingReminder")({ bookingId });
  return data;
}

/** Whether "came / didn't come" applies yet: from the appointment's day on, unless cancelled. */
export function canMarkAttendance(booking, todayKey) {
  if (booking.status === "cancelled") return false;
  const day = bookingDayKey(booking);
  return Boolean(day) && day <= todayKey;
}

/** Whether an emailed reminder can still go: confirmed, still ahead, and there is an address. */
export function canEmailReminder(booking, now = new Date()) {
  if ((booking.status ?? "pending") !== "pending" || !booking.userEmail) return false;
  const start = watInstant(booking.startTime);
  return Boolean(start) && start.getTime() > now.getTime();
}

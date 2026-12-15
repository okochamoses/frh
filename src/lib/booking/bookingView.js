import { fromInstant, watInstant } from "@/lib/booking/schedule";

/**
 * Reading a stored booking for display: its services, its Lagos day and
 * times, and how to reach the client. Shared by the customer's appointments
 * and the admin's booking pages, so both read a booking the same way.
 */

/** One line per service, from the list newer bookings store or the text older ones do. */
export function serviceLines(booking) {
  if (Array.isArray(booking.services) && booking.services.length > 0) {
    return booking.services.map((s, i) => ({
      key: `${s.title}-${i}`,
      title: s.title || "Service",
      price: s.price,
      duration: s.duration,
    }));
  }
  // Older bookings stored one pipe-joined string rather than a list.
  if (booking.servicesText) {
    return booking.servicesText
      .split(" | ")
      .map((title, i) => ({ key: `text-${i}`, title: title.trim() }));
  }
  return [];
}

/** "Knotless Braids, Wash & Condition" */
export function servicesSummary(booking) {
  return serviceLines(booking).map((s) => s.title).join(", ") || "—";
}

/** The booking's Lagos calendar day, "YYYY-MM-DD", or null. */
export function bookingDayKey(booking) {
  const start = watInstant(booking.startTime);
  return start ? fromInstant(start.toISOString()).key : null;
}

/** `{start: "10:00", end: "12:00" | null}` in Lagos time. */
export function bookingTimes(booking) {
  const start = watInstant(booking.startTime);
  const end = watInstant(booking.endTime);
  return {
    start: start ? fromInstant(start.toISOString()).time : "—",
    end: end ? fromInstant(end.toISOString()).time : null,
  };
}

/** Minutes the booking takes, from what it stored. */
export function bookingMinutes(booking) {
  if (Number.isFinite(booking.totalDuration)) return booking.totalDuration;
  const start = watInstant(booking.startTime);
  const end = watInstant(booking.endTime);
  return start && end ? Math.round((end.getTime() - start.getTime()) / 60_000) : null;
}

/**
 * A wa.me link to the client's own number, or null. Numbers are stored as
 * "+2348031234567" or as typed ("08031234567"); WhatsApp wants the digits
 * with the country code.
 */
export function clientWhatsApp(mobileNumber, message) {
  let digits = String(mobileNumber ?? "").replace(/\D/g, "");
  if (digits.startsWith("0")) digits = `234${digits.slice(1)}`;
  if (digits.length < 10) return null;
  return message ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : `https://wa.me/${digits}`;
}

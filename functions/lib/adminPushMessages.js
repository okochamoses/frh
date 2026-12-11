const {watDate, watDateKey} = require("./time");

/**
 * The words on each admin notification. Kept apart from the sending so they
 * can be read, and tested, without FCM.
 *
 * A lock screen shows a line or two, so each one leads with who and when and
 * leaves the detail to the dashboard a tap opens.
 */

const SERVICES_MAX = 70;
const SUMMARY_LINES = 6;

function fmt(date, options) {
    return date.toLocaleString("en-NG", {timeZone: "Africa/Lagos", ...options});
}

/** "10:00", 24h, Lagos time. */
function clock(date) {
    return fmt(date, {hour: "2-digit", minute: "2-digit", hour12: false});
}

function addDaysKey(dateKey, days) {
    const d = new Date(`${dateKey}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

/** "today, 10:00", "tomorrow, 10:00" or "Sat 19 Sept, 10:00". */
function when(iso, now) {
    const date = watDate(iso);
    if (!date) return "an unknown time";
    const key = watDateKey(date);
    const today = watDateKey(now);
    if (key === today) return `today, ${clock(date)}`;
    if (key === addDaysKey(today, 1)) return `tomorrow, ${clock(date)}`;
    return `${fmt(date, {weekday: "short", day: "numeric", month: "short"})}, ${clock(date)}`;
}

function who(booking) {
    const name = typeof booking.userFirstName === "string" ? booking.userFirstName.trim() : "";
    return name || "A client";
}

function what(booking) {
    const text = booking.servicesText ||
        (booking.services ?? []).map((s) => s?.title).filter(Boolean).join(", ") ||
        "Appointment";
    return text.length > SERVICES_MAX ? `${text.slice(0, SERVICES_MAX - 1).trimEnd()}…` : text;
}

function newBookingPush(booking, bookingId, now = new Date()) {
    return {
        title: `New booking, ${when(booking.startTime, now)}`,
        body: `${who(booking)} · ${what(booking)}`,
        tag: `booking-${bookingId}`,
    };
}

function cancelledPush(booking, now = new Date()) {
    return {
        title: `Cancelled: ${when(booking.startTime, now)}`,
        body: `${who(booking)} · ${what(booking)}`,
        tag: `booking-${booking.id}`,
    };
}

function rescheduledPush(booking, previousStartTime, now = new Date()) {
    return {
        title: `Moved to ${when(booking.startTime, now)}`,
        body: `${who(booking)} · was ${when(previousStartTime, now)} · ${what(booking)}`,
        tag: `booking-${booking.id}`,
    };
}

function arrivingPush(booking) {
    const start = watDate(booking.startTime);
    return {
        title: `${who(booking)} is due at ${start ? clock(start) : "the hour"}`,
        body: `${what(booking)} · in about an hour`,
        tag: `booking-${booking.id}`,
        ttlSeconds: 60 * 60,
    };
}

/** `bookings` are today's, already sorted by start time. */
function morningSummaryPush(bookings) {
    const lines = bookings.slice(0, SUMMARY_LINES).map((b) => {
        const start = watDate(b.startTime);
        return `${start ? clock(start) : "–"} ${who(b)} · ${what(b)}`;
    });
    const more = bookings.length - lines.length;
    if (more > 0) lines.push(`+ ${more} more`);
    return {
        title: `Today: ${bookings.length} booking${bookings.length === 1 ? "" : "s"}`,
        body: lines.join("\n"),
        tag: "morning-summary",
        ttlSeconds: 6 * 60 * 60,
    };
}

module.exports = {newBookingPush, cancelledPush, rescheduledPush, arrivingPush, morningSummaryPush};

"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, Mail, MessageCircle, Phone } from "lucide-react";
import { merriweather } from "@/app/fonts";
import { Button } from "@/components/ui/button";
import { formatDuration, formatWat, longDate, naira, shortDate, watToday } from "@/lib/booking/schedule";
import { bookingDayKey, bookingMinutes, bookingTimes, clientWhatsApp, serviceLines } from "@/lib/booking/bookingView";
import { canEmailReminder, canMarkAttendance, sendBookingReminder, subscribeBooking } from "@/lib/firebase/adminBookings";
import { AttendanceToggle, StatusChip } from "@/components/admin/BookingBits";

/**
 * One booking, everything about it: who, what, when, how to reach them, and
 * the two things the salon does from here — remind them, and mark whether
 * they came. Static export, so the id rides in the query string, as on the
 * hairstyle editor.
 */
export default function AdminBookingPage() {
  return (
    <Suspense fallback={<p className="text-sm text-stone-500">Loading…</p>}>
      <BookingDetail />
    </Suspense>
  );
}

function BookingDetail() {
  const id = useSearchParams().get("id");
  const [booking, setBooking] = useState(undefined); // undefined loading, null missing
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!id) {
      setBooking(null);
      return undefined;
    }
    return subscribeBooking(id, setBooking, (err) => {
      console.error("[admin] booking subscription error:", err);
      setError("Couldn't load this booking.");
    });
  }, [id]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (booking === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  if (booking === null) {
    return (
      <div>
        <BackLink day={null} />
        <p className="text-sm text-stone-600">That booking could not be found.</p>
      </div>
    );
  }

  const today = watToday();
  const day = bookingDayKey(booking);
  const { start, end } = bookingTimes(booking);
  const minutes = bookingMinutes(booking);
  const lines = serviceLines(booking);
  const status = booking.status ?? "pending";

  return (
    <div className="mx-auto max-w-2xl">
      <BackLink day={day} />

      <div className="mb-6 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className={`${merriweather.className} truncate text-2xl font-bold text-stone-900`}>
            {booking.userFirstName || "No name"}
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            {[booking.reference, booking.channel === "walk-in" ? "Walk-in" : "Booked online", booking.guest ? "Guest" : "Has an account"]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <StatusChip status={status} />
      </div>

      <div className="space-y-4">
        <Card title="When">
          <p className="text-lg font-semibold text-stone-900">{day ? longDate(day) : "—"}</p>
          <p className="text-stone-600">
            {start}
            {end ? ` to ${end}` : ""}
            {minutes ? ` · ${formatDuration(minutes)}` : ""}
          </p>
        </Card>

        {canMarkAttendance(booking, today) && (
          <Card title="Did they come?">
            <AttendanceToggle booking={booking} size="lg" />
          </Card>
        )}

        <Card title="Booked for">
          <ul className="divide-y divide-stone-100">
            {lines.map((line) => (
              <li key={line.key} className="flex items-baseline justify-between gap-3 py-2 first:pt-0">
                <span className="text-stone-900">
                  {line.title}
                  {Number.isFinite(line.duration) && (
                    <span className="ml-2 text-xs text-stone-400">{formatDuration(line.duration)}</span>
                  )}
                </span>
                {Number.isFinite(line.price) && <span className="tabular-nums text-stone-600">{naira(line.price)}</span>}
              </li>
            ))}
          </ul>
          {Number.isFinite(booking.totalAmount) && (
            <p className="mt-2 flex justify-between border-t border-stone-200 pt-2 font-semibold text-stone-900">
              <span>Total</span>
              <span className="tabular-nums">{naira(booking.totalAmount)}</span>
            </p>
          )}
          {booking.notes && (
            <div className="mt-4 rounded-lg bg-stone-50 p-3 text-sm text-stone-700">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-400">Their note</p>
              <p className="whitespace-pre-line">{booking.notes}</p>
            </div>
          )}
        </Card>

        <Card title="Contact">
          <ContactActions booking={booking} day={day} start={start} />
        </Card>

        <Card title="Reminders">
          <Reminders booking={booking} day={day} start={start} />
        </Card>

        {formatWat(booking.createdAt) && (
          <p className="px-1 pb-4 text-xs text-stone-400">
            Booked {formatWat(booking.createdAt)}
            {booking.createdBy ? ` by ${booking.createdBy}` : ""}
          </p>
        )}
      </div>
    </div>
  );
}

function BackLink({ day }) {
  const today = watToday();
  const href = !day || day === today ? "/admin/bookings" : `/admin/bookings?day=${day}`;
  return (
    <Link href={href} className="-ml-1 mb-4 inline-flex h-10 items-center gap-1 text-sm font-medium text-stone-600 hover:text-stone-900">
      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      {day ? (day === today ? "Today's bookings" : shortDate(day)) : "Bookings"}
    </Link>
  );
}

function Card({ title, children }) {
  return (
    <section className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-stone-400">{title}</h2>
      {children}
    </section>
  );
}

function reminderText(booking, day, start) {
  const name = booking.userFirstName ? ` ${booking.userFirstName}` : "";
  const services = serviceLines(booking).map((s) => s.title).join(", ");
  return (
    `Hi${name}, a quick reminder of your appointment at Flourish Roots Hair on ${day ? longDate(day) : "your booked day"} at ${start}` +
    `${services ? ` (${services})` : ""}. See you soon!`
  );
}

function ContactActions({ booking, day, start }) {
  const phone = booking.userMobileNumber;
  const chat = phone ? clientWhatsApp(phone) : null;
  const linkClass =
    "flex h-11 items-center justify-center gap-2 rounded-lg border border-stone-300 bg-white px-3 text-sm font-medium text-stone-700 hover:bg-stone-50";

  return (
    <div className="space-y-3">
      {phone && <p className="text-stone-900">{phone}</p>}
      {booking.userEmail && <p className="break-all text-stone-900">{booking.userEmail}</p>}
      {!phone && !booking.userEmail && <p className="text-sm text-stone-500">No contact details on this booking.</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {phone && (
          <a href={`tel:${phone.replace(/\s/g, "")}`} className={linkClass}>
            <Phone className="h-4 w-4" aria-hidden="true" /> Call
          </a>
        )}
        {chat && (
          <a href={chat} target="_blank" rel="noreferrer" className={linkClass}>
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
          </a>
        )}
        {booking.userEmail && (
          <a href={`mailto:${booking.userEmail}`} className={linkClass}>
            <Mail className="h-4 w-4" aria-hidden="true" /> Email
          </a>
        )}
      </div>
    </div>
  );
}

function Reminders({ booking, day, start }) {
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState(null); // {kind, text}
  const emailable = canEmailReminder(booking);
  const whatsappReminder = booking.userMobileNumber
    ? clientWhatsApp(booking.userMobileNumber, reminderText(booking, day, start))
    : null;
  const status = booking.status ?? "pending";

  const send = async () => {
    setSending(true);
    setNotice(null);
    try {
      const { sentTo } = await sendBookingReminder(booking.id);
      setNotice({ kind: "ok", text: `Reminder sent to ${sentTo}.` });
    } catch (err) {
      console.error("[admin] reminder failed:", err);
      setNotice({ kind: "error", text: err?.message || "Couldn't send the reminder." });
    } finally {
      setSending(false);
    }
  };

  if (status !== "pending") {
    return <p className="text-sm text-stone-500">Reminders are for confirmed bookings that are still ahead.</p>;
  }

  return (
    <div className="space-y-3">
      {emailable ? (
        <Button type="button" className="h-11 w-full" disabled={sending} onClick={send}>
          <Mail className="h-4 w-4" aria-hidden="true" />
          {sending ? "Sending…" : "Send reminder email"}
        </Button>
      ) : (
        <p className="text-sm text-stone-500">
          {!booking.userEmail
            ? "No email on this booking, so the reminder goes by WhatsApp."
            : "This appointment has started, so there's nothing to remind them of."}
        </p>
      )}

      {whatsappReminder && (
        <a
          href={whatsappReminder}
          target="_blank"
          rel="noreferrer"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-stone-300 bg-white text-sm font-medium text-stone-700 hover:bg-stone-50"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          Remind on WhatsApp
        </a>
      )}

      {notice && (
        <p role="status" className={`text-sm ${notice.kind === "error" ? "text-red-600" : "text-green-700"}`}>
          {notice.text}
        </p>
      )}

      <ul className="space-y-1 text-xs text-stone-500">
        {booking.lastReminderAt && (
          <li>
            Last reminder email: {formatWat(booking.lastReminderAt)}
            {booking.lastReminderBy ? `, sent by ${booking.lastReminderBy}` : ""}
          </li>
        )}
        {booking.userEmail && (
          <li>
            Automatic email an hour before: {booking.reminderSent ? "sent" : "goes out on its own"}
          </li>
        )}
      </ul>
    </div>
  );
}

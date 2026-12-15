"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { merriweather } from "@/app/fonts";
import { addDays, longDate, shortDate, watInstant, watToday } from "@/lib/booking/schedule";
import { bookingDayKey, bookingTimes, servicesSummary } from "@/lib/booking/bookingView";
import { subscribeAllBookings } from "@/lib/firebase/adminService";
import { canMarkAttendance } from "@/lib/firebase/adminBookings";
import { AttendanceToggle, StatusChip } from "@/components/admin/BookingBits";

const SEARCH_LIMIT = 50;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The salon's day: every booking for one date, in time order, each one a tap
 * away from its full details, with came / didn't-come buttons from the day
 * itself onwards. Typing in the search box looks across every date instead.
 *
 * The day lives in the URL (`?day=YYYY-MM-DD`), so coming back from a booking
 * lands on the same day.
 */
export default function AdminBookingsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-stone-500">Loading…</p>}>
      <BookingsDay />
    </Suspense>
  );
}

function BookingsDay() {
  const router = useRouter();
  const params = useSearchParams();
  const today = watToday();
  const requested = params.get("day");
  const day = requested && DAY_KEY.test(requested) ? requested : today;

  const [bookings, setBookings] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    return subscribeAllBookings(setBookings, (err) => {
      console.error("Admin bookings subscription error:", err);
      setError("Couldn't load bookings.");
    });
  }, []);

  const goTo = (key) => router.replace(key === today ? "/admin/bookings" : `/admin/bookings?day=${key}`);

  const { live, cancelled } = useMemo(() => {
    const onDay = (bookings ?? [])
      .filter((b) => bookingDayKey(b) === day)
      .sort((a, b) => (watInstant(a.startTime)?.getTime() ?? 0) - (watInstant(b.startTime)?.getTime() ?? 0));
    return {
      live: onDay.filter((b) => b.status !== "cancelled"),
      cancelled: onDay.filter((b) => b.status === "cancelled"),
    };
  }, [bookings, day]);

  const results = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term || !bookings) return null;
    return bookings
      .filter((b) =>
        [b.reference, b.userFirstName, b.userEmail, b.userMobileNumber, b.servicesText]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
      .slice(0, SEARCH_LIMIT);
  }, [bookings, search]);

  const came = live.filter((b) => b.status === "completed").length;
  const noShow = live.filter((b) => b.status === "no-show").length;
  const toCome = live.length - came - noShow;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-4">
        <h1 className={`${merriweather.className} text-2xl font-bold text-stone-900`}>Bookings</h1>
        <Link
          href="/admin/bookings/new"
          className="flex h-10 items-center rounded-md bg-stone-900 px-3 text-sm font-medium text-white transition-colors hover:bg-stone-700"
        >
          New booking
        </Link>
      </div>

      <label className="relative mb-4 block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" aria-hidden="true" />
        <input
          type="search"
          placeholder="Search all bookings: name, phone, email…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-11 w-full rounded-lg border border-stone-300 bg-white pl-9 pr-3 text-base sm:text-sm"
        />
      </label>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {!error && bookings === null && <p className="text-sm text-stone-500">Loading…</p>}

      {!error && bookings !== null && results && (
        <section aria-label="Search results">
          <p className="mb-3 text-sm text-stone-500">
            {results.length === 0
              ? "No bookings match."
              : `${results.length}${results.length === SEARCH_LIMIT ? "+" : ""} booking${results.length === 1 ? "" : "s"}, newest first`}
          </p>
          <BookingList bookings={results} today={today} showDate />
        </section>
      )}

      {!error && bookings !== null && !results && (
        <section aria-label={longDate(day)}>
          <div className="mb-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => goTo(addDays(day, -1))}
              aria-label="Previous day"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-stone-300 bg-white text-stone-600 hover:bg-stone-50"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <label className="relative flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-lg border border-stone-300 bg-white px-3 text-center">
              <span className="truncate font-semibold text-stone-900">
                {day === today ? "Today, " : day === addDays(today, 1) ? "Tomorrow, " : day === addDays(today, -1) ? "Yesterday, " : ""}
                {longDate(day)}
              </span>
              <input
                type="date"
                value={day}
                onChange={(e) => DAY_KEY.test(e.target.value) && goTo(e.target.value)}
                aria-label="Pick a day"
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
            <button
              type="button"
              onClick={() => goTo(addDays(day, 1))}
              aria-label="Next day"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-stone-300 bg-white text-stone-600 hover:bg-stone-50"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="mb-4 flex min-h-6 items-center justify-between gap-3 text-sm text-stone-500">
            <p>
              {live.length === 0
                ? "No bookings."
                : day <= today
                  ? `${live.length} booking${live.length === 1 ? "" : "s"} · ${came} came · ${noShow} didn't · ${toCome} to mark`
                  : `${live.length} booking${live.length === 1 ? "" : "s"}`}
            </p>
            {day !== today && (
              <button type="button" onClick={() => goTo(today)} className="font-medium text-stone-900 underline underline-offset-4">
                Today
              </button>
            )}
          </div>

          <BookingList bookings={live} today={today} />

          {cancelled.length > 0 && (
            <details className="mt-6">
              <summary className="cursor-pointer text-sm text-stone-500">
                {cancelled.length} cancelled
              </summary>
              <div className="mt-3">
                <BookingList bookings={cancelled} today={today} />
              </div>
            </details>
          )}
        </section>
      )}
    </div>
  );
}

function BookingList({ bookings, today, showDate = false }) {
  if (bookings.length === 0) return null;
  return (
    <ul className="space-y-3">
      {bookings.map((b) => (
        <BookingCard key={b.id} booking={b} today={today} showDate={showDate} />
      ))}
    </ul>
  );
}

function BookingCard({ booking, today, showDate }) {
  const { start, end } = bookingTimes(booking);
  const day = bookingDayKey(booking);
  const status = booking.status ?? "pending";
  const markable = canMarkAttendance(booking, today);
  const faded = status === "cancelled";

  return (
    <li className={`overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm ${faded ? "opacity-60" : ""}`}>
      <Link href={`/admin/bookings/view?id=${booking.id}`} className="flex gap-4 p-4 hover:bg-stone-50">
        <div className="w-14 shrink-0">
          {showDate && day && <p className="text-xs font-medium text-stone-500">{shortDate(day)}</p>}
          <p className="text-lg font-semibold tabular-nums text-stone-900">{start}</p>
          {end && <p className="text-xs tabular-nums text-stone-400">to {end}</p>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate font-semibold text-stone-900">
              {booking.userFirstName || "No name"}
              {booking.channel === "walk-in" && (
                <span className="ml-2 align-middle text-[10px] font-medium uppercase text-stone-400">Walk-in</span>
              )}
            </p>
            {(!markable || status === "cancelled") && <StatusChip status={status} />}
          </div>
          <p className="mt-0.5 line-clamp-2 text-sm text-stone-600">{servicesSummary(booking)}</p>
          {booking.userMobileNumber && <p className="mt-1 text-xs text-stone-400">{booking.userMobileNumber}</p>}
        </div>
        <ChevronRight className="mt-1 h-4 w-4 shrink-0 self-center text-stone-300" aria-hidden="true" />
      </Link>
      {markable && (
        <div className="border-t border-stone-100 px-4 py-3">
          <AttendanceToggle booking={booking} />
        </div>
      )}
    </li>
  );
}

"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import { BOOKING_STATUS_LABELS } from "@/lib/firebase/adminService";
import { setAttendance } from "@/lib/firebase/adminBookings";

const STATUS_STYLES = {
  pending: "bg-emerald-50 text-emerald-700 border-emerald-100",
  completed: "bg-stone-100 text-stone-600 border-stone-200",
  "no-show": "bg-amber-50 text-amber-700 border-amber-100",
  cancelled: "bg-red-50 text-red-600 border-red-100",
};

export function StatusChip({ status = "pending" }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
        STATUS_STYLES[status] ?? STATUS_STYLES.pending
      }`}
    >
      {BOOKING_STATUS_LABELS[status] ?? status}
    </span>
  );
}

/**
 * Two buttons: the client came, or didn't. Tapping the one already chosen
 * clears it, for a mis-tap. The booking's live subscription redraws the
 * result; this only tracks the request in flight.
 */
export function AttendanceToggle({ booking, size = "sm" }) {
  const [busy, setBusy] = useState(null); // the attendance being sent
  const [error, setError] = useState(null);
  const status = booking.status ?? "pending";
  const name = booking.userFirstName || "the client";

  const choose = async (attendance) => {
    const next = status === (attendance === "came" ? "completed" : "no-show") ? "pending" : attendance;
    setBusy(attendance);
    setError(null);
    try {
      await setAttendance(booking.id, next);
    } catch (err) {
      console.error("[admin] attendance failed:", err);
      setError(err?.message || "Couldn't save. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const height = size === "lg" ? "h-12 text-base" : "h-10 text-sm";
  const options = [
    { value: "came", label: "Came", Icon: Check, active: status === "completed", on: "border-emerald-600 bg-emerald-600 text-white" },
    { value: "no-show", label: "Didn't come", Icon: X, active: status === "no-show", on: "border-amber-500 bg-amber-500 text-white" },
  ];

  return (
    <div>
      <div className="flex gap-2" role="group" aria-label={`Did ${name} come?`}>
        {options.map(({ value, label, Icon, active, on }) => (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            disabled={busy !== null}
            onClick={() => choose(value)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border font-medium transition-colors disabled:opacity-60 ${height} ${
              active ? on : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {busy === value ? "Saving…" : label}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

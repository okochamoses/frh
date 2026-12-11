"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  adminPushState,
  isIos,
  refreshAdminPush,
  sendAdminTestPush,
  turnOffAdminPush,
  turnOnAdminPush,
} from "@/lib/firebase/adminPush";

const HINT_DISMISSED_KEY = "frh-admin-push-hint-dismissed";

/**
 * This device's notification state and the actions on it, shared by the
 * header bell and the one-time hint so both always agree.
 */
export function useAdminPush(signedIn) {
  const [state, setState] = useState(null); // null while checking; see adminPushState
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // {kind: "ok" | "error", text}

  // Waits for the admin session: re-registering a token needs it.
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    adminPushState()
      .then((next) => {
        if (cancelled) return;
        setState(next);
        if (next === "on") {
          refreshAdminPush().catch((err) => console.error("[admin] push token refresh failed:", err));
        }
      })
      .catch(() => !cancelled && setState("unsupported"));
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  const run = useCallback(async (action, { ok, error }) => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (ok) setMessage({ kind: "ok", text: typeof ok === "function" ? ok(result) : ok });
      return result;
    } catch (err) {
      console.error("[admin] notifications:", err);
      setMessage({ kind: "error", text: error });
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  // No await before `turnOnAdminPush`: iOS only prompts in direct answer to a tap.
  const turnOn = useCallback(
    () =>
      run(turnOnAdminPush, { error: "Couldn't turn on notifications. Please try again." }).then(
        (next) => next && setState(next)
      ),
    [run]
  );

  const turnOff = useCallback(
    () => run(turnOffAdminPush, { error: "Couldn't turn off notifications." }).then((next) => next && setState(next)),
    [run]
  );

  const test = useCallback(
    () =>
      run(sendAdminTestPush, {
        ok: (result) =>
          result?.sent > 0
            ? "Sent. It should arrive in a few seconds."
            : "No device is registered. Turn notifications off and on again.",
        error: "Couldn't send a test notification.",
      }),
    [run]
  );

  return { state, busy, message, turnOn, turnOff, test };
}

/** The bell in the header, with a small panel to turn notifications on or off. */
export function NotificationsButton({ push }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!push.state) return null;
  const Icon = push.state === "on" ? Bell : BellOff;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={push.state === "on" ? "Notifications on" : "Notifications off"}
        className="flex h-11 w-11 items-center justify-center rounded-md text-stone-500 hover:bg-stone-100"
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close"
            tabIndex={-1}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="dialog"
            aria-label="Notifications"
            className="absolute right-0 top-full z-50 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-stone-200 bg-white p-4 text-sm text-stone-700 shadow-lg"
          >
            <p className="font-semibold text-stone-900">Notifications</p>
            <NotificationsPanel push={push} />
          </div>
        </>
      )}
    </div>
  );
}

function NotificationsPanel({ push }) {
  const { state, busy, message, turnOn, turnOff, test } = push;

  return (
    <div className="mt-2 space-y-3">
      {state === "on" && <p>On for this device.</p>}
      {state === "off" && (
        <p>
          Get a notification here when someone books, cancels or moves a booking, an hour before each client is due,
          and a list of the day&apos;s bookings at 8am.
        </p>
      )}
      {state === "blocked" && (
        <p>
          {isIos()
            ? "Notifications are blocked. Turn them on in Settings → Notifications → FRH Admin."
            : "Notifications are blocked for this site. Allow them in the browser's site settings, then reload."}
        </p>
      )}
      {state === "needs-install" && (
        <p>
          On iPhone, notifications only work in the installed app. Tap Share, then Add to Home Screen, and open it
          from there.
        </p>
      )}
      {state === "unsupported" && <p>This browser can&apos;t show notifications. Try Chrome, or the installed app.</p>}
      {state === "dev" && <p>Notifications only work on the live site, not in local development.</p>}

      {state === "off" && (
        <Button type="button" className="h-11 w-full" disabled={busy} onClick={turnOn}>
          {busy ? "Turning on…" : "Turn on notifications"}
        </Button>
      )}
      {state === "on" && (
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="h-11 flex-1" disabled={busy} onClick={test}>
            Send a test
          </Button>
          <Button type="button" variant="ghost" className="h-11" disabled={busy} onClick={turnOff}>
            Turn off
          </Button>
        </div>
      )}

      {message && (
        <p role="status" className={message.kind === "error" ? "text-red-600" : "text-green-700"}>
          {message.text}
        </p>
      )}
    </div>
  );
}

/** A one-time nudge, above the page, until notifications are on or it is dismissed. */
export function NotificationsHint({ push }) {
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(Boolean(localStorage.getItem(HINT_DISMISSED_KEY)));
    } catch {
      setDismissed(false);
    }
  }, []);

  if (dismissed || push.state !== "off") return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(HINT_DISMISSED_KEY, "1");
    } catch {
      // It shows again next visit.
    }
  };

  return (
    <div className="mb-6 rounded-lg border border-stone-200 bg-white p-3 text-sm text-stone-700">
      <div className="flex items-center gap-3">
        <Bell className="h-4 w-4 shrink-0 text-stone-400" aria-hidden="true" />
        <p className="flex-1">Get a notification on this device when someone books.</p>
        <Button type="button" size="sm" disabled={push.busy} onClick={push.turnOn}>
          Turn on
        </Button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-stone-400 hover:bg-stone-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {push.message?.kind === "error" && (
        <p role="status" className="mt-2 text-red-600">
          {push.message.text}
        </p>
      )}
    </div>
  );
}

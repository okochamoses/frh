/**
 * adminService.js
 *
 * Auth and data access for the admin dashboard (/admin). `bookings` and
 * `users` are otherwise locked to their own owner in firestore.rules — an
 * account only sees everyone's data once its email exists as a document in
 * the `admins` collection, added by hand in the Firebase console. There is no
 * self-service way to grant admin access, on purpose.
 */

import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from "firebase/auth";
import { collection, doc, getDoc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "./config";
import { watInstant } from "@/lib/booking/schedule";

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

/** Throws when the check itself fails (no connection), as opposed to answering "no". */
async function isAdminEmail(email) {
  if (!email) return false;
  try {
    const snap = await getDoc(doc(db, "admins", email.toLowerCase()));
    return snap.exists();
  } catch (err) {
    // firestore.rules only lets a user read their own admins doc, so a
    // permission-denied here just means they aren't one.
    if (err?.code === "permission-denied") return false;
    throw err;
  }
}

/**
 * Subscribes to the admin session. `onChange` is called with
 * `{ status: "signed-out" | "checking" | "not-admin" | "admin" | "offline", user }`,
 * once immediately and again on every sign-in / sign-out.
 *
 * "offline" means the admin check couldn't reach Firestore — the installed
 * app can open without a signal, and calling that "not authorised" would
 * invite a real admin to sign out.
 */
export function subscribeAdminSession(onChange) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user || user.isAnonymous) {
      onChange({ status: "signed-out", user: null });
      return;
    }
    onChange({ status: "checking", user });
    try {
      const admin = await isAdminEmail(user.email);
      onChange({ status: admin ? "admin" : "not-admin", user });
    } catch (err) {
      console.error("[admin] couldn't check admin access:", err);
      onChange({ status: "offline", user });
    }
  });
}

/** True when the admin is running as an installed app rather than in a browser tab. */
export function isInstalledApp() {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

/**
 * Google sign-in. A popup in a browser tab; a full-page redirect in the
 * installed app, because an iOS home-screen app opens the popup in a separate
 * browser that never hands the result back. The redirect works there only
 * because the production authDomain is the site's own domain, so the
 * `/__/auth/handler` round trip stays same-origin.
 */
export async function signInAdminWithGoogle() {
  if (isInstalledApp()) {
    await signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
    return;
  }
  await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
}

/**
 * Finishes a redirect sign-in after the page comes back from Google. `auth`
 * is created without a popup/redirect resolver (config.js), so nothing
 * completes the redirect unless this runs. Resolves to null when there was no
 * redirect to finish.
 */
export async function completeAdminRedirect() {
  return getRedirectResult(auth, browserPopupRedirectResolver);
}

export async function signOutAdmin() {
  await signOut(auth);
}

/**
 * The labels shown for a booking's `status` on the admin dashboard. They agree
 * with the customer's own (`STATUS` in `components/v2/account/Appointments.jsx`:
 * a `pending` booking reads "Confirmed" there too), in the salon's words for
 * the two attendance marks: a `completed` visit is one the client came to.
 */
export const BOOKING_STATUS_LABELS = {
  pending: "Confirmed",
  completed: "Came",
  "no-show": "Didn't come",
  cancelled: "Cancelled",
};

function toRows(snapshot, idField) {
  return snapshot.docs.map((d) => ({ [idField]: d.id, ...d.data() }));
}

/*
 * Both lists read their whole collection and sort in the browser, which is
 * slow and will not stay acceptable forever. It is deliberate for now, for a
 * reason that has to be fixed first: `startTime` holds two encodings — older
 * naive-WAT strings ("2026-09-20T10:00:00") and true UTC instants ("…Z") —
 * and Firestore can only order a string field lexicographically. Those two
 * shapes sort against each other as if the naive rows were an hour later than
 * they are, so `orderBy("startTime")` does not return the newest bookings; it
 * returns the newest-looking text. Paired with a `limit`, that does not just
 * misorder the page, it picks the wrong rows for it.
 *
 * `watInstant` resolves both encodings to the real moment, so sorting here is
 * correct where sorting in the query is not. `createdAt` on `users` has its
 * own version of the problem: the Firestore rule admits a subset of the
 * allowed fields, so a profile written without it is legal — and `orderBy`
 * drops documents that lack the field, silently, which is a worse failure
 * than a slow page.
 *
 * The precondition for paginating is normalising `startTime` to one encoding
 * and backfilling `createdAt`; until then, slow and complete beats fast and
 * quietly wrong.
 */

/** Every booking, newest appointment first. */
export function subscribeAllBookings(onNext, onError) {
  return onSnapshot(
    collection(db, "bookings"),
    (snapshot) => {
      const rows = toRows(snapshot, "id");
      rows.sort((a, b) => (watInstant(b.startTime)?.getTime() ?? 0) - (watInstant(a.startTime)?.getTime() ?? 0));
      onNext(rows);
    },
    onError
  );
}

/** Every customer profile, newest sign-up first. */
export function subscribeAllCustomers(onNext, onError) {
  return onSnapshot(
    collection(db, "users"),
    (snapshot) => {
      const rows = toRows(snapshot, "uid");
      rows.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onNext(rows);
    },
    onError
  );
}

/** Everyone who asked for the guide or joined the newsletter, newest first. */
export function subscribeNewsletter(onNext, onError) {
  return onSnapshot(
    collection(db, "newsletter_subscribers"),
    (snapshot) => {
      const rows = snapshot.docs.map((d) => ({ ...d.data(), email: d.id }));
      const when = (s) => s.consentAt ?? s.subscribedAt ?? "";
      rows.sort((a, b) => String(when(b)).localeCompare(String(when(a))));
      onNext(rows);
    },
    onError
  );
}

/**
 * Brings Kit's list and ours into line.
 *
 * @returns {Promise<{added: number, left: number, remaining: number}>}
 */
export async function syncKit() {
  try {
    const { data } = await httpsCallable(functions, "adminSyncKit", { timeout: 180_000 })();
    return data;
  } catch (err) {
    // The function is only deployed once the salon's Kit key is in place, and
    // a call to one that isn't there fails as "internal" or "not-found".
    const missing = err?.code === "functions/internal" || err?.code === "functions/not-found";
    throw new Error(missing ? "Kit isn't connected yet. Nothing was changed." : err.message);
  }
}

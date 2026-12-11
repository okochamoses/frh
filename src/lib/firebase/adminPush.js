import { getApp } from "firebase/app";
import { httpsCallable } from "firebase/functions";
import { functions, USE_EMULATOR } from "./config";
import { isInstalledApp } from "./adminService";

/**
 * Push notifications on the device the admin app is running on.
 *
 * The phone subscribes through FCM against the admin app's own service worker
 * (public/admin/sw.js, which draws each notification), and the token goes to
 * `registerAdminPushToken` so the booking functions can reach it.
 *
 * Firebase's built-in web push key is used unless
 * NEXT_PUBLIC_FIREBASE_VAPID_KEY names the project's own.
 */

const TOKEN_KEY = "frh-admin-push-token";
const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY || undefined;
const SW_URL = "/admin/sw.js";
const SW_SCOPE = "/admin/";

export function isIos() {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; the touch points give it away.
  return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

function storedToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function storeToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage blocked: the switch just reads "off" next visit.
  }
}

/**
 * Where this device stands:
 * - "on": subscribed and registered
 * - "off": can be turned on
 * - "blocked": the person said no; only the phone's settings can undo that
 * - "needs-install": iPhone/iPad in a browser tab, where Safari offers no push
 * - "unsupported": this browser has no web push
 * - "dev": not available outside the live site (no FCM under the emulator,
 *   and the service worker only runs in a production build)
 */
export async function adminPushState() {
  if (typeof window === "undefined") return "unsupported";
  if (USE_EMULATOR || process.env.NODE_ENV !== "production") return "dev";
  if (isIos() && !isInstalledApp()) return "needs-install";
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return "unsupported";
  }
  const { isSupported } = await import("firebase/messaging");
  if (!(await isSupported())) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && storedToken() ? "on" : "off";
}

async function currentToken() {
  await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
  // Subscribing needs an active worker, and Firebase only waits for one it
  // registered itself. Every admin page sits inside the worker's scope, so
  // `ready` is this registration once it is active.
  const registration = await navigator.serviceWorker.ready;
  const { getMessaging, getToken } = await import("firebase/messaging");
  return getToken(getMessaging(getApp()), { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
}

async function register(token) {
  await httpsCallable(functions, "registerAdminPushToken")({ token, userAgent: navigator.userAgent });
  storeToken(token);
}

/**
 * Asks for permission and registers this device. Call it straight from a tap:
 * iOS only shows the permission prompt in response to one, so nothing may be
 * awaited before `requestPermission`.
 */
export async function turnOnAdminPush() {
  const permission = await Notification.requestPermission();
  if (permission === "denied") return "blocked";
  if (permission !== "granted") return "off";
  await register(await currentToken());
  return "on";
}

/** Stops this device receiving, here and on the server. */
export async function turnOffAdminPush() {
  const token = storedToken();
  storeToken(null);
  await Promise.allSettled([
    token ? httpsCallable(functions, "unregisterAdminPushToken")({ token }) : null,
    navigator.serviceWorker
      .getRegistration(SW_SCOPE)
      .then((registration) => registration?.pushManager.getSubscription())
      .then((subscription) => subscription?.unsubscribe()),
  ]);
  return "off";
}

/**
 * FCM can replace a device's token. On each launch with notifications on,
 * re-read it and re-register if it moved, so the server never holds a dead one.
 */
export async function refreshAdminPush() {
  const token = await currentToken();
  if (token && token !== storedToken()) await register(token);
}

export async function sendAdminTestPush() {
  const { data } = await httpsCallable(functions, "sendAdminTestPush")({});
  return data;
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, LogOut, Mail, Scissors, Share, Users, X } from "lucide-react";
import { merriweather } from "@/app/fonts";
import { Button } from "@/components/ui/button";
import {
  completeAdminRedirect,
  isInstalledApp,
  signInAdminWithGoogle,
  signOutAdmin,
  subscribeAdminSession,
} from "@/lib/firebase/adminService";
import { CatalogueSync } from "@/lib/booking/useCatalogue";
import { isIos } from "@/lib/firebase/adminPush";
import { NotificationsButton, NotificationsHint, useAdminPush } from "@/components/admin/AdminNotifications";

const NAV = [
  { href: "/admin/bookings", label: "Bookings", icon: CalendarDays },
  { href: "/admin/services", label: "Hairstyles", icon: Scissors },
  { href: "/admin/customers", label: "Customers", icon: Users },
  { href: "/admin/newsletter", label: "Newsletter", icon: Mail },
];

/**
 * Everything the admin dashboard draws around a page: the sign-in gate, the
 * header, and — on a phone — a bottom tab bar in place of the header's nav,
 * since the dashboard installs as an app (public/admin/manifest.webmanifest)
 * and is mostly used one-handed.
 *
 * The layout above this stays a server component so it can declare the
 * manifest and home-screen metadata.
 */
export default function AdminShell({ children }) {
  const pathname = usePathname();
  const [session, setSession] = useState({ status: "checking", user: null });
  // An installed app signs in by redirect, so the page it comes back to has a
  // result to collect before "signed out" can be believed.
  const [finishingRedirect, setFinishingRedirect] = useState(true);
  const [signInError, setSignInError] = useState(null);
  const push = useAdminPush(session.status === "admin");

  useEffect(() => subscribeAdminSession(setSession), []);

  useEffect(() => {
    if (!isInstalledApp()) {
      setFinishingRedirect(false);
      return;
    }
    completeAdminRedirect()
      .catch((err) => {
        console.error("[admin] redirect sign-in failed:", err);
        setSignInError("Sign-in failed. Please try again.");
      })
      .finally(() => setFinishingRedirect(false));
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/admin/sw.js", { scope: "/admin/" })
      .then(() => navigator.serviceWorker.ready)
      .then((registration) => {
        // Scripts this page fetched before the worker took over, so the app
        // can still start the first time it is opened without a signal.
        const urls = performance
          .getEntriesByType("resource")
          .map((entry) => entry.name)
          .filter((url) => url.includes("/_next/static/"));
        registration.active?.postMessage({ type: "cache-static", urls });
      })
      .catch((err) => {
        console.error("[admin] service worker registration failed:", err);
      });
  }, []);

  // A signed-out phone must stop receiving the salon's bookings.
  const handleSignOut = async () => {
    if (push.state === "on") await push.turnOff();
    await signOutAdmin();
  };

  const handleSignIn = async () => {
    setSignInError(null);
    try {
      await signInAdminWithGoogle();
    } catch (err) {
      if (err?.code !== "auth/popup-closed-by-user") {
        setSignInError("Sign-in failed. Please try again.");
      }
    }
  };

  if (session.status === "checking" || (finishingRedirect && session.status === "signed-out")) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-100">
        <p className="text-sm text-stone-500">Loading…</p>
      </div>
    );
  }

  if (session.status === "offline") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-100 px-4">
        <div className="w-full max-w-sm rounded-xl border border-stone-200 bg-white p-8 text-center shadow-sm">
          <p className={`${merriweather.className} text-lg font-bold text-stone-900`}>You&apos;re offline</p>
          <p className="mt-3 text-sm text-stone-500">Connect to the internet to see bookings.</p>
          <Button type="button" className="mt-6 w-full" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (session.status === "signed-out" || session.status === "not-admin") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-100 px-4">
        <div className="w-full max-w-sm rounded-xl border border-stone-200 bg-white p-8 text-center shadow-sm">
          <p className={`${merriweather.className} text-lg font-bold text-stone-900`}>
            Flourish Roots Admin
          </p>

          {session.status === "not-admin" && (
            <p className="mt-4 text-sm text-red-600">
              {session.user?.email} isn&apos;t authorised for the admin dashboard.
            </p>
          )}
          {signInError && <p className="mt-4 text-sm text-red-600">{signInError}</p>}

          <Button type="button" className="mt-6 w-full" onClick={handleSignIn}>
            Sign in with Google
          </Button>

          {session.status === "not-admin" && (
            <button
              type="button"
              onClick={() => signOutAdmin()}
              className="mt-4 text-xs text-stone-400 underline underline-offset-4"
            >
              Sign out
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stone-100">
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white pt-[env(safe-area-inset-top)] md:static">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 md:flex-wrap md:px-6 md:py-4">
          <p className={`${merriweather.className} font-bold text-stone-900`}>
            Flourish Roots Admin
          </p>

          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                  pathname?.startsWith(item.href)
                    ? "bg-stone-900 text-white"
                    : "text-stone-600 hover:bg-stone-100"
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="-mr-2 flex items-center gap-1 md:mr-0 md:gap-3">
            <NotificationsButton push={push} />
            <span className="hidden text-sm text-stone-500 md:inline">{session.user?.email}</span>
            <Button type="button" variant="outline" size="sm" className="hidden md:inline-flex" onClick={handleSignOut}>
              Sign out
            </Button>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label={`Sign out ${session.user?.email ?? ""}`.trim()}
              className="flex h-11 w-11 items-center justify-center rounded-md text-stone-500 hover:bg-stone-100 md:hidden"
            >
              <LogOut className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* The walk-in desk books from the live menu; keep it current. */}
      <CatalogueSync />
      <main className="mx-auto max-w-6xl px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-6 md:px-6 md:py-8">
        <InstallHint />
        <NotificationsHint push={push} />
        {children}
      </main>

      <nav
        aria-label="Admin"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="flex">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = pathname?.startsWith(href);
            return (
              <li key={href} className="flex-1">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium ${
                    active ? "text-stone-900" : "text-stone-400"
                  }`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

const INSTALL_DISMISSED_KEY = "frh-admin-install-dismissed";

/**
 * A one-line nudge to install the dashboard, on a phone or tablet only and
 * never once it is installed. Android hands us an install prompt to trigger;
 * iOS has no such API, so it gets the Share → Add to Home Screen steps.
 */
function InstallHint() {
  const [mode, setMode] = useState(null); // null | "prompt" | "ios"
  const [promptEvent, setPromptEvent] = useState(null);

  useEffect(() => {
    if (isInstalledApp()) return;
    try {
      if (localStorage.getItem(INSTALL_DISMISSED_KEY)) return;
    } catch {
      // Storage blocked: show the hint; dismissing just won't stick.
    }

    if (isIos()) {
      setMode("ios");
      return;
    }

    const onPrompt = (event) => {
      event.preventDefault();
      setPromptEvent(event);
      setMode("prompt");
    };
    const onInstalled = () => setMode(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!mode) return null;

  const dismiss = () => {
    setMode(null);
    try {
      localStorage.setItem(INSTALL_DISMISSED_KEY, "1");
    } catch {
      // Nothing to do; it shows again next visit.
    }
  };

  const install = async () => {
    if (!promptEvent) return;
    promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    setPromptEvent(null);
    if (outcome === "accepted") setMode(null);
  };

  return (
    <div className="mb-6 flex items-center gap-3 rounded-lg border border-stone-200 bg-white p-3 text-sm text-stone-700 lg:hidden">
      <p className="flex-1">
        {mode === "ios" ? (
          <>
            Install this app: tap <Share className="inline h-4 w-4 align-text-bottom" aria-label="Share" /> then{" "}
            <strong className="font-semibold">Add to Home Screen</strong>.
          </>
        ) : (
          "Install the admin app for quicker access."
        )}
      </p>
      {mode === "prompt" && (
        <Button type="button" size="sm" onClick={install}>
          Install
        </Button>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-stone-400 hover:bg-stone-100"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

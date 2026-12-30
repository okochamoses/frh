"use client";

import { useState } from "react";
import { track } from "@/lib/analytics";

/**
 * Where this visitor came from: the link's own label if it has one (the text
 * message link arrives as `utm_source=sms`), otherwise the form they used.
 */
export function signupSource(fallback) {
  if (typeof window === "undefined") return fallback;
  return new URLSearchParams(window.location.search).get("utm_source") || fallback;
}

/**
 * Sending for the two guide forms, so they cannot drift apart: the section at
 * the foot of most pages, and the one on /free-guide.
 *
 * @param {string} formName  Recorded as the source when the link carried none
 */
export function useGuideSignup(formName) {
  const [status, setStatus] = useState("idle"); // idle | loading | done | error
  const [error, setError] = useState("");

  function fail(message) {
    setStatus("error");
    setError(message);
  }

  async function submit({ email, newsletter, ...rest }) {
    if (status === "loading") return;
    if (!email.trim()) {
      fail("Please enter your email address.");
      return;
    }

    setStatus("loading");
    setError("");
    const source = signupSource(formName);
    try {
      /*
       * Imported here rather than at the top of the file: Firebase is about
       * 145kB, and most visitors to these pages never touch the form.
       */
      const { requestGuide } = await import("@/lib/firebase/newsletterService");
      await requestGuide({ email: email.trim(), newsletter, source, ...rest });
      setStatus("done");
      track("guide_signup", { source, newsletter: newsletter ? "yes" : "no" });
    } catch (err) {
      fail(err.message);
    }
  }

  return { status, error, submit };
}

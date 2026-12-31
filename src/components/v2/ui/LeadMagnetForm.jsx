"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import Button from "@/components/v2/ui/Button";
import NewsletterOptIn from "@/components/v2/ui/NewsletterOptIn";
import PhoneField from "@/components/v2/ui/PhoneField";
import { signupSource, useGuideSignup } from "@/components/v2/ui/useGuideSignup";
import { DEFAULT_COUNTRY, isValidMobile, mobileHint, normaliseMobile } from "@/lib/phone";

/**
 * The guide sign-up on /free-guide, which is also where the short link in the
 * salon's text messages (/guide) lands.
 *
 * First name is optional and says so: an optional field that looks required is
 * the commonest reason a one-field form becomes a two-field drop-off. The
 * success state replaces the form rather than sitting above it, so nobody
 * submits twice wondering whether it worked.
 *
 * Someone arriving from a text is also asked for their number. The salon texts
 * every client each Thursday; matching a number to an email is what lets it
 * write to that person instead. Nobody else sees the field.
 */
export default function LeadMagnetForm({ tone = "light" }) {
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [newsletter, setNewsletter] = useState(false);
  const [mobile, setMobile] = useState("");
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [mobileError, setMobileError] = useState("");
  // Read after mount: the page is a static file, so the server render cannot
  // know which link brought someone here.
  const [fromText, setFromText] = useState(false);
  const { status, error, submit, doneRef } = useGuideSignup("free-guide");

  useEffect(() => setFromText(signupSource("") === "sms"), []);

  const dark = tone === "dark";

  function onSubmit(event) {
    event.preventDefault();
    const typed = mobile.trim();
    if (typed && !isValidMobile(typed, country)) {
      setMobileError(mobileHint(country));
      return;
    }
    setMobileError("");
    submit({
      email,
      newsletter,
      firstName: firstName.trim(),
      mobileNumber: typed ? normaliseMobile(typed, country) : "",
    });
  }

  if (status === "done") {
    return (
      <div
        ref={doneRef}
        className={`flex scroll-my-32 items-start gap-4 rounded-v2-2xl p-6 ${
          dark ? "bg-white/10 text-white" : "bg-cream-100 text-ink"
        }`}
        role="status"
      >
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-mustard text-ink"
        >
          <Check className="h-4 w-4" />
        </span>
        <div>
          <p className="font-display text-v2-h3 uppercase leading-none">
            Check your inbox
          </p>
          <p
            className={`mt-2 text-v2-body-sm ${
              dark ? "text-white/70" : "text-ink-soft"
            }`}
          >
            The guide is on its way. If it is not there in a few minutes, look
            in your promotions or spam folder — it sometimes lands there first.
          </p>
        </div>
      </div>
    );
  }

  const fieldClass = `h-12 w-full rounded-full border px-5 text-v2-body outline-none transition-colors duration-200 ease-out ${
    dark
      ? "border-white/25 bg-white/10 text-white placeholder:text-white/40 focus:border-white"
      : "border-ink/20 bg-white text-ink placeholder:text-ash focus:border-ink"
  }`;
  const labelClass = `type-eyebrow ${dark ? "!text-white/55" : ""}`;

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <div className="grid gap-2">
        <label htmlFor="lead-first-name" className={labelClass}>
          First name <span className="normal-case tracking-normal">(optional)</span>
        </label>
        <input
          id="lead-first-name"
          name="firstName"
          type="text"
          autoComplete="given-name"
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
          placeholder="So we know who we are writing to"
          className={fieldClass}
        />
      </div>

      <div className="grid gap-2">
        <label htmlFor="lead-email" className={labelClass}>
          Email address
        </label>
        <input
          id="lead-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@email.com"
          aria-describedby={error ? "lead-error" : undefined}
          aria-invalid={status === "error" || undefined}
          className={fieldClass}
        />
      </div>

      {fromText && (
        <PhoneField
          variant="guide"
          label="The number we text you on"
          optional
          value={mobile}
          onChange={setMobile}
          country={country}
          onCountryChange={setCountry}
          error={mobileError}
          hint="Tick the box below too, and we can email you instead of texting."
        />
      )}

      <NewsletterOptIn
        className="mt-1"
        dark={dark}
        checked={newsletter}
        onChange={setNewsletter}
        note="You'll get the guide either way. Unsubscribe any time."
      />

      {error && (
        <p
          id="lead-error"
          role="alert"
          className={`text-v2-body-sm ${dark ? "text-mustard" : "text-slat-ink"}`}
        >
          {error}
        </p>
      )}

      <Button
        type="submit"
        variant="book"
        withArrow
        loading={status === "loading"}
        className="mt-1 w-full"
      >
        {status === "loading" ? "Sending" : "Send me the guide"}
      </Button>
    </form>
  );
}

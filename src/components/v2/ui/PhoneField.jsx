"use client";

/**
 * A mobile number field with a country picker in front of it.
 *
 * The picker is set to Nigeria and shows only the dialling code (+234), which
 * is enough for a Nigerian client to ignore and for anyone else to notice. It
 * is a real <select> laid invisibly over that code, so phones open their own
 * country list and screen readers hear "Country code, Nigeria (+234)".
 *
 * A number that arrives with its own code — pasted or autofilled as
 * +44 7400 123456 — is read as that country's straight away, and moves into
 * the picker when the field is left, so the two never disagree on screen.
 *
 * `variant` matches the field to its neighbours: "booking" for the booking
 * flow and the admin desk (Steps.jsx's Field), "account" for sign-up and the
 * account page (ui/Input), "guide" for the white pills on /free-guide.
 */

import { useId } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { ALL_COUNTRIES, COMMON_COUNTRIES, countryOf, mobilePlaceholder, splitMobile } from "@/lib/phone";

const STYLES = {
  booking: {
    wrap: "",
    label: "mb-1.5 block text-xs font-semibold",
    box: "h-12 rounded-v2-lg bg-white focus-within:border-ink",
    border: "border-ash/60",
    errorBorder: "border-red-600",
    input: "px-3.5 text-sm font-medium placeholder:text-ash",
    hint: "mt-1.5 text-xs text-ink-soft",
    error: "mt-1.5 text-xs text-red-700",
  },
  account: {
    wrap: "flex flex-col gap-2",
    label: "text-v2-label font-semibold uppercase tracking-wider text-ink-soft",
    box: "h-12 rounded-v2-lg bg-cream-100 transition-colors duration-200 ease-out focus-within:border-ink focus-within:ring-2 focus-within:ring-ink/30",
    border: "border-latte",
    errorBorder: "border-red-700",
    input: "px-4 text-v2-body placeholder:text-ink-soft",
    hint: "text-v2-body-sm text-ink-soft",
    error: "text-v2-body-sm text-red-700",
  },
  guide: {
    wrap: "grid gap-2",
    label: "type-eyebrow [&>span]:normal-case [&>span]:tracking-normal",
    box: "h-12 rounded-full bg-white transition-colors duration-200 ease-out focus-within:border-ink",
    border: "border-ink/20",
    errorBorder: "border-red-700",
    input: "px-4 text-v2-body placeholder:text-ash",
    hint: "text-v2-body-sm text-ink-soft",
    error: "text-v2-body-sm text-red-700",
  },
};

const optionLabel = (c) => `${c.name} (+${c.code})`;

/*
 * The site's keyboard focus ring (v2.css, `.v2-root :focus-visible`) goes on
 * whichever element has focus, which here would ring the number alone and
 * leave the code outside it. It is moved to the whole field instead, written
 * as raw properties because tailwind-merge (in `cn`) drops `outline` when it
 * sits beside `outline-2`.
 */
const FOCUS_RING =
  "has-[:focus-visible]:[outline:2px_solid_var(--color-brand-primary)] has-[:focus-visible]:[outline-offset:2px]";

export default function PhoneField({
  id: idProp,
  label,
  value,
  onChange,
  country,
  onCountryChange,
  error,
  hint,
  required,
  optional,
  placeholder,
  variant = "booking",
  onBlur,
  ...input
}) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const s = STYLES[variant] ?? STYLES.booking;
  const current = countryOf(country);
  const describedBy = error || hint ? `${id}-hint` : undefined;

  const handleBlur = (e) => {
    onBlur?.(e);
    if (!/^\s*(?:\+|00)/.test(value ?? "")) return;
    const split = splitMobile(value, current.iso);
    if (split.number === value) return;
    onCountryChange(split.country);
    onChange(split.number);
  };

  return (
    <div className={s.wrap}>
      <label htmlFor={id} className={s.label}>
        {label}
        {optional && <span className="font-medium text-ink-soft"> (optional)</span>}
      </label>
      <div className={cn("flex w-full items-stretch border", s.box, FOCUS_RING, error ? s.errorBorder : s.border)}>
        <div
          className={cn(
            "relative flex shrink-0 items-center gap-1 rounded-l-[inherit] border-r border-inherit pl-3.5 pr-2.5",
            "text-sm font-semibold text-ink has-[:focus-visible]:bg-ink/10"
          )}
        >
          <span aria-hidden="true" className="tabular-nums">
            +{current.code}
          </span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-ink-soft" />
          <select
            aria-label="Country code"
            value={current.iso}
            onChange={(e) => onCountryChange(e.target.value)}
            disabled={input.disabled}
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 !outline-none"
          >
            {/* A short list first, then everyone. A value in both is fine:
                the browser shows the first match as selected. */}
            <optgroup label="Most used">
              {COMMON_COUNTRIES.map((c) => (
                <option key={`common-${c.iso}`} value={c.iso}>
                  {optionLabel(c)}
                </option>
              ))}
            </optgroup>
            <optgroup label="All countries">
              {ALL_COUNTRIES.map((c) => (
                <option key={c.iso} value={c.iso}>
                  {optionLabel(c)}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required={required || undefined}
          aria-required={required ? "true" : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          placeholder={placeholder ?? mobilePlaceholder(current.iso)}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={handleBlur}
          className={cn(
            "h-full min-w-0 flex-1 rounded-r-[inherit] bg-transparent text-ink !outline-none disabled:opacity-50",
            s.input
          )}
          {...input}
        />
      </div>
      {error ? (
        <p id={`${id}-hint`} role="alert" className={s.error}>
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className={s.hint}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/**
 * Mobile numbers, from any country, in one place.
 *
 * Every phone field on the site has a country picker beside it, set to
 * Nigeria. A number is read against the chosen country unless it carries its
 * own code (+44…, 0044…), and it is always stored in E.164 (+447400123456),
 * which is what the salon's call and WhatsApp buttons need.
 *
 * Nigeria is checked more strictly than anywhere else, against its real mobile
 * ranges. That is what stops a UK number typed the way it is dialled at home
 * (07400 123456) from passing as Nigerian and being saved as +2347400123456.
 * Other countries are checked against the pattern their numbers follow, from
 * libphonenumber's data (see phoneCountries.js).
 *
 * The server has its own, looser copy of the rules in `functions/lib/guest.js`
 * (a separate deploy with its own module system). Change both together.
 */

import { MAIN_COUNTRY_FOR_CODE, PHONE_COUNTRIES } from "./phoneCountries";

export const DEFAULT_COUNTRY = "NG";

const BY_ISO = new Map(
  PHONE_COUNTRIES.map(([iso, name, code, trunk, pattern]) => [iso, { iso, name, code, trunk, pattern }])
);

/** Every country, A to Z, as `{iso, name, code, trunk, pattern}`. */
export const ALL_COUNTRIES = [...BY_ISO.values()];

/** Where most of the salon's clients' numbers are from, offered above the full list. */
export const COMMON_COUNTRIES = ["NG", "GB", "US", "CA", "GH"].map((iso) => BY_ISO.get(iso));

/** The country for an ISO code, falling back to Nigeria for anything unknown. */
export const countryOf = (iso) => BY_ISO.get(iso) ?? BY_ISO.get(DEFAULT_COUNTRY);

/**
 * Nigerian mobiles after the 0: 070–072, 080–081 and 090–091, then eight
 * digits. The blocks are libphonenumber's mobile ranges for Nigeria, kept
 * whole so a newly issued prefix inside them is not refused.
 */
const NG_MOBILE = /^(?:7[0-2]|8[01]|9[01])\d{8}$/;

/** How people type a number (spaces, dashes, brackets, dots); not how it is stored. */
export const stripSpacing = (value) => String(value ?? "").replace(/[\s().\/\u2010-\u2015-]/g, "");

// Compiled on first use: most visitors only ever need Nigeria's.
const compiled = new Map();
function fits(country, digits) {
  if (!compiled.has(country.iso)) compiled.set(country.iso, new RegExp(`^(?:${country.pattern})$`));
  return compiled.get(country.iso).test(digits);
}

/**
 * The national number (no trunk prefix, no country code), or null when the
 * digits can't be a number in that country.
 */
function nationalNumber(country, digits) {
  if (country.iso === "NG") {
    const n = digits.startsWith("0") ? digits.slice(1) : digits;
    return NG_MOBILE.test(n) ? n : null;
  }
  // The 0 in 07400… (or the 1 in 1 202…, the 8 in 8 912…) is dialled only at
  // home. Dropped when what is left is a whole number, kept otherwise.
  const { trunk } = country;
  if (trunk && digits.startsWith(trunk) && fits(country, digits.slice(trunk.length))) {
    return digits.slice(trunk.length);
  }
  return fits(country, digits) ? digits : null;
}

/**
 * Reads a number as typed, against the country picked for it.
 *
 * @param {string} value What was typed, pasted or autofilled.
 * @param {string} [countryIso] The country picked beside the field.
 * @returns {{country: string, code: string, national: string, e164: string} | null}
 */
export function parseMobile(value, countryIso = DEFAULT_COUNTRY) {
  let s = stripSpacing(value);
  if (!s) return null;
  const chosen = countryOf(countryIso);
  if (s.startsWith("00")) s = `+${s.slice(2)}`;

  const result = (country, national) =>
    national ? { country: country.iso, code: country.code, national, e164: `+${country.code}${national}` } : null;

  if (s.startsWith("+")) {
    const digits = s.slice(1);
    if (!/^\d+$/.test(digits)) return null;
    // Dialling codes are prefix-free: the first one that matches is the one.
    for (const length of [1, 2, 3]) {
      const code = digits.slice(0, length);
      const main = BY_ISO.get(MAIN_COUNTRY_FOR_CODE[code]);
      if (!main) continue;
      // Keep the picked country when it shares the code (Canada under +1).
      const country = chosen.code === code ? chosen : main;
      return result(country, nationalNumber(country, digits.slice(length)));
    }
    return null;
  }

  if (!/^\d+$/.test(s)) return null;
  // As dialled at home, or with the country code but no plus (2348031234567).
  const national =
    nationalNumber(chosen, s) ??
    (s.startsWith(chosen.code) ? nationalNumber(chosen, s.slice(chosen.code.length)) : null);
  return result(chosen, national);
}

export function isValidMobile(value, countryIso = DEFAULT_COUNTRY) {
  return parseMobile(value, countryIso) !== null;
}

/**
 * E.164 (+2348031234567, +447400123456): the one shape every number is stored
 * in. Something that isn't a number comes back with only its spacing removed,
 * so comparing two of them still works.
 */
export function normaliseMobile(value, countryIso = DEFAULT_COUNTRY) {
  return parseMobile(value, countryIso)?.e164 ?? stripSpacing(value);
}

/** A Nigerian number the way Nigerians write it: `0803 123 4567`. */
const nigerianLocal = (national) => `0${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;

/**
 * For reading, not storing: `+2347031144832` → `0703 114 4832`,
 * `+447400123456` → `+44 7400123456`. Anything else is shown as given.
 */
export function displayMobile(value) {
  const p = parseMobile(value);
  if (!p) return value;
  return p.country === "NG" ? nigerianLocal(p.national) : `+${p.code} ${p.national}`;
}

/**
 * A stored number taken apart for a phone field: the country for the picker
 * and the rest for the box. Anything unreadable goes in the box as it is, with
 * `fallback` picked.
 *
 * @returns {{country: string, number: string}}
 */
export function splitMobile(value, fallback = DEFAULT_COUNTRY) {
  const p = parseMobile(value, fallback);
  if (!p) return { country: countryOf(fallback).iso, number: value ?? "" };
  return { country: p.country, number: p.country === "NG" ? nigerianLocal(p.national) : p.national };
}

/** What the field shows before anything is typed. */
export const mobilePlaceholder = (countryIso) => (countryOf(countryIso).iso === "NG" ? "0803 123 4567" : "");

/** The one wording for a number that won't do, so it reads the same wherever it is asked for. */
export function mobileHint(countryIso = DEFAULT_COUNTRY) {
  const country = countryOf(countryIso);
  return country.iso === "NG"
    ? "Enter a full Nigerian mobile number, like 0803 123 4567. Not a Nigerian number? Change +234 to your country."
    : `Enter a full mobile number for ${country.name}.`;
}

export const MOBILE_HINT = mobileHint(DEFAULT_COUNTRY);

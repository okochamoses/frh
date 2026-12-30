/**
 * Guest bookings: a booking made without an account.
 *
 * The v2 booking page signs a guest in anonymously, so every booking still has
 * an owner (`userId`) and the callable can still see who is asking. What a
 * guest does not have is a profile, so they send their contact details with
 * the booking and this module decides whether to believe them.
 *
 * The phone number is required and the email optional. The salon reaches
 * clients by phone and WhatsApp; the email is only for the confirmation.
 */

const {validateEmail} = require("./validators");

/**
 * Phone numbers from any country, sent as E.164 (+447400123456).
 *
 * The site reads what the client typed against the country they picked and
 * sends E.164; `src/lib/phone.js` holds the full rules. This is the backstop,
 * deliberately looser: any well-formed international number, except that a
 * Nigerian one must be in a real mobile range (070–072, 080–081, 090–091).
 * That keeps a UK 07400… number from being stored as +2347400….
 *
 * A bare 0… number is still read as Nigerian, as every number was before the
 * country picker, so an open tab on the old page keeps working.
 */
const E164 = /^\+[1-9]\d{6,14}$/;
const NG_MOBILE = /^\+234(?:7[0-2]|8[01]|9[01])\d{8}$/;
const MOBILE_ERROR =
    "Enter a full mobile number. For a number outside Nigeria, start with + and the country code.";
const MAX_NAME_LENGTH = 60;

/**
 * How many upcoming bookings one guest may hold, counted separately per
 * device (anonymous uid), per phone number and per email.
 *
 * Anonymous sign-in is free, so without these caps the callable would let
 * anyone fill the salon's diary, or send booking confirmations to a stranger's
 * inbox, simply by varying the details.
 */
const MAX_UPCOMING_PER_GUEST = 3;

/** Stores every number the same way, so the salon can dial straight from an email. */
function normaliseMobile(value) {
    let compact = String(value ?? "").replace(/[\s\-().]/g, "");
    if (compact.startsWith("00")) compact = `+${compact.slice(2)}`;
    else if (compact.startsWith("0")) compact = `+234${compact.slice(1)}`;
    // +234 (0) 803…: the Nigerian trunk zero kept after the country code.
    if (compact.startsWith("+2340")) compact = `+234${compact.slice(5)}`;
    return compact;
}

/** The number in E.164 if it will do, otherwise null. */
function parseMobile(value) {
    const mobile = normaliseMobile(value);
    if (!E164.test(mobile)) return null;
    if (mobile.startsWith("+234") && !NG_MOBILE.test(mobile)) return null;
    return mobile;
}

/**
 * Validates the details a guest sent. Returns the cleaned contact, or
 * `{error}` with a message written for the customer.
 *
 * @param {unknown} guest
 * @returns {{firstName: string, mobileNumber: string, email: string|null} | {error: string}}
 */
function parseGuest(guest) {
    if (!guest || typeof guest !== "object") {
        return {error: "Please tell us your name and phone number."};
    }

    const firstName = String(guest.firstName ?? "").replace(/\s+/g, " ").trim();
    if (!firstName) return {error: "Please tell us your name."};
    if (firstName.length > MAX_NAME_LENGTH) return {error: "That name is too long."};

    const mobileNumber = parseMobile(guest.mobileNumber);
    if (!mobileNumber) return {error: MOBILE_ERROR};

    let email = null;
    if (guest.email !== undefined && guest.email !== null && String(guest.email).trim() !== "") {
        email = String(guest.email).trim().toLowerCase();
        if (!validateEmail(email).valid) return {error: "That email address doesn't look right."};
    }

    return {firstName, mobileNumber, email};
}

module.exports = {parseGuest, normaliseMobile, parseMobile, MOBILE_ERROR, MAX_UPCOMING_PER_GUEST};

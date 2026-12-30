import { httpsCallable } from "firebase/functions";
import { rememberJoined } from "@/lib/newsletter";
import { auth, functions } from "./config";

const FALLBACK = "That did not go through. Check your connection and try again.";

/**
 * Asks for the free hair guide by email.
 *
 * The `requestGuide` function saves the address, sends the email, and only
 * answers once the mail server has taken it, so a resolved promise means a
 * guide is on its way.
 *
 * @param {object} request
 * @param {string} request.email
 * @param {string} [request.firstName]
 * @param {string} [request.mobileNumber]  E.164
 * @param {boolean} request.newsletter     True only if they ticked the box
 * @param {string} request.source          Where they signed up, e.g. "sms"
 */
export async function requestGuide(request) {
  try {
    await httpsCallable(functions, "requestGuide")(request);
  } catch (err) {
    // Our own refusals are written for the visitor. The SDK's are not: it
    // reports a bare "internal" or "unavailable" when the call never landed.
    const written = err?.message && err.message !== err.code?.replace("functions/", "") && err.code !== "functions/internal";
    const friendly = new Error(written ? err.message : FALLBACK);
    friendly.cause = err;
    throw friendly;
  }
  if (request.newsletter) rememberJoined();
}

/**
 * Adds the person who just opened an account to the newsletter, because they
 * ticked the box. Never throws: the account is open either way.
 */
export async function joinNewsletter() {
  try {
    // A guest who has just signed up still holds the token from before they
    // had an email address, and the server reads the address from the token.
    await auth.currentUser?.getIdToken(true);
    await httpsCallable(functions, "joinNewsletter")();
    rememberJoined();
  } catch (err) {
    console.error("[newsletter] could not join:", err);
  }
}

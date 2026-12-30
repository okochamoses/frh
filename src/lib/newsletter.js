/**
 * The newsletter list as the browser sees it: what the admin page works out
 * from it, and what this device remembers.
 *
 * Who is on the list is decided in functions/lib/subscribers.js. `status` and
 * `kitState` are explained there and in functions/lib/kit.js.
 */

const JOINED_KEY = "frh:newsletter";

/** Whether someone joined on this device, so the box isn't offered to them again. */
export function joinedOnThisDevice() {
  try {
    return window.localStorage.getItem(JOINED_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberJoined() {
  try {
    window.localStorage.setItem(JOINED_KEY, "1");
  } catch {
    // Storage is blocked. They are on the list; they just get asked again.
  }
}

// ── The admin page ───────────────────────────────────────────────────────────

/** Mirrors isMember in functions/lib/subscribers.js. */
export const isMember = (s) => s.status === "active" && Boolean(s.consentAt);

/**
 * The numbers that should come off the Thursday text list: members, who get
 * the email instead, and people who have since left, who asked for our news to
 * stop. Someone whose email address doesn't work stays on texts.
 */
export function numbersToStopTexting(subscribers) {
  const chosen = subscribers.filter(
    (s) => s.mobileNumber && s.kitState !== "bounced" && (isMember(s) || s.status === "unsubscribed")
  );
  return [...new Set(chosen.map((s) => s.mobileNumber))];
}

/** Where someone stands, in the salon's words. */
export function standing(s) {
  if (s.status === "unsubscribed") return "Unsubscribed";
  return isMember(s) ? "Newsletter" : "Guide only";
}

/** What the salon needs to know about a member's place in Kit, or null for everyone else. */
export function kitNote(s) {
  if (!isMember(s)) return null;
  if (s.kitState === "bounced") return "Email address doesn't work";
  if (s.kitState === "cancelled" || s.kitState === "complained") return "Rejoined. Turn back on in Kit";
  return s.kitId ? "In Kit" : "Not sent to Kit yet";
}

/** Where someone said yes, or asked for the guide. */
const SOURCE_LABELS = {
  sms: "Text message",
  "free-guide": "Guide page",
  site: "Guide form",
  booking: "Booking",
  account: "New account",
};

export function sourceLabel(s) {
  const source = s.consentSource ?? s.source;
  return SOURCE_LABELS[source] ?? source ?? "—";
}

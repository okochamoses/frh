const crypto = require("crypto");
const {initializeApp} = require("firebase-admin/app");
const {setGlobalOptions} = require("firebase-functions");

initializeApp();
const {getAuth} = require("firebase-admin/auth");
const {onDocumentCreated, onDocumentWritten} = require("firebase-functions/v2/firestore");
const {onRequest, onCall, HttpsError} = require("firebase-functions/v2/https");
const {defineSecret} = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const mailService = require("./lib/mail/MailService");
const {
    createBooking: writeBooking,
    reassignBookings,
    countUpcomingBookings,
    getUserProfile,
    getBookingById,
    cancelBooking: writeCancellation,
    rescheduleBooking: writeReschedule,
    markBookingComplete,
    claimReminder,
    clearReminderSent,
    getUnremindedBookingsInWindow,
    getBookingsInWindow,
    claimAdminDigest,
    claimAdminReminder,
    clearAdminReminder,
    claimAdminMorningPush,
    releaseAdminMorningPush,
    ATTENDANCE_STATUS,
    setAttendance,
    recordManualReminder,
    isAdminEmail,
    findVerifiedAccount,
    linkWalkInBookings,
    serverTimestamp,
} = require("./lib/adminBookingService");
const {watDate, watDateKey} = require("./lib/time");
const {validateSlot, validateWalkInSlot} = require("./lib/bookingRules");
const {lookup} = require("./lib/serviceCatalogue");
const {parseGuest, MAX_UPCOMING_PER_GUEST} = require("./lib/guest");
const {parseNotes} = require("./lib/notes");
const {
    parseSignup,
    recordSignup,
    recordOptIn,
    releaseGuide,
    findByUnsubscribeToken,
    unsubscribe: writeUnsubscribe,
} = require("./lib/subscribers");
const kit = require("./lib/kit");
const {saveAdminPushToken, deleteAdminPushToken, sendAdminPush} = require("./lib/adminPush");
const {
    newBookingPush,
    cancelledPush,
    rescheduledPush,
    arrivingPush,
    morningSummaryPush,
} = require("./lib/adminPushMessages");

const MAIL_SECRETS = ["SMTP_USER", "SMTP_PASS"];

setGlobalOptions({maxInstances: 10});

const DARK = "#120D07";
const GOLD = "#DDA15E";
const FUNCTION_BASE = "https://us-central1-flourish-roots.cloudfunctions.net";

// Where the public site lives, for links a client follows out of an email.
//
// Under the emulator this points at a local dev server instead: a manage link
// generated on a developer's machine is only worth anything if it opens the app
// they are actually running, and the production default sends them to a host
// that has neither the page nor the booking. `SITE_BASE` overrides both — set
// it in production too if the site moves to its own domain.
const DEV_SITE_BASE = `http://localhost:${process.env.SITE_PORT || 3000}`;
const SITE_BASE =
    process.env.SITE_BASE ||
    (process.env.FUNCTIONS_EMULATOR === "true" ? DEV_SITE_BASE : "https://www.flourishrootshair.com");

// A fixed, published-in-source key used only under the emulator, so local
// dev keeps working without anyone having to set a secret by hand. It must
// never be reachable in production — `resolveBookingSecret` only returns it
// when `FUNCTIONS_EMULATOR === "true"`.
const DEV_BOOKING_SECRET = "dev-only-booking-secret-do-not-use-in-prod";
let warnedAboutDevBookingSecret = false;

/**
 * The key `bookingToken`/`verifyToken` sign with, resolved once per call.
 *
 * `BOOKING_SECRET` has never actually been set, so every token minted so far
 * was signed with an empty string — worthless as a secret, since anyone who
 * knows the algorithm can reproduce it from the booking id alone. Rather than
 * silently signing with `""`, this fails closed: no configured secret means
 * no valid tokens, except under the emulator where a fixed dev key keeps
 * local booking flows usable.
 */
function resolveBookingSecret() {
    const configured = process.env.BOOKING_SECRET;
    if (typeof configured === "string" && configured) {
        return configured;
    }
    if (process.env.FUNCTIONS_EMULATOR === "true") {
        if (!warnedAboutDevBookingSecret) {
            logger.warn("BOOKING_SECRET is unset; using a fixed development key under the emulator.");
            warnedAboutDevBookingSecret = true;
        }
        return DEV_BOOKING_SECRET;
    }
    return null;
}

/**
 * `purpose` scopes the token to the one power it grants: a "manage" token
 * only ever authorises the customer's own view/cancel/reschedule flow, and a
 * "complete" token only ever authorises the owner's mark-complete flow. The
 * two must never verify against each other — that ambiguity is the flaw this
 * scoping removes.
 */
function bookingToken(bookingId, purpose, secret) {
    return crypto.createHmac("sha256", secret).update(`${bookingId}:${purpose}`).digest("hex");
}

function makeCompleteUrl(bookingId, review, secret) {
    if (!secret) return null;
    const token = bookingToken(bookingId, "complete", secret);
    return `${FUNCTION_BASE}/completeBooking?id=${bookingId}&token=${token}&review=${review}`;
}

/**
 * The client's own link to move or cancel this booking.
 *
 * A guest books with a name and a phone number and never creates an account,
 * so there is no "my bookings" page for them to sign in to. This link is how
 * they reach the one booking they made — from any device, for as long as the
 * appointment is still ahead of them — instead of having to WhatsApp the salon
 * and wait for someone to answer.
 */
function makeManageUrl(bookingId, secret) {
    if (!secret) return null;
    return `${SITE_BASE}/booking/manage?ref=${bookingId}&t=${bookingToken(bookingId, "manage", secret)}`;
}

function verifyToken(bookingId, purpose, token, secret) {
    if (!secret) return false;
    const expected = bookingToken(bookingId, purpose, secret);
    try {
        return crypto.timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(expected, "hex"));
    } catch {
        return false;
    }
}

function htmlPage(res, title, message, isError = false) {
    res.set("Content-Type", "text/html").send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title} — FRH</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #f5f5f0; font-family: Georgia, serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; }
    .card { background: #fff; border-radius: 12px; box-shadow: 0 2px 16px rgba(0,0,0,0.07); max-width: 460px; width: 100%; overflow: hidden; }
    .bar { height: 4px; background: ${isError ? "#BD2E2E" : GOLD}; }
    .header { background: ${DARK}; padding: 24px 32px; text-align: center; }
    .header p { color: ${GOLD}; font-size: 18px; letter-spacing: 0.04em; }
    .body { padding: 32px; text-align: center; }
    h1 { font-size: 22px; color: ${DARK}; margin-bottom: 12px; }
    p { font-size: 15px; color: rgba(18,13,7,0.65); line-height: 1.7; font-family: Arial, sans-serif; }
  </style>
</head>
<body>
  <div class="card">
    <div class="bar"></div>
    <div class="header"><p>Flourish Roots Hair</p></div>
    <div class="body">
      <h1>${title}</h1>
      <p>${message}</p>
    </div>
  </div>
</body>
</html>`);
}

// ── Welcome email on new user ─────────────────────────────────────────────────

exports.sendWelcomeEmail = onDocumentCreated(
    {document: "users/{uid}", secrets: ["SMTP_USER", "SMTP_PASS"]},
    async (event) => {
        const {email, firstName} = event.data.data();

        if (!email) {
            logger.warn("sendWelcomeEmail: no email on user doc", {uid: event.params.uid});
            return;
        }

        try {
            await mailService.sendWelcomeEmail({to: email, firstName});
            logger.info("Welcome email sent", {email});
        } catch (err) {
            logger.error("Failed to send welcome email", {email, err});
        }
    }
);

// ── Booking confirmation + owner notification ─────────────────────────────────

exports.onBookingCreated = onDocumentCreated(
    {document: "bookings/{bookingId}", secrets: ["SMTP_USER", "SMTP_PASS", "BOOKING_SECRET"]},
    async (event) => {
        const booking = event.data.data();
        const bookingId = event.params.bookingId;
        const secret = resolveBookingSecret();

        if (booking.status === "cancelled") {
            logger.info("onBookingCreated: booking created cancelled, no mail", {bookingId});
            return;
        }

        if (booking.status === "completed") {
            // A visit recorded after the fact — the client has already left the
            // chair, so "your booking is confirmed" would be a lie, and the
            // owner notification would tell the salon something the salon just
            // typed in. Branching on status rather than channel matters: a
            // `served: false` walk-in is still "pending" and must get the
            // ordinary confirmation below.
            if (booking.userEmail) {
                try {
                    await mailService.sendServiceCompleteWithReview({to: booking.userEmail, booking});
                    logger.info("Service-complete email sent to client", {to: booking.userEmail});
                } catch (err) {
                    logger.error("Failed to send service-complete email", {error: err});
                }
            } else {
                logger.info("No client email on completed walk-in; no mail sent", {bookingId});
            }
            return;
        }

        if (!secret) {
            logger.error(
                "[onBookingCreated] BOOKING_SECRET is unset; omitting manage/complete links.",
                {bookingId}
            );
        }

        const completeUrl = makeCompleteUrl(bookingId, false, secret);
        const completeReviewUrl = makeCompleteUrl(bookingId, true, secret);
        const manageUrl = makeManageUrl(bookingId, secret);
        const bookingWithUrls = {...booking, completeUrl, completeReviewUrl, manageUrl};

        // A guest who booked with only a phone number has no email. The salon
        // confirms with them by phone; the owner notification still goes out.
        // A walk-in was typed at the desk, so the desk needs no ping about it.
        const [clientResult, ownerResult, pushResult] = await Promise.allSettled([
            booking.userEmail ?
                mailService.sendBookingConfirmation({to: booking.userEmail, booking: bookingWithUrls}) :
                Promise.resolve("skipped"),
            mailService.sendOwnerNotification(bookingWithUrls),
            booking.channel === "walk-in" ?
                Promise.resolve("walk-in") :
                sendAdminPush(newBookingPush(booking, bookingId)),
        ]);

        if (pushResult.status === "rejected") {
            logger.error("Failed to send admin push for new booking", {bookingId, error: pushResult.reason});
        }

        if (!booking.userEmail) {
            logger.info("No client email on booking; confirmation left to the salon", {bookingId});
        } else if (clientResult.status === "fulfilled") {
            logger.info("Confirmation email sent to client", {to: booking.userEmail});
        } else {
            logger.error("Failed to send confirmation to client", {error: clientResult.reason});
        }

        if (ownerResult.status === "fulfilled") {
            logger.info("Owner notification sent");
        } else {
            logger.error("Failed to send owner notification", {error: ownerResult.reason});
        }
    }
);

// ── Booking write path (callable) ─────────────────────────────────────────────
//
// Bookings used to be written straight from the browser, with Firestore rules
// checking only that `userId` matched the caller. Everything else — the email
// we then send to, the price, the time, the status — was whatever the client
// typed. That made `onBookingCreated` an authenticated mail relay through the
// salon's SMTP account. These callables are the only write path now; the
// client sends service titles and a start time, and nothing else is trusted.
//
// Overlapping appointments are deliberately allowed: several stylists work in
// parallel, so two clients booking the same slot is normal.

/**
 * The caller's identity, or a typed error.
 *
 * Guests on the v2 booking page are signed in anonymously: they have a uid but
 * no email, and their contact details travel with the booking instead. Every
 * other provider must come with an email address.
 */
function requireCaller(request) {
    const auth = request.auth;
    if (!auth) {
        throw new HttpsError("unauthenticated", "Please sign in to manage a booking.");
    }
    const anonymous = auth.token?.firebase?.sign_in_provider === "anonymous";
    const email = auth.token?.email ?? null;
    if (!anonymous && !email) {
        throw new HttpsError("failed-precondition", "Your account has no email address.");
    }
    return {uid: auth.uid, email, anonymous};
}

/**
 * Contact details for a guest booking, after checking the guest isn't holding
 * too many upcoming visits already.
 */
async function guestContact(uid, rawGuest) {
    const guest = parseGuest(rawGuest);
    if (guest.error) {
        throw new HttpsError("invalid-argument", guest.error);
    }

    const nowIso = new Date().toISOString();
    const counts = await Promise.all([
        countUpcomingBookings("userId", uid, nowIso),
        countUpcomingBookings("userMobileNumber", guest.mobileNumber, nowIso),
        guest.email ? countUpcomingBookings("userEmail", guest.email, nowIso) : 0,
    ]);
    if (counts.some((n) => n >= MAX_UPCOMING_PER_GUEST)) {
        throw new HttpsError(
            "resource-exhausted",
            "You already have a few visits booked. Please call or WhatsApp the salon to book more."
        );
    }

    return {
        userEmail: guest.email,
        userFirstName: guest.firstName,
        userMobileNumber: guest.mobileNumber,
        guest: true,
    };
}

/**
 * The booking a manage request may act on, or a typed error.
 *
 * There are two ways to reach a booking. A signed-in client owns it. A guest
 * does not have an account to sign into, so their confirmation email carries a
 * signed link instead, and `token` proves they hold it — which is how someone
 * who booked with a name and a phone number can still move or cancel their own
 * appointment from a phone that has never seen this site before.
 *
 * Both routes land on the same checks below, so a token is a way in, never a
 * way past the rules.
 */
async function authoriseBooking(request) {
    const {bookingId, token} = request.data ?? {};
    if (typeof bookingId !== "string" || !bookingId) {
        throw new HttpsError("invalid-argument", "No booking specified.");
    }

    const booking = await getBookingById(bookingId);

    if (typeof token === "string" && token) {
        if (!verifyToken(bookingId, "manage", token, resolveBookingSecret())) {
            throw new HttpsError("not-found", "That booking could not be found.");
        }
        return requireLiveBooking(booking, booking?.userId ?? null);
    }

    return requireLiveBooking(booking, requireCaller(request).uid);
}

function requireLiveBooking(booking, uid) {
    // Same error for "not found" and "not yours" so the callable can't be used
    // to probe which booking ids exist.
    if (!booking || booking.userId !== uid) {
        throw new HttpsError("not-found", "That booking could not be found.");
    }
    if (booking.status === "cancelled") {
        throw new HttpsError("failed-precondition", "That booking is already cancelled.");
    }
    if (booking.status === "completed") {
        throw new HttpsError("failed-precondition", "That appointment has already happened.");
    }
    const start = watDate(booking.startTime);
    if (!start || start.getTime() <= Date.now()) {
        throw new HttpsError(
            "failed-precondition",
            "That appointment has already started. Please call the salon."
        );
    }
    return booking;
}

exports.createBooking = onCall(
    {cors: true, secrets: ["BOOKING_SECRET"]},
    async (request) => {
        const {uid, email, anonymous} = requireCaller(request);
        const {serviceTitles, startTime, guest, notes, newsletter} = request.data ?? {};

        let priced;
        try {
            priced = await lookup(serviceTitles);
        } catch (err) {
            throw new HttpsError("invalid-argument", err.message);
        }

        const slot = validateSlot(startTime, priced.totalDuration);
        if (!slot.ok) {
            throw new HttpsError("out-of-range", slot.reason);
        }

        const note = parseNotes(notes);
        if (note.error) {
            throw new HttpsError("invalid-argument", note.error);
        }

        let contact;
        if (anonymous) {
            contact = await guestContact(uid, guest);
        } else {
            const profile = await getUserProfile(uid);
            if (!profile?.mobileNumber) {
                throw new HttpsError(
                    "failed-precondition",
                    "Please add a mobile number to your profile before booking."
                );
            }
            contact = {
                userEmail: email,
                userFirstName: profile.firstName ?? null,
                userMobileNumber: profile.mobileNumber,
            };
        }

        const {bookingId, reference} = await writeBooking({
            userId: uid,
            ...contact,

            services: priced.services,
            servicesText: priced.servicesText,
            totalAmount: priced.totalPrice,
            totalDuration: priced.totalDuration,
            notes: note.notes,

            startTime: slot.start.toISOString(),
            endTime: slot.end.toISOString(),

            status: "pending",
            reminderSent: false,
        });

        logger.info("Booking created", {bookingId, uid, guest: anonymous});

        // The booking stands whatever happens here.
        if (newsletter === true && contact.userEmail) {
            try {
                await recordOptIn({
                    email: contact.userEmail,
                    firstName: contact.userFirstName,
                    mobileNumber: contact.userMobileNumber,
                    source: "booking",
                });
            } catch (err) {
                logger.error("[createBooking] newsletter opt-in not saved", {bookingId, err});
            }
        }

        // The caller just created this booking, so handing them its manage
        // link now is what lets a guest keep hold of it — they have no
        // account to sign back into, and the email only reaches them if
        // they gave one.
        const manageUrl = makeManageUrl(bookingId, resolveBookingSecret());
        if (!manageUrl) {
            logger.error("[createBooking] BOOKING_SECRET is unset; omitting manage link.", {bookingId});
        }

        return {
            bookingId,
            reference,
            startTime: slot.start.toISOString(),
            endTime: slot.end.toISOString(),
            totalAmount: priced.totalPrice,
            manageUrl,
        };
    }
);

/**
 * The admin caller's identity, or a typed error.
 *
 * `requireCaller` cannot be reused here: it *permits* anonymous callers and
 * returns a null email, which is exactly right for a guest booking and
 * exactly wrong for a staff-only path. This mirrors `firestore.rules`'s
 * `isAdmin()` predicate for predicate, including `email_verified` — the rules
 * comment there explains why that check exists (an allowlisted address could
 * otherwise be claimed by anyone who registers it first), and dropping it
 * here would reopen that hole through the callable.
 */
async function requireAdminCaller(request) {
    const auth = request.auth;
    if (!auth) {
        throw new HttpsError("unauthenticated", "Please sign in.");
    }
    const email = auth.token?.email ?? null;
    if (!email || auth.token?.email_verified !== true) {
        throw new HttpsError("permission-denied", "Not authorised.");
    }
    if (!(await isAdminEmail(email))) {
        throw new HttpsError("permission-denied", "Not authorised.");
    }
    return {uid: auth.uid, email: email.toLowerCase()};
}

/**
 * Records a booking from the admin dashboard — either a future appointment
 * taken over the phone or at the desk (`served: false`), or a visit that has
 * already happened (`served: true`).
 *
 * The `served` discriminator is the safety mechanism. A future booking is the
 * public booking with a different typist: `validateSlot` runs completely
 * unchanged, so that path carries zero new risk. A served visit has no
 * `startTime` in the payload at all — the server reads the clock instead —
 * so `validateWalkInSlot`'s relaxed checks have no attacker-controllable input
 * to relax anything against.
 *
 * `parseGuest` is called directly, never through `guestContact`: that helper
 * couples parsing to `MAX_UPCOMING_PER_GUEST`, which must not apply when the
 * salon itself is typing — a regular who visits weekly is not an abuse signal.
 *
 * `userId` is `null` unless the typed email matches a verified account
 * (`findVerifiedAccount`). It is deliberately never the admin's own uid or a
 * shared sentinel: `reassignBookings` moves every booking a uid owns, so
 * either choice would turn one admin-typed email into a loaded gun aimed at
 * that uid's entire history. A `null` `userId` is exactly the marker
 * `claimWalkInBookings` reconciles on later.
 */
exports.adminCreateBooking = onCall(
    {cors: true, secrets: ["BOOKING_SECRET"]},
    async (request) => {
        const {email: adminEmail} = await requireAdminCaller(request);
        const {serviceTitles, customer, served, startTime, notes} = request.data ?? {};

        // The desk can still record a style the salon has taken off the online
        // menu: hidden means "not bookable online", not "no longer done".
        let priced;
        try {
            priced = await lookup(serviceTitles, {allowHidden: true});
        } catch (err) {
            throw new HttpsError("invalid-argument", err.message);
        }

        const guest = parseGuest(customer);
        if (guest.error) {
            throw new HttpsError("invalid-argument", guest.error);
        }

        const note = parseNotes(notes);
        if (note.error) {
            throw new HttpsError("invalid-argument", note.error);
        }

        const slot = served ?
            validateWalkInSlot(priced.totalDuration) :
            validateSlot(startTime, priced.totalDuration);
        if (!slot.ok) {
            throw new HttpsError("out-of-range", slot.reason);
        }

        const matchedAccount = guest.email ? await findVerifiedAccount(guest.email) : null;

        const {bookingId, reference} = await writeBooking({
            userId: matchedAccount?.uid ?? null,
            ...(matchedAccount ? {} : {guest: true}),

            userEmail: matchedAccount?.email ?? guest.email,
            userFirstName: guest.firstName,
            userMobileNumber: guest.mobileNumber,

            services: priced.services,
            servicesText: priced.servicesText,
            totalAmount: priced.totalPrice,
            totalDuration: priced.totalDuration,
            notes: note.notes,

            startTime: slot.start.toISOString(),
            endTime: slot.end.toISOString(),

            channel: "walk-in",
            createdBy: adminEmail,

            ...(served ?
                {status: "completed", completedAt: serverTimestamp(), reminderSent: true} :
                {status: "pending", reminderSent: false}),
        });

        logger.info("Walk-in booking created", {
            bookingId,
            adminEmail,
            served: !!served,
            matchedUserId: matchedAccount?.uid ?? null,
        });

        // A served visit is already over; `requireLiveBooking` would reject a
        // completed booking anyway, so minting a manage link that 404s is
        // worse than none.
        const manageUrl = served ? null : makeManageUrl(bookingId, resolveBookingSecret());
        if (!served && !manageUrl) {
            logger.error("[adminCreateBooking] BOOKING_SECRET is unset; omitting manage link.", {bookingId});
        }

        return {
            bookingId,
            reference,
            startTime: slot.start.toISOString(),
            endTime: slot.end.toISOString(),
            totalAmount: priced.totalPrice,
            status: served ? "completed" : "pending",
            matchedUserId: matchedAccount?.uid ?? null,
            manageUrl,
        };
    }
);

// ── Admin push notifications ──────────────────────────────────────────────────
//
// The installed admin app registers each phone it runs on; the booking
// functions above and the 15-minute scheduler below send to them
// (`lib/adminPush.js`). Only admins can register, and a device stops receiving
// as soon as its admin leaves the `admins` list.

function requirePushToken(request) {
    const {token} = request.data ?? {};
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) {
        throw new HttpsError("invalid-argument", "No notification token.");
    }
    return token;
}

exports.registerAdminPushToken = onCall(
    {cors: true},
    async (request) => {
        const {uid, email} = await requireAdminCaller(request);
        const token = requirePushToken(request);
        const {userAgent} = request.data;
        await saveAdminPushToken({
            token,
            email,
            uid,
            userAgent: typeof userAgent === "string" ? userAgent.slice(0, 300) : null,
        });
        logger.info("Admin push device registered", {email});
        return {ok: true};
    }
);

exports.unregisterAdminPushToken = onCall(
    {cors: true},
    async (request) => {
        await requireAdminCaller(request);
        await deleteAdminPushToken(requirePushToken(request));
        return {ok: true};
    }
);

/** A notification to the caller's own devices, to prove the chain works. */
exports.sendAdminTestPush = onCall(
    {cors: true},
    async (request) => {
        const {email} = await requireAdminCaller(request);
        try {
            return await sendAdminPush({
                title: "Notifications are on",
                body: "You'll hear about new bookings, changes, arrivals an hour out, and today's list at 8am.",
                tag: "test",
                ttlSeconds: 5 * 60,
            }, {email});
        } catch (err) {
            logger.error("[sendAdminTestPush] failed:", err);
            throw new HttpsError("unavailable", "Couldn't send a test notification.");
        }
    }
);

// ── Admin booking actions ─────────────────────────────────────────────────────
//
// Bookings have no client write path at all (`firestore.rules`), so what the
// admin's booking pages change goes through these, checked like every other
// admin callable.

async function requireAdminBooking(request) {
    const admin = await requireAdminCaller(request);
    const {bookingId} = request.data ?? {};
    if (typeof bookingId !== "string" || !bookingId) {
        throw new HttpsError("invalid-argument", "No booking specified.");
    }
    const booking = await getBookingById(bookingId);
    if (!booking) {
        throw new HttpsError("not-found", "That booking could not be found.");
    }
    return {admin, booking};
}

/**
 * Marks whether the client came ("came"), didn't ("no-show"), or clears the
 * mark ("pending"). Allowed from the day of the appointment onwards: before
 * then nobody can have come or not.
 */
exports.adminSetAttendance = onCall(
    {cors: true},
    async (request) => {
        const {admin, booking} = await requireAdminBooking(request);
        const {attendance} = request.data;
        if (!Object.hasOwn(ATTENDANCE_STATUS, attendance)) {
            throw new HttpsError("invalid-argument", "Unknown attendance.");
        }
        if (booking.status === "cancelled") {
            throw new HttpsError("failed-precondition", "This booking was cancelled.");
        }
        const start = watDate(booking.startTime);
        if (!start || watDateKey(start) > watDateKey(new Date())) {
            throw new HttpsError("failed-precondition", "You can mark this from the day of the appointment.");
        }

        const status = await setAttendance(booking.id, attendance, admin.email);
        logger.info("Attendance marked", {bookingId: booking.id, attendance, adminEmail: admin.email});
        return {bookingId: booking.id, status};
    }
);

// A second tap, or two admins at once, shouldn't send the client two emails.
const MANUAL_REMINDER_GAP_MS = 2 * 60 * 1000;

/**
 * Emails the client a reminder of their appointment, on the salon's say-so.
 * Separate from the automatic hour-before email, which still goes out.
 */
exports.adminSendBookingReminder = onCall(
    {cors: true, secrets: [...MAIL_SECRETS, "BOOKING_SECRET"]},
    async (request) => {
        const {admin, booking} = await requireAdminBooking(request);
        if ((booking.status ?? "pending") !== "pending") {
            throw new HttpsError("failed-precondition", "Only a confirmed booking can be reminded.");
        }
        if (!booking.userEmail) {
            throw new HttpsError("failed-precondition", "This booking has no email address.");
        }
        const start = watDate(booking.startTime);
        if (!start || start.getTime() <= Date.now()) {
            throw new HttpsError("failed-precondition", "This appointment has already started.");
        }
        const last = booking.lastReminderAt?.toMillis?.();
        if (last && Date.now() - last < MANUAL_REMINDER_GAP_MS) {
            throw new HttpsError("resource-exhausted", "A reminder was sent a moment ago.");
        }

        try {
            await mailService.sendBookingReminder({
                to: booking.userEmail,
                booking: {
                    userFirstName: booking.userFirstName,
                    services: booking.services ?? [],
                    servicesText: booking.servicesText,
                    startTime: booking.startTime,
                    manageUrl: makeManageUrl(booking.id, resolveBookingSecret()),
                },
            });
        } catch (err) {
            logger.error("[adminSendBookingReminder] send failed:", err);
            throw new HttpsError("unavailable", "Couldn't send the email. Please try again.");
        }

        await recordManualReminder(booking.id, admin.email);
        logger.info("Manual reminder sent", {bookingId: booking.id, adminEmail: admin.email});
        return {sentTo: booking.userEmail};
    }
);

exports.cancelBooking = onCall(
    {cors: true, secrets: [...MAIL_SECRETS, "BOOKING_SECRET"]},
    async (request) => {
        const booking = await authoriseBooking(request);
        const bookingId = booking.id;

        await writeCancellation(bookingId);
        logger.info("Booking cancelled", {bookingId, uid: booking.userId});

        // Email failures must not fail the cancellation — it already happened.
        const results = await Promise.allSettled([
            booking.userEmail ?
                mailService.sendBookingCancelled({
                    to: booking.userEmail,
                    booking: {
                        userFirstName: booking.userFirstName,
                        servicesText: booking.servicesText,
                        startTime: booking.startTime,
                    },
                }) :
                Promise.resolve("no client email"),
            mailService.sendOwnerBookingChanged({change: "cancelled", ...booking}),
            sendAdminPush(cancelledPush(booking)),
        ]);

        results
            .filter((r) => r.status === "rejected")
            .forEach((r) => logger.error("[cancelBooking] notification failed:", r.reason));

        return {bookingId, status: "cancelled"};
    }
);

exports.rescheduleBooking = onCall(
    {cors: true, secrets: [...MAIL_SECRETS, "BOOKING_SECRET"]},
    async (request) => {
        const booking = await authoriseBooking(request);
        const bookingId = booking.id;
        const {startTime} = request.data ?? {};

        // Services and price are untouched by a reschedule, so the duration
        // comes from the booking rather than the request. Older bookings
        // predate `totalDuration`, so fall back to the stored span.
        const totalDuration = Number.isFinite(booking.totalDuration) ?
            booking.totalDuration :
            Math.round(
                (watDate(booking.endTime)?.getTime() - watDate(booking.startTime)?.getTime()) / 60000
            );

        const slot = validateSlot(startTime, totalDuration);
        if (!slot.ok) {
            throw new HttpsError("out-of-range", slot.reason);
        }

        const previousStartTime = booking.startTime;

        await writeReschedule(bookingId, {
            startTime: slot.start.toISOString(),
            endTime: slot.end.toISOString(),
        });
        logger.info("Booking rescheduled", {bookingId, uid: booking.userId});

        const results = await Promise.allSettled([
            booking.userEmail ?
                mailService.sendBookingRescheduled({
                    to: booking.userEmail,
                    booking: {
                        userFirstName: booking.userFirstName,
                        servicesText: booking.servicesText,
                        previousStartTime,
                        startTime: slot.start.toISOString(),
                    },
                }) :
                Promise.resolve("no client email"),
            mailService.sendOwnerBookingChanged({
                change: "rescheduled",
                ...booking,
                previousStartTime,
                startTime: slot.start.toISOString(),
            }),
            sendAdminPush(rescheduledPush({...booking, startTime: slot.start.toISOString()}, previousStartTime)),
        ]);

        results
            .filter((r) => r.status === "rejected")
            .forEach((r) => logger.error("[rescheduleBooking] notification failed:", r.reason));

        return {
            bookingId,
            reference: booking.reference ?? null,
            startTime: slot.start.toISOString(),
            endTime: slot.end.toISOString(),
        };
    }
);

/**
 * Hands the bookings a guest made on this device to the account they just
 * signed into.
 *
 * Signing *up* from a guest session links the credential to the anonymous
 * account in the browser, so the uid never changes and there is nothing to
 * move. Signing *in* cannot: the account already exists, with an id of its
 * own, and the guest's bookings would be stranded on the anonymous uid nobody
 * can reach again. So the client keeps hold of the anonymous ID token across
 * the sign-in and sends it here.
 *
 * That token is the proof. It is signed by Firebase, short-lived, and can only
 * have come from the device that held the session — which is exactly the claim
 * being made ("these bookings are mine"). Anything else is refused.
 */
exports.claimGuestBookings = onCall(
    {cors: true},
    async (request) => {
        const {uid, email, anonymous} = requireCaller(request);
        if (anonymous) {
            throw new HttpsError("failed-precondition", "Please sign in to claim your bookings.");
        }

        const {guestToken} = request.data ?? {};
        if (typeof guestToken !== "string" || !guestToken) {
            throw new HttpsError("invalid-argument", "No guest session was given.");
        }

        let decoded;
        try {
            decoded = await getAuth().verifyIdToken(guestToken);
        } catch (err) {
            logger.warn("[claimGuestBookings] unverifiable guest token", {uid, err: err?.message});
            throw new HttpsError("permission-denied", "That guest session could not be verified.");
        }

        // Only an anonymous session can be claimed. Without this check the
        // token of any signed-in client would move their bookings to whoever
        // presented it.
        if (decoded.firebase?.sign_in_provider !== "anonymous") {
            throw new HttpsError("permission-denied", "That session is not a guest session.");
        }
        if (decoded.uid === uid) return {claimed: 0};

        const profile = await getUserProfile(uid);
        const claimed = await reassignBookings(decoded.uid, uid, {
            userEmail: email,
            userFirstName: profile?.firstName ?? null,
            userMobileNumber: profile?.mobileNumber ?? null,
        });

        // The anonymous account owns nothing now. Tidying it up is best effort:
        // a failure here costs an empty auth record, not the claim.
        try {
            await getAuth().deleteUser(decoded.uid);
        } catch (err) {
            logger.warn("[claimGuestBookings] could not delete guest account", {err: err?.message});
        }

        logger.info("Guest bookings claimed", {uid, from: decoded.uid, claimed});
        return {claimed};
    }
);

/**
 * Hands every unclaimed walk-in on the caller's own address to their account.
 *
 * Mirrors `claimGuestBookings`: same "quiet background tidy-up" contract, a
 * different proof of identity. A `users/{uid}` trigger cannot do this job —
 * `firestore.rules` never requires a profile's `email` to match the account's
 * real credential, so a trigger reading that field would link on a forgeable
 * claim, and `sendEmailVerification` is fire-and-forget at sign-up
 * (`src/lib/firebase/authService.js`), so accounts are unverified at the
 * moment the profile is written and verifying later writes nothing to
 * Firestore for a trigger to catch. A callable fixes both: `request.auth.token`
 * is signed by Firebase, carries `email` and `email_verified`, and can be
 * re-invoked on any later sign-in.
 *
 * An unverified caller gets `{claimed: 0}` rather than an error — they are not
 * doing anything wrong, they just have nothing coming yet.
 */
exports.claimWalkInBookings = onCall(
    {cors: true},
    async (request) => {
        const {uid, email, anonymous} = requireCaller(request);
        if (anonymous) {
            throw new HttpsError("failed-precondition", "Please sign in to claim your bookings.");
        }

        if (!email || request.auth.token?.email_verified !== true) {
            return {claimed: 0};
        }

        const profile = await getUserProfile(uid);
        const claimed = await linkWalkInBookings(uid, email.toLowerCase(), profile);

        logger.info("Walk-in bookings claimed", {uid, claimed});
        return {claimed};
    }
);

/**
 * One booking, for the page a client lands on from their confirmation email.
 *
 * Deliberately not the whole document: the link travels by email and could be
 * forwarded, so this returns what someone needs to recognise the appointment
 * and decide what to do with it, and nothing that would be worth intercepting.
 */
exports.getBooking = onCall(
    {cors: true, secrets: ["BOOKING_SECRET"]},
    async (request) => {
        const booking = await authoriseBooking(request);
        return {
            bookingId: booking.id,
            reference: booking.reference ?? null,
            userFirstName: booking.userFirstName ?? null,
            services: booking.services ?? [],
            servicesText: booking.servicesText ?? null,
            startTime: booking.startTime,
            endTime: booking.endTime,
            totalAmount: booking.totalAmount ?? 0,
            totalDuration: booking.totalDuration ?? null,
            notes: booking.notes ?? null,
            status: booking.status ?? "pending",
        };
    }
);

// ── Mark booking complete (from owner email link) ─────────────────────────────

/**
 * Renders the "are you sure?" page that a GET lands on.
 *
 * The owner's link must not complete the booking on its own: Gmail, Outlook
 * Safe Links and most corporate mail scanners fetch every URL in an email
 * before a human ever sees it. A GET that mutated would mark the appointment
 * complete — and fire the client's "how was your visit?" email — days early.
 * So the GET only asks, and the form below POSTs the actual change.
 */
function confirmPage(res, {id, token, review, booking}) {
    const when = watDate(booking.startTime);
    const whenLabel = when ?
        when.toLocaleString("en-NG", {
            timeZone: "Africa/Lagos",
            weekday: "long",
            day: "numeric",
            month: "long",
            hour: "2-digit",
            minute: "2-digit",
        }) :
        "an unknown time";

    const escape = (v) => String(v).replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
    }[c]));

    return htmlPage(
        res,
        "Mark this appointment complete?",
        `<strong>${escape(booking.userFirstName || booking.userEmail || "A client")}</strong> —
     ${escape(booking.servicesText || "appointment")}<br/>${escape(whenLabel)}
     ${review ? "<br/><br/>They will also be asked for a Google review." : ""}
     <form method="POST" style="margin-top:24px;">
       <input type="hidden" name="id" value="${escape(id)}" />
       <input type="hidden" name="token" value="${escape(token)}" />
       <input type="hidden" name="review" value="${review}" />
       <button type="submit"
         style="background:${GOLD};color:${DARK};border:0;border-radius:8px;padding:14px 28px;font-size:15px;font-family:Arial,sans-serif;font-weight:700;cursor:pointer;">
         ${review ? "Complete &amp; ask for a review" : "Yes, mark it complete"}
       </button>
     </form>`
    );
}

exports.completeBooking = onRequest(
    {cors: true, secrets: ["SMTP_USER", "SMTP_PASS", "BOOKING_SECRET"]},
    async (req, res) => {
        // The confirmation form POSTs the same three values back as a body.
        const source = req.method === "POST" ? {...req.query, ...(req.body ?? {})} : req.query;
        const id = source.id || "";
        const token = source.token || "";
        const review = String(source.review) === "true";
        const secret = resolveBookingSecret();

        if (!verifyToken(id, "complete", token, secret)) {
            return htmlPage(res, "Invalid Link", "This link is invalid or has expired.", true);
        }

        let booking;
        try {
            booking = await getBookingById(id);
        } catch (err) {
            logger.error("[completeBooking] Firestore read error:", err);
            return htmlPage(res, "Something went wrong", "We couldn't retrieve this booking. Please try again.", true);
        }

        if (!booking) {
            return htmlPage(res, "Not Found", "This booking could not be found.", true);
        }

        if (booking.status === "completed") {
            return htmlPage(
                res,
                "Already marked complete",
                `${booking.userFirstName || "The client"} was already notified. No further action needed.`
            );
        }

        if (booking.status === "cancelled") {
            return htmlPage(
                res,
                "This booking was cancelled",
                `${booking.userFirstName || "The client"} cancelled this appointment, so there is nothing to complete.`,
                true
            );
        }

        // A GET only ever asks. Nothing below this line runs for a link
        // fetched by a mail scanner.
        if (req.method !== "POST") {
            return confirmPage(res, {id, token, review, booking});
        }

        try {
            await markBookingComplete(id);
        } catch (err) {
            logger.error("[completeBooking] Firestore update error:", err);
            return htmlPage(res, "Something went wrong", "We couldn't update this booking. Please try again.", true);
        }

        try {
            if (!booking.userEmail) {
                logger.info("[completeBooking] no client email; nothing to send", {id});
            } else if (review) {
                await mailService.sendServiceCompleteWithReview({
                    to: booking.userEmail,
                    booking: {userFirstName: booking.userFirstName},
                });
            } else {
                await mailService.sendServiceComplete({
                    to: booking.userEmail,
                    booking: {userFirstName: booking.userFirstName},
                });
            }
        } catch (err) {
            logger.error("[completeBooking] email send error:", err);
        }

        return htmlPage(
            res,
            "Done!",
            `${booking.userFirstName || "The client"} has been notified${review ? " and asked for a review" : ""}. All done.`
        );
    }
);

// ── Appointment reminder scheduler ───────────────────────────────────────────

// Set with `firebase functions:secrets:set SCHEDULER_SECRET`, and sent by the
// cron job as the `secure` header. This used to be a literal in this file —
// that value is in git history and must be treated as compromised.
const SCHEDULER_SECRET = defineSecret("SCHEDULER_SECRET");

/**
 * Constant-time header check. Hashing first keeps both sides the same length,
 * so `timingSafeEqual` compares instead of throwing on a short header.
 */
function hasSchedulerSecret(req) {
    const provided = req.headers["secure"];
    if (typeof provided !== "string" || provided.length === 0) return false;

    const expected = SCHEDULER_SECRET.value();
    if (!expected) {
        logger.error("SCHEDULER_SECRET is not configured — rejecting request.");
        return false;
    }

    return crypto.timingSafeEqual(
        crypto.createHash("sha256").update(provided).digest(),
        crypto.createHash("sha256").update(expected).digest()
    );
}
// The reminder should reach a customer between 45 and 75 minutes before their
// appointment. This policy lives here (not in the data layer) because it is
// business logic, not a query detail.
const REMINDER_WINDOW_MIN_MS = 45 * 60 * 1000;
const REMINDER_WINDOW_MAX_MS = 75 * 60 * 1000;

// `startTime` is stored as either a naive WAT wall-clock string
// ("…T10:00:00") or a true UTC instant ("…Z"), and Firestore can only
// range-filter it as raw text — it has no idea which encoding a given row
// uses. A bound tight enough to be correct for one format is off by ~1h for
// the other, which is exactly bug #1 (the "in one hour" email arriving after
// two). So the Firestore query below is a deliberately COARSE superset:
//
//   For a booking truly due at `now + 45m .. now + 75m`:
//     - if it's stored as a UTC instant, its digits ARE that instant:
//       `now+45m .. now+75m`.
//     - if it's stored as naive WAT, its digits are that instant's WAT
//       wall clock, i.e. +1h on top: `now+105m .. now+135m`.
//   The union of those two ranges is `now+45m .. now+135m`. We pad well
//   past both ends — `now` to `now+3h` — so the coarse query is correct
//   even accounting for clock skew between this instance and Firestore's
//   server clock, and the precise 45/75 policy is re-applied below with
//   `watDate`, which reads either format correctly.
const COARSE_QUERY_LOWER_MS = 0;
const COARSE_QUERY_UPPER_MS = 3 * 60 * 60 * 1000;

// The nightly admin digest rides on the same 15-minute cron: it only fires
// during this WAT hour, and the Firestore claim keeps it to one send per day.
const DIGEST_HOUR_WAT = 20;

function addDays(dateKey, days) {
    const d = new Date(`${dateKey}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

/**
 * Emails the owner every booking scheduled for the next day.
 * `force` skips the hour check and the once-a-day claim (manual trigger).
 */
async function runAdminDailyDigest({force = false} = {}) {
    const now = new Date();
    const hourWAT = Number(
        now.toLocaleString("en-GB", {timeZone: "Africa/Lagos", hour: "2-digit", hour12: false})
    );

    if (!force && hourWAT !== DIGEST_HOUR_WAT) {
        return {skipped: "outside digest hour", hourWAT};
    }

    const tomorrowKey = addDays(watDateKey(now), 1);

    if (!force && !(await claimAdminDigest(tomorrowKey))) {
        return {skipped: "already sent", date: tomorrowKey};
    }

    // Query a padded window so both storage formats (naive WAT and UTC "…Z")
    // are covered, then narrow to the real WAT calendar day.
    const candidates = await getBookingsInWindow(
        `${addDays(tomorrowKey, -1)}T00:00:00`,
        `${addDays(tomorrowKey, 1)}T23:59:59Z`
    );

    const bookings = candidates
        .filter((b) => {
            const d = watDate(b.startTime);
            return d && watDateKey(d) === tomorrowKey;
        })
        .sort((a, b) => watDate(a.startTime) - watDate(b.startTime));

    const dateLabel = new Date(`${tomorrowKey}T12:00:00Z`).toLocaleDateString("en-NG", {
        timeZone: "Africa/Lagos",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
    });

    await mailService.sendAdminDailyDigest({dateLabel, bookings});
    logger.info("[adminDailyDigest] sent", {date: tomorrowKey, count: bookings.length});

    return {sent: true, date: tomorrowKey, count: bookings.length};
}

// Today's bookings reach the salon's phones as one notification at this WAT
// hour; the Firestore claim keeps it to one per day.
const MORNING_PUSH_HOUR_WAT = 8;

function watHour(date) {
    return Number(date.toLocaleString("en-GB", {timeZone: "Africa/Lagos", hour: "2-digit", hour12: false}));
}

/**
 * Pushes the day's bookings to the admin phones, once, in the 8am hour.
 * A day with nothing booked sends nothing.
 */
async function runAdminMorningPush() {
    const now = new Date();
    if (watHour(now) !== MORNING_PUSH_HOUR_WAT) {
        return {skipped: "outside morning hour"};
    }

    const todayKey = watDateKey(now);
    if (!(await claimAdminMorningPush(todayKey))) {
        return {skipped: "already sent", date: todayKey};
    }

    try {
        // Padded for both `startTime` formats, then narrowed to the WAT day,
        // exactly as the evening digest does.
        const candidates = await getBookingsInWindow(
            `${addDays(todayKey, -1)}T00:00:00`,
            `${addDays(todayKey, 1)}T23:59:59Z`
        );
        const bookings = candidates
            .filter((b) => {
                const d = watDate(b.startTime);
                return d && watDateKey(d) === todayKey;
            })
            .sort((a, b) => watDate(a.startTime) - watDate(b.startTime));

        if (bookings.length === 0) {
            return {sent: false, date: todayKey, count: 0};
        }

        await sendAdminPush(morningSummaryPush(bookings));
        logger.info("[adminMorningPush] sent", {date: todayKey, count: bookings.length});
        return {sent: true, date: todayKey, count: bookings.length};
    } catch (err) {
        await releaseAdminMorningPush(todayKey).catch((releaseErr) => {
            logger.error("[adminMorningPush] failed to release claim:", releaseErr);
        });
        throw err;
    }
}

/**
 * Tells the salon's phones who is due in about an hour: the same 45-75 minute
 * window as the client's reminder email, read from the same coarse query, but
 * for every live booking — a guest who left only a phone number gets no email,
 * and the salon still wants to know they are on their way.
 */
async function runAdminArrivalPushes(now) {
    const candidates = await getBookingsInWindow(
        new Date(now + COARSE_QUERY_LOWER_MS).toISOString(),
        new Date(now + COARSE_QUERY_UPPER_MS).toISOString()
    );

    const due = candidates.filter((b) => {
        if (b.adminReminderSent === true) return false;
        const start = watDate(b.startTime);
        if (!start) return false;
        const msUntil = start.getTime() - now;
        return msUntil >= REMINDER_WINDOW_MIN_MS && msUntil <= REMINDER_WINDOW_MAX_MS;
    });

    const results = await Promise.allSettled(
        due.map(async (booking) => {
            if (!(await claimAdminReminder(booking.id))) return {skipped: true};
            try {
                await sendAdminPush(arrivingPush(booking));
            } catch (err) {
                await clearAdminReminder(booking.id).catch((clearErr) => {
                    logger.error(`[adminArrivalPush] failed to clear flag for ${booking.id}:`, clearErr);
                });
                throw Object.assign(err, {bookingId: booking.id});
            }
            return {sent: true};
        })
    );

    const failed = results.filter((r) => r.status === "rejected");
    failed.forEach((r) =>
        logger.error(`[adminArrivalPush] failed for booking ${r.reason?.bookingId ?? "unknown"}:`, r.reason)
    );
    return {
        sent: results.filter((r) => r.status === "fulfilled" && r.value.sent).length,
        failed: failed.length,
    };
}

exports.adminDailyDigest = onRequest(
    // `invoker: public` only opens the door; the `secure` header below is the lock.
    {cors: false, invoker: "public", secrets: [...MAIL_SECRETS, SCHEDULER_SECRET]},
    async (req, res) => {
        if (req.method !== "POST") {
            return res.status(405).json({error: "Method not allowed"});
        }
        if (!hasSchedulerSecret(req)) {
            return res.status(401).json({error: "Unauthorized"});
        }

        try {
            return res.json(await runAdminDailyDigest({force: req.query.force === "true"}));
        } catch (err) {
            logger.error("[adminDailyDigest] failed:", err);
            return res.status(500).json({error: "Failed to send digest"});
        }
    }
);

exports.schedulerMessages = onRequest(
    {cors: false, secrets: [...MAIL_SECRETS, SCHEDULER_SECRET]},
    async (req, res) => {
        if (req.method !== "POST") {
            return res.status(405).json({error: "Method not allowed"});
        }

        if (!hasSchedulerSecret(req)) {
            return res.status(401).json({error: "Unauthorized"});
        }

        const now = Date.now();

        const [digest, morning, arrivals] = await Promise.all([
            runAdminDailyDigest().catch((err) => {
                logger.error("[schedulerMessages] admin digest failed:", err);
                return {error: "digest failed"};
            }),
            runAdminMorningPush().catch((err) => {
                logger.error("[schedulerMessages] morning push failed:", err);
                return {error: "morning push failed"};
            }),
            runAdminArrivalPushes(now).catch((err) => {
                logger.error("[schedulerMessages] arrival pushes failed:", err);
                return {error: "arrival pushes failed"};
            }),
        ]);
        const adminPush = {morning, arrivals};
        const coarseStart = new Date(now + COARSE_QUERY_LOWER_MS).toISOString();
        const coarseEnd = new Date(now + COARSE_QUERY_UPPER_MS).toISOString();

        logger.info("[schedulerMessages] coarse query window", {coarseStart, coarseEnd});

        let candidates;
        try {
            candidates = await getUnremindedBookingsInWindow(coarseStart, coarseEnd);
        } catch (err) {
            logger.error("[schedulerMessages] Firestore query error:", err);
            return res.status(500).json({error: "Failed to query bookings"});
        }

        // Narrow the coarse superset down to the real 45-75 minute policy,
        // reading each `startTime` with `watDate` so naive-WAT and UTC rows
        // are both interpreted as the real instant they represent.
        const bookings = candidates.filter((b) => {
            const start = watDate(b.startTime);
            if (!start) return false;
            const msUntil = start.getTime() - now;
            return msUntil >= REMINDER_WINDOW_MIN_MS && msUntil <= REMINDER_WINDOW_MAX_MS;
        });

        logger.info("[schedulerMessages] bookings found", {
            count: bookings.length,
            bookings: bookings.map((b) => ({id: b.id, email: b.userEmail, startTime: b.startTime})),
        });

        // Guests who booked with only a phone number get no email reminder;
        // they show up in the owner's digest with their number instead.
        const withEmail = bookings.filter((b) => b.userEmail);
        if (withEmail.length < bookings.length) {
            logger.info("[schedulerMessages] skipped bookings with no email", {
                count: bookings.length - withEmail.length,
            });
        }

        if (withEmail.length === 0) {
            return res.json({sent: 0, digest, adminPush});
        }

        const results = await Promise.allSettled(
            withEmail.map(async (booking) => {
                // Claim before sending (same pattern as `claimAdminDigest`): a
                // duplicate email is a nuisance, but a missed reminder is a
                // no-show, so we'd rather risk the former than the latter. If
                // the send throws after we've claimed, clear the flag again
                // so the next 15-minute tick can retry instead of silently
                // dropping the reminder.
                const won = await claimReminder(booking.id);
                if (!won) return {id: booking.id, skipped: true};

                try {
                    await mailService.sendAppointmentReminder({
                        to: booking.userEmail,
                        booking: {
                            userFirstName: booking.userFirstName,
                            services: booking.services ?? [],
                            servicesText: booking.servicesText,
                            startTime: booking.startTime,
                        },
                    });
                } catch (err) {
                    await clearReminderSent(booking.id).catch((clearErr) => {
                        logger.error(
                            `[schedulerMessages] failed to clear reminderSent after send failure for booking ${booking.id}:`,
                            clearErr
                        );
                    });
                    throw Object.assign(err, {bookingId: booking.id});
                }

                return {id: booking.id};
            })
        );

        const sent = results.filter(
            (r) => r.status === "fulfilled" && !r.value.skipped
        ).length;
        const failed = results.filter((r) => r.status === "rejected");

        failed.forEach((r) =>
            logger.error(
                `[schedulerMessages] reminder failed for booking ${r.reason?.bookingId ?? "unknown"}:`,
                r.reason
            )
        );

        return res.json({sent, failed: failed.length, digest, adminPush});
    }
);

// ── The free hair guide ──────────────────────────────────────────────────────

// A redirect in firebase.json, so the file behind it can move or be replaced
// without breaking the link in guides already sent.
const GUIDE_URL = `${SITE_BASE}/guide/download`;

const UNSUBSCRIBE_URL =
    process.env.FUNCTIONS_EMULATOR === "true" ?
        `http://127.0.0.1:5001/${process.env.GCLOUD_PROJECT}/us-central1/unsubscribe` :
        `${FUNCTION_BASE}/unsubscribe`;

/**
 * Saves the request and emails the guide.
 *
 * Waits for the mail server to accept the message, so "check your inbox" is
 * only ever shown when something is on its way there.
 */
async function handleGuideRequest(data) {
    const signup = parseSignup(data);
    if (signup.error) throw new HttpsError("invalid-argument", signup.error);

    const {outcome, subscriber} = await recordSignup(signup);
    if (outcome === "just-sent") return {sent: true};
    if (outcome === "address-limit") {
        throw new HttpsError(
            "resource-exhausted",
            "We've already sent the guide to this address today. Look in your spam or promotions folder."
        );
    }
    if (outcome === "daily-limit") {
        logger.error("[guide] daily sending limit reached; guides are being turned away");
        throw new HttpsError("resource-exhausted", "We can't send any more guides today. Please try again tomorrow.");
    }

    try {
        await mailService.sendGuide({
            to: subscriber.email,
            firstName: subscriber.name.split(" ")[0],
            downloadUrl: GUIDE_URL,
            unsubscribeUrl: subscriber.status === "active" ? `${UNSUBSCRIBE_URL}?t=${subscriber.unsubscribeToken}` : null,
        });
    } catch (err) {
        logger.error("[guide] email failed", err);
        await releaseGuide(subscriber.email);
        throw new HttpsError("unavailable", "We couldn't send the guide just now. Please try again in a minute.");
    }
    return {sent: true};
}

exports.requestGuide = onCall({cors: true, secrets: MAIL_SECRETS}, (request) => handleGuideRequest(request.data));

/** The address the forms used before `requestGuide`. Kept for pages already open in someone's browser. */
exports.leadMagnet = onRequest({cors: true, secrets: MAIL_SECRETS}, async (req, res) => {
    if (req.method !== "POST") {
        return res.status(405).json({error: "Method not allowed"});
    }
    try {
        await handleGuideRequest(req.body);
        return res.json({success: true});
    } catch (err) {
        if (err instanceof HttpsError) {
            return res.status(err.httpErrorCode.status).json({error: err.message});
        }
        logger.error("[leadMagnet] failed", err);
        return res.status(500).json({error: "Something went wrong. Please try again."});
    }
});

/**
 * Leaving the newsletter, from the link in an email.
 *
 * Opening the link only asks: mail scanners fetch every link before a person
 * sees it, and would unsubscribe people who never clicked. The button POSTs,
 * and so does the "Unsubscribe" that Gmail and Apple Mail show by the sender.
 */
exports.unsubscribe = onRequest({cors: true}, async (req, res) => {
    const token = req.query.t || req.body?.t;
    const subscriber = await findByUnsubscribeToken(token);
    if (!subscriber) {
        return htmlPage(
            res,
            "This link doesn't work",
            "Reply to any of our emails and we'll take you off the list.",
            true
        );
    }

    if (req.method === "POST") {
        await writeUnsubscribe(subscriber.email);
    } else if (subscriber.status === "active") {
        return htmlPage(
            res,
            "Leave the newsletter?",
            `You'll stop getting our hair tips, news and offers. Emails about your appointments will still reach you.
     <form method="POST" style="margin-top:24px;">
       <input type="hidden" name="t" value="${token}" />
       <button type="submit"
         style="background:${GOLD};color:${DARK};border:0;border-radius:8px;padding:14px 28px;font-size:15px;font-family:Arial,sans-serif;font-weight:700;cursor:pointer;">
         Unsubscribe
       </button>
     </form>`
        );
    }
    return htmlPage(res, "You're off the list", "You won't get our newsletter any more.");
});

/** The newsletter box on account sign-up. The address comes from the account, never from the request. */
exports.joinNewsletter = onCall({cors: true}, async (request) => {
    const {uid, email, anonymous} = requireCaller(request);
    if (anonymous || !email) {
        throw new HttpsError("failed-precondition", "Please sign in first.");
    }
    const profile = await getUserProfile(uid);
    await recordOptIn({
        email,
        firstName: profile?.firstName,
        mobileNumber: profile?.mobileNumber,
        source: "account",
    });
    return {joined: true};
});

// ── Kit, which sends the newsletters ─────────────────────────────────────────
//
// `syncSubscriberToKit` and `adminSyncKit` need the KIT_API_KEY secret to
// exist, or their deploy fails. Everything above works without them: people
// who join in the meantime are sent over by the first sync.

const KIT_SECRETS = ["KIT_API_KEY"];

exports.syncSubscriberToKit = onDocumentWritten(
    {document: "newsletter_subscribers/{email}", secrets: KIT_SECRETS, retry: true},
    async (event) => {
        const before = event.data.before.data();
        const after = event.data.after.data();
        if (!kit.concernsKit(before, after)) return;
        try {
            await kit.syncSubscriber((after ?? before).email);
        } catch (err) {
            logger.error("[kit] a change did not reach Kit", err);
            // Thrown, it is tried again for up to a day. A refusal would only be refused again.
            if (err.temporary !== false) throw err;
        }
    }
);

/** Kit calls this when someone unsubscribes, complains, or their address stops working. */
exports.kitWebhook = onRequest({cors: false}, async (req, res) => {
    if (req.method !== "POST") return res.status(405).end();
    if (!(await kit.isFromKit(req.get("X-Kit-Signature"), req.rawBody))) {
        logger.warn("[kit] refused a webhook message without a valid signature");
        return res.status(401).end();
    }
    await kit.applyWebhook(req.body);
    return res.status(204).end();
});

/** The "Sync with Kit" button on the admin's Newsletter page. */
exports.adminSyncKit = onCall({cors: true, secrets: KIT_SECRETS, timeoutSeconds: 180}, async (request) => {
    await requireAdminCaller(request);
    const webhookUrl = process.env.FUNCTIONS_EMULATOR === "true" ?
        `http://127.0.0.1:5001/${process.env.GCLOUD_PROJECT}/us-central1/kitWebhook` :
        `${FUNCTION_BASE}/kitWebhook`;
    try {
        return await kit.syncAll(webhookUrl);
    } catch (err) {
        logger.error("[kit] sync failed", err);
        if (err.status === 401 || err.status === 403) {
            throw new HttpsError("failed-precondition", "Kit refused the key we use. It may need replacing.");
        }
        throw new HttpsError("unavailable", "Kit didn't answer. Wait a minute and sync again.");
    }
});

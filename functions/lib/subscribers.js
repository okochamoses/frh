/**
 * Who asked for the free hair guide, who joined the newsletter, and what each
 * of them agreed to.
 *
 * The guide forms, the booking page and account sign-up all end up here. Each
 * address is one document in `newsletter_subscribers`, keyed by the lowercased
 * email, with a `status`:
 *
 *   active        said yes to newsletters (`consentAt` and `consentSource` say
 *                 when and where)
 *   guide_only    asked for the guide and nothing else; never send marketing
 *   unsubscribed  said yes once and has since left
 *
 * Records from before December 2026 are `active` with no `consentAt`: the form
 * they used never mentioned a newsletter, so they have not agreed to one.
 *
 * This is the salon's own copy of the list. Kit, which sends the campaigns, is
 * filled from it (./kit.js), so changing tool never means starting again.
 */

const crypto = require("crypto");
const {getFirestore} = require("firebase-admin/firestore");
const {validateEmail} = require("./validators");
const {parseMobile, MOBILE_ERROR} = require("./guest");
const {watDateKey} = require("./time");

const COLLECTION = "newsletter_subscribers";

/** A second tap on the button is the same request, not a second email. */
const REPEAT_WINDOW_MS = 60 * 1000;

/** How often one address may be sent the guide in a day. Anyone can type anyone's address. */
const MAX_PER_ADDRESS_PER_DAY = 3;

/**
 * How many guides go out in a day, all told.
 *
 * They leave from the same Hostinger mailbox as the booking confirmations,
 * which has a daily limit (1,000 on the smallest paid plan). Without a ceiling
 * here, a bot on the form could use it up and stop the confirmations.
 */
const MAX_GUIDES_PER_DAY = 600;

function db() {
    return getFirestore();
}

/** Whether someone may be sent the newsletter. */
function isMember(subscriber) {
    return subscriber?.status === "active" && Boolean(subscriber.consentAt);
}

function subscriberRef(email) {
    return db().collection(COLLECTION).doc(email);
}

/**
 * Keeps letters, spaces, hyphens and apostrophes. The name is printed in an
 * email sent from the salon's address, so a web link typed here must not
 * survive as one.
 */
function cleanName(value) {
    if (typeof value !== "string") return "";
    return value.replace(/[^\p{L}\p{M}'’ -]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
}

/** "sms", "free-guide", … A short label for where someone signed up. */
function cleanSource(value) {
    if (typeof value !== "string") return "site";
    return value.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) || "site";
}

/**
 * Validates what a form sent. Returns the cleaned request, or `{error}` with a
 * message written for the visitor.
 *
 * `newsletter` must be exactly `true`: silence is not a yes.
 */
function parseSignup(data) {
    const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
    if (!email) return {error: "Please enter your email address."};
    // The address is the document id, and an id cannot hold a slash.
    if (!validateEmail(email).valid || email.includes("/") || email.length > 254) {
        return {error: "That email address doesn't look right."};
    }

    let mobileNumber = null;
    if (typeof data.mobileNumber === "string" && data.mobileNumber.trim()) {
        mobileNumber = parseMobile(data.mobileNumber);
        if (!mobileNumber) return {error: MOBILE_ERROR};
    }

    return {
        email,
        mobileNumber,
        firstName: cleanName(data.firstName),
        newsletter: data.newsletter === true,
        source: cleanSource(data.source),
    };
}

/** One person's record after a form was sent, given what was already known. */
function updatedRecord(known, {email, firstName, mobileNumber, newsletter, source}, stamp) {
    // Records from the old form say "active" without anyone having agreed.
    const standing = known.status === "active" && !isMember(known) ? "guide_only" : known.status ?? "guide_only";
    const subscriber = {
        email,
        name: firstName || known.name || "",
        // An unticked box is not a request to leave, and does not undo an
        // unsubscribe either. Only a tick changes where someone stands.
        status: newsletter ? "active" : standing,
        source: known.source ?? source,
        subscribedAt: known.subscribedAt ?? stamp,
        unsubscribeToken: known.unsubscribeToken ?? crypto.randomBytes(24).toString("hex"),
    };
    if (mobileNumber) subscriber.mobileNumber = mobileNumber;
    if (newsletter && standing !== "active") {
        subscriber.consentAt = stamp;
        subscriber.consentSource = source;
    }
    return subscriber;
}

/**
 * Saves the request and decides whether to send the guide.
 *
 * The person is recorded whatever the outcome. The send is claimed in the same
 * transaction, so two taps cannot both win it.
 *
 * @return {Promise<{outcome: "send"|"just-sent"|"address-limit"|"daily-limit", subscriber: object}>}
 */
async function recordSignup(signup, now = new Date()) {
    const ref = subscriberRef(signup.email);
    const today = watDateKey(now);
    const counterRef = db().collection("mail_counters").doc(`guide-${today}`);
    const stamp = now.toISOString();

    return db().runTransaction(async (tx) => {
        const [snap, counterSnap] = await Promise.all([tx.get(ref), tx.get(counterRef)]);
        const known = snap.data() ?? {};
        const sentToday = counterSnap.data()?.count ?? 0;
        const sentToAddress = known.guideDay === today ? known.guideDayCount ?? 0 : 0;
        const sinceLast = known.guideSentAt ? now.getTime() - Date.parse(known.guideSentAt) : Infinity;

        let outcome = "send";
        if (sinceLast < REPEAT_WINDOW_MS) outcome = "just-sent";
        else if (sentToAddress >= MAX_PER_ADDRESS_PER_DAY) outcome = "address-limit";
        else if (sentToday >= MAX_GUIDES_PER_DAY) outcome = "daily-limit";

        const subscriber = updatedRecord(known, signup, stamp);
        if (outcome === "send") {
            subscriber.guideSentAt = stamp;
            subscriber.guideDay = today;
            subscriber.guideDayCount = sentToAddress + 1;
            tx.set(counterRef, {count: sentToday + 1});
        }

        tx.set(ref, subscriber, {merge: true});
        return {outcome, subscriber};
    });
}

/**
 * Someone ticked the newsletter box while booking or opening an account.
 *
 * Bad details never throw: what they came to do has already worked, and a
 * number in an old format is dropped rather than losing their yes.
 *
 * @param {{email: string, firstName?: string, mobileNumber?: string, source: string}} person
 */
async function recordOptIn(person, now = new Date()) {
    let signup = parseSignup({...person, newsletter: true});
    if (signup.error) signup = parseSignup({...person, mobileNumber: "", newsletter: true});
    if (signup.error) return;

    const ref = subscriberRef(signup.email);
    await db().runTransaction(async (tx) => {
        const known = (await tx.get(ref)).data() ?? {};
        tx.set(ref, updatedRecord(known, signup, now.toISOString()), {merge: true});
    });
}

/** The email never left, so let the person try again straight away. */
async function releaseGuide(email) {
    await subscriberRef(email).update({guideSentAt: null});
}

async function findByUnsubscribeToken(token) {
    if (typeof token !== "string" || !/^[0-9a-f]{48}$/.test(token)) return null;
    const found = await db().collection(COLLECTION).where("unsubscribeToken", "==", token).limit(1).get();
    return found.empty ? null : found.docs[0].data();
}

async function unsubscribe(email, now = new Date()) {
    await subscriberRef(email).update({status: "unsubscribed", unsubscribedAt: now.toISOString()});
}

module.exports = {
    COLLECTION,
    isMember,
    parseSignup,
    recordSignup,
    recordOptIn,
    releaseGuide,
    findByUnsubscribeToken,
    unsubscribe,
};

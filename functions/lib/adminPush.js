const crypto = require("crypto");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {getMessaging} = require("firebase-admin/messaging");
const logger = require("firebase-functions/logger");

/**
 * Push notifications to the salon's own phones: the admin app, installed to a
 * home screen, registers each device here and the booking functions ping it.
 *
 * Every send is data-only. The admin app's service worker (public/admin/sw.js)
 * draws the notification itself, so it reads the same on iPhone and Android
 * and a tap always opens the installed app rather than a browser tab.
 */

const TOKENS = "admin_push_tokens";

// The emulator has no FCM to talk to, so a send there is written down instead,
// for the e2e suite to read back.
const OUTBOX = "admin_push_outbox";

// FCM's answer for a device that will never receive again: the app was
// removed, notifications were switched off, or the browser replaced the token.
const DEAD_TOKEN_CODES = new Set([
    "messaging/registration-token-not-registered",
    "messaging/invalid-registration-token",
]);

const DAY_SECONDS = 24 * 60 * 60;

function db() {
    return getFirestore();
}

// Tokens are long and not meant to be read back by id, so the document id is
// a hash: one document per device, whatever the token looks like.
function tokenId(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

async function saveAdminPushToken({token, email, uid, userAgent}) {
    await db().collection(TOKENS).doc(tokenId(token)).set({
        token,
        email,
        uid,
        userAgent: userAgent ?? null,
        updatedAt: FieldValue.serverTimestamp(),
    });
}

async function deleteAdminPushToken(token) {
    await db().collection(TOKENS).doc(tokenId(token)).delete();
}

/**
 * The devices to send to. Someone taken off the `admins` list keeps their
 * phone and the token on it, so their devices are dropped here rather than
 * left receiving the salon's bookings.
 */
async function liveTokenDocs(email) {
    let query = db().collection(TOKENS);
    if (email) query = query.where("email", "==", email);

    const [tokens, admins] = await Promise.all([query.get(), db().collection("admins").get()]);
    const adminEmails = new Set(admins.docs.map((d) => d.id.toLowerCase()));

    const live = [];
    const revoked = [];
    for (const doc of tokens.docs) {
        const owner = String(doc.data().email ?? "").toLowerCase();
        (adminEmails.has(owner) ? live : revoked).push(doc);
    }
    await Promise.all(revoked.map((doc) => doc.ref.delete()));
    return live;
}

/**
 * Sends one notification to every admin device, or to one admin's devices
 * when `email` is given.
 *
 * `tag` makes a later notification about the same thing replace this one on
 * the lock screen instead of stacking under it. `ttlSeconds` is how long FCM
 * keeps trying a phone that is off: an "arriving in an hour" ping is worthless
 * three hours late.
 *
 * Throws only when not one device could be reached and the cause is not just
 * dead tokens, so a caller holding a claim can let the next run retry.
 */
async function sendAdminPush({title, body, url = "/admin/bookings", tag, ttlSeconds = DAY_SECONDS}, {email} = {}) {
    const data = {title, body, url};
    if (tag) data.tag = tag;

    if (process.env.FUNCTIONS_EMULATOR === "true") {
        await db().collection(OUTBOX).add({...data, to: email ?? "all", createdAt: FieldValue.serverTimestamp()});
        return {sent: 0, emulated: true};
    }

    const docs = await liveTokenDocs(email);
    if (docs.length === 0) return {sent: 0, devices: 0};

    const response = await getMessaging().sendEachForMulticast({
        tokens: docs.map((doc) => doc.data().token),
        data,
        webpush: {headers: {Urgency: "high", TTL: String(ttlSeconds)}},
    });

    const dead = [];
    const errors = [];
    response.responses.forEach((result, i) => {
        if (result.success) return;
        if (DEAD_TOKEN_CODES.has(result.error?.code)) dead.push(docs[i].ref);
        else errors.push(result.error?.code ?? String(result.error));
    });
    await Promise.all(dead.map((ref) => ref.delete()));

    if (errors.length > 0) {
        logger.warn("[adminPush] some devices failed", {errors, removed: dead.length});
    }
    if (response.successCount === 0 && errors.length > 0) {
        throw new Error(`Push reached no device: ${errors.join(", ")}`);
    }
    return {sent: response.successCount, devices: docs.length, removed: dead.length};
}

module.exports = {saveAdminPushToken, deleteAdminPushToken, sendAdminPush};

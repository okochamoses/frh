/**
 * Kit (kit.com) sends the newsletters. This keeps its list the same as ours.
 *
 * `newsletter_subscribers` stays the record of who agreed to what. Only people
 * who said yes are ever sent to Kit. Leaving works from both ends: our
 * unsubscribe link tells Kit, and Kit's own link tells us through a webhook.
 *
 * What Kit last said about someone is kept on their document as `kitId` and
 * `kitState`. Kit's API cannot switch a person back on once they have left
 * there, so someone who rejoins on our site stays `cancelled` in `kitState`
 * until the salon turns them on by hand; the admin page points them out.
 *
 * API reference: https://developers.kit.com
 */

const crypto = require("crypto");
const {getFirestore} = require("firebase-admin/firestore");
const {COLLECTION, isMember} = require("./subscribers");

const EMULATED = process.env.FUNCTIONS_EMULATOR === "true";

// A developer's machine must never reach the salon's real list. The tests
// stand in for Kit on this port.
const API = EMULATED ? "http://127.0.0.1:4010/v4" : "https://api.kit.com/v4";
const apiKey = () => (EMULATED ? "test-key" : process.env.KIT_API_KEY);

/** States in which Kit will not email someone. */
const GONE = ["cancelled", "complained", "bounced"];
/** The ones that were the person's own choice; a bounce is a dead address. */
const LEFT = ["cancelled", "complained"];

const STATE_AFTER = {
    "subscriber.unsubscribed": "cancelled",
    "subscriber.complained": "complained",
    "subscriber.bounced": "bounced",
    "subscriber.activated": "active",
};
const SIGNATURE_TOLERANCE_S = 5 * 60;

/** Kit allows 120 requests a minute per key, so one sync stops short of that. */
const MAX_PER_SYNC = 90;

class KitError extends Error {
    constructor(status, detail) {
        super(`Kit answered ${status || "nothing"}: ${detail}`);
        this.status = status;
        /** Worth trying again: no answer, too many requests, or a fault at their end. */
        this.temporary = status === 0 || status === 429 || status >= 500;
    }
}

async function kit(method, path, body) {
    let res;
    try {
        res = await fetch(`${API}${path}`, {
            method,
            headers: {"Content-Type": "application/json", "X-Kit-Api-Key": apiKey()},
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(15000),
        });
    } catch (err) {
        throw new KitError(0, err.message);
    }
    if (!res.ok) throw new KitError(res.status, (await res.text()).slice(0, 300));
    return res.status === 204 ? null : res.json();
}

const db = () => getFirestore();
const subscriberRef = (email) => db().collection(COLLECTION).doc(email);
/** Server-only: `firestore.rules` has no entry for it, and unlisted means closed. */
const settingsRef = () => db().collection("integrations").doc("kit");

/** Whether a change to someone's record is one Kit needs to hear about. */
function concernsKit(before, after) {
    if (isMember(after)) {
        return !isMember(before) || before.name !== after.name || before.consentAt !== after.consentAt;
    }
    // When this same change brought news from Kit, Kit is who told us they left.
    const toldByKit = LEFT.includes(after?.kitState) && before?.kitState !== after.kitState;
    return isMember(before) && !toldByKit;
}

async function removeFromKit(email, kitId) {
    let id = kitId;
    if (!id) {
        const query = new URLSearchParams({email_address: email, status: "all"});
        id = (await kit("GET", `/subscribers?${query}`)).subscribers[0]?.id;
    }
    if (!id) return null;
    try {
        await kit("POST", `/subscribers/${id}/unsubscribe`, {});
    } catch (err) {
        if (err.status !== 404) throw err;
    }
    return "cancelled";
}

/**
 * Makes Kit agree with one person's record as it stands now, not as it stood
 * when something changed: two changes close together can be handled in either
 * order, and both must end in the same place.
 *
 * @return {Promise<string|null>} What Kit now says about them.
 */
async function syncSubscriber(email) {
    const ref = subscriberRef(email);
    let known = (await ref.get()).data();

    if (isMember(known)) {
        const {subscriber} = await kit("POST", "/subscribers", {
            email_address: email,
            state: "active",
            ...(known.name ? {first_name: known.name} : {}),
        });
        await ref.update({kitId: subscriber.id, kitState: subscriber.state});
        // They may have left while Kit was answering.
        known = (await ref.get()).data();
        if (isMember(known)) return subscriber.state;
    }

    const kitState = await removeFromKit(email, known?.kitId);
    if (known && kitState) await ref.update({kitState});
    return kitState;
}

/**
 * Records what Kit says about someone. Leaving there is leaving here, unless
 * they have said yes again since.
 *
 * @return {Promise<boolean>} Whether this took them off the newsletter.
 */
async function applyKitState({email, state, at}) {
    const ref = subscriberRef(email);
    return db().runTransaction(async (tx) => {
        const known = (await tx.get(ref)).data();
        if (!known) return false;
        const leaving = LEFT.includes(state) && isMember(known) && Date.parse(known.consentAt) <= Date.parse(at);
        tx.update(ref, {
            kitState: state,
            ...(leaving ? {status: "unsubscribed", unsubscribedAt: at} : {}),
        });
        return leaving;
    });
}

/** Asks Kit to tell us when someone leaves. Kit shows the signing secret only once, so it is kept. */
async function ensureWebhook(url) {
    const saved = (await settingsRef().get()).data();
    const {webhook_endpoints: endpoints} = await kit("GET", "/webhook_endpoints");
    const current = endpoints.filter((e) => e.url === url);
    if (saved?.webhookSecret && current.some((e) => e.id === saved.webhookId && e.status === "active")) return;

    // One whose secret we no longer hold can only send messages we must refuse.
    for (const e of current) await kit("DELETE", `/webhook_endpoints/${e.id}`);
    const {webhook_endpoint: made} = await kit("POST", "/webhook_endpoints", {
        url,
        events: Object.keys(STATE_AFTER),
        name: "Flourish Roots website",
    });
    await settingsRef().set({webhookId: made.id, webhookSecret: made.secret});
}

/** Everyone Kit holds in one state. */
async function listKit(state) {
    const found = [];
    let after = null;
    do {
        const query = new URLSearchParams({status: state, per_page: "1000"});
        if (state === "cancelled") query.set("include", "canceled_at");
        if (after) query.set("after", after);
        const page = await kit("GET", `/subscribers?${query}`);
        found.push(...page.subscribers);
        after = page.pagination?.has_next_page ? page.pagination.end_cursor : null;
    } while (after);
    return found;
}

async function allSubscribers() {
    return (await db().collection(COLLECTION).get()).docs.map((d) => d.data());
}

function outOfStep(s) {
    if (isMember(s)) return !s.kitId || GONE.includes(s.kitState);
    return s.status === "unsubscribed" && Boolean(s.kitId) && !LEFT.includes(s.kitState);
}

/**
 * Brings both lists into line: sets up the webhook, takes in anyone who left
 * through Kit, then sends whoever is missing. Safe to run at any time.
 *
 * @return {Promise<{added: number, left: number, remaining: number}>}
 */
async function syncAll(webhookUrl) {
    await ensureWebhook(webhookUrl);

    const now = new Date().toISOString();
    const ours = new Map((await allSubscribers()).map((s) => [s.email, s]));
    let left = 0;
    for (const state of GONE) {
        for (const theirs of await listKit(state)) {
            const email = theirs.email_address.toLowerCase();
            if (!ours.has(email) || ours.get(email).kitState === state) continue;
            if (await applyKitState({email, state, at: theirs.canceled_at ?? now})) left += 1;
        }
    }

    // People never sent come first, so those Kit keeps refusing can't crowd them out.
    const waiting = (await allSubscribers()).filter(outOfStep).sort((a, b) => Boolean(a.kitId) - Boolean(b.kitId));
    const batch = waiting.slice(0, MAX_PER_SYNC);
    let added = 0;
    for (const s of batch) {
        const state = await syncSubscriber(s.email);
        if (isMember(s) && state && !GONE.includes(state)) added += 1;
    }
    return {added, left, remaining: waiting.length - batch.length};
}

/** Whether a webhook message really came from Kit: `t=<unix>,v1=<hex>`, signed over "t.body". */
async function isFromKit(signatureHeader, rawBody) {
    const secret = (await settingsRef().get()).data()?.webhookSecret;
    if (!secret || !rawBody) return false;
    const parts = String(signatureHeader ?? "").split(",").map((p) => p.trim().split("="));
    const t = Number(parts.find(([k]) => k === "t")?.[1]);
    if (!t || Math.abs(Date.now() / 1000 - t) > SIGNATURE_TOLERANCE_S) return false;
    const expected = crypto.createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest();
    return parts.some(([k, v]) => {
        if (k !== "v1") return false;
        const given = Buffer.from(v ?? "", "hex");
        return given.length === expected.length && crypto.timingSafeEqual(given, expected);
    });
}

/** Takes in the changes a verified webhook message carries. */
async function applyWebhook(body) {
    for (const event of Array.isArray(body?.events) ? body.events : []) {
        const state = STATE_AFTER[event?.type];
        const email = event?.data?.subscriber?.email_address;
        if (!state || typeof email !== "string") continue;
        await applyKitState({
            email: email.toLowerCase(),
            state,
            at: event.created ?? new Date().toISOString(),
        });
    }
}

module.exports = {concernsKit, syncSubscriber, syncAll, isFromKit, applyWebhook};

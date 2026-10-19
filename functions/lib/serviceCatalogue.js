/**
 * The server's view of the service catalogue.
 *
 * The salon edits its services from /admin/services, into one Firestore
 * document, `catalogue/services` (`{items: {id: item}}`). Prices and durations
 * are read from there rather than from the request body, so a booking can
 * never be written with a price the salon did not set.
 *
 * Until that document exists — a fresh project, or the gap between deploying
 * this and the admin's one-time set-up — the bundled snapshot stands in:
 * `services.json`, copied from `src/data/services.json` by
 * `scripts/sync-services.mjs` (the functions predeploy hook).
 *
 * `title` is the key: it is what the client sends and what every booking
 * stores, and the admin never edits it.
 */

const {getFirestore} = require("firebase-admin/firestore");
const bundled = require("./services.json");

// Long enough that a burst of bookings costs one read; short enough that a
// price the salon just changed is in force within the minute. Off under the
// emulator, where a test edits the catalogue and books straight after.
const CACHE_MS = process.env.FUNCTIONS_EMULATOR === "true" ? 0 : 60 * 1000;

let cache = null; // {byTitle, at}

/**
 * Only items the server can price are kept. Firestore rules can't validate
 * each item in the map, so this is where a malformed one is caught: it is
 * left out — unbookable — rather than priced at something nobody set.
 */
function indexItems(items) {
    const byTitle = new Map();
    for (const item of items) {
        if (!item || typeof item.title !== "string" || !item.title) continue;
        if (!Number.isFinite(item.price) || item.price < 0) continue;
        if (!Number.isFinite(item.duration) || item.duration <= 0) continue;
        byTitle.set(item.title, item);
    }
    return byTitle;
}

const bundledByTitle = indexItems(bundled);

async function catalogue() {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.byTitle;
    const doc = await getFirestore().collection("catalogue").doc("services").get();
    const items = doc.exists ? Object.values(doc.data().items ?? {}) : [];
    const byTitle = items.length > 0 ? indexItems(items) : bundledByTitle;
    cache = {byTitle, at: Date.now()};
    return byTitle;
}

/**
 * Resolves service titles to the trimmed records stored on a booking.
 *
 * A hidden item (`active: false`) is refused unless `allowHidden` — the
 * salon's own desk can still record a style it has taken off the online menu.
 *
 * @param {string[]} titles
 * @param {{allowHidden?: boolean}} [options]
 * @returns {Promise<{services: Array, servicesText: string, totalPrice: number, totalDuration: number}>}
 * @throws {Error} with `.unknownTitles` when a title is not bookable
 */
async function lookup(titles, {allowHidden = false} = {}) {
    if (!Array.isArray(titles) || titles.length === 0) {
        throw new Error("No services selected.");
    }

    const byTitle = await catalogue();
    const bookable = (t) => {
        const item = typeof t === "string" ? byTitle.get(t) : null;
        return item && (allowHidden || item.active !== false);
    };

    const unknownTitles = titles.filter((t) => !bookable(t));
    if (unknownTitles.length > 0) {
        const err = new Error(`Unknown service: ${unknownTitles.join(", ")}`);
        err.unknownTitles = unknownTitles;
        throw err;
    }

    const services = titles.map((title) => {
        const s = byTitle.get(title);
        return {
            title: s.title,
            price: s.price,
            duration: s.duration,
            category: s.category ?? null,
        };
    });

    return {
        services,
        servicesText: services.map((s) => s.title).join(" | "),
        totalPrice: services.reduce((sum, s) => sum + s.price, 0),
        totalDuration: services.reduce((sum, s) => sum + s.duration, 0),
    };
}

module.exports = {lookup};

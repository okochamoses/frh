/**
 * The service catalogue, shaped for browsing.
 *
 * The salon edits its services from /admin/services; they live in Firestore
 * at `catalogue/services` as `{items: {id: item}}`. `src/data/services.json`
 * is a snapshot of those items taken at build time (scripts/pull-catalogue.mjs),
 * so the static pages render the menu without waiting on the network, and
 * `CatalogueSync` (useCatalogue.js) swaps the live items in once they load.
 *
 * Items are one bookable service each. The booking page wants something
 * closer to how people choose a hairstyle: one card per look, with the sizes
 * or lengths of that look inside it, so items sharing a `lookId` become one
 * look with variants.
 *
 * The `title` of each item stays the booking key: it is what the
 * `createBooking` callable prices against, so it is sent exactly as stored,
 * trailing spaces included, and the admin never edits it.
 *
 * Item fields:
 *   title            string         The booking key. Never changes.
 *   lookId           string         Groups items into one look; also its URL slug.
 *   lookName         string         The look's name on cards.
 *   variantLabel     string | null  This item's label inside its look.
 *   category         string         One of CATEGORIES' ids.
 *   description      string
 *   price, duration  number         Naira; minutes.
 *   image            string | null  A photo in `public/`, or an uploaded one.
 *   active           boolean        False hides it from booking without deleting it.
 *   featured         boolean
 *   sortOrder        number         Menu order within a category.
 *   rebookAfterDays  number | null  (optional) How long until a client is usually
 *                                   due again. Overrides the category default
 *                                   below; null switches rebook suggestions off.
 *   pairsWith        string[]       (optional) Titles to suggest alongside it.
 *   takeDown         string         (optional) Title of the service that removes it.
 */

import snapshot from "@/data/services.json";

// ── Categories ────────────────────────────────────────────────────────────────

/**
 * Display order, and the name a client would use for each category.
 *
 * `slug` is the category's anchor on the public services page, and the target
 * the header's mega-menu links to. It lives here so a renamed category cannot
 * leave the menu pointing at nothing.
 */
export const CATEGORIES = [
  { id: "Twists and Coils", slug: "twists", label: "Twists & coils", keywords: "twist coil" },
  { id: "Braids", slug: "braids", label: "Braids", keywords: "braid plait box" },
  { id: "Threading", slug: "threading", label: "Threading", keywords: "thread kiko wool" },
  { id: "Hairstyling (Protective and Everyday Styles)", slug: "styling", label: "Everyday styles", keywords: "style updo ponytail puff cornrow" },
  { id: "Treatments, Hair Care & Washing", slug: "treatments", label: "Wash & care", keywords: "wash treatment condition care trim" },
  { id: "Locs Hairstyling", slug: "locs", label: "Locs", keywords: "loc dread retwist relock" },
  { id: "Extensions", slug: "extensions", label: "Extensions", keywords: "extension kinky attachment crochet french curls added hair" },
  { id: "Take-down", slug: "take-down", label: "Take-down", keywords: "take down remove loosen loosening" },
  { id: "Bridal Hair", slug: "bridal", label: "Bridal", keywords: "wedding bride bridal" },
  { id: "Manicure", slug: "nails", label: "Nails", keywords: "nail manicure pedicure toe acrylic gel" },
];

const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export function categoryLabel(id) {
  return CATEGORY_BY_ID[id]?.label ?? id;
}

// ── Rebook cadence ────────────────────────────────────────────────────────────

/**
 * Starting points, in days, for when a client is usually due again. A
 * `rebookAfterDays` on the item always wins.
 */
const CATEGORY_REBOOK_DAYS = {
  "Twists and Coils": 35,
  Braids: 35,
  Threading: 14,
  "Hairstyling (Protective and Everyday Styles)": 14,
  "Treatments, Hair Care & Washing": 14,
  "Locs Hairstyling": 35,
  Extensions: 35,
  "Take-down": null, // a follow-up in itself, never a routine
  "Bridal Hair": null,
  Manicure: 21,
};

const TITLE_REBOOK_DAYS = [
  [/^Trimming/i, 84],
  [/^Starter loc/i, 28],
];

// ── Pairings ──────────────────────────────────────────────────────────────────

const WASH_EXTRAS = ["After wash cornrows", "Blow Drying"];

/** Take-down services for styles that need one first. Keys and values are titles. */
const DEFAULT_TAKE_DOWN = {
  "Barrel Twist": "Natural hair twists loosening",
  "Twists with any combo (twists with weaves or styling)": "Natural hair twists loosening",
  "Flat twists (All back)": "Natural hair twists loosening",
  "Flatwists (with combo)": "Natural hair twists loosening",
  "Finger Coils": "Natural hair twists loosening",
  "Mini twists": "Mini twists loosening",
  "Twists with mini weaves": "Mini twists loosening",
  "Micro Twists": "Micro twists loosening",
  "Twists with micro weaves": "Micro twists loosening",
  "Loose Braids": "Loosening(Natural Braids)",
  "Natural Hair Braids": "Loosening(Natural Braids)",
  "Mini braids": "Natural mini braids loosening",
  "Some gaps threading SAT(Small Cutting)": "SAT(Small Cutting)loosening",
  "SAT with weaves": "SAT(Small Cutting)loosening",
};

// ── Building looks ────────────────────────────────────────────────────────────

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/**
 * A name reduced to a URL-safe word, e.g. "Barrel twists" -> "barrel-twists".
 * New looks take their `lookId` from this, and new items their id.
 *
 * Diacritics are folded rather than dropped so a name that carries one still
 * yields the letter under it instead of losing it from the slug.
 */
export const slugify = (s) =>
  clean(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * Only direct image links are worth rendering. `pin.it` short links are share
 * pages, not images, and would show as broken pictures.
 */
function usableImage(url) {
  if (typeof url !== "string") return null;
  if (/^\/[^/]/.test(url)) return url; // a photo in `public/`
  if (!/^https?:\/\//.test(url)) return null;
  if (/^https?:\/\/pin\.it\//.test(url)) return null;
  return url;
}

/* Policy the salon's export repeats inside individual service descriptions.
   It is the same policy every time, it belongs on the booking-terms section
   once rather than under sixty prices, and two kinds of it must never reach a
   service card at all:

   - the salon's bank account number and account name, which sat in the
     description of a dozen services and so was published on every sheet that
     opened them;
   - payment instructions, which the booking flow now handles itself — telling
     a client to transfer to an account and WhatsApp the proof contradicts the
     checkout they are standing in;
   - lateness and forfeiture penalties, which the salon no longer charges at
     all. They have been cleared out of the service data too, but the salon's
     export is the upstream of that data, so a re-sync could carry them back
     in and this is the net that catches them.

   What is deliberately NOT stripped is a price condition specific to one
   service — beads at ₦500, styling twists at ₦1,000, "fuller hair attracts
   more". Those change what a client pays for that service and have to be on
   the card they decide from. */
const POLICY_SENTENCE =
  /(\d+\s*%\s*payment|payment will be made|moniepoint|microfinance|account\b|proof of payment|office line|forfeit|rescheduling after payment|20\s*mins? grace|appointment (?:later|time)|leads to cancellation|attracts extra charges|late (?:fee|charge))/i;

/**
 * The description a client should see on a service card: the salon's own words
 * about the service, minus the policy boilerplate its export mixes in.
 *
 * The `Note:` split stays — most rows carry the lateness policy behind it —
 * but it was never enough on its own: at least a dozen rows state the deposit,
 * the bank details and the forfeiture rule *before* any `Note:`, and four state
 * the lateness charge there too. Those all survived into the booking sheet.
 */
function splitDescription(text) {
  const raw = String(text ?? "").replace(/\r/g, "");
  // The split cannot require a leading newline, because at least one row
  // (Finger Coils) is nothing but the note, which then showed as its whole
  // description.
  const [main] = raw.split(/\s*Note:/i);
  const kept = main
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => sentence.trim() && !POLICY_SENTENCE.test(sentence))
    .join(" ");
  return clean(kept);
}

function rebookDaysFor(service) {
  if (service.rebookAfterDays === null) return null;
  if (Number.isFinite(service.rebookAfterDays)) return service.rebookAfterDays;
  const byTitle = TITLE_REBOOK_DAYS.find(([re]) => re.test(clean(service.title)));
  if (byTitle) return byTitle[1];
  return CATEGORY_REBOOK_DAYS[service.category] ?? null;
}

/** Every bookable service, keyed by its exact title. */
export const SERVICE_BY_TITLE = new Map();

/** Every look, keyed by id. A look's id is its slug, so it survives a rebuild. */
export const LOOK_BY_ID = new Map();

/**
 * Looks by the slug that addresses them in a URL — `/booking?look=barrel-twists`.
 * The slug is the look's `lookId`, which the admin sets once when the look is
 * created, so a shared link keeps pointing at the same style however the menu
 * around it changes.
 */
export const LOOK_BY_SLUG = new Map();

/**
 * Groups catalogue items into looks, in menu order.
 *
 * Pure: it builds new objects and touches none of the module's live maps, so
 * the admin can group the full catalogue — hidden items included — without
 * disturbing what the booking page shows.
 *
 * @param {Array<object>} items Catalogue items (see the header of this file).
 * @param {{includeHidden?: boolean}} [options] Keep `active: false` items.
 */
export function buildLooks(items, { includeHidden = false } = {}) {
  const rows = items
    .filter((s) => s && typeof s.title === "string" && s.title.trim())
    .filter((s) => includeHidden || s.active !== false)
    .slice()
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  const groups = new Map();
  for (const s of rows) {
    const key = `${s.category}|${s.lookId || slugify(s.title)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }

  // Two looks could still reduce to the same slug (one `lookId` in two
  // categories). The first keeps the bare word and the rest are numbered, so a
  // slug always addresses exactly one look.
  const taken = new Set();
  const uniqueSlug = (base) => {
    let slug = base;
    for (let i = 2; taken.has(slug); i += 1) slug = `${base}-${i}`;
    taken.add(slug);
    return slug;
  };

  const looks = [];
  for (const group of groups.values()) {
    const first = group[0];
    const isGroup = group.length > 1;
    const name = clean(first.lookName) || clean(first.title);
    const slug = uniqueSlug(first.lookId || slugify(name) || `look-${looks.length + 1}`);

    const options = group.map((s, i) => {
      const label = clean(s.variantLabel) || (isGroup ? "Standard" : null);
      return {
        id: `${slug}-${i}`,
        itemId: s.id ?? null,
        title: s.title, // exact — the booking key
        name: isGroup ? `${name} · ${label}` : name,
        label,
        price: Number(s.price) || 0,
        duration: Number(s.duration) || 0,
        category: s.category,
        active: s.active !== false,
        lookId: slug,
        rebookAfterDays: rebookDaysFor(s),
        pairsWith: Array.isArray(s.pairsWith) ? s.pairsWith : null,
        takeDown: typeof s.takeDown === "string" ? s.takeDown : null,
      };
    });

    // Cheapest first, so "from ₦3,000" is the first thing in the size list.
    options.sort((a, b) => a.price - b.price || a.duration - b.duration);

    const look = {
      id: slug,
      slug,
      name,
      category: first.category,
      image: group.map((s) => usableImage(s.image)).find(Boolean) ?? null,
      description: splitDescription(first.description),
      options,
      hasVariants: isGroup,
      minPrice: Math.min(...options.map((o) => o.price)),
      minDuration: Math.min(...options.map((o) => o.duration)),
      maxDuration: Math.max(...options.map((o) => o.duration)),
      featured: group.some((s) => s.featured),
    };
    look.ownText = [look.name, ...options.map((o) => `${o.title} ${o.label ?? ""}`), look.description]
      .join(" ")
      .toLowerCase();
    look.categoryText = `${categoryLabel(look.category)} ${CATEGORY_BY_ID[look.category]?.keywords ?? ""}`.toLowerCase();
    looks.push(look);
  }

  const order = (id) => {
    const i = CATEGORIES.findIndex((c) => c.id === id);
    return i === -1 ? CATEGORIES.length : i;
  };
  // Stable within a category: the items' own menu order.
  return looks
    .map((look, i) => ({ look, i }))
    .sort((a, b) => order(a.look.category) - order(b.look.category) || a.i - b.i)
    .map(({ look }) => look);
}

/** Every bookable look, in menu order. Rebuilt in place when the catalogue changes. */
export const LOOKS = [];

/** Categories that actually have bookable looks, in display order. Rebuilt in place too. */
export const ACTIVE_CATEGORIES = [];

/*
 * The exports above are filled in place rather than reassigned, so a module
 * that imported them keeps a live view: a component re-rendered by
 * `useCatalogueVersion` reads the current menu from the same `LOOKS` it
 * imported at load.
 */
function fill(items) {
  const looks = buildLooks(items);
  LOOKS.splice(0, LOOKS.length, ...looks);
  SERVICE_BY_TITLE.clear();
  LOOK_BY_ID.clear();
  LOOK_BY_SLUG.clear();
  for (const look of looks) {
    LOOK_BY_ID.set(look.id, look);
    LOOK_BY_SLUG.set(look.slug, look);
    for (const o of look.options) SERVICE_BY_TITLE.set(o.title, o);
  }
  ACTIVE_CATEGORIES.splice(
    0,
    ACTIVE_CATEGORIES.length,
    ...CATEGORIES.filter((c) => looks.some((l) => l.category === c.id))
  );
}

fill(snapshot);

export function lookForTitle(title) {
  const option = SERVICE_BY_TITLE.get(title);
  return option ? LOOK_BY_ID.get(option.lookId) : null;
}

/**
 * Looks matching a free-text query and a category ("all" for every category).
 *
 * A look's own words rank first: "updo" should lead with the updos, not with
 * whichever everyday style happens to come first in the export. Looks that only
 * match through their category's words ("take down", "nails") follow, so people
 * who search the way they talk still land somewhere useful.
 */
export function searchLooks(query, category = "all") {
  const words = clean(query).toLowerCase().split(" ").filter(Boolean);
  const pool = LOOKS.filter((look) => category === "all" || look.category === category);
  if (words.length === 0) return pool;

  const own = pool.filter((look) => words.every((w) => look.ownText.includes(w)));
  const byCategory = pool.filter(
    (look) => !own.includes(look) && words.every((w) => `${look.ownText} ${look.categoryText}`.includes(w))
  );
  return [...own, ...byCategory];
}

/**
 * The one add-on worth suggesting for a selected service, or null.
 *
 * Take-down comes first: arriving in old twists for new ones is the most
 * common reason a visit overruns. Wash extras follow for wash services.
 */
export function suggestionFor(option, selectedTitles) {
  const taken = new Set(selectedTitles);
  const candidates = [];

  const takeDown = option.takeDown ?? DEFAULT_TAKE_DOWN[clean(option.title)];
  if (takeDown) candidates.push({ title: takeDown, kind: "take-down" });

  const pairs =
    option.pairsWith ??
    (option.category === "Treatments, Hair Care & Washing" && /^Washing/i.test(clean(option.title))
      ? WASH_EXTRAS
      : []);
  for (const title of pairs) candidates.push({ title, kind: "pair" });

  for (const c of candidates) {
    const match = SERVICE_BY_TITLE.get(c.title) ?? [...SERVICE_BY_TITLE.values()].find((o) => clean(o.title) === clean(c.title));
    if (match && !taken.has(match.title)) return { ...c, option: match };
  }
  return null;
}

// ── Live catalogue ────────────────────────────────────────────────────────────

/*
 * The bundle starts from the build-time snapshot; `setCatalogueItems` swaps
 * in the live items from Firestore (CatalogueSync in useCatalogue.js) and
 * rebuilds everything above. `subscribeCatalogue` lets components re-render
 * when that happens; `useCatalogueVersion` wraps it for React.
 */
let catalogueVersion = 0;
let catalogueLive = false;
const catalogueListeners = new Set();

function changed() {
  catalogueVersion += 1;
  for (const listener of catalogueListeners) listener();
}

export function subscribeCatalogue(listener) {
  catalogueListeners.add(listener);
  return () => catalogueListeners.delete(listener);
}

export function getCatalogueVersion() {
  return catalogueVersion;
}

/** Replaces the catalogue with `items` (an array of items) and notifies listeners. */
export function setCatalogueItems(items) {
  if (!Array.isArray(items) || items.length === 0) return;
  fill(items);
  catalogueLive = true;
  changed();
}

/**
 * Records that the live catalogue has answered without replacing the menu —
 * it isn't set up yet, or couldn't be read — so the snapshot is final.
 */
export function markCatalogueLive() {
  if (catalogueLive) return;
  catalogueLive = true;
  changed();
}

/**
 * True once the live catalogue has answered. Until then a title or look the
 * snapshot doesn't know may simply be newer than the build, so anything that
 * would discard one — a shared `?look=` link, a restored cart — waits.
 */
export function isCatalogueLive() {
  return catalogueLive;
}

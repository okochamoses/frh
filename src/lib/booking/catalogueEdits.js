/**
 * Turns the admin's hairstyle form into catalogue items, and checks it.
 *
 * Pure — no Firestore, no React — so the rules about what a valid style is
 * live in one place the editor page and a test can both reach.
 *
 * A form describes one look: a name, a category, a description and a photo
 * shared by every size or length of it, and one row per size or length
 * (`variants`). Each row is one catalogue item, which is what a client books.
 */

import { CATEGORIES, slugify } from "./catalogue";

export const MAX_NAME = 80;
export const MAX_LABEL = 60;
export const MAX_DESCRIPTION = 1000;
export const MIN_DURATION = 5;
export const MAX_DURATION = 12 * 60;

/** `base`, or `base-2`, `base-3`… — the first not in `taken`. */
export function uniqueSlug(base, taken) {
  const root = base || "style";
  let slug = root;
  for (let i = 2; taken.has(slug); i += 1) slug = `${root}-${i}`;
  return slug;
}

/** A whole-naira amount as typed ("7,000", "₦7000"), or null. */
export function parseNaira(raw) {
  const text = String(raw ?? "").replace(/[,\s₦]/g, "");
  return /^\d+$/.test(text) ? Number(text) : null;
}

/** Minutes as typed, or null outside MIN_DURATION..MAX_DURATION. */
export function parseMinutes(raw) {
  const text = String(raw ?? "").trim();
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return n >= MIN_DURATION && n <= MAX_DURATION ? n : null;
}

/** The editor's starting form for an existing look's items (or a blank one). */
export function formForLook(lookItems) {
  if (!lookItems?.length) {
    return {
      lookId: null,
      name: "",
      category: CATEGORIES[0].id,
      description: "",
      image: null,
      variants: [{ itemId: null, label: "", price: "", duration: "", active: true }],
    };
  }
  const rows = [...lookItems].sort((a, b) => (a.price ?? 0) - (b.price ?? 0) || (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const first = [...lookItems].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0];
  const description = first.description ?? "";
  const image = lookItems.map((i) => i.image).find(Boolean) ?? null;
  return {
    lookId: first.lookId,
    name: first.lookName ?? first.title.trim(),
    category: first.category,
    description,
    image,
    // What the look showed when the form opened. A size can carry its own
    // description and photo (the export gave several one); they are only
    // replaced when the admin actually changes the look's.
    initial: { description, image },
    variants: rows.map((i) => ({
      itemId: i.id,
      title: i.title,
      label: i.variantLabel ?? "",
      price: String(i.price ?? ""),
      duration: String(i.duration ?? ""),
      active: i.active !== false,
    })),
  };
}

/**
 * The items to write for `form`, given every item already in the catalogue.
 *
 * Existing items keep their title (the booking key), id, order and anything
 * the form doesn't show (rebook cadence, pairings); new ones get a title from
 * the look's name and their label, and an id from that title.
 *
 * @returns {{items: Array<object>|null, errors: object|null}}
 */
export function itemsForLook(form, existing) {
  const errors = { variants: form.variants.map(() => ({})) };
  let failed = false;
  const fail = (target, key, message) => {
    target[key] = message;
    failed = true;
  };

  const name = String(form.name ?? "").replace(/\s+/g, " ").trim();
  if (!name) fail(errors, "name", "Give the style a name.");
  else if (name.length > MAX_NAME) fail(errors, "name", `Keep the name under ${MAX_NAME} characters.`);

  if (!CATEGORIES.some((c) => c.id === form.category)) fail(errors, "category", "Pick a category.");

  const description = String(form.description ?? "").trim();
  if (description.length > MAX_DESCRIPTION) {
    fail(errors, "description", `Keep the description under ${MAX_DESCRIPTION} characters.`);
  }

  if (form.variants.length === 0) fail(errors, "form", "Add at least one size or length.");
  const multi = form.variants.length > 1;

  const seenLabels = new Set();
  const parsed = form.variants.map((v, i) => {
    const label = String(v.label ?? "").replace(/\s+/g, " ").trim();
    if (multi) {
      if (!label) fail(errors.variants[i], "label", "Name this size or length.");
      else if (label.length > MAX_LABEL) fail(errors.variants[i], "label", "Shorter, please.");
      else if (seenLabels.has(label.toLowerCase())) fail(errors.variants[i], "label", "Two sizes share this name.");
      seenLabels.add(label.toLowerCase());
    }
    const price = parseNaira(v.price);
    if (price === null) fail(errors.variants[i], "price", "Whole naira, e.g. 7000.");
    const duration = parseMinutes(v.duration);
    if (duration === null) fail(errors.variants[i], "duration", `Minutes, ${MIN_DURATION}–${MAX_DURATION}.`);
    return { ...v, label, price, duration };
  });

  const byId = new Map(existing.map((item) => [item.id, item]));
  const takenIds = new Set(byId.keys());
  const takenTitles = new Set(existing.map((item) => item.title));
  const takenLooks = new Set(existing.filter((item) => item.lookId !== form.lookId).map((item) => item.lookId));
  const lookId = form.lookId ?? uniqueSlug(slugify(name), takenLooks);
  let nextOrder = Math.max(0, ...existing.map((item) => item.sortOrder ?? 0)) + 1;

  const image = form.image ?? null;
  const shared = { lookId, lookName: name, category: form.category };
  const descriptionChanged = !form.initial || description !== form.initial.description.trim();
  const imageChanged = !form.initial || image !== form.initial.image;

  const items = parsed.map((v, i) => {
    const fields = {
      ...shared,
      variantLabel: multi ? v.label : null,
      price: v.price,
      duration: v.duration,
      active: v.active !== false,
    };

    const current = v.itemId ? byId.get(v.itemId) : null;
    if (current) {
      return {
        ...current,
        ...fields,
        ...(descriptionChanged ? { description } : {}),
        ...(imageChanged ? { image } : {}),
      };
    }

    const title = multi ? `${name} - ${v.label}` : name;
    if (takenTitles.has(title)) {
      fail(errors.variants[i], multi ? "label" : "price", `"${title}" already exists. Use a different name.`);
    }
    takenTitles.add(title);
    const id = uniqueSlug(slugify(title), takenIds);
    takenIds.add(id);
    return { id, title, ...fields, description, image, featured: false, sortOrder: nextOrder++ };
  });

  return failed ? { items: null, errors } : { items, errors: null };
}

/**
 * The bundled snapshot with any price the salon set in the old per-site
 * price list carried across — what the one-time catalogue set-up writes.
 */
export function itemsForSetUp(snapshot, legacyPrices = {}) {
  return snapshot.map((item) => {
    const price = legacyPrices[item.title];
    return Number.isInteger(price) && price >= 0 ? { ...item, price } : { ...item };
  });
}

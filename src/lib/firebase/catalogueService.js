/**
 * The salon's editable service catalogue.
 *
 * One document, `catalogue/services`, shaped `{items: {id: item}, updatedAt,
 * updatedBy}` (item fields are listed in src/lib/booking/catalogue.js). One
 * document rather than a collection so every page view costs one read, the
 * same as the price list it replaces. Anyone can read it; only an admin can
 * write (firestore.rules), and the booking callables price from it.
 *
 * Edits write single items by field path, so two admins editing different
 * styles never overwrite each other.
 */

import { FieldPath, doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { db } from "./config";

const catalogueRef = () => doc(db, "catalogue", "services");

/** The stored map as an array, each item carrying its own `id`. */
function toItems(map) {
  return Object.entries(map ?? {}).map(([id, item]) => ({ ...item, id }));
}

/** Everything but `id`, which is the item's key rather than one of its fields. */
function stored(item) {
  const { id: _id, ...rest } = item;
  return rest;
}

/**
 * Calls `onChange(items)` now and on every change: an array of items, or null
 * while the catalogue has not been set up (the bundled snapshot stands in).
 * Returns the unsubscribe.
 */
export function subscribeCatalogueDoc(onChange, onError) {
  return onSnapshot(
    catalogueRef(),
    (snap) => onChange(snap.exists() ? toItems(snap.data().items) : null),
    (err) => {
      console.error("[catalogue] subscription error:", err);
      onError?.(err);
    }
  );
}

/**
 * The v2 site's old price edits (`price_lists/v2`, `{title: naira}`), read
 * once by the catalogue set-up so none are lost. Empty if there were none.
 */
export async function readLegacyPrices() {
  const snap = await getDoc(doc(db, "price_lists", "v2"));
  const prices = snap.exists() ? snap.data().prices : null;
  return prices && typeof prices === "object" ? prices : {};
}

/**
 * Creates the catalogue from `items`, once. Refuses if it already exists, so
 * a second click (or a second admin) can't wipe edits made since.
 */
export async function setUpCatalogue(items, adminEmail) {
  const ref = catalogueRef();
  if ((await getDoc(ref)).exists()) {
    throw new Error("The catalogue is already set up.");
  }
  await setDoc(ref, {
    items: Object.fromEntries(items.map((item) => [item.id, stored(item)])),
    updatedAt: serverTimestamp(),
    updatedBy: adminEmail ?? null,
  });
}

/** Writes whole items (new or changed), leaving every other item alone. */
export async function saveCatalogueItems(items, adminEmail) {
  if (items.length === 0) return;
  const pairs = items.flatMap((item) => [new FieldPath("items", item.id), stored(item)]);
  await updateDoc(catalogueRef(), ...pairs, "updatedAt", serverTimestamp(), "updatedBy", adminEmail ?? null);
}

/** Writes one field on several items — the prices grid's bulk save. */
export async function saveCatalogueField(field, valuesById, adminEmail) {
  const entries = Object.entries(valuesById);
  if (entries.length === 0) return;
  const pairs = entries.flatMap(([id, value]) => [new FieldPath("items", id, field), value]);
  await updateDoc(catalogueRef(), ...pairs, "updatedAt", serverTimestamp(), "updatedBy", adminEmail ?? null);
}

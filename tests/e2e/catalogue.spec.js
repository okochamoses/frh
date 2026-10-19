import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  EMULATOR_PROJECT_ID,
  FIRESTORE_EMULATOR,
  callFunction,
  getIdToken,
  resetEmulators,
  seedAdmin,
  seedCatalogue,
  seedUser,
  toFirestoreValue,
  uniqueEmail,
  writeAsUser,
} from "../support/emulator.js";

/**
 * The editable service catalogue: `catalogue/services` in Firestore, written
 * from /admin/services, priced from by the booking callables, and the photos
 * behind it in Storage.
 *
 * No browser — rules are driven through the REST APIs with real ID tokens,
 * and the callables through `callFunction`.
 */

// Playwright runs from the project root.
const SNAPSHOT = JSON.parse(readFileSync(path.join(process.cwd(), "src/data/services.json"), "utf8"));
const BARREL = SNAPSHOT.find((item) => item.title === "Barrel Twist"); // ₦10,000, 120 min in the snapshot

const STORAGE_EMULATOR = "http://127.0.0.1:9199";
const BUCKET = `${EMULATOR_PROJECT_ID}.appspot.com`;

const CATALOGUE_DOC = `${FIRESTORE_EMULATOR}/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents/catalogue/services`;

function nextOpenSlot(daysAhead = 2) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysAhead);
  d.setUTCHours(9, 0, 0, 0);
  // Tuesday–Saturday open at 10:00 WAT (09:00Z).
  while (d.getUTCDay() === 1 || d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

/** The snapshot with `changes` applied to one item. */
function catalogueWith(id, changes) {
  return SNAPSHOT.map((item) => (item.id === id ? { ...item, ...changes } : item));
}

const itemsField = (map) => ({ items: toFirestoreValue(map) });
const withoutId = ({ id: _id, ...item }) => item;

test.describe("catalogue rules", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test("anyone can read the catalogue, signed in or not", async () => {
    await seedCatalogue(SNAPSHOT);
    const res = await fetch(CATALOGUE_DOC);
    expect(res.status).toBe(200);
  });

  test("an admin can write it", async () => {
    const admin = await seedAdmin();
    const status = await writeAsUser(admin.idToken, {
      path: "catalogue/services",
      fields: itemsField({ "barrel-twist": { ...withoutId(BARREL), price: 12000 } }),
    });
    expect(status).toBe(200);
  });

  test("a signed-in customer cannot", async () => {
    const user = await seedUser({ email: uniqueEmail("cat-customer") });
    const status = await writeAsUser(await getIdToken(user), {
      path: "catalogue/services",
      fields: itemsField({ "barrel-twist": { title: "Barrel Twist", price: 1, duration: 120 } }),
    });
    expect(status).toBe(403);
  });

  test("an admin cannot add fields beyond the catalogue's own", async () => {
    const admin = await seedAdmin();
    const status = await writeAsUser(admin.idToken, {
      path: "catalogue/services",
      fields: { ...itemsField({}), owner: { stringValue: "me" } },
    });
    expect(status).toBe(403);
  });

  test("nobody can delete it — a style comes off the menu by being hidden", async () => {
    await seedCatalogue(SNAPSHOT);
    const admin = await seedAdmin();
    const res = await fetch(CATALOGUE_DOC, { method: "DELETE", headers: { Authorization: `Bearer ${admin.idToken}` } });
    expect(res.status).toBe(403);
  });

  test("only the one catalogue document exists", async () => {
    const admin = await seedAdmin();
    const status = await writeAsUser(admin.idToken, { path: "catalogue/other", fields: itemsField({}) });
    expect(status).toBe(403);
  });

  test("the old price lists are read-only now", async () => {
    const admin = await seedAdmin();
    const status = await writeAsUser(admin.idToken, {
      path: "price_lists/v2",
      fields: { prices: { mapValue: { fields: {} } } },
    });
    expect(status).toBe(403);
  });
});

test.describe("pricing from the catalogue", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test("a booking takes the catalogue's price, not the bundled one", async () => {
    await seedCatalogue(catalogueWith(BARREL.id, { price: 12500, duration: 90 }));
    const user = await seedUser({ email: uniqueEmail("cat-price") });

    const { result, error } = await callFunction(
      "createBooking",
      { serviceTitles: [BARREL.title], startTime: nextOpenSlot() },
      await getIdToken(user)
    );

    expect(error).toBeUndefined();
    expect(result.totalAmount).toBe(12500);
    expect(new Date(result.endTime) - new Date(result.startTime)).toBe(90 * 60 * 1000);
  });

  test("a hidden style can't be booked online", async () => {
    await seedCatalogue(catalogueWith(BARREL.id, { active: false }));
    const user = await seedUser({ email: uniqueEmail("cat-hidden") });

    const { error } = await callFunction(
      "createBooking",
      { serviceTitles: [BARREL.title], startTime: nextOpenSlot() },
      await getIdToken(user)
    );

    expect(error?.status).toBe("INVALID_ARGUMENT");
  });

  test("but the desk can still record one", async () => {
    await seedCatalogue(catalogueWith(BARREL.id, { active: false }));
    const admin = await seedAdmin();

    const { result, error } = await callFunction(
      "adminCreateBooking",
      {
        serviceTitles: [BARREL.title],
        customer: { firstName: "Ngozi", mobileNumber: "08031234567" },
        served: true,
      },
      admin.idToken
    );

    expect(error).toBeUndefined();
    expect(result.bookingId).toBeTruthy();
  });

  test("a style added in the admin is bookable straight away", async () => {
    const added = {
      id: "knotless-braids",
      title: "Knotless braids",
      lookId: "knotless-braids",
      lookName: "Knotless braids",
      variantLabel: null,
      category: "Braids",
      description: "",
      price: 25000,
      duration: 300,
      image: null,
      active: true,
      featured: false,
      sortOrder: 999,
    };
    await seedCatalogue([...SNAPSHOT, added]);
    const user = await seedUser({ email: uniqueEmail("cat-new") });

    const { result, error } = await callFunction(
      "createBooking",
      { serviceTitles: ["Knotless braids"], startTime: nextOpenSlot() },
      await getIdToken(user)
    );

    expect(error).toBeUndefined();
    expect(result.totalAmount).toBe(25000);
  });

  test("an item without a usable price is left unbookable", async () => {
    await seedCatalogue(catalogueWith(BARREL.id, { price: -5 }));
    const user = await seedUser({ email: uniqueEmail("cat-bad") });

    const { error } = await callFunction(
      "createBooking",
      { serviceTitles: [BARREL.title], startTime: nextOpenSlot() },
      await getIdToken(user)
    );

    expect(error?.status).toBe("INVALID_ARGUMENT");
  });
});

test.describe("service photo storage rules", () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  const objectPath = "services/barrel-twist/1712345678/1600.webp";

  /*
   * A multipart upload, the way the Storage SDK sends one: the content type
   * travels in the metadata part. A plain upload's Content-Type header is
   * ignored by the emulator, which then records application/octet-stream and
   * the image-only rule refuses it.
   */
  const upload = (idToken, { contentType = "image/webp" } = {}) => {
    const boundary = "frh-boundary";
    const head =
      `--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n` +
      `${JSON.stringify({ name: objectPath, contentType })}\r\n` +
      `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`;
    return fetch(`${STORAGE_EMULATOR}/v0/b/${BUCKET}/o?name=${encodeURIComponent(objectPath)}`, {
      method: "POST",
      headers: {
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        "Content-Type": `multipart/related; boundary=${boundary}`,
        "X-Goog-Upload-Protocol": "multipart",
      },
      body: new Blob([head, new Uint8Array(1024), `\r\n--${boundary}--`]),
    });
  };

  test("an admin can upload a photo, and anyone can read it", async () => {
    const admin = await seedAdmin();
    expect((await upload(admin.idToken)).status).toBe(200);

    const read = await fetch(`${STORAGE_EMULATOR}/v0/b/${BUCKET}/o/${encodeURIComponent(objectPath)}?alt=media`);
    expect(read.status).toBe(200);
  });

  test("a customer cannot upload one", async () => {
    const user = await seedUser({ email: uniqueEmail("photo-customer") });
    expect((await upload(await getIdToken(user))).status).toBe(403);
  });

  test("nor can anyone signed out", async () => {
    expect((await upload(null)).status).toBe(403);
  });

  test("only images are accepted", async () => {
    const admin = await seedAdmin();
    expect((await upload(admin.idToken, { contentType: "text/html" })).status).toBe(403);
  });
});

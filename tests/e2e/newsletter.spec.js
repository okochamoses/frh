import crypto from "node:crypto";
import http from "node:http";
import { test, expect } from "@playwright/test";
import {
  FIRESTORE_EMULATOR,
  FUNCTIONS_EMULATOR,
  EMULATOR_PROJECT_ID,
  anonymousSession,
  callFunction,
  getIdToken,
  listBookingsWhere,
  listCollection,
  resetEmulators,
  seedAdmin,
  seedUser,
  uniqueEmail,
  writeUserProfile,
} from "../support/emulator.js";
import { gotoReady, retryInteraction } from "../support/hydration.js";
import { V2AuthModal } from "../support/v2-auth-modal.js";

/**
 * Joining and leaving the newsletter: the box on booking and account sign-up,
 * the admin's list, and Kit, which sends the emails.
 *
 * Kit itself is never called. Under the emulator the functions talk to port
 * 4010, where this file stands in for the parts of Kit's API they use. It
 * copies the behaviour that matters most: adding someone who has already
 * unsubscribed there does not bring them back.
 */

const DOCS = `${FIRESTORE_EMULATOR}/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`;
const SERVICE = "Barrel Twist";
const OPT_IN = /hair tips, news and offers/i;

// ── A stand-in for Kit ───────────────────────────────────────────────────────

const kit = {
  people: new Map(),
  webhooks: [],
  lastId: 0,
  server: null,

  reset() {
    this.people.clear();
    this.webhooks = [];
  },

  byId(id) {
    return [...this.people.values()].find((p) => p.id === Number(id));
  },

  handle(method, url, body) {
    const path = url.pathname.replace("/v4", "");
    if (method === "POST" && path === "/subscribers") {
      const known = this.people.get(body.email_address);
      const person = known ?? {
        id: ++this.lastId,
        email_address: body.email_address,
        state: body.state,
        created_at: new Date().toISOString(),
      };
      if (body.first_name) person.first_name = body.first_name;
      this.people.set(body.email_address, person);
      return [known ? 200 : 201, { subscriber: person }];
    }
    if (method === "GET" && path === "/subscribers") {
      const status = url.searchParams.get("status") ?? "active";
      const email = url.searchParams.get("email_address");
      const subscribers = [...this.people.values()].filter(
        (p) => (status === "all" || p.state === status) && (!email || p.email_address === email)
      );
      return [200, { subscribers, pagination: { has_next_page: false } }];
    }
    const leaving = path.match(/^\/subscribers\/(\d+)\/unsubscribe$/);
    if (method === "POST" && leaving) {
      const person = this.byId(leaving[1]);
      if (!person) return [404, { errors: ["Not Found"] }];
      person.state = "cancelled";
      person.canceled_at = new Date().toISOString();
      return [204];
    }
    if (path === "/webhook_endpoints") {
      if (method === "GET") return [200, { webhook_endpoints: this.webhooks.map(({ secret, ...w }) => w) }];
      const made = { id: ++this.lastId, status: "active", secret: `whsec_${this.lastId}`, ...body };
      this.webhooks.push(made);
      return [201, { webhook_endpoint: made }];
    }
    return [404, { errors: [`No stand-in for ${method} ${path}`] }];
  },

  start() {
    this.server = http.createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const [status, json] =
        req.headers["x-kit-api-key"] === "test-key"
          ? this.handle(req.method, new URL(req.url, "http://kit"), raw ? JSON.parse(raw) : {})
          : [401, { errors: ["The access token is invalid"] }];
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(json ? JSON.stringify(json) : undefined);
    });
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(4010, "127.0.0.1", resolve);
    });
  },

  stop() {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(resolve));
  },

  /** Sends what Kit sends when something happens to one of its subscribers. */
  async tell(type, email, { secret = this.webhooks[0]?.secret, at = new Date() } = {}) {
    const body = JSON.stringify({
      delivery_id: 1,
      events: [
        { id: crypto.randomUUID(), type, created: at.toISOString(), data: { subscriber: { id: 1, email_address: email } } },
      ],
    });
    const t = Math.floor(Date.now() / 1000);
    const signature = crypto.createHmac("sha256", String(secret)).update(`${t}.${body}`).digest("hex");
    const res = await fetch(`${FUNCTIONS_EMULATOR}/${EMULATOR_PROJECT_ID}/us-central1/kitWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Kit-Signature": `t=${t},v1=${signature}` },
      body,
    });
    return res.status;
  },
};

// ── Helpers ──────────────────────────────────────────────────────────────────

const subscriber = async (email) =>
  (await listCollection("newsletter_subscribers")).find((s) => s.email === email);

const kitState = (email) => expect.poll(() => kit.people.get(email)?.state, { timeout: 15_000 });
const ourStatus = (email) => expect.poll(async () => (await subscriber(email))?.status, { timeout: 15_000 });

/** Writes a record straight in, with admin access. */
async function putSubscriber(email, fields) {
  const res = await fetch(`${DOCS}/newsletter_subscribers/${email}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({
      fields: Object.fromEntries(Object.entries({ email, ...fields }).map(([k, v]) => [k, { stringValue: v }])),
    }),
  });
  if (!res.ok) throw new Error(`Failed to write ${email}: ${res.status}`);
}

/** 10:00 WAT on the next Tuesday–Saturday at least two days out. */
function nextOpenSlot() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 2);
  d.setUTCHours(9, 0, 0, 0);
  while (d.getUTCDay() === 1 || d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

async function bookAsGuest(data) {
  const { idToken } = await anonymousSession();
  const { status, error } = await callFunction(
    "createBooking",
    { serviceTitles: [SERVICE], startTime: nextOpenSlot(), ...data },
    idToken
  );
  expect(status, JSON.stringify(error)).toBe(200);
}

const joinByGuide = (email, more = {}) => callFunction("requestGuide", { email, newsletter: true, ...more });

const slip = (page) => page.getByRole("complementary", { name: "Your appointment" });

/** From an empty booking page to the Details step. */
async function toDetails(page) {
  await gotoReady(page, "/booking");
  await retryInteraction(async () => {
    await page.getByRole("button", { name: "Add Barrel Twist" }).click({ timeout: 3_000 });
    await expect(slip(page).getByRole("button", { name: "Choose a time" })).toBeVisible({ timeout: 2_000 });
  });
  await slip(page).getByRole("button", { name: "Choose a time" }).click();
  // Any open day will do; which one is v2-booking.spec.js's business.
  const days = page.getByRole("group", { name: "Choose a day" }).getByRole("button");
  await days.and(page.locator(":enabled")).last().click();
  await page.getByRole("group", { name: /^Times on/ }).getByRole("button").first().click();
  await slip(page).getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Your details" })).toBeVisible();
}

test.beforeAll(() => kit.start());
test.afterAll(() => kit.stop());
test.beforeEach(async () => {
  await resetEmulators();
  kit.reset();
});

// ── Booking and sign-up ──────────────────────────────────────────────────────

test.describe("the box on booking", () => {
  test("ticking it joins, needs an email, and is not asked again on this device", async ({ page }) => {
    const email = uniqueEmail("news-booking");
    await toDetails(page);

    const box = page.getByRole("checkbox", { name: OPT_IN });
    await expect(box).not.toBeChecked();
    await page.getByLabel("Your name").fill("Chioma");
    await page.getByLabel("Phone number").fill("0803 123 4567");
    await box.check();

    // Nowhere to send it, so it says so. Changing their mind clears that.
    const review = slip(page).getByRole("button", { name: "Review booking" });
    const missing = page.getByText("Add your email so we know where to send them.");
    await review.click();
    await expect(missing).toBeVisible();
    await box.uncheck();
    await expect(missing).toHaveCount(0);

    await box.check();
    await page.getByLabel("Email (optional)").fill(email);
    await review.click();
    await slip(page).getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByRole("heading", { name: /^See you/ })).toBeVisible({ timeout: 15_000 });

    expect(await subscriber(email)).toMatchObject({
      status: "active",
      name: "Chioma",
      mobileNumber: "+2348031234567",
      consentSource: "booking",
    });

    await toDetails(page);
    await expect(page.getByLabel("Email (optional)")).toHaveValue(email);
    await expect(box).toHaveCount(0);
  });

  test("leaving it alone adds nobody", async () => {
    const email = uniqueEmail("news-unasked");
    const guest = { firstName: "Tolu", mobileNumber: "+2348091112222", email };
    await bookAsGuest({ guest });
    // Only a real `true` counts.
    await bookAsGuest({ guest, newsletter: "yes" });

    expect(await listBookingsWhere("userEmail", email)).toHaveLength(2);
    expect(await subscriber(email)).toBeUndefined();
  });

  test("a yes without an email is let go, and the booking stands", async () => {
    await bookAsGuest({ guest: { firstName: "Tolu", mobileNumber: "+2348091112222" }, newsletter: true });
    expect(await listBookingsWhere("userMobileNumber", "+2348091112222")).toHaveLength(1);
    expect(await listCollection("newsletter_subscribers")).toHaveLength(0);
  });
});

test.describe("the box on account sign-up", () => {
  async function signUp(page, email, { join }) {
    await gotoReady(page, "/signup");
    const main = page.getByRole("main");
    await main.getByLabel("First name").fill("Ada");
    await main.getByLabel("Surname").fill("Obi");
    await main.getByLabel("Email", { exact: true }).fill(email);
    await main.getByLabel("Mobile number").fill("08031234567");
    await main.getByLabel(/^Password/).fill("Password123");
    await main.getByLabel("Confirm password").fill("Password123");
    const box = main.getByRole("checkbox", { name: OPT_IN });
    await expect(box).not.toBeChecked();
    if (join) await box.check();
    await main.getByRole("button", { name: "Create account", exact: true }).click();
    await expect(page).not.toHaveURL(/signup/, { timeout: 15_000 });
  }

  test("ticking it joins under the account's own address", async ({ page }) => {
    const email = uniqueEmail("news-account");
    await signUp(page, email, { join: true });
    await ourStatus(email).toBe("active");
    expect(await subscriber(email)).toMatchObject({
      name: "Ada",
      mobileNumber: "+2348031234567",
      consentSource: "account",
    });
  });

  test("leaving it alone adds nobody", async ({ page }) => {
    const email = uniqueEmail("news-account-no");
    await signUp(page, email, { join: false });
    await expect.poll(async () => (await listCollection("users")).length).toBe(1);
    expect(await subscriber(email)).toBeUndefined();
  });

  test("a guest who signs up part-way through booking can join too", async ({ page }) => {
    const email = uniqueEmail("news-upgrade");
    // Booking first gives them the guest session the account is then built on.
    await toDetails(page);
    await page.getByLabel("Your name").fill("Chioma");
    await page.getByLabel("Phone number").fill("08031234567");
    await slip(page).getByRole("button", { name: "Review booking" }).click();
    await slip(page).getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByRole("heading", { name: /^See you/ })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Log in" }).first().click();
    const modal = new V2AuthModal(page);
    await expect(modal.dialog).toBeVisible();
    await modal.dialog.getByRole("button", { name: "Sign up" }).click();
    await modal.dialog.getByRole("checkbox", { name: OPT_IN }).check();
    await modal.signUp({ firstName: "Chioma", email });
    await modal.expectClosed();
    await ourStatus(email).toBe("active");
  });

  test("a guest, or nobody at all, cannot use it", async () => {
    expect((await callFunction("joinNewsletter", {})).status).toBe(401);
    const { idToken } = await anonymousSession();
    expect((await callFunction("joinNewsletter", {}, idToken)).status).toBe(400);
  });

  test("the address in the request is ignored", async () => {
    const user = await seedUser({ email: uniqueEmail("news-own") });
    const other = uniqueEmail("news-other");
    expect((await callFunction("joinNewsletter", { email: other }, await getIdToken(user))).status).toBe(200);
    expect((await subscriber(user.email)).status).toBe("active");
    expect(await subscriber(other)).toBeUndefined();
  });
});

// ── Kit ──────────────────────────────────────────────────────────────────────

test.describe("Kit", () => {
  let admin;
  const sync = async () => {
    const { status, result, error } = await callFunction("adminSyncKit", {}, await getIdToken(admin));
    expect(status, JSON.stringify(error)).toBe(200);
    return result;
  };

  test.beforeEach(async () => {
    admin = await seedAdmin({ email: uniqueEmail("news-admin") });
  });

  test("only people who said yes are sent, and our unsubscribe reaches it", async () => {
    const yes = uniqueEmail("kit-yes");
    const no = uniqueEmail("kit-no");
    await callFunction("requestGuide", { email: no, newsletter: false });
    await joinByGuide(yes, { firstName: "Ada" });

    await kitState(yes).toBe("active");
    expect(kit.people.get(yes).first_name).toBe("Ada");
    expect(kit.people.has(no)).toBe(false);

    const { unsubscribeToken } = await subscriber(yes);
    await fetch(`${FUNCTIONS_EMULATOR}/${EMULATOR_PROJECT_ID}/us-central1/unsubscribe?t=${unsubscribeToken}`, {
      method: "POST",
    });
    await kitState(yes).toBe("cancelled");
  });

  test("unsubscribing in Kit takes them off here, but only when Kit says so", async () => {
    const email = uniqueEmail("kit-leaves");
    await joinByGuide(email);
    await kitState(email).toBe("active");
    await sync();
    expect(kit.webhooks).toHaveLength(1);

    expect(await kit.tell("subscriber.unsubscribed", email, { secret: "whsec_guess" })).toBe(401);
    expect((await subscriber(email)).status).toBe("active");

    expect(await kit.tell("subscriber.unsubscribed", email)).toBe(204);
    expect(await subscriber(email)).toMatchObject({ status: "unsubscribed", kitState: "cancelled" });

    // A second sync keeps the webhook it already has.
    await sync();
    expect(kit.webhooks).toHaveLength(1);
  });

  test("before the first sync nothing can claim to be Kit", async () => {
    const email = uniqueEmail("kit-early");
    await joinByGuide(email);
    expect(await kit.tell("subscriber.unsubscribed", email, { secret: undefined })).toBe(401);
    expect(await kit.tell("subscriber.unsubscribed", email, { secret: "" })).toBe(401);
    expect((await subscriber(email)).status).toBe("active");
  });

  test("a dead address stays a member but is marked", async () => {
    const email = uniqueEmail("kit-bounce");
    await joinByGuide(email);
    await kitState(email).toBe("active");
    await sync();
    expect(await kit.tell("subscriber.bounced", email)).toBe(204);
    expect(await subscriber(email)).toMatchObject({ status: "active", kitState: "bounced" });
  });

  test("a sync sends whoever is missing and takes in whoever left", async () => {
    const missed = uniqueEmail("kit-missed");
    const old = uniqueEmail("kit-old-form");
    const gone = uniqueEmail("kit-gone");
    await joinByGuide(gone);
    await kitState(gone).toBe("active");
    await expect.poll(async () => (await subscriber(gone)).kitId).toBeTruthy();
    // Left through Kit before the webhook existed.
    Object.assign(kit.people.get(gone), { state: "cancelled", canceled_at: new Date().toISOString() });

    // Joined while Kit was down.
    await kit.stop();
    await joinByGuide(missed);
    await putSubscriber(old, { status: "active", subscribedAt: "2026-10-01T09:00:00.000Z" });
    await expect.poll(async () => (await subscriber(missed))?.status).toBe("active");
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await kit.start();

    expect(await sync()).toEqual({ added: 1, left: 1, remaining: 0 });
    expect(kit.people.get(missed).state).toBe("active");
    expect((await subscriber(gone)).status).toBe("unsubscribed");
    // They never agreed, whatever the old form wrote.
    expect(kit.people.has(old)).toBe(false);

    expect(await sync()).toEqual({ added: 0, left: 0, remaining: 0 });
  });

  test("someone who rejoins stays a member, and the salon is told to switch them on", async ({ page }) => {
    const email = uniqueEmail("kit-rejoins");
    await joinByGuide(email);
    await kitState(email).toBe("active");
    await sync();
    await kit.tell("subscriber.unsubscribed", email);
    Object.assign(kit.people.get(email), { state: "cancelled", canceled_at: new Date().toISOString() });
    await ourStatus(email).toBe("unsubscribed");

    await joinByGuide(email);
    await expect.poll(async () => (await subscriber(email)).status).toBe("active");
    // Kit's old "cancelled" must not undo the new yes.
    expect((await sync()).left).toBe(0);
    expect(await subscriber(email)).toMatchObject({ status: "active", kitState: "cancelled" });

    await openNewsletter(page, admin);
    await expect(rowFor(page, email)).toContainText("Turn back on in Kit");
    kit.people.get(email).state = "active";
    expect(await kit.tell("subscriber.activated", email)).toBe(204);
    await expect(rowFor(page, email)).toContainText("In Kit");
  });

  test("leaving here reaches Kit even when we last heard they were gone", async () => {
    const email = uniqueEmail("kit-stale");
    await joinByGuide(email);
    await kitState(email).toBe("active");
    await expect.poll(async () => (await subscriber(email)).kitId).toBeTruthy();
    // Switched back on by hand in Kit, and the message saying so never arrived.
    const { consentAt, unsubscribeToken } = await subscriber(email);
    await fetch(`${DOCS}/newsletter_subscribers/${email}?updateMask.fieldPaths=kitState`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
      body: JSON.stringify({ fields: { kitState: { stringValue: "cancelled" } } }),
    });
    expect(await subscriber(email)).toMatchObject({ status: "active", consentAt, kitState: "cancelled" });

    await fetch(`${FUNCTIONS_EMULATOR}/${EMULATOR_PROJECT_ID}/us-central1/unsubscribe?t=${unsubscribeToken}`, {
      method: "POST",
    });
    await kitState(email).toBe("cancelled");
  });

  test("only an admin can sync", async () => {
    const user = await seedUser({ email: uniqueEmail("kit-customer") });
    expect((await callFunction("adminSyncKit", {}, await getIdToken(user))).status).toBe(403);
    expect((await callFunction("adminSyncKit", {})).status).toBe(401);
    expect(kit.webhooks).toHaveLength(0);
  });
});

// ── The admin page ───────────────────────────────────────────────────────────

const rowFor = (page, text) => page.getByRole("row").filter({ hasText: text });

// Through the ordinary log-in page, for the reasons in admin-walk-in.spec.js.
async function openNewsletter(page, admin) {
  await gotoReady(page, "/login?next=%2Fadmin%2Fbookings");
  await retryInteraction(async () => {
    const main = page.getByRole("main");
    await main.getByLabel("Email").fill(admin.email);
    await main.getByLabel("Password", { exact: true }).fill(admin.password);
    await main.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/bookings$/, { timeout: 5_000 });
  });
  await gotoReady(page, "/admin/newsletter");
  await expect(page.getByRole("heading", { name: "Newsletter", level: 1 })).toBeVisible();
}

test.describe("the admin's newsletter page", () => {
  test("lists everyone, and whose number can come off the texts", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const admin = await seedAdmin({ email: uniqueEmail("news-page-admin") });
    await writeUserProfile(admin.uid, { firstName: "Mariam", lastName: "Salon", email: admin.email });

    const at = "2026-12-20T09:00:00.000Z";
    const joined = { status: "active", consentAt: at, subscribedAt: at, kitId: "1", kitState: "active" };
    await putSubscriber("member@example.com", { ...joined, name: "Ada", mobileNumber: "+2348031111111", consentSource: "sms" });
    await putSubscriber("left@example.com", { status: "unsubscribed", consentAt: at, subscribedAt: at, mobileNumber: "+2348032222222" });
    // These three stay on the texts.
    await putSubscriber("guide@example.com", { status: "guide_only", subscribedAt: at, mobileNumber: "+2348033333333" });
    // Kit already knows this one's address is dead, and says so when asked.
    kit.people.set("bounced@example.com", { id: 99, email_address: "bounced@example.com", state: "bounced" });
    await putSubscriber("bounced@example.com", { ...joined, kitState: "bounced", mobileNumber: "+2348034444444" });
    await putSubscriber("nonumber@example.com", joined);

    await openNewsletter(page, admin);
    await expect(rowFor(page, "member@example.com")).toContainText("Text message");
    await expect(rowFor(page, "member@example.com")).toContainText("In Kit");
    await expect(rowFor(page, "left@example.com")).toContainText("Unsubscribed");
    await expect(rowFor(page, "guide@example.com")).toContainText("Guide only");
    await expect(rowFor(page, "bounced@example.com")).toContainText("Email address doesn't work");

    await expect(page.getByRole("heading", { name: "Stop texting: 2" })).toBeVisible();
    await page.getByRole("button", { name: "Copy numbers" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.split(/\r?\n/).sort()).toEqual(["+2348031111111", "+2348032222222"]);

    await page.getByRole("button", { name: "Sync with Kit" }).click();
    await expect(page.getByText("Everything already matches.")).toBeVisible({ timeout: 15_000 });
  });

  test("the list is closed to customers", async () => {
    const email = uniqueEmail("news-private");
    await putSubscriber(email, { status: "active" });
    const user = await seedUser({ email: uniqueEmail("news-customer") });
    const admin = await seedAdmin({ email: uniqueEmail("news-reader") });
    const as = async (who) => ({ Authorization: `Bearer ${await getIdToken(who)}` });
    const url = `${DOCS}/newsletter_subscribers/${email}`;

    expect((await fetch(url, { headers: await as(user) })).status).toBe(403);
    expect((await fetch(url, { headers: await as(admin) })).status).toBe(200);
    // Not even an admin can change what someone agreed to, or see Kit's secret.
    const write = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(await as(admin)) },
      body: JSON.stringify({ fields: { status: { stringValue: "active" } } }),
    });
    expect(write.status).toBe(403);
    expect((await fetch(`${DOCS}/integrations/kit`, { headers: await as(admin) })).status).toBe(403);
  });
});

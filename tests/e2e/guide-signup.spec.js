import { test, expect } from "@playwright/test";
import {
  FIRESTORE_EMULATOR,
  EMULATOR_PROJECT_ID,
  callFunction,
  clearMailbox,
  ensureMailDevReady,
  listCollection,
  resetEmulators,
  stopMailDevIfStarted,
  uniqueEmail,
  waitForMailTo,
} from "../support/emulator.js";
import { gotoReady } from "../support/hydration.js";

/**
 * The free hair guide, from the form to the inbox.
 *
 * The form at the foot of the homepage used to promise the guide and send a
 * welcome email without it. So these follow the whole path: what the visitor
 * is told, what lands in the inbox, and what is recorded about their choice.
 */

const SUBJECT = "Your 4C hair guide is here";
const DOCS = `${FIRESTORE_EMULATOR}/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`;

const subscriber = async (email) =>
  (await listCollection("newsletter_subscribers")).find((s) => s.email === email);

/** Sets fields on a document with admin access, to stand in for time passing. */
async function patchDoc(path, fields) {
  const mask = Object.keys(fields).map((f) => `updateMask.fieldPaths=${f}`).join("&");
  const res = await fetch(`${DOCS}/${path}?${mask}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`Failed to patch ${path}: ${res.status} ${await res.text()}`);
}

const ask = (data) => callFunction("requestGuide", data);
const guidesTo = (email, count = 1) => waitForMailTo(email, { count, subjectContains: SUBJECT });

test.beforeAll(async () => {
  await ensureMailDevReady();
});
test.afterAll(() => stopMailDevIfStarted());

test.beforeEach(async () => {
  await resetEmulators();
  await clearMailbox();
});

test("the homepage form emails the guide, and signs nobody up unasked", async ({ page }) => {
  const email = uniqueEmail("guide-only");
  await gotoReady(page, "/");

  const optIn = page.getByRole("checkbox", { name: /hair tips, news and offers/i });
  await expect(optIn).not.toBeChecked();
  await page.getByLabel("Your email address").fill(email);
  await page.getByRole("button", { name: "Send me the guide" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();

  const [mail] = await guidesTo(email);
  expect(mail.html).toContain("/guide/download");
  expect(mail.html).toContain("haven't added you to our newsletter");
  expect(mail.html).not.toContain("unsubscribe?t=");

  const saved = await subscriber(email);
  expect(saved).toMatchObject({ status: "guide_only", source: "site" });
  expect(saved.consentAt).toBeUndefined();
});

test("ticking the box joins the newsletter, and the link in the email leaves it", async ({ page }) => {
  const email = uniqueEmail("guide-news");
  await gotoReady(page, "/free-guide");

  await expect(page.getByLabel(/number we text you on/i)).toHaveCount(0);
  await page.getByLabel(/First name/).fill("Ada");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("checkbox", { name: /hair tips, news and offers/i }).check();
  await page.getByRole("button", { name: "Send me the guide" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();

  expect(await subscriber(email)).toMatchObject({ status: "active", name: "Ada", consentSource: "free-guide" });

  const [mail] = await guidesTo(email);
  expect(mail.html).toContain("Hi Ada");
  const link = mail.html.match(/href="([^"]*unsubscribe\?t=[0-9a-f]{48})"/)[1];
  expect(mail.headers["list-unsubscribe"]).toBe(`<${link}>`);

  // Mail scanners open every link. Opening it must not unsubscribe anyone.
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Leave the newsletter?" })).toBeVisible();
  expect((await subscriber(email)).status).toBe("active");

  await page.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(page.getByRole("heading", { name: "You're off the list" })).toBeVisible();
  expect((await subscriber(email)).status).toBe("unsubscribed");

  // Asking for the guide again is not a request to rejoin.
  await patchDoc(`newsletter_subscribers/${email}`, { guideSentAt: { nullValue: null } });
  expect((await ask({ email, newsletter: false })).status).toBe(200);
  expect((await subscriber(email)).status).toBe("unsubscribed");
});

test("the text message link asks for the number, and keeps it with the email", async ({ page }) => {
  const email = uniqueEmail("guide-sms");
  await gotoReady(page, "/free-guide?utm_source=sms&utm_medium=sms&utm_campaign=hair-guide");

  const mobile = page.getByLabel(/number we text you on/i);
  await page.getByLabel("Email address").fill(email);
  await mobile.fill("0803 12");
  await page.getByRole("button", { name: "Send me the guide" }).click();
  await expect(mobile).toHaveAttribute("aria-invalid", "true");
  expect(await subscriber(email)).toBeUndefined();

  await mobile.fill("0803 123 4567");
  await page.getByRole("button", { name: "Send me the guide" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  expect(await subscriber(email)).toMatchObject({ source: "sms", mobileNumber: "+2348031234567" });
});

for (const [where, path, field] of [
  ["text message link", "/free-guide?utm_source=sms", "Email address"],
  ["homepage form", "/", "Your email address"],
]) {
  test(`on a phone, the ${where} leaves "Check your inbox" in view`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 839 });
    await gotoReady(page, path);
    await page.getByLabel(field, { exact: true }).fill(uniqueEmail("guide-phone"));
    // The form shrinks to a short message, which used to end up behind the header.
    const send = page.getByRole("button", { name: "Send me the guide" });
    await expect(async () => {
      await send.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.waitForTimeout(300);
      const { y } = await send.boundingBox();
      expect(Math.abs(y - 396)).toBeLessThan(60);
    }).toPass();
    await send.click();

    const done = page.getByText("Check your inbox");
    await expect(done).toBeVisible();
    const header = await page.getByRole("banner").first().boundingBox();
    await expect.poll(async () => (await done.boundingBox()).y).toBeGreaterThan(header.y + header.height);
    await expect(done).toBeInViewport({ ratio: 1 });
  });
}

test("a wrong address is explained on the form", async ({ page }) => {
  await gotoReady(page, "/free-guide");
  await page.getByLabel("Email address").fill("ada@nowhere");
  await page.getByRole("button", { name: "Send me the guide" }).click();
  await expect(page.locator("#lead-error")).toHaveText("That email address doesn't look right.");
});

test("asking again sends it again, up to three times a day", async () => {
  const email = uniqueEmail("guide-again");
  const path = `newsletter_subscribers/${email}`;
  const aWhileAgo = () => patchDoc(path, { guideSentAt: { stringValue: new Date(Date.now() - 5 * 60_000).toISOString() } });

  expect((await ask({ email })).status).toBe(200);
  // A double tap is one request.
  expect((await ask({ email })).status).toBe(200);
  expect(await guidesTo(email, 2)).toHaveLength(1);

  await aWhileAgo();
  expect((await ask({ email })).status).toBe(200);
  await aWhileAgo();
  expect((await ask({ email })).status).toBe(200);
  expect(await guidesTo(email, 3)).toHaveLength(3);

  await aWhileAgo();
  const refused = await ask({ email });
  expect(refused.status).toBe(429);
  expect(refused.error.message).toContain("already sent the guide to this address today");
});

test("the old form's list is not treated as having agreed", async () => {
  const email = uniqueEmail("guide-old");
  await patchDoc(`newsletter_subscribers/${email}`, {
    email: { stringValue: email },
    status: { stringValue: "active" },
    subscribedAt: { stringValue: "2026-10-01T09:00:00.000Z" },
  });

  await ask({ email });
  expect(await subscriber(email)).toMatchObject({ status: "guide_only", subscribedAt: "2026-10-01T09:00:00.000Z" });
});

test("a link typed as a name does not reach the email", async () => {
  const email = uniqueEmail("guide-name");
  await ask({ email, firstName: "https://evil.example/win" });
  const [mail] = await guidesTo(email);
  expect(mail.html).not.toContain("evil.example");
});

test("nobody can read or write the list from a browser", async () => {
  const url = `${DOCS}/newsletter_subscribers/${uniqueEmail("guide-rules")}`;
  const write = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { email: { stringValue: "x@example.com" }, status: { stringValue: "active" } } }),
  });
  expect(write.status).toBe(403);
  expect((await fetch(url)).status).toBe(403);
});

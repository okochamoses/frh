/**
 * Who the salon's customers are: the full list for the admin's Customers page,
 * and finding a returning client at the front desk.
 *
 * Staff know a regular by their phone number, not their email — but email is
 * what the server matches a walk-in to an account on, because Firebase Auth
 * owns an address and can say whether anyone proved it, while a typed phone
 * number proves nothing. So this searches the customer list by number and
 * hands back the profile, and the form uses it to offer that person's email
 * for staff to confirm. It is advisory: the result is never sent anywhere.
 *
 * Pure on purpose — no firebase import — so it can be reasoned about and
 * tested without an emulator. Callers pass the list `subscribeAllCustomers`
 * is already streaming into the admin dashboard.
 */

import { displayMobile, normaliseMobile, stripSpacing } from "@/lib/phone";

const plainName = (name) => String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * What makes two bookings the same person: the number (or the email, when
 * there is no number) together with the name. The number alone would fold a
 * daughter into her mother's row and hide her.
 */
function personKey(name, mobileNumber, email) {
  const contact = normaliseMobile(mobileNumber ?? "") || String(email ?? "").trim().toLowerCase();
  const plain = plainName(name);
  return contact || plain ? `${contact}|${plain}` : null;
}

const millis = (timestamp) => timestamp?.toMillis?.() ?? 0;

/**
 * Everyone the salon has served or is about to: account holders, plus the
 * people who booked as a guest or were added at the desk. Those last two have
 * no `users` document, so their details exist only on their bookings.
 *
 * Each person appears once. A booking on someone's account is already covered
 * by their profile, and so is one made without signing in under the same name
 * and number. Cancelled bookings count: the salon still has that contact.
 *
 * Guests have `uid: null`, the details from their latest booking, and the date
 * of their first one as `createdAt`. Newest first.
 *
 * @param {Array<object>} accounts Profiles, from `subscribeAllCustomers`.
 * @param {Array<object>} bookings From `subscribeAllBookings`.
 */
export function listCustomers(accounts, bookings) {
  const uids = new Set(accounts.map((c) => c.uid));
  const known = new Set(
    accounts.flatMap((c) => [
      personKey(c.firstName, c.mobileNumber, c.email),
      personKey(customerName(c), c.mobileNumber, c.email),
    ])
  );

  const guests = new Map();
  const oldestFirst = [...bookings].sort((a, b) => millis(a.createdAt) - millis(b.createdAt));
  for (const b of oldestFirst) {
    if (uids.has(b.userId)) continue;
    const key = personKey(b.userFirstName, b.userMobileNumber, b.userEmail);
    if (!key || known.has(key)) continue;

    const earlier = guests.get(key);
    guests.set(key, {
      uid: null,
      key,
      firstName: b.userFirstName ?? null,
      email: b.userEmail || earlier?.email || null,
      mobileNumber: b.userMobileNumber ?? null,
      provider: earlier?.provider ?? (b.channel === "walk-in" ? "Walk-in" : "Guest booking"),
      createdAt: earlier?.createdAt ?? b.createdAt ?? null,
    });
  }

  return [...accounts.map((c) => ({ ...c, key: c.uid })), ...guests.values()].sort(
    (a, b) => millis(b.createdAt) - millis(a.createdAt)
  );
}

/**
 * Whether a customer matches what was typed in the search box. A number is
 * found however it was typed or stored: 0803…, 0803 123 4567 or +234803….
 */
export function matchesCustomer(customer, search) {
  const term = search.trim().toLowerCase();
  if (!term) return true;

  const text = [customer.firstName, customer.lastName, customer.email].filter(Boolean).join(" ");
  if (text.toLowerCase().includes(term)) return true;

  const { mobileNumber } = customer;
  const digits = stripSpacing(term);
  if (!mobileNumber || !/^\+?\d+$/.test(digits)) return false;
  return [normaliseMobile(mobileNumber), stripSpacing(displayMobile(mobileNumber))].some((n) =>
    n.includes(digits)
  );
}

/**
 * The one customer holding this number, or null.
 *
 * Compares normalised on both sides. Profiles store whatever was typed, merely
 * trimmed (`userService.js:78`), so the collection holds a mix of
 * `08031234567` and `+2348031234567` and a raw string compare would miss
 * roughly half the people it should find — silently, which is the worst way
 * for a lookup to fail.
 *
 * Two profiles can legitimately share a number (a mother booking for a
 * daughter). Offering whichever happened to sort first would put the visit on
 * the wrong account, so an ambiguous match is no match.
 *
 * @param {Array<{uid: string, firstName?: string, lastName?: string, email?: string, mobileNumber?: string|null}>} customers
 * @param {string} mobileNumber As typed at the desk.
 * @param {string} [country] The country picked beside it; profiles are read as stored.
 */
export function findCustomerByMobile(customers, mobileNumber, country) {
  const wanted = normaliseMobile(mobileNumber ?? "", country);
  if (!wanted) return null;

  const hits = (customers ?? []).filter(
    (c) => c.mobileNumber && normaliseMobile(c.mobileNumber) === wanted
  );
  return hits.length === 1 ? hits[0] : null;
}

/** "Ada Lovelace", or just the first name, or null when there is neither. */
export function customerName(customer) {
  if (!customer) return null;
  const name = [customer.firstName, customer.lastName].filter(Boolean).join(" ").trim();
  return name || null;
}
